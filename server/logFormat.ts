/** Formats a single log argument safely: preserves Error stacks/messages and never throws on circular objects or BigInt. */
function formatArg(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    const base = value.stack || `${value.name}: ${value.message}`;
    return value.cause === undefined ? base : `${base} [cause: ${formatArg(value.cause)}]`;
  }
  if (typeof value === "bigint") return `${value}n`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Joins formatted log arguments into a single line. */
export function formatLogArgs(args: unknown[]): string {
  return args.map(formatArg).join(" ");
}
