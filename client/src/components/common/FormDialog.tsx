import type { DialogProps } from "@mui/material";
import { type ReactNode } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { useDirtyForm } from "@/client/src/hooks/index.ts";

import { Modal } from "./Modal.tsx";
import { valuesEqual } from "./valuesEqual.ts";

interface FormDialogProps<TFormValues extends FieldValues = FieldValues> extends Omit<
  DialogProps,
  "onClose" | "children"
> {
  children: ReactNode;
  /**
   * The React Hook Form instance bound to the dialog. While the form is
   * dirty, backdrop click and Escape are ignored so users don't lose work.
   * Explicit Cancel / submit / close buttons should still call `onClose`.
   */
  form: UseFormReturn<TFormValues>;
  onClose: () => void;
  /** Its request is in flight: no close of any kind until it's answered. */
  pending?: boolean;
}

/**
 * Generic primitive for form-bearing dialogs that don't fit the
 * `CreateDialog`/`EditDialog` shape (an action of its own: a contributor's invite, an email change's code, an
 * account's deletion, an item's variants).
 * Adds dirty-state close-block to `Modal` so users don't lose work via backdrop click / Escape.
 *
 * For standard create/edit flows, use `CreateDialog`/`EditDialog` from
 * `StandardDialogs.tsx` instead.
 */
export function FormDialog<TFormValues extends FieldValues = FieldValues>({
  form,
  onClose,
  pending,
  children,
  ...rest
}: FormDialogProps<TFormValues>) {
  // Compute dirtiness by comparing current values to defaults rather
  // than relying on `formState.isDirty`. RHF only flips that flag when
  // callers pass `{ shouldDirty: true }` to setValue, which is easy to
  // forget for custom inputs that write through setValue. Comparing
  // values vs defaults captures every change automatically.
  //
  // For dialogs that prefill on open, use `form.reset(values)` (not
  // setValue) so the new values become the new defaults and the dirty
  // check stays accurate.
  const values = form.watch();
  const defaults = form.formState.defaultValues;
  const isDirty = !valuesEqual(values, defaults);

  // Register with the global dirty-forms tracker so the native
  // beforeunload prompt warns before a reload (the deploy-update
  // Refresh banner's too) discards unsaved work. Only counts while the dialog is actually
  // open — many parents leave the form mounted and don't call reset()
  // on Cancel, so a dirty-but-hidden form must not gate page reload.
  useDirtyForm(rest.open && isDirty, { modal: true });

  return (
    <Modal
      {...rest}
      onClose={(_, reason) => {
        if (pending) return;
        if ((reason === "backdropClick" || reason === "escapeKeyDown") && isDirty) return;
        onClose();
      }}
    >
      {children}
    </Modal>
  );
}
