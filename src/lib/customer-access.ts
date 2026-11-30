export type AccessTarget = { kind: "inquiry" | "service-case"; id: number };
export type AccessCapability = "view" | "confirm-quote";
export type PageQuery = { page: number; limit: number };
export type AccessPage<T> = PageQuery & {
  docs: T[];
  totalDocs: number;
  hasMore: boolean;
  asOf: string;
};
export type GrantOrigin =
  { kind: "independent" } | { kind: "crm-link"; linkID: number; linkRevision: number };
export type GrantExpected = { view: number; confirm: number };
export type GrantBase = {
  operationKey: string;
  expectedActorID: number;
  customerID: number;
  target: AccessTarget;
  expected: GrantExpected;
  reason: string;
};
export type GrantCommand = GrantBase &
  (
    | { action: "grant"; capability: AccessCapability; evidence: string; origin: GrantOrigin }
    | { action: "revoke-capability"; capability: AccessCapability }
    | { action: "revoke-source"; capability: AccessCapability; sourceID: number }
  );
export type GrantReceipt = {
  customerID: number;
  target: AccessTarget;
  revisions: GrantExpected;
  changedCount: number;
  replayed: boolean;
};
export type AccessTrack = "legacy" | "v1";
export class CustomerAccessError extends Error {
  readonly status = 400;
}
const invalid = (): never => {
  throw new CustomerAccessError("授权请求格式无效");
};
function object(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    return invalid();
  return value as Record<string, unknown>;
}
function fields(value: Record<string, unknown>, keys: string[]) {
  if (
    Reflect.ownKeys(value).some((key) => typeof key !== "string" || !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
}
function integer(value: unknown, min = 1): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) return invalid();
  return value;
}
export function validAccessEvidence(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const length = [...value.trim()].length;
  return length >= 10 && length <= 2000;
}
export function parseAccessEvidence(value: unknown): string {
  if (!validAccessEvidence(value)) return invalid();
  return value.trim();
}
export function parseGrantCommand(raw: unknown): GrantCommand {
  const d = object(raw);
  const common = [
    "action",
    "operationKey",
    "expectedActorID",
    "customerID",
    "target",
    "expected",
    "reason",
    "capability",
  ];
  const action = d.action;
  if (
    typeof action !== "string" ||
    !["grant", "revoke-capability", "revoke-source"].includes(action)
  )
    return invalid();
  fields(d, [
    ...common,
    ...(action === "grant"
      ? ["evidence", "origin"]
      : action === "revoke-source"
        ? ["sourceID"]
        : []),
  ]);
  const target = object(d.target),
    expected = object(d.expected);
  fields(target, ["kind", "id"]);
  fields(expected, ["view", "confirm"]);
  if (target.kind !== "inquiry" && target.kind !== "service-case") return invalid();
  if (d.capability !== "view" && d.capability !== "confirm-quote") return invalid();
  if (target.kind === "inquiry" && (d.capability !== "view" || expected.confirm !== 0))
    return invalid();
  if (
    typeof d.operationKey !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      d.operationKey,
    )
  )
    return invalid();
  const base: GrantBase & { capability: AccessCapability } = {
    operationKey: d.operationKey.toLowerCase(),
    expectedActorID: integer(d.expectedActorID),
    customerID: integer(d.customerID),
    target: { kind: target.kind, id: integer(target.id) },
    expected: { view: integer(expected.view, 0), confirm: integer(expected.confirm, 0) },
    reason: parseAccessEvidence(d.reason),
    capability: d.capability,
  };
  if (action === "grant") {
    const origin = object(d.origin);
    if (origin.kind === "independent") {
      fields(origin, ["kind"]);
      return {
        ...base,
        action,
        evidence: parseAccessEvidence(d.evidence),
        origin: { kind: "independent" },
      };
    }
    fields(origin, ["kind", "linkID", "linkRevision"]);
    if (origin.kind !== "crm-link") return invalid();
    return {
      ...base,
      action,
      evidence: parseAccessEvidence(d.evidence),
      origin: {
        kind: "crm-link",
        linkID: integer(origin.linkID),
        linkRevision: integer(origin.linkRevision),
      },
    };
  }
  if (action === "revoke-source") return { ...base, action, sourceID: integer(d.sourceID) };
  return { ...base, action: "revoke-capability" };
}
export function parseAccessPage(params: URLSearchParams): PageQuery {
  for (const key of params.keys())
    if (!["page", "limit"].includes(key) || params.getAll(key).length !== 1) invalid();
  const number = (key: string, fallback: number) => {
    const raw = params.get(key);
    if (raw === null) return fallback;
    if (!/^[1-9][0-9]*$/.test(raw)) return invalid();
    return integer(Number(raw));
  };
  const page = number("page", 1),
    limit = number("limit", 25);
  if (limit > 100) return invalid();
  return { page, limit };
}
export function canonicalAccessBody(input: unknown): string {
  const ancestors = new Set<object>();
  const normalize = (value: unknown, depth: number): unknown => {
    if (depth > 32) return invalid();
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (!value || typeof value !== "object" || ancestors.has(value)) return invalid();
    ancestors.add(value);
    try {
      if (Array.isArray(value)) return Array.from(value, (entry) => normalize(entry, depth + 1));
      const data = object(value);
      if (Object.getOwnPropertySymbols(data).length) return invalid();
      return Object.fromEntries(
        Object.keys(data)
          .sort()
          .map((key) => [key, normalize(data[key], depth + 1)]),
      );
    } finally {
      ancestors.delete(value);
    }
  };
  return JSON.stringify(normalize(input, 0));
}

export type StaffAccessActor = { id: number; headers: Headers };
