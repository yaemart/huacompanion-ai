import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type pg from "pg";
import type { PayloadRequest } from "payload";
import type { quotePrivateFixture } from "./quote-private-fixture";

export async function quoteCostSQLReview(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
  known: Awaited<ReturnType<typeof f.cost>>,
  links: (req: PayloadRequest, input: unknown) => Promise<unknown>,
  insert: (
    req: PayloadRequest,
    bundle: typeof f.prototype,
    definition?: unknown,
  ) => Promise<unknown>,
) {
  const failures: unknown[] = [];
  type Bundle = typeof f.prototype;
  async function reject(name: string, cost: Bundle["lines"][number]["cost"], definition: unknown) {
    try {
      await assert.rejects(() =>
        f.transaction(async (req) => {
          const b = await f.reserved(req);
          await f.save(req, b);
          await links(req, b);
          b.lines[0].cost = cost;
          await insert(req, b, definition);
          const { transactionSession } = await import("../../src/server/db-types");
          await transactionSession(f.p, (await req.transactionID)!).db.execute(
            "SET CONSTRAINTS ALL IMMEDIATE",
          );
        }, false),
      );
      console.log("PASS independent SQL review negative:", name);
    } catch (error) {
      failures.push(error);
      console.log("FAIL independent SQL review negative:", name);
    }
  }
  const c = {
    ...f.prototype.lines[0].cost,
    completeness: "complete",
    costVersion: known.row.id,
    definitionDigest: known.digest,
    scenarioKey: known.definition.scenarioKey,
    unitCostMinor: 835,
    lineCostMinor: 1670,
    missing: [],
  };
  await reject(
    "wrong definition digest only",
    { ...c, definitionDigest: "d".repeat(64) },
    known.definition,
  );
  const stringID = { ...c };
  Reflect.set(stringID, "costVersion", String(known.row.id));
  await reject("costVersion JSON string", stringID, known.definition);
  for (const missing of [
    [null],
    [{}],
    ["not-selected", "not-selected"],
    ["BAD"],
    ["x".repeat(101)],
  ]) {
    const cost = structuredClone(f.prototype.lines[0].cost);
    Reflect.set(cost, "missing", missing);
    await reject("invalid unknown missing " + JSON.stringify(missing), cost, null);
  }
  const variants: [string, (d: typeof known.definition) => void, number][] = [
    [
      "included without supplier amount",
      (d) => {
        d.expenses!.supplier = {
          kind: "not-applicable",
          minor: null,
          reason: "Fictional no supplier",
        };
        d.expenses!.transport = {
          kind: "included-in-supplier",
          minor: null,
          reason: "Fictional covered",
        };
      },
      835,
    ],
    [
      "not applicable without reason",
      (d) => {
        d.expenses!.transport = { kind: "not-applicable", minor: null, reason: null };
      },
      835,
    ],
    [
      "fractional labor",
      (d) => {
        d.labor!.presale.minutes = 1.5;
      },
      918,
    ],
    [
      "negative labor",
      (d) => {
        d.labor!.presale.minutes = -1;
      },
      502,
    ],
    [
      "labor minutes above bound",
      (d) => {
        d.labor!.presale.minutes = 100001;
      },
      16667502,
    ],
    [
      "hourly above bound",
      (d) => {
        d.labor!.presale.hourlyMinor = 100000001;
      },
      1667335,
    ],
  ];
  for (const [name, mutate, amount] of variants) {
    const source = await f.cost();
    const d = structuredClone(source.definition);
    mutate(d);
    // Existing predecessor SQL accepts these malformed drafts with all guards enabled.
    await db.query(
      "UPDATE catalog_cost_versions SET definition=$1,revision=revision+1 WHERE id=$2",
      [d, source.row.id],
    );
    assert.deepEqual(
      (await db.query("SELECT definition FROM catalog_cost_versions WHERE id=$1", [source.row.id]))
        .rows[0].definition,
      d,
    );
    const digest = createHash("sha256")
      .update(JSON.stringify(["quote-cost-definition-v3", d]))
      .digest("hex");
    await reject(
      name,
      {
        ...c,
        costVersion: source.row.id,
        definitionDigest: digest,
        unitCostMinor: amount,
        lineCostMinor: amount * 2,
      },
      d,
    );
  }
  if (failures.length) throw new AggregateError(failures, "SQL review negatives must all reject");
}
