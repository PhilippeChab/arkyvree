import { Alert, Button, DialogContentText, FormHelperText, Stack, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type InferRequestType, type InferResponseType, parseResponse } from "hono/client";
import { useRef, useState } from "react";
import { Controller } from "react-hook-form";
import { useNavigate } from "react-router-dom";

import {
  CreateDialog,
  DescriptionField,
  NameField,
  OptionToggle,
  ValueChip,
} from "@/client/src/components/common/index.ts";
import { ImportIcon, PrivateIcon, PublicIcon } from "@/client/src/components/icons/index.ts";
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
}

interface ImportPackFormData {
  description: string;
  name: string;
  private: boolean;
}

type PackPayload = InferRequestType<typeof rpc.api.rulesets.packs.import.$post>["json"]["pack"];

type PackPreview = InferResponseType<typeof rpc.api.rulesets.packs.preview.$post, 200>;

const EMPTY_FORM: ImportPackFormData = { description: "", name: "", private: true };

/** Maximum file size accepted for a portable ruleset pack upload (5 MiB). */
const MAX_PACK_BYTES = 5 * 1024 * 1024;

const PRIVACY_OPTIONS = [
  { value: false, label: "Public", icon: PublicIcon },
  { value: true, label: "Private", icon: PrivateIcon },
] as const;

const SUMMARY_CHIPS_SX = { flexWrap: "wrap", gap: 1 } as const;

/** Builds compact summary chips describing what importing the validated pack will create. */
function summaryItemsOf(summary: PackPreview["summary"]): string[] {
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

/**
 * Imports a portable `.arkyvree.json` ruleset pack into a new draft ruleset: picks and validates the file against its
 * base ruleset, previews its delta counts and warnings, and lets the user adjust name, description, and privacy.
 */
export function ImportPackDialog({ open, onClose, onExited }: ImportPackDialogProps) {
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const navigate = useNavigate();
  const form = useFormWith<ImportPackFormData>(EMPTY_FORM);

  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pack, setPack] = useState<PackPayload | null>(null);
  const [preview, setPreview] = useState<PackPreview | null>(null);
  const latestPick = useRef<File | null>(null);

  const previewMutation = useMutation({
    mutationFn: async ({ candidate }: { candidate: PackPayload; file: File }) =>
      parseResponse(rpc.api.rulesets.packs.preview.$post({ json: { pack: candidate } })),
    onSuccess: (result, { candidate, file }) => {
      if (latestPick.current !== file) return;
      setPack(candidate);
      setPreview(result);
      setFileError(null);
      form.reset({ description: candidate.description, name: candidate.name, private: true });
    },
    onError: (error, { file }) => {
      if (latestPick.current !== file) return;
      setPack(null);
      setPreview(null);
      setFileError(errorMessage(error, "This file is not a valid ruleset pack"));
    },
  });

  const importMutation = useMutation({
    mutationFn: async (data: ImportPackFormData) => {
      if (!pack) throw new Error("Choose a valid ruleset pack first");
      return parseResponse(
        rpc.api.rulesets.packs.import.$post({
          json: {
            baseRulesetId: preview?.baseRuleset.id,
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

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    latestPick.current = file;
    setFileName(file.name);
    setFileError(null);
    setPack(null);
    setPreview(null);

    if (file.size > MAX_PACK_BYTES) {
      setFileError("This file is too large to import (5 MB max)");
      return;
    }
    const text = await file.text().catch(() => undefined);
    if (latestPick.current !== file) return;
    if (!text?.trim()) {
      setFileError("This file is empty");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setFileError("This file is not valid JSON");
      return;
    }
    previewMutation.mutate({ candidate: parsed as PackPayload, file });
  };

  const handleSubmit = (data: ImportPackFormData) => {
    if (!pack || !preview) {
      setFileError("Choose a valid ruleset pack file first");
      return;
    }
    importMutation.mutate(data);
  };

  return (
    <CreateDialog
      open={open}
      onClose={onClose}
      onExited={onExited}
      title="Import Ruleset Pack"
      submitLabel="Import"
      pending={importMutation.isPending}
      submitDisabled={!pack || !preview || previewMutation.isPending}
      form={form}
      onSubmit={handleSubmit}
    >
      <DialogContentText>
        Upload a portable ruleset pack ({RULESET_PACK_EXTENSION}) to create a new draft ruleset on its base system.
      </DialogContentText>

      <Stack spacing={1}>
        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          <Button variant="outlined" startIcon={<ImportIcon />} onClick={() => fileInput?.click()}>
            Choose File
          </Button>
          <Typography variant="body2" sx={{ color: fileName ? "text.primary" : "text.secondary", minWidth: 0 }} noWrap>
            {fileName ?? "No file chosen"}
          </Typography>
        </Stack>
        {previewMutation.isPending && <FormHelperText>Validating pack…</FormHelperText>}
        {fileError && <FormHelperText error>{fileError}</FormHelperText>}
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

      {preview && (
        <Stack spacing={1.5}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Base ruleset: {preview.baseRuleset.name} ({preview.baseRuleset.baseRules})
          </Typography>
          <Stack direction="row" sx={SUMMARY_CHIPS_SX}>
            {summaryItemsOf(preview.summary).map((item) => (
              <ValueChip key={item} label={item} />
            ))}
          </Stack>
          {preview.warnings.length > 0 && (
            <Alert severity="warning">
              <Stack spacing={0.5}>
                {preview.warnings.slice(0, 5).map((warning) => (
                  <Typography key={warning} variant="body2">
                    {warning}
                  </Typography>
                ))}
                {preview.warnings.length > 5 && (
                  <Typography variant="body2">+{preview.warnings.length - 5} more warnings</Typography>
                )}
              </Stack>
            </Alert>
          )}
        </Stack>
      )}

      {preview && (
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
