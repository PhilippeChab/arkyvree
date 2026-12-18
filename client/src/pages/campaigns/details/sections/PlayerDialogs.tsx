import { Alert, DialogContentText, Stack, TextField, Typography } from "@mui/material";
import { type ElementType } from "react";
import { type UseFormReturn } from "react-hook-form";

import { ConfirmDialog, CreateDialog, EditDialog, SelectField } from "@/client/src/components/common/index.ts";
import { DeleteIcon, EditIcon, LeaveIcon, PersonAddIcon, SendIcon } from "@/client/src/components/icons/index.ts";
import { InviteeEmailField } from "@/client/src/components/invites/index.ts";
import { formatDate } from "@/client/src/lib/formatDate.ts";
import { requiredRules } from "@/client/src/lib/validation.ts";
import type { CampaignRole } from "@/shared/enums.ts";

import { type PlayerFormData, type PlayerSlot, ROLE_ICONS } from "./players.ts";

interface AddPlayerDialogProps {
  /** The campaign it adds to: its players and invitees aren't suggested. */
  campaignId: string;
  form: UseFormReturn<PlayerFormData>;
  onClose: () => void;
  onSubmit: (data: PlayerFormData) => void;
  open: boolean;
  pending: boolean;
}

interface EditPlayerDialogProps {
  /** The campaign the slot is in: its players and invitees aren't suggested. */
  campaignId: string;
  form: UseFormReturn<PlayerFormData>;
  onClose: () => void;
  onSubmit: (data: PlayerFormData) => void;
  open: boolean;
  pending: boolean;
  /**
   * The slot being edited: its pending invite, from `getPlayerSlot`, and whether it may be invited to, as its row
   * answers (`canInvite`), which its text and its address field follow alike.
   */
  slot: (Pick<PlayerSlot, "pendingInvite"> & { canInvite: boolean }) | null;
}

interface PlayerEmailFieldProps extends PlayerFieldProps {
  /** The campaign it invites to: its players and invitees aren't suggested. */
  campaignId: string;
}

interface PlayerFieldProps {
  form: UseFormReturn<PlayerFormData>;
  pending: boolean;
}

interface RemovePlayerDialogProps {
  /** The player leaves the campaign, rather than its Game Master removing them. */
  isSelfRemoval: boolean;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
  pending: boolean;
  /** The slot being removed, from `getPlayerSlot`. */
  slot: PlayerSlot | null;
}

interface RoleLabelProps {
  icon: ElementType;
  label: string;
}

/** The roles a slot's dialogs offer, in the order they offer them. */
const ROLE_CHOICES = ["Player Character", "Game Master"] as const satisfies readonly CampaignRole[];

function PlayerEmailField({ campaignId, form, pending }: PlayerEmailFieldProps) {
  return (
    <InviteeEmailField
      control={form.control}
      inviting={{ campaignId }}
      name="email"
      optional
      placeholder="Enter an email to send an invite…"
      disabled={pending}
    />
  );
}

function PlayerRoleSelect({ form, pending }: PlayerFieldProps) {
  return (
    <SelectField
      control={form.control}
      name="role"
      label="Role"
      rules={requiredRules("Role is required")}
      disabled={pending}
      options={ROLE_CHOICES.map((role) => ({ value: role, label: <RoleLabel icon={ROLE_ICONS[role]} label={role} /> }))}
    />
  );
}

function RoleLabel({ icon: Icon, label }: RoleLabelProps) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
      <Icon fontSize="small" />
      {label}
    </Stack>
  );
}

export function AddPlayerDialog({ campaignId, open, onClose, form, onSubmit, pending }: AddPlayerDialogProps) {
  const inviting = !!form.watch("email");

  return (
    <CreateDialog
      open={open}
      onClose={onClose}
      title="Add Player"
      form={form}
      onSubmit={onSubmit}
      pending={pending}
      submitLabel={inviting ? "Send Invite" : "Add Player"}
      submitIcon={inviting ? <SendIcon /> : <PersonAddIcon />}
    >
      <DialogContentText>
        You can either create an empty player slot or enter an email address to send an invite.
      </DialogContentText>
      <PlayerEmailField campaignId={campaignId} form={form} pending={pending} />
      <PlayerRoleSelect form={form} pending={pending} />
    </CreateDialog>
  );
}

export function EditPlayerDialog({ campaignId, open, onClose, form, onSubmit, pending, slot }: EditPlayerDialogProps) {
  const pendingInvite = slot?.pendingInvite;
  const inviting = !!form.watch("email");

  return (
    <EditDialog
      open={open}
      onClose={onClose}
      title="Edit Player"
      form={form}
      onSubmit={onSubmit}
      pending={pending}
      submitLabel={pendingInvite ? "Update Role" : inviting ? "Send Invite" : "Update Player"}
      submitIcon={inviting ? <SendIcon /> : <EditIcon />}
    >
      {pendingInvite ? (
        <>
          <Alert severity="warning">
            <Typography variant="body2">
              This player slot has a pending invite sent on {formatDate(pendingInvite.createdAt)}.
            </Typography>
          </Alert>
          <TextField
            label="Invited Email"
            fullWidth
            value={pendingInvite.usersInAccount?.emailAddress ?? pendingInvite.email ?? ""}
            slotProps={{
              input: {
                readOnly: true,
              },
            }}
          />
        </>
      ) : slot?.canInvite ? (
        <>
          <Alert severity="warning">
            <Typography variant="body2">
              This player slot is not linked to any user. Enter an email address to send an invite.
            </Typography>
          </Alert>
          <PlayerEmailField campaignId={campaignId} form={form} pending={pending} />
        </>
      ) : (
        <DialogContentText>This player slot is assigned to an active user.</DialogContentText>
      )}

      <PlayerRoleSelect form={form} pending={pending} />
    </EditDialog>
  );
}

export function RemovePlayerDialog({
  open,
  onClose,
  onConfirm,
  pending,
  isSelfRemoval,
  slot,
}: RemovePlayerDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      pending={pending}
      title={isSelfRemoval ? "Leave Campaign" : "Remove Player"}
      message={
        isSelfRemoval ? (
          "Are you sure you want to leave this campaign? You will lose access unless you're invited again."
        ) : (
          <>
            Are you sure you want to remove <strong>{slot?.name}</strong> from this campaign?
            {slot?.pendingInvite && " This will also revoke its pending invite."} This action cannot be undone.
          </>
        )
      }
      confirmLabel={isSelfRemoval ? "Leave Campaign" : "Remove Player"}
      intent={isSelfRemoval ? "caution" : "destructive"}
      confirmIcon={isSelfRemoval ? <LeaveIcon /> : <DeleteIcon />}
    />
  );
}
