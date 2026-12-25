import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { authenticateCrm, type CrmActor } from "../../src/server/crm/access";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { businessCase } from "./customer-business-fixture";
import { capabilityFixture } from "./capability-fixtures";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { relationID } from "../../src/cms/access";

export async function quoteOptionsFixture(p: Payload, sharedTeam?: Team) {
  const password = randomUUID();
  const clock = Date.now();
  const at = (hours: number) => new Date(clock + hours * 3600000).toISOString();
  const team =
    sharedTeam ??
    (await p.create({
      collection: "teams",
      data: { name: `Fictional options ${randomUUID()}` },
    }));
  const foreign = await p.create({
    collection: "teams",
    data: { name: `Fictional foreign ${randomUUID()}` },
  });
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional options admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      team: team.id,
      active: true,
    },
  });
  const employee = (role: Staff["role"], teamID = team.id) =>
    p.create({
      collection: "staff",
      user: admin,
      data: {
        name: `Fictional ${role} ${randomUUID()}`,
        email: `${randomUUID()}@example.invalid`,
        password,
        role,
        team: teamID,
        active: true,
      },
    });
  const manager = await employee("manager");
  const operator = await employee("operations");
  const other = await employee("operations");
  const foreignManager = await employee("manager", foreign.id);
  const foreignOperator = await employee("operations", foreign.id);
  const actors = new Map<number, CrmActor>();
  const refresh = async (staff: Staff) => {
    const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
    actors.set(staff.id, actor);
    return actor;
  };
  for (const staff of [admin, manager, operator, other, foreignManager, foreignOperator])
    await refresh(staff);
  const caseFor = async (teamID: number, owner: number) => {
    const result = await businessCase(p, admin);
    await p.update({
      collection: "inquiries",
      user: admin,
      id: result.inquiry.id,
      data: { team: teamID, owner },
    });
    return result;
  };
  const own = await caseFor(team.id, operator.id);
  const neighbor = await caseFor(team.id, other.id);
  const foreignCase = await caseFor(foreign.id, foreignOperator.id);
  // Shared-team repeat orders may follow several retired price versions.
  let version = sharedTeam
    ? ((
        await p.find({
          collection: "catalog-price-versions",
          where: { team: { equals: sharedTeam.id } },
          sort: "-version",
          depth: 0,
          limit: 1,
        })
      ).docs[0]?.version ?? 0)
    : 0;
  const createPrice = async (changes: Record<string, unknown> = {}, teamID = team.id) => {
    const input = { ...versionDraft("price", teamID) } as Record<string, unknown>;
    delete input.kind;
    delete input.scopeRevision;
    Object.assign(input, { validFrom: at(-24), validUntil: at(168), ...changes });
    const definition = validateVersionDraft("price", input, false);
    const row = await p.create({
      collection: "catalog-price-versions",
      context: { versionStorageToken },
      user: admin,
      data: normalizeVersionRecord("price", {
        ...versionRecord("price"),
        owner: teamID === team.id ? operator.id : foreignOperator.id,
        version: ++version,
        definition,
      }),
    });
    await p.update({
      collection: "catalog-price-versions",
      id: row.id,
      context: { versionStorageToken },
      data: { state: "review", revision: 2 },
    });
    return p.update({
      collection: "catalog-price-versions",
      id: row.id,
      context: { versionStorageToken },
      data: {
        state: "effective",
        revision: 3,
        reviewedBy: teamID === team.id ? manager.id : foreignManager.id,
        reviewedAt: at(-1),
        reviewReason: "Fictional approved only for isolated options",
      },
    });
  };
  const retirePrice = async (row: { id: number; revision: number }) =>
    p.update({
      collection: "catalog-price-versions",
      id: row.id,
      context: { versionStorageToken },
      data: {
        state: "retired",
        revision: row.revision + 1,
        retireReason: "Fictional fixture retirement",
      },
    });
  const createCapability = (staff: Staff, changes: Record<string, unknown> = {}) =>
    p.create({
      collection: "provider-capabilities",
      context: { capabilityWriteToken },
      data: {
        ...capabilityFixture(),
        revision: 1,
        team: relationID(staff.team)!,
        subjectType: "staff",
        staff: staff.id,
        provider: null,
        owner: staff.id,
        productKey: "sh-arrival-assistance",
        actionCode: "arrival-checklist",
        backup: null,
        checkedBy: staff.id === foreignOperator.id ? foreignManager.id : manager.id,
        checkedAt: at(-1),
        validFrom: at(-24),
        validUntil: at(720),
        reviewDueAt: at(240),
        qualificationBasis: "QUALIFICATION_ONLY_SECRET",
        ...changes,
      },
    });
  const price = sharedTeam
    ? (
        await p.find({
          collection: "catalog-price-versions",
          where: { team: { equals: team.id } },
          depth: 0,
          sort: "id",
          limit: 1,
        })
      ).docs[0]
    : await createPrice();
  const foreignPrice = await createPrice({}, foreign.id);
  const capability = await createCapability(operator);
  const alternative = await createCapability(other);
  const foreignCapability = await createCapability(foreignOperator);
  await p.updateGlobal({
    slug: "public-company-settings",
    user: admin,
    data: { companyName: "Fictional verified HUA company", allowQuoteCollection: false },
  });
  const query = {
    expectedActorID: operator.id,
    caseID: own.c.id,
    expectedCaseRevision: own.c.revision,
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    currency: "CNY",
    unit: "per-action",
    city: "shanghai",
    language: "en",
    startsAt: at(24),
    endsAt: at(25),
  };
  return {
    p,
    password,
    at,
    team,
    foreign,
    admin,
    manager,
    operator,
    other,
    foreignManager,
    foreignOperator,
    actors,
    refresh,
    own,
    neighbor,
    foreignCase,
    price,
    foreignPrice,
    capability,
    alternative,
    foreignCapability,
    createPrice,
    retirePrice,
    createCapability,
    query,
  };
}
