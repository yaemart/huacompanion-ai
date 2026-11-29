import { APIError, type CollectionBeforeOperationHook } from "payload";
import { sql } from "@payloadcms/db-postgres";
import type { Staff } from "../../../payload-types";
import { executeSQL, transactionSession } from "../../server/db-types";

/** Fence native whole-user snapshots without replacing the shared adapter. */
export const guardNativeStaffSessions: CollectionBeforeOperationHook = async ({
  operation,
  req,
}) => {
  const payload = req.payload;
  const db = payload.db;
  if (operation === "resetPassword") {
    const id = await req.transactionID;
    if (!id) throw new APIError("员工会话更改需要事务", 503);
    await transactionSession(payload, id).db.execute("SELECT pg_advisory_xact_lock(726272)");
    return;
  }
  if (operation !== "login" && operation !== "refresh") return;
  let credentials: { hash: unknown; salt: unknown } | undefined;
  let appended: string | undefined;
  const detachedSessionSnapshots = new Map<string, Set<string>>();
  const guarded = new Proxy(db, {
    get(target, key) {
      if (key === "findOne")
        return async (args: Parameters<typeof db.findOne>[0]) => {
          const doc = await db.findOne<Staff>(args);
          if (args.collection === "staff" && !args.req && args.select?.sessions && doc) {
            detachedSessionSnapshots.set(
              String(doc.id),
              new Set((doc.sessions ?? []).map((session) => session.id)),
            );
          }
          if (
            operation === "login" &&
            args.collection === "staff" &&
            args.req === req &&
            !credentials
          )
            credentials = { hash: doc?.hash, salt: doc?.salt };
          return doc;
        };
      if (key === "updateOne")
        return async (args: Parameters<typeof db.updateOne>[0]) => {
          if (args.collection !== "staff" || !Array.isArray(args.data.sessions))
            return db.updateOne(args);
          // Native login catches an error, revokes its new SID, then rolls back.
          if (appended && !args.data.sessions.some((s: { id: string }) => s.id === appended))
            return;
          const detached = args.req !== req;
          const id = detached ? await db.beginTransaction() : await req.transactionID;
          if (!id) throw new APIError("员工会话更改需要事务", 503);
          const writeReq = detached ? { transactionID: id } : req;
          try {
            await transactionSession(payload, id).db.execute(
              "SELECT pg_advisory_xact_lock(726272)",
            );
            // Password-only edits do not take the authority advisory lock; fence their row write too.
            await executeSQL(
              payload,
              id,
              sql`SELECT id FROM staff WHERE id=${Number(args.id)} FOR UPDATE`,
            );
            const current = await db.findOne<Staff>({
              collection: "staff",
              req: writeReq,
              where: { id: { equals: args.id } },
            });
            if (!current) throw new APIError("登录已失效", 401);
            const sessions = current.sessions ?? [];
            let next;
            if (detached) {
              // Apply only cleanup removals present in the captured snapshot; newer sessions survive.
              const snapshot = detachedSessionSnapshots.get(String(args.id));
              if (!snapshot) throw new APIError("登录清理快照不可用", 503);
              detachedSessionSnapshots.delete(String(args.id));
              const retained = new Set(args.data.sessions.map((s: { id: string }) => s.id));
              const removed = new Set([...snapshot].filter((sid) => !retained.has(sid)));
              next = sessions.filter((s) => !removed.has(s.id));
            } else if (operation === "login") {
              if (
                current.active === false ||
                !credentials ||
                current.hash !== credentials.hash ||
                current.salt !== credentials.salt
              )
                throw new APIError("登录资料已变化，请重新登录", 401);
              const added = args.data.sessions.at(-1);
              if (!added?.id || sessions.some((s) => s.id === added.id))
                throw new APIError("登录会话不可用", 503);
              appended = added.id;
              next = [...sessions, added];
            } else {
              const sid = (req.user as (Staff & { _sid?: string }) | null)?._sid;
              const existing = sessions.find((s) => s.id === sid);
              const refreshed = args.data.sessions.find((s: { id: string }) => s.id === sid);
              if (
                current.active === false ||
                !existing ||
                new Date(existing.expiresAt).getTime() <= Date.now() ||
                !refreshed
              )
                throw new APIError("登录已失效", 401);
              next = sessions.map((s) =>
                s.id === sid ? { ...s, expiresAt: refreshed.expiresAt } : s,
              );
            }
            const result = await db.updateOne({
              ...args,
              req: writeReq,
              data: {
                sessions: next.filter((s) => new Date(s.expiresAt).getTime() > Date.now()),
                updatedAt: null,
              },
            });
            if (detached) await db.commitTransaction(id);
            return result;
          } catch (error) {
            if (detached) await db.rollbackTransaction(id);
            throw error;
          }
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  req.payload = new Proxy(payload, {
    get(target, key) {
      return key === "db" ? guarded : Reflect.get(target, key);
    },
  });
};
