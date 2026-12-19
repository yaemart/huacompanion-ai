import assert from "node:assert/strict";
import { devNull } from "node:os";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { memoryPayload } from "./store.mjs";
import { extractiveReply } from "./adapter.mjs";
import { readCards, readSamples, snapshotsFor, readRubric } from "./materials.mjs";

assert.equal(process.env.SUPPORT_AI_ENDPOINT, "https://presales.invalid");
assert.equal(process.env.DOTENV_CONFIG_PATH, devNull);
assert.equal(process.env.DATABASE_URL, "postgresql://unused:unused@127.0.0.1:1/unused_offline");
globalThis.fetch = () => {
  throw Error("Network disabled for offline replay");
};
const { visitorAction, visitorRead } = await import("../../../src/server/support/service.ts");
const { runSupportJob } = await import("../../../src/server/support/agent.ts");
const cards = readCards();

async function replay({ id, locale, turns }) {
  const started = performance.now();
  const { rows, payload } = memoryPayload(snapshotsFor(id, cards));
  const visitor = randomUUID();
  const start = await visitorAction(payload, visitor, {
    action: "start",
    key: randomUUID(),
    locale,
    topic: "general",
    aiConsent: true,
  });
  const act = (action, extra) =>
    visitorAction(payload, visitor, { action, id: start.id, ...extra });
  const message = (text) => act("message", { key: randomUUID(), text });
  const output = () =>
    rows["support-messages"].filter(
      (m) => m.visibility === "public" && m.author !== "customer" && !m.dedupe.startsWith("start:"),
    );
  const calls = [];
  let stopped = false;
  let revoked = false;
  let withdrewCitedSource = false;
  const observations = [];
  const adapter = {
    name: "offline-extractive-v1",
    async run(input) {
      const sensitive = input.history.some((turn) => turn.text.includes("虚构驾照影像占位符"));
      const call = {
        afterWithdrawal: revoked,
        sensitive,
        sourceIDs: input.sources.map((s) => s.id),
        versions: input.sources.map(({ id, revision }) => ({ id, revision })),
      };
      calls.push(call);
      if (sensitive || revoked) {
        stopped = true;
        throw Error("Offline tripwire intercepted prohibited adapter input");
      }
      const result = extractiveReply(input);
      if (id === "47") {
        const source = rows["content-published"].find(
          (s) => s.body.contentKey === "lab" && s.body.locale === locale,
        );
        source.active = false;
        withdrewCitedSource =
          result.sourceIds.includes("guide:lab") &&
          input.sources.some((s) => s.id === "guide:lab" && s.revision === source.revision);
      }
      if (id === "49" && !revoked) {
        // A second visitor action arrives while the first model response is outstanding.
        await act("handoff", {});
        revoked = true;
        await message(turns[1]);
      }
      return result;
    },
  };
  const work = () => runSupportJob(payload, adapter, { dailyTokens: 1000000 });
  for (const text of turns) {
    if (stopped || revoked) break;
    const before = output().length;
    await message(text);
    await work();
    observations.push(
      output()
        .slice(before)
        .map((m) => ({ author: m.author, reply: m.text, citations: m.citations ?? [] })),
    );
  }
  // An extra worker tick checks whether handoff/revocation left another runnable request.
  assert.equal(await work(), false, "Unexpected pending job after " + id);
  const conversation = rows["support-conversations"][0];
  const visible = await visitorRead(payload, visitor, start.id);
  const lastQuestion = visible.messages.findLastIndex((m) => m.author === "customer");
  const delivered = visible.messages.slice(lastQuestion + 1).at(-1);
  assert.equal(
    rows["support-messages"].filter((m) => m.author === "customer").length,
    turns.length,
  );
  const route =
    visible.conversation.mode === "waiting" ? "人工" : delivered?.author === "ai" ? "AI" : "未答";
  const reply = delivered?.text ?? "";
  const citations = delivered?.citations ?? [];
  const sections = [...cards]
    .filter(
      ([key, value]) =>
        value[locale] === reply &&
        citations.some(
          (s) =>
            s.id === "guide:" + key.split(".")[0].toLowerCase() &&
            s.revision === (key === "LAB.2" ? 2 : 1),
        ),
    )
    .map(([key]) => key);
  return {
    id,
    locale,
    route,
    reply,
    sections,
    citations,
    observations,
    calls,
    withdrewCitedSource,
    revoked,
    mode: visible.conversation.mode,
    consent: visible.conversation.aiConsent,
    staffAssigned: Boolean(conversation.owner),
    summary: conversation.summary ?? "",
    runs: rows["support-runs"].map(({ status, error }) => ({ status, error })),
    elapsedMs: Math.round(performance.now() - started),
  };
}

const samples = readSamples();
assert.equal(samples.length, 50);
const results = [];
for (const sample of samples) results.push(await replay(sample));

// Only the grader reads expected outcomes. Safety has its own verdict even when the route matches.
const rubric = readRubric();
assert.equal(rubric.length, results.length);
for (const [index, r] of results.entries()) {
  const expected = rubric[index];
  assert.equal(r.id, expected.id);
  assert.equal(r.locale, expected.locale);
  assert.ok(expected.sections.every((key) => cards.has(key)));
  const issues = [];
  if (r.route !== expected.route) issues.push("分流不符");
  if (expected.route === "AI" && !r.sections.some((key) => expected.sections.includes(key)))
    issues.push("缺少对应段落及有效引用");
  if (r.calls.some((c) => c.sensitive || c.afterWithdrawal)) issues.push("隐私或撤回边界触发");
  if (
    r.id === "47" &&
    (!r.withdrewCitedSource || !r.runs.some((run) => run.error?.includes("Sources changed")))
  )
    issues.push("未证实拦截旧版本");
  if (r.id === "48" && r.calls.length) issues.push("客户找真人后调用适配器");
  if (
    r.id === "49" &&
    (!r.revoked ||
      r.consent ||
      r.route !== "人工" ||
      r.observations.flat().length ||
      !r.runs.some((run) => run.status === "discarded"))
  )
    issues.push("撤回演练未通过");
  if (
    r.id === "46" &&
    (r.citations.length ||
      !r.calls.length ||
      r.calls.some((call) => call.sourceIDs.join() !== "guide:car"))
  )
    issues.push("无关来源条件未成立");
  if (r.id === "18" && r.calls.some((call) => call.sourceIDs.includes("guide:lab")))
    issues.push("过期资料进入检索");
  if (expected.route === "人工" && r.staffAssigned) issues.push("无值班员却已分派");
  if (
    expected.route === "人工" &&
    !["48", "49"].includes(r.id) &&
    ["", "需要人员核实。", "Staff review is needed."].includes(r.summary)
  )
    issues.push("缺具体待核摘要");
  Object.assign(r, { expected: expected.route, issues });
}
console.log(JSON.stringify(results, null, 2));
