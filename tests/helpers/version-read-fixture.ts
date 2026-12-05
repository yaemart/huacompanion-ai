import { authenticateCrm, type CrmActor } from "../../src/server/crm/access";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { draftFixture } from "./capability-command-fixtures";
export async function versionReadFixture(p: Payload) {
  const password = randomUUID();
  const foreign = await p.create({
    collection: "teams",
    data: { name: "Fictional other catalog team" },
  });
  const team = await p.create({
    collection: "teams",
    data: { name: "Fictional catalog maintenance" },
  });
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional read admin",
      email: randomUUID() + "@example.invalid",
      password,
      active: true,
      role: "admin",
      team: foreign.id,
    },
  });
  const employee = (
    role: Staff["role"],
    teamID = team.id,
    additionalRoles: Staff["additionalRoles"] = [],
  ) =>
    p.create({
      collection: "staff",
      user: admin,
      data: {
        name: "Fictional read " + role,
        email: randomUUID() + "@example.invalid",
        password,
        active: true,
        role,
        team: teamID,
        additionalRoles,
      },
    });
  const manager = await employee("manager"),
    operator = await employee("operations"),
    other = await employee("operations"),
    editor = await employee("editor"),
    reviewer = await employee("reviewer"),
    outsider = await employee("manager", foreign.id),
    foreignOperator = await employee("operations", foreign.id),
    multi = await employee("editor", team.id, ["manager"]);
  const provider = await p.create({
    collection: "providers",
    user: admin,
    data: {
      name: "Fictional scoped provider",
      email: randomUUID() + "@example.invalid",
      organisation: "Fictional provider",
      phone: "000",
      city: "Shanghai",
      languages: "English",
      capabilities: "Fictional only",
      categories: ["business"],
      status: "applied",
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      team: team.id,
      owner: operator.id,
    },
  });
  const cap = async (teamID: number, staff: Staff) =>
    providerCapabilityCommand(
      p,
      { ...admin, collection: "staff" },
      {
        action: "create",
        operationKey: randomUUID(),
        expectedActorID: admin.id,
        teamID,
        expectedRevision: 0,
        reason: "Fictional read candidate",
        draft: {
          ...draftFixture(),
          productKey: "sh-arrival-assistance",
          actionCode: "arrival-checklist",
          staff: staff.id,
          owner: staff.id,
          backup: null,
        },
      },
    );
  const localCap = await cap(team.id, other),
    foreignCap = await cap(foreign.id, foreignOperator);
  const context = { versionStorageToken };
  const create = async (
    kind: "price" | "cost",
    version: number,
    teamID = team.id,
    changes: Record<string, unknown> = {},
  ) => {
    const input = { ...versionDraft(kind, teamID) } as Record<string, unknown>;
    delete input.kind;
    delete input[kind === "price" ? "scopeRevision" : "scenarioKey"];
    if (kind === "cost")
      Object.assign(input, {
        subjectType: null,
        subjectID: null,
        capabilityID: null,
        expenses: {
          ...(input.expenses as object),
          other: { kind: "amount", minor: 0, reason: "COST_ONLY_SECRET" },
        },
      });
    else
      Object.assign(input, {
        scopeSnapshot: { ...(input.scopeSnapshot as object), included: "PRICE_ONLY_SECRET" },
      });
    Object.assign(input, changes);
    const data = normalizeVersionRecord(kind, {
      ...versionRecord(kind),
      owner: kind === "price" && version === 1 ? outsider.id : manager.id,
      version,
      definition: validateVersionDraft(kind, input, false),
    });
    return p.create({
      collection: kind === "price" ? "catalog-price-versions" : "catalog-cost-versions",
      data,
      context,
      depth: 0,
    });
  };
  const prices = [];
  for (let i = 1; i <= 101; i++) prices.push(await create("price", i));
  await create("price", 1, foreign.id);
  const costs = [];
  for (let i = 1; i <= 52; i++)
    costs.push(
      await create(
        "cost",
        i,
        team.id,
        i === 1
          ? { subjectID: operator.id }
          : i === 2
            ? { subjectType: "staff", subjectID: operator.id }
            : i === 3
              ? { fulfillment: "supplier", subjectType: "provider", subjectID: provider.id }
              : i === 4
                ? { subjectType: "staff", subjectID: other.id, capabilityID: localCap.id }
                : i === 52
                  ? { capabilityID: foreignCap.id }
                  : {},
      ),
    );
  await create("cost", 1, foreign.id);
  const lifecycle = async (
    collection: "catalog-price-versions" | "catalog-cost-versions",
    id: number,
    retire: boolean,
  ) => {
    await p.update({ collection, id, context, data: { state: "review", revision: 2 } });
    await p.update({
      collection,
      id,
      context,
      data: {
        state: "effective",
        revision: 3,
        reviewedBy: admin.id,
        reviewedAt: "2026-12-05T00:00:00.000Z",
        reviewReason: "Fictional storage state only",
      },
    });
    if (retire)
      await p.update({
        collection,
        id,
        context,
        data: { state: "retired", revision: 4, retireReason: "Fictional history" },
      });
  };
  await lifecycle("catalog-price-versions", prices[0].id, true);
  await lifecycle("catalog-price-versions", prices[1].id, false);
  await p.update({
    collection: "catalog-price-versions",
    id: prices[2].id,
    context,
    data: { state: "review", revision: 2 },
  });
  await lifecycle("catalog-cost-versions", costs[3].id, true);
  const actors = new Map<number, CrmActor>();
  for (const employee of [admin, manager, operator, outsider, multi]) {
    const login = await p.login({ collection: "staff", data: { email: employee.email, password } });
    actors.set(
      employee.id,
      await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` })),
    );
  }
  return {
    actors,
    password,
    team,
    foreign,
    admin,
    manager,
    operator,
    other,
    editor,
    reviewer,
    outsider,
    foreignOperator,
    multi,
    provider,
    prices,
    costs,
  };
}
export type VersionReadFixture = Awaited<ReturnType<typeof versionReadFixture>>;
