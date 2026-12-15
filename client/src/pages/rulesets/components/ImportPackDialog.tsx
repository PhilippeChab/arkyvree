import {
  Alert,
  Button,
  DialogContentText,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type InferRequestType, type InferResponseType, parseResponse } from "hono/client";
import { useRef, useState } from "react";
import { type Control, Controller, useController } from "react-hook-form";
import { useNavigate } from "react-router-dom";

import {
  CreateDialog,
  DescriptionField,
  NameField,
  OptionToggle,
  ValueChip,
} from "@/client/src/components/common/index.ts";
import { AddIcon, ImportIcon, PrivateIcon, PublicIcon, RefreshIcon } from "@/client/src/components/icons/index.ts";
import { useSnackbar } from "@/client/src/contexts/useSnackbar.ts";
import { useFormWith } from "@/client/src/hooks/index.ts";
import { errorMessage } from "@/client/src/lib/errorMessage.ts";
import { QUERY_KEYS } from "@/client/src/lib/queryKeys.ts";
import { rpc } from "@/client/src/services/rpc.ts";
import { RULESET_PACK_EXTENSION } from "@/shared/rulesetPack.ts";
import { MAX_RULESET_NAME_LENGTH } from "@/shared/rulesets.ts";

interface ImportPackDialogProps {
  onClose: () => void;
  onExited: () => void;
  open: boolean;
  /** When set, locks the dialog to updating this existing ruleset in place from the chosen pack. */
  targetRuleset?: { id: string; name: string };
}

interface ImportPackFormData {
  description: string;
  file: PickedPackFile | null;
  name: string;
  private: boolean;
}

interface PackFileFieldProps {
  control: Control<ImportPackFormData>;
  onParsed: (candidate: PackPayload, file: File) => void;
  onReset: () => void;
  validating: boolean;
}

interface PickedPackFile {
  error?: string;
  name: string;
  pack?: PackPayload;
  raw?: File;
  reading?: boolean;
}

type PackMode = "new" | "update";

type PackPayload = InferRequestType<typeof rpc.api.rulesets.packs.import.$post>["json"]["pack"];

type PackPreview = InferResponseType<typeof rpc.api.rulesets.packs.preview.$post, 200>;

type PackUpdatePreview = InferResponseType<(typeof rpc.api.rulesets)[":id"]["pack"]["preview"]["$post"], 200>;

const EMPTY_FORM: ImportPackFormData = { description: "", file: null, name: "", private: true };

/** Validation rules for the picked `.arkyvree.json` pack file. */
const FILE_RULES = {
  validate: (file: ImportPackFormData["file"]) => {
    if (!file) return "Choose a ruleset pack file first";
    if (file.reading) return "The file is still being read";
    return file.error ?? true;
  },
};

/** Maximum file size accepted for a portable ruleset pack upload (25 MiB). */
const MAX_PACK_BYTES = 25 * 1024 * 1024;

const MODE_OPTIONS = [
  { value: "update", label: "Update Existing", icon: RefreshIcon },
  { value: "new", label: "Import as New", icon: AddIcon },
] as const;

const PRIVACY_OPTIONS = [
  { value: false, label: "Public", icon: PublicIcon },
  { value: true, label: "Private", icon: PrivateIcon },
] as const;

const SUMMARY_CHIPS_SX = { flexWrap: "wrap", gap: 1 } as const;

/** Builds compact summary chips describing what importing the validated pack will create. */
function importSummaryItemsOf(summary: PackPreview["summary"]): string[] {
  const items: string[] = [];
  if (summary.added > 0) items.push(`+${summary.added} added`);
  if (summary.modified > 0) items.push(`~${summary.modified} modified`);
  if (summary.deleted > 0) items.push(`-${summary.deleted} deleted`);
  if (summary.owned > 0) items.push(`${summary.owned} owned`);
  if (summary.modifiers > 0) items.push(`${summary.modifiers} modifiers`);
  if (summary.requirements > 0) items.push(`${summary.requirements} requirements`);
  if (summary.hasSettings) items.push("Settings");
  return items.length > 0 ? items : ["Empty pack"];
}

/** File picker bound to `react-hook-form`, reading and JSON-parsing the chosen `.arkyvree.json` file. */
function PackFileField({ control, onParsed, onReset, validating }: PackFileFieldProps) {
  const {
    field: { onChange, ref, value },
    fieldState,
  } = useController({ control, name: "file", rules: FILE_RULES });
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  const latestPick = useRef<File | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    latestPick.current = file;
    onReset();

    if (file.size > MAX_PACK_BYTES) {
      onChange({ error: "This file is too large to import (25 MB max)", name: file.name });
      return;
    }
    onChange({ name: file.name, reading: true });
    const text = await file.text().catch(() => undefined);
    if (latestPick.current !== file) return;
    if (text === undefined) {
      onChange({ error: "This file couldn't be read: pick it again", name: file.name });
      return;
    }
    if (!text.trim()) {
      onChange({ error: "This file is empty", name: file.name });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      onChange({ error: "This file is not valid JSON", name: file.name });
      return;
    }
    const candidate = parsed as PackPayload;
    onChange({ name: file.name, pack: candidate, raw: file });
    onParsed(candidate, file);
  };

  const inlineError = fieldState.error?.message ?? value?.error;

  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
        <Button ref={ref} variant="outlined" startIcon={<ImportIcon />} onClick={() => fileInput?.click()}>
          Choose File
        </Button>
        <Typography variant="body2" sx={{ color: value ? "text.primary" : "text.secondary", minWidth: 0 }} noWrap>
          {value?.name ?? "No file chosen"}
        </Typography>
      </Stack>
      {value?.reading && <FormHelperText>Reading the file…</FormHelperText>}
      {validating && <FormHelperText>Validating pack…</FormHelperText>}
      {inlineError && <FormHelperText error>{inlineError}</FormHelperText>}
      <input
        ref={setFileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void handleFile(file);
        }}
      />
    </Stack>
  );
}

/** Builds compact diff chips describing what applying an in-place pack update will change. */
function updateSummaryItemsOf(summary: PackUpdatePreview["summary"]): string[] {
  const items: string[] = [];
  if (summary.added > 0) items.push(`+${summary.added} added`);
  if (summary.updated > 0) items.push(`~${summary.updated} updated`);
  if (summary.renamed > 0) items.push(`${summary.renamed} renamed`);
  if (summary.reverted > 0) items.push(`${summary.reverted} reverted`);
  if (summary.removed > 0) items.push(`-${summary.removed} removed`);
  if (summary.deleted > 0) items.push(`-${summary.deleted} deleted`);
  if (summary.blocked > 0) items.push(`${summary.blocked} kept (in use)`);
  if (summary.owned > 0) items.push(`${summary.owned} owned`);
  if (summary.modifiers > 0) items.push(`${summary.modifiers} modifiers`);
  if (summary.requirements > 0) items.push(`${summary.requirements} requirements`);
  if (summary.hasSettings) items.push("Settings");
  return items.length > 0 ? items : ["No entity changes"];
}

/**
 * Imports a portable `.arkyvree.json` ruleset pack into a new draft ruleset — or updates an existing ruleset in place
 * (either when opened from a ruleset's menu via `targetRuleset`, or automatically when a pack's `packId` matches an
 * editable ruleset).
 */
export function ImportPackDialog({ open, onClose, onExited, targetRuleset }: ImportPackDialogProps) {
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const navigate = useNavigate();
  const form = useFormWith<ImportPackFormData>(EMPTY_FORM);
  const pickedFile = form.watch("file");

  const [importPreview, setImportPreview] = useState<PackPreview | null>(null);
  const [updatePreview, setUpdatePreview] = useState<PackUpdatePreview | null>(null);
  const [mode, setMode] = useState<PackMode>(targetRuleset ? "update" : "new");
  const [selectedTargetId, setSelectedTargetId] = useState<string>(targetRuleset?.id ?? "");
  const latestPick = useRef<File | null>(null);

  const updatePreviewMutation = useMutation({
    mutationFn: async ({ candidate, rulesetId }: { candidate: PackPayload; file: File; rulesetId: string }) =>
      parseResponse(
        rpc.api.rulesets[":id"].pack.preview.$post({ json: { pack: candidate }, param: { id: rulesetId } }),
      ),
    onSuccess: (result, { candidate, file }) => {
      if (latestPick.current !== file) return;
      form.setValue(
        "file",
        { name: file.name, pack: candidate, raw: file },
        { shouldDirty: true, shouldValidate: true },
      );
      setUpdatePreview(result);
    },
    onError: (error, { file }) => {
      if (latestPick.current !== file) return;
      setUpdatePreview(null);
      form.setValue(
        "file",
        { error: errorMessage(error, "Could not preview pack update"), name: file.name },
        { shouldDirty: true, shouldValidate: true },
      );
    },
  });

  const previewMutation = useMutation({
    mutationFn: async ({ candidate }: { candidate: PackPayload; file: File }) =>
      parseResponse(rpc.api.rulesets.packs.preview.$post({ json: { pack: candidate } })),
    onSuccess: (result, { candidate, file }) => {
      if (latestPick.current !== file) return;
      setImportPreview(result);
      form.reset({
        description: candidate.description,
        file: { name: file.name, pack: candidate, raw: file },
        name: candidate.name,
        private: true,
      });
      if (result.matchingRulesets.length > 0) {
        const firstId = result.matchingRulesets[0].id;
        setMode("update");
        setSelectedTargetId(firstId);
        updatePreviewMutation.mutate({ candidate, file, rulesetId: firstId });
      } else {
        setMode("new");
        setSelectedTargetId("");
        setUpdatePreview(null);
      }
    },
    onError: (error, { file }) => {
      if (latestPick.current !== file) return;
      setImportPreview(null);
      setUpdatePreview(null);
      form.setValue(
        "file",
        { error: errorMessage(error, "This file is not a valid ruleset pack"), name: file.name },
        { shouldDirty: true, shouldValidate: true },
      );
    },
  });

  const importMutation = useMutation({
    mutationFn: async (data: ImportPackFormData) => {
      const pack = data.file?.pack;
      if (!pack) throw new Error("Choose a valid ruleset pack first");
      return parseResponse(
        rpc.api.rulesets.packs.import.$post({
          json: {
            baseRulesetId: importPreview?.baseRuleset.id,
            description: data.description,
            name: data.name,
            pack,
            private: data.private,
          },
        }),
      );
    },
    onSuccess: (imported) => {
      snackbar.success("Ruleset pack imported");
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.rulesets.lists });
      onClose();
      navigate(`/rulesets/${imported.ruleset.id}`);
    },
    onError: (error) => {
      snackbar.error(error, "Failed to import ruleset pack");
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (pack: PackPayload) => {
      if (!selectedTargetId) throw new Error("Choose a valid ruleset pack first");
      return parseResponse(rpc.api.rulesets[":id"].pack.$put({ json: { pack }, param: { id: selectedTargetId } }));
    },
    onSuccess: (updated) => {
      snackbar.success("Ruleset updated from pack");
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.rulesets.lists });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.rulesets.detail(updated.ruleset.id) });
      onClose();
      if (!targetRuleset) navigate(`/rulesets/${updated.ruleset.id}`);
    },
    onError: (error) => {
      snackbar.error(error, "Failed to update ruleset from pack");
    },
  });

  const handleReset = () => {
    setImportPreview(null);
    setUpdatePreview(null);
  };

  const handleParsed = (candidate: PackPayload, file: File) => {
    latestPick.current = file;
    if (targetRuleset) {
      setMode("update");
      setSelectedTargetId(targetRuleset.id);
      updatePreviewMutation.mutate({ candidate, file, rulesetId: targetRuleset.id });
    } else {
      previewMutation.mutate({ candidate, file });
    }
  };

  const handleModeChange = (nextMode: PackMode) => {
    setMode(nextMode);
    if (nextMode === "update" && pickedFile?.pack && pickedFile.raw && selectedTargetId && !updatePreview)
      updatePreviewMutation.mutate({ candidate: pickedFile.pack, file: pickedFile.raw, rulesetId: selectedTargetId });
  };

  const handleTargetChange = (nextId: string) => {
    setSelectedTargetId(nextId);
    setUpdatePreview(null);
    if (pickedFile?.pack && pickedFile.raw)
      updatePreviewMutation.mutate({ candidate: pickedFile.pack, file: pickedFile.raw, rulesetId: nextId });
  };

  const handleSubmit = (data: ImportPackFormData) => {
    const pack = data.file?.pack;
    if (!pack) return;
    if (mode === "update") {
      if (!updatePreview) return;
      updateMutation.mutate(pack);
      return;
    }
    if (!importPreview) return;
    importMutation.mutate(data);
  };

  const isUpdateMode = Boolean(targetRuleset) || mode === "update";
  const isValidating = previewMutation.isPending || updatePreviewMutation.isPending;
  const activeWarnings = isUpdateMode ? (updatePreview?.warnings ?? []) : (importPreview?.warnings ?? []);
  const activeExtensions = isUpdateMode ? updatePreview?.extensions : importPreview?.extensions;
  const canSubmit =
    Boolean(pickedFile?.pack) && !isValidating && (isUpdateMode ? Boolean(updatePreview) : Boolean(importPreview));

  return (
    <CreateDialog
      open={open}
      onClose={onClose}
      onExited={onExited}
      title={
        targetRuleset ? `Update ${targetRuleset.name}` : isUpdateMode ? "Update Ruleset Pack" : "Import Ruleset Pack"
      }
      submitLabel={isUpdateMode ? "Apply Update" : "Import"}
      submitIcon={isUpdateMode ? <RefreshIcon /> : <ImportIcon />}
      pending={importMutation.isPending || updateMutation.isPending}
      submitDisabled={!canSubmit}
      form={form}
      onSubmit={handleSubmit}
    >
      <DialogContentText>
        {targetRuleset
          ? `Upload a newer ${RULESET_PACK_EXTENSION} pack to update this ruleset in place. Existing character links are preserved, and entities in use by characters are never deleted.`
          : `Upload a portable ruleset pack (${RULESET_PACK_EXTENSION}) to import a new draft ruleset or update a matching ruleset in place.`}
      </DialogContentText>

      <PackFileField control={form.control} onParsed={handleParsed} onReset={handleReset} validating={isValidating} />

      {!targetRuleset && importPreview && importPreview.matchingRulesets.length > 0 && (
        <Stack spacing={1.5}>
          <Alert severity="info">
            Matched existing ruleset{importPreview.matchingRulesets.length > 1 ? "s" : ""} for this pack — update in
            place to keep existing characters linked, or import as a separate draft.
          </Alert>
          <OptionToggle label="Import Mode" options={MODE_OPTIONS} value={mode} onChange={handleModeChange} />
          {mode === "update" && importPreview.matchingRulesets.length > 1 && (
            <FormControl fullWidth size="small">
              <InputLabel id="pack-target-ruleset-label">Ruleset to Update</InputLabel>
              <Select
                labelId="pack-target-ruleset-label"
                label="Ruleset to Update"
                value={selectedTargetId}
                onChange={(event) => handleTargetChange(event.target.value)}
              >
                {importPreview.matchingRulesets.map((match) => (
                  <MenuItem key={match.id} value={match.id}>
                    {match.name} ({match.status})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        </Stack>
      )}

      {(isUpdateMode ? updatePreview : importPreview) && (
        <Stack spacing={1.5}>
          {!isUpdateMode && importPreview && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Base ruleset: {importPreview.baseRuleset.name} ({importPreview.baseRuleset.baseRules})
            </Typography>
          )}
          {isUpdateMode && updatePreview && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Updating: {updatePreview.ruleset.name} ({updatePreview.ruleset.status})
            </Typography>
          )}
          {activeExtensions && activeExtensions.matched.length > 0 && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Extensions: {activeExtensions.matched.map((ext) => ext.name).join(", ")}
            </Typography>
          )}
          <Stack direction="row" sx={SUMMARY_CHIPS_SX}>
            {(isUpdateMode && updatePreview
              ? updateSummaryItemsOf(updatePreview.summary)
              : importPreview
                ? importSummaryItemsOf(importPreview.summary)
                : []
            ).map((item) => (
              <ValueChip key={item} label={item} />
            ))}
          </Stack>
          {activeWarnings.length > 0 && (
            <Alert severity="warning">
              <Stack spacing={0.5}>
                {activeWarnings.slice(0, 5).map((warning, index) => (
                  <Typography key={`${index}-${warning}`} variant="body2">
                    {warning}
                  </Typography>
                ))}
                {activeWarnings.length > 5 && (
                  <Typography variant="body2">+{activeWarnings.length - 5} more warnings</Typography>
                )}
              </Stack>
            </Alert>
          )}
        </Stack>
      )}

      {!isUpdateMode && importPreview && (
        <>
          <NameField control={form.control} name="name" label="Ruleset Name" max={MAX_RULESET_NAME_LENGTH} />
          <DescriptionField control={form.control} name="description" />
          <Controller
            name="private"
            control={form.control}
            render={({ field }) => (
              <OptionToggle
                label="Visibility"
                options={PRIVACY_OPTIONS}
                value={field.value}
                onChange={field.onChange}
              />
            )}
          />
        </>
      )}
    </CreateDialog>
  );
}
