import { createLocalReq } from "payload";
import type { Payload, PayloadRequest, Where } from "payload";
import { isAdmin, isManager, isOperator, relationID, type Staff } from "../../cms/access";
import { CrmError } from "../../lib/crm";
export type CrmActor = NonNullable<Staff>;
type NativeSession = {
  auth: Payload["auth"];
  config: Payload["config"];
  headers: Headers;
  id: number;
  sid: string;
};
const sessions = new WeakMap<object, NativeSession>();
const expired = () => new CrmError("员工登录已失效，请重新登录", 401);

// Payload matches the SID to a stored row. The database session can expire before its JWT.
function liveSID(user: { sessions?: { id: string; expiresAt: string }[] | null }): string {
  const sid = Reflect.get(user, "_sid");
  if (
    typeof sid !== "string" ||
    !sid ||
    !user.sessions?.some((s) => s.id === sid && Date.parse(s.expiresAt) > Date.now())
  )
    throw expired();
  return sid;
}

// The exact object, not its serialized fields, carries the original native session.
export async function authenticateNativeStaff(p: Payload, headers: Headers): Promise<CrmActor> {
  const copy = new Headers(headers);
  const { auth, config } = p;
  const { user } = await auth({ headers: copy });
  if (!user || user.collection !== "staff") throw new CrmError("请先登录员工账号", 401);
  const sid = liveSID(user);
  sessions.set(user, { auth, config, headers: copy, id: user.id, sid });
  return user;
}

export async function recheckNativeStaff(p: Payload, user: CrmActor, req: Partial<PayloadRequest>) {
  const original = sessions.get(user);
  if (
    !original ||
    // Payload binds auth per instance. Reader/transaction wrappers can share that same login.
    original.auth !== p.auth ||
    original.config !== p.config ||
    user.collection !== "staff" ||
    original.id !== user.id ||
    Reflect.get(user, "_sid") !== original.sid
  )
    throw expired();
  const fresh = await original.auth({
    headers: new Headers(original.headers),
    req: await createLocalReq({ req }, p),
  });
  const actor = fresh.user;
  if (
    !actor ||
    actor.collection !== "staff" ||
    actor.id !== original.id ||
    liveSID(actor) !== original.sid
  )
    throw expired();
  return actor;
}

export async function authenticateCrm(p: Payload, headers: Headers): Promise<CrmActor> {
  const user = await authenticateNativeStaff(p, headers);
  if (!isOperator(user)) throw new CrmError("需要现职业务权限", 403);
  return user;
}
export const unavailable = () => new CrmError("客户或资料不可用", 404);
export async function currentActor(p: Payload, user: CrmActor, req: Partial<PayloadRequest>) {
  if (sessions.has(user) && !isOperator(await recheckNativeStaff(p, user, req)))
    throw new CrmError("需要现职业务权限", 403);
  if (user.collection !== "staff") throw new CrmError("需要员工身份", 403);
  const actor = (
    await p.find({
      collection: "staff",
      where: { id: { equals: user.id } },
      limit: 1,
      depth: 0,
      req,
    })
  ).docs[0];
  if (!isOperator(actor)) throw new CrmError("需要现职业务权限", 403);
  return actor;
}
/** Native-only entry for callers requiring a live session; legacy contracts stay unchanged. */
export async function currentNativeActor(p: Payload, user: CrmActor, req: Partial<PayloadRequest>) {
  if (!sessions.has(user)) throw new CrmError("员工登录已失效，请重新登录", 401);
  return currentActor(p, user, req);
}
export function clientScope(actor: CrmActor): Where {
  if (isAdmin(actor)) return {};
  const team = relationID(actor.team);
  if (!team) throw unavailable();
  return isManager(actor)
    ? { team: { equals: team } }
    : {
        and: [{ team: { equals: team } }, { owner: { equals: actor.id } }],
      };
}
export async function requireClient(
  p: Payload,
  actor: CrmActor,
  id: number,
  req: Partial<PayloadRequest>,
) {
  const doc = (
    await p.find({
      collection: "crm-clients",
      where: {
        and: [clientScope(actor), { id: { equals: id } }],
      },
      limit: 1,
      depth: 0,
      req,
    })
  ).docs[0];
  if (!doc) throw unavailable();
  return doc;
}
