// The fictional bank treats case, an optional separator and surrounding ASCII spaces
// as insignificant. Preserve leading zeroes. Never guess the rules of another channel.
export const referenceVersion = 1;
export function normalizeReference(channel: string, raw: string): string {
  if (
    channel !== "fixture-bank" ||
    typeof raw !== "string" ||
    raw.length > 256 ||
    !/^ *[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)? *$/.test(raw)
  )
    throw new Error("Unrecognized payment reference");
  const result = raw.trim().replace("-", "").toUpperCase();
  if (result.length < 6 || result.length > 64) throw new Error("Invalid payment reference");
  return result;
}
