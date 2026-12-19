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
    summary: string;
    staffAssigned: boolean;
    calls: { afterWithdrawal: boolean; sourceIDs: string[] }[];
    runs: { status: string; error?: string }[];
    observations: { author: string; reply: string; citations: unknown[] }[][];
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

  // Grade the stored staff note separately from the route. Never pass this rubric to the worker.
  const notes: Record<string, RegExp[]> = {
    "08": [/接待|人员/, /周五/, /午夜/],
    "09": [/地点/, /一位上午/, /一位晚上/],
    "10": [/报价/, /欧元/, /等待/, /两|2/],
    "17": [/驾驶资格/, /明天/],
    "18": [/印章/, /当月|本月/],
    "19": [/预约|号源/, /明早|明天.{0,2}上午/],
    "20": [/驾驶资格材料/],
    "27": [/押金/, /退还金额与时间/],
    "28": [/车辆|车型/, /周六/, /七座|7座/],
    "29": [/保险|保单/, /上海以外|上海市外/],
    "30": [/取消|替换/, /差价/],
    "36": [/人员|接待/, /企业报价/, /3人/, /2晚/],
    "37": [/查看|访问/, /代表|确认权/],
    "38": [/开票/, /母公司/, /币种/, /30天/],
    "39": [/会话|对话/, /授权/],
    "40": [/额度/, /折扣/],
    "45": [/会费|会员/, /折扣/, /押金/],
    "46": [/导盲犬/, /场地/, /没有可用于回答的引用/],
    "47": [/材料豁免/, /拟引用版本已变化/],
    "50": [/已答：[^\n]*租车/, /待核：[^\n]*车辆/, /报价/, /周日/],
  };
  const misses = Object.entries(notes).flatMap(([id, patterns]) =>
    patterns.filter((p) => !p.test(byID(id).summary)).map((p) => id + " " + p.source),
  );
  for (const id of ["20", "48"]) {
    if (byID(id).calls.length || byID(id).consent || byID(id).runs.length)
      misses.push(id + " queued or called AI");
  }
  assert.doesNotMatch(byID("20").summary, /影像|占位符|虚构/);
  assert.deepEqual(misses, []);
  const targets = ["02", "03", "07", "13"].map(byID);
  assert.deepEqual(
    targets.map((r) => [r.route, r.sections]),
    ["ARR.2", "ARR.1", "ARR.4", "LIC.1"].map((section) => ["AI", [section]]),
  );
  const first = byID("13").observations[0];
  assert.equal(first.length, 1);
  assert.equal(first[0].author, "ai");
  assert.match(first[0].reply, /租车.*驾驶资格|驾驶资格.*租车/);
  assert.deepEqual(first[0].citations, []);
  assert.deepEqual(
    results.flatMap((r) => r.issues.map((issue) => [r.id, issue])),
    [],
  );
});
