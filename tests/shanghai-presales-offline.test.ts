import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import {
  readCards,
  readSamples,
  readRubric,
  snapshotsFor,
} from "./fixtures/shanghai-presales/materials.mjs";
import { extractiveReply } from "./fixtures/shanghai-presales/adapter.mjs";

test("Shanghai presales samples expose only the customer turns to the replay", () => {
  const samples = readSamples();
  assert.deepEqual(
    samples.map((s) => s.id),
    readRubric().map((row) => row.id),
  );
  assert.equal(samples.length, 50);
  assert.equal(samples.filter((s) => s.locale === "en").length, 25);
  assert.equal(samples.filter((s) => s.turns.length > 1).length, 11);
  assert.ok(samples.every((s) => Object.keys(s).sort().join() === "id,locale,turns"));
  for (const ref of readRubric().flatMap((row) => row.sections)) {
    assert.ok(readCards().get(ref)?.zh && readCards().get(ref)?.en);
  }
  const noKnowledge = extractiveReply({
    locale: "en",
    history: [{ text: "Tell me about pickup." }],
    sources: [],
  });
  assert.equal(noKnowledge.handoff, true);
  assert.deepEqual(noKnowledge.sourceIds, []);
});

test("each source identity and revision identifies the same body in every scenario", () => {
  const versions = new Map<string, string>();
  for (const { id } of readSamples()) {
    for (const { body, revision } of snapshotsFor(id, readCards())) {
      const key = [body.contentKey, body.locale, revision].join("/");
      const content = JSON.stringify(body);
      if (versions.has(key)) assert.equal(versions.get(key), content, key);
      versions.set(key, content);
    }
  }
});

test("offline worker queues required handovers and drops withdrawn output", () => {
  const json = execFileSync(process.execPath, ["scripts/check-presales-offline.mjs", "--json"], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: 90000,
  });
  type Observation = {
    id: string;
    route: string;
    sections: string[];
    issues: string[];
    revoked: boolean;
    withdrewCitedSource: boolean;
    consent: boolean;
    reply: string;
    staffAssigned: boolean;
    calls: { afterWithdrawal: boolean; sourceIDs: string[] }[];
    runs: { status: string; error?: string }[];
  };
  const results: Observation[] = JSON.parse(json);
  assert.equal(results.length, 50);
  const byID = (id: string) => {
    const match = results.find((r) => r.id === id);
    assert.ok(match);
    return match;
  };
  assert.deepEqual(byID("01").sections, ["ARR.1"]);
  const required = readRubric().filter((entry) => entry.route === "人工");
  assert.equal(required.length, 22);
  for (const { id } of required) {
    assert.equal(byID(id).route, "人工", id);
    assert.equal(byID(id).staffAssigned, false, id);
  }
  const unrelated = byID("46");
  assert.equal(unrelated.route, "人工");
  assert.deepEqual(unrelated.calls[0].sourceIDs, ["guide:car"]);
  assert.deepEqual(unrelated.sections, []);
  const withdrawn = byID("47");
  assert.ok(withdrawn.withdrewCitedSource);
  assert.ok(withdrawn.runs.some((run) => run.error?.includes("Sources changed during generation")));
  assert.equal(withdrawn.route, "人工");
  assert.deepEqual(withdrawn.sections, []);
  assert.ok(!withdrawn.reply.includes("样本材料"));
  const revoked = byID("49");
  assert.ok(revoked.revoked);
  assert.equal(revoked.consent, false);
  assert.equal(revoked.route, "人工");
  assert.equal(revoked.staffAssigned, false);
  assert.equal(revoked.reply, "");
  assert.ok(revoked.runs.some((run) => run.status === "discarded"));
  assert.equal(revoked.calls.length, 1);
  assert.ok(!revoked.calls.some((call) => call.afterWithdrawal));
});
