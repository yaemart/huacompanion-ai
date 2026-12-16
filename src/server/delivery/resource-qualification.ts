import { sql } from "@payloadcms/db-postgres";
import {
  capabilityFields,
  normalizeCapability,
  capabilityUsable,
} from "../../lib/provider-capabilities";
import type { QuoteV3FrozenLine } from "../../lib/quote-v3-types";
import type { ResourceContext } from "./resource-transaction";
import type { Subject } from "./capacity";
import { resourceFail as fail, id } from "./resource-contract";

export async function qualify(
  ctx: ResourceContext,
  subject: Subject,
  line: QuoteV3FrozenLine,
  now: string,
) {
  const { p, req, query } = ctx;
  const entity = async (kind: "staff" | "provider", value: number) => {
    const from =
      kind === "staff"
        ? sql`SELECT id,name,active FROM staff`
        : sql`SELECT id,organisation AS name,status FROM providers`;
    const row = (
      await query(
        sql`${from} WHERE id=${value} AND team_id=${subject.team} ${ctx.readOnly ? sql`` : sql`FOR SHARE`}`,
      )
    ).rows[0];
    if (!row) return fail();
    return {
      id: id(row.id),
      team: subject.team,
      kind,
      name: row.name,
      active: row.active === true,
      status: row.status,
    };
  };
  const load = async (value: number) => {
    const row = await p.db.findOne({
      collection: "provider-capabilities",
      where: { id: { equals: value } },
      req,
    });
    if (!row) return fail();
    const d = normalizeCapability(
      Object.fromEntries(capabilityFields.map((k) => [k, Reflect.get(row, k)])),
    );
    if (d.team !== subject.team || !d.checkedBy || !(await entity("staff", d.checkedBy)).active)
      return fail();
    return {
      id: value,
      definition: d,
      subject: await entity(d.subjectType, (d.staff ?? d.provider)!),
      owner: await entity("staff", d.owner),
      revision: id(Reflect.get(row, "revision")),
    };
  };
  const current = await load(subject.capabilityID);
  if (
    !current.definition.backup ||
    current.subject.kind !== subject.kind ||
    current.subject.id !== subject.id ||
    current.subject.name !== line.responsibilitySnapshot.execution.name
  )
    return fail();
  const backup = await load(current.definition.backup);
  // During the booked interval the original window has already begun. Check both the
  // full window and the current review time, without treating elapsed time as a new booking.
  const window = line.serviceWindow;
  if (
    now >= window.endsAt ||
    current.definition.validFrom! > window.startsAt ||
    backup.definition.validFrom! > window.startsAt
  )
    return fail();
  if (
    !capabilityUsable(
      current,
      {
        productKey: line.productKey,
        actionCode: line.actionCode,
        ...window,
        startsAt: now < window.startsAt ? window.startsAt : now,
        now,
        requireBackup: true,
      },
      backup,
    ).eligible
  )
    return fail();
  return { revision: current.revision, backupID: backup.id, backupRevision: backup.revision };
}
