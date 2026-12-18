import { Autocomplete, Stack, TextField, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import { useDebouncedValue } from "@/client/src/hooks/index.ts";
import { emptyOptionsText } from "@/client/src/lib/errorMessage.ts";
import { EMAIL_RULES, OPTIONAL_EMAIL_RULES } from "@/client/src/lib/validation.ts";

import { type InvitedRecord, inviteeSuggestionsQuery } from "./inviteeQueries.ts";

interface InviteeEmailFieldProps<T extends FieldValues> {
  autoFocus?: boolean;
  control: Control<T>;
  disabled?: boolean;
  /** The record the invite is to: those in it already aren't suggested. */
  inviting: InvitedRecord;
  name: FieldPath<T>;
  /** It may be left empty (an invite's, sent only when given): checked only once it's written. */
  optional?: boolean;
  placeholder?: string;
}

/**
 * An invite's address, as `EmailField` asks it: typed, or picked among the people the user shares a campaign, a
 * ruleset or a character with (`inviteeSuggestionsQuery`), each by their username over their address, or their address
 * alone, which a pick writes.
 */
export function InviteeEmailField<T extends FieldValues>({
  control,
  inviting,
  name,
  optional = false,
  ...props
}: InviteeEmailFieldProps<T>) {
  const {
    field: { ref, value, onChange, onBlur },
    fieldState,
  } = useController({ control, name, rules: optional ? OPTIONAL_EMAIL_RULES : EMAIL_RULES });
  const typed: string = value ?? "";
  const suggestions = useQuery(inviteeSuggestionsQuery(inviting, useDebouncedValue(typed)));

  return (
    <Autocomplete
      freeSolo
      disabled={props.disabled}
      options={suggestions.data ?? []}
      // The server searched them by what's typed
      filterOptions={(options) => options}
      getOptionLabel={(option) => (typeof option === "string" ? option : option.emailAddress)}
      inputValue={typed}
      onInputChange={(_, next) => onChange(next)}
      onChange={(_, picked) => onChange(typeof picked === "string" ? picked : (picked?.emailAddress ?? ""))}
      loading={suggestions.isLoading}
      noOptionsText={emptyOptionsText("Suggestions", suggestions.error)}
      renderOption={({ key, ...optionProps }, option) => (
        <li key={key} {...optionProps}>
          <Stack>
            <Typography variant="body2">{option.username ?? option.emailAddress}</Typography>
            {option.username && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {option.emailAddress}
              </Typography>
            )}
          </Stack>
        </li>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          inputRef={ref}
          name={name}
          onBlur={onBlur}
          label="Email Address"
          type="email"
          autoFocus={props.autoFocus}
          placeholder={props.placeholder}
          error={!!fieldState.error}
          helperText={fieldState.error?.message}
        />
      )}
    />
  );
}
