// Shared field readers. Keep server-side fingerprinting outside the client bundle.
type Reader<T> = (value: unknown) => T;
type Shape<S extends Record<string, Reader<unknown>>> = { [K in keyof S]: ReturnType<S[K]> };
function invalid(): never {
  throw Error("Invalid quote-v3 frozen contract");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  if (![null, Object.prototype].includes(Object.getPrototypeOf(value))) return invalid();
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor))
      return invalid();
  }
  return value as Record<string, unknown>;
}
function shape<S extends Record<string, Reader<unknown>>>(
  schema: S,
  envelope = false,
): Reader<Shape<S>> {
  return (value) => {
    const row = record(value);
    if (!envelope && Object.keys(row).some((key) => !Object.hasOwn(schema, key))) return invalid();
    return Object.fromEntries(
      Object.entries(schema).map(([key, read]) => {
        if (!Object.hasOwn(row, key)) return invalid();
        return [key, read(row[key])];
      }),
    ) as Shape<S>;
  };
}
const text =
  (max = 4000): Reader<string> =>
  (value) => {
    if (
      typeof value !== "string" ||
      value.length > max ||
      !value.isWellFormed() ||
      value.includes("\u0000") ||
      !/[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]/u.test(value)
    )
      return invalid();
    return value.trim();
  };
const integer =
  (max = Number.MAX_SAFE_INTEGER, min = 1): Reader<number> =>
  (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
      ? value
      : invalid();
const choice =
  <T extends string>(values: readonly T[]): Reader<T> =>
  (value) =>
    values.find((candidate) => candidate === value) ?? invalid();
const literal =
  <T extends string | number>(expected: T): Reader<T> =>
  (value) =>
    value === expected ? expected : invalid();
const nullable =
  <T>(read: Reader<T>): Reader<T | null> =>
  (value) =>
    value === null ? null : read(value);
const digest: Reader<string> = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : invalid();
const uuid: Reader<string> = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : invalid();
export {
  type Reader,
  invalid,
  record,
  shape,
  text,
  integer,
  choice,
  literal,
  nullable,
  digest,
  uuid,
};
