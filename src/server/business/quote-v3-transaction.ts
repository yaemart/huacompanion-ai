import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { createLocalReq, type Payload, type PayloadRequest } from "payload";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import { quoteV3StorageSession, quoteV3StorageToken } from "../../cms/business/quote-v3-trusted";
import { executeSQL, transactionSession } from "../db-types";
import { quoteSnapshotReleased } from "./quote-v3-release";
import { requireQuoteV3CommitEvidence, verifyQuoteV3CommitEvidence } from "./quote-v3-receipts";

const scope = new AsyncLocalStorage<{ kind: "quote" | "legacy"; active: boolean }>();
function owner(kind: "quote" | "legacy") {
  const frame = { kind, active: true };
  return {
    run: <T>(fn: () => Promise<T>) => scope.run(frame, fn),
    close: () => {
      frame.active = false;
    },
  };
}
export const quoteV3Scope = {
  owner,
  async run<T>(kind: "quote" | "legacy", fn: () => Promise<T>): Promise<T> {
    const context = owner(kind);
    try {
      return await context.run(fn);
    } finally {
      context.close();
    }
  },
};
const unavailable = (): never => {
  throw new CrmError("报价需要独立完整事务", 503);
};
export function quoteV3Boundary(legacy = false) {
  const frame = scope.getStore();
  if (frame?.active && (!legacy || frame.kind === "quote")) unavailable();
}
type State = {
  p: Payload;
  id: string;
  db: ReturnType<typeof transactionSession>["db"];
  readOnly: boolean;
  afterCommit: object[];
};
const owners = new WeakMap<PayloadRequest, State>();
export class QuoteV3CommitUnknown extends CrmError {
  readonly outcome = "unknown";
  constructor() {
    super("结果尚未确认，请保留原请求和原键核实", 503);
  }
}
export async function quoteV3Session(p: Payload, req: PayloadRequest, write = false) {
  const state = owners.get(req);
  if (
    !state ||
    state.p !== p ||
    (await req.transactionID) !== state.id ||
    transactionSession(p, state.id)?.db !== state.db ||
    (write && state.readOnly)
  )
    return unavailable();
  await quoteV3StorageSession(p, req);
  const r = (
    await executeSQL(
      p,
      state.id,
      sql`
    SELECT current_setting('transaction_read_only') ro,current_setting('transaction_isolation') isolation,
      count(DISTINCT objid)::int n FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
      AND granted AND classid=0 AND objsubid=1 AND objid IN (726271,726281,726283,726272)
      AND mode=${state.readOnly ? "ShareLock" : "ExclusiveLock"}`,
    )
  ).rows[0];
  if (r.n !== 4 || r.isolation !== "read committed" || r.ro !== (state.readOnly ? "on" : "off"))
    unavailable();
  return Object.freeze({ readOnly: state.readOnly });
}
export async function registerQuoteV3CommitVerification(
  p: Payload,
  req: PayloadRequest,
  evidence: object,
) {
  await quoteV3Session(p, req, true);
  owners.get(req)!.afterCommit.push(requireQuoteV3CommitEvidence(p, req, evidence));
}
export async function quoteV3Transaction<T>(
  p: Payload,
  fn: (req: PayloadRequest) => Promise<T>,
  options: { readOnly?: boolean } = {},
): Promise<T> {
  quoteV3Boundary();
  if (!(await quoteSnapshotReleased(p))) unavailable();
  const adapter = p.db as unknown as PostgresAdapter,
    id = randomUUID(),
    readOnly = options.readOnly === true;
  let value!: T,
    ready = false,
    uncertain = false;
  let afterCommit: object[] = [];
  await adapter.initializing;
  try {
    await quoteV3Scope.run("quote", () =>
      adapter.drizzle.transaction(
        async (db) => {
          const sessionDB = db as unknown as State["db"];
          let live = true;
          const req = await createLocalReq(
            {
              req: { transactionID: id },
              context: { quoteV3StorageToken, quoteV3StorageTransactionID: id },
            },
            p,
          );
          adapter.sessions[id] = {
            db: sessionDB,
            resolve: async () => {
              live = false;
              return unavailable();
            },
            reject: async () => {
              live = false;
              return unavailable();
            },
          };
          Object.defineProperty(req, "transactionID", {
            configurable: false,
            get: () => {
              if (!live || transactionSession(p, id)?.db !== sessionDB) return unavailable();
              return id;
            },
            set: (value: unknown) => {
              if (value !== id) unavailable();
            },
          });
          const state: State = { p, id, db: sessionDB, readOnly, afterCommit: [] };
          owners.set(req, state);
          try {
            for (const lock of [726271, 726281, 726283, 726272])
              await db.execute(`SELECT pg_advisory_xact_lock${readOnly ? "_shared" : ""}(${lock})`);
            await quoteV3Session(p, req);
            value = await fn(req);
            await quoteV3Session(p, req, !readOnly);
            await db.execute("SET CONSTRAINTS ALL IMMEDIATE");
            afterCommit = [...state.afterCommit];
            ready = true;
          } finally {
            live = false;
            owners.delete(req);
            delete adapter.sessions[id];
          }
        },
        { isolationLevel: "read committed", accessMode: readOnly ? "read only" : "read write" },
      ),
    );
  } catch (error) {
    if (!ready) throw error;
    uncertain = true;
  }
  if (afterCommit.length) {
    try {
      for (const evidence of afterCommit) await verifyQuoteV3CommitEvidence(p, evidence);
    } catch {
      throw new QuoteV3CommitUnknown();
    }
  } else if (uncertain) throw new QuoteV3CommitUnknown();
  return value;
}
