import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getPayload } from "payload";
import config from "../../src/payload.config";
import {
  visitorAction,
  visitorRead,
  staffAction,
  staffRead,
} from "../../src/server/support/service";
import { knowledge, runSupportJob } from "../../src/server/support/agent";
import { mutateContent } from "../../src/server/content/service";
if (process.env.APP_ENV !== "local") throw Error("Local only");
const p = await getPayload({ config });
let sourceDraftID: number | undefined;
const oldSettings = await p.findGlobal({ slug: "support-settings" });
await p.updateGlobal({
  slug: "support-settings",
  data: { textChat: true, aiReception: true, translation: true },
});
try {
  const admin = (
    await p.find({
      collection: "staff",
      where: { and: [{ role: { equals: "admin" } }, { active: { not_equals: false } }] },
      sort: "createdAt",
      limit: 1,
    })
  ).docs[0];
  assert.ok(admin);
  const sourceKey = `support-source-${randomUUID()}`;
  const source = await mutateContent(p, admin, {
    action: "save",
    body: {
      contentKey: sourceKey,
      slug: sourceKey,
      kind: "guide",
      locale: "en",
      title: "Housekeeping cleaning test source",
      blocks: [
        {
          type: "paragraph",
          text: "Fictional housekeeping information for the support integration test.",
        },
        { type: "paragraph", text: "General billing terms for the fictional test." },
      ],
      sources: [{ id: "s", title: "Test source", url: "https://example.invalid" }],
    },
  });
  sourceDraftID = source.id;
  const submitted = await mutateContent(p, admin, {
    action: "submit",
    id: source.id,
    revision: source.revision,
  });
  await mutateContent(p, admin, {
    action: "publish",
    id: source.id,
    revision: submitted.revision,
    overrideReason: "Local support integration knowledge fixture",
  });
  const voiceProjection = (await knowledge(p, "en", "general")).find(
    (s) => s.id === "guide:" + sourceKey,
  );
  assert.ok(voiceProjection);
  assert.match(JSON.parse(voiceProjection.text).blocks[0].text, /Fictional housekeeping/);

  async function setup(firstMessage = "housekeeping cleaning") {
    const visitor = randomUUID();
    const c = await visitorAction(p, visitor, {
      action: "start",
      key: randomUUID(),
      locale: "en",
      topic: "housekeeping",
      aiConsent: true,
    });
    await p.update({ collection: "support-conversations", id: c.id, data: { mode: "ai" } });
    await visitorAction(p, visitor, {
      action: "message",
      id: c.id,
      key: randomUUID(),
      text: firstMessage,
    });
    const latest = await p.findByID({ collection: "support-conversations", id: c.id });
    if (
      latest.mode === "ai" &&
      !(await p.count({ collection: "support-runs", where: { conversation: { equals: c.id } } }))
        .totalDocs
    )
      await p.create({
        collection: "support-runs",
        data: {
          conversation: c.id,
          dedupe: randomUUID(),
          revision: latest.aiRevision,
          status: "queued",
        },
      });
    return { visitor, c };
  }
  const ambiguous = await setup("I need help with a vehicle.");
  const beforeClarifying = await staffRead(p, admin, ambiguous.c.id);
  let modelCalls = 0;
  const unexpectedAdapter = {
    name: "unexpected model call",
    run: async () => {
      modelCalls++;
      throw Error("Unexpected external call");
    },
  };
  assert.equal(await runSupportJob(p, unexpectedAdapter), true);
  assert.equal(await runSupportJob(p, unexpectedAdapter), false);
  const clarified = await visitorRead(p, ambiguous.visitor, ambiguous.c.id);
  const question = clarified.messages.filter((m) => m.author === "ai");
  assert.equal(clarified.conversation.mode, "ai");
  assert.equal(question.length, 1);
  assert.match(question[0].text ?? "", /renting.*eligibility/);
  assert.equal(modelCalls, 0);
  await assert.rejects(
    staffAction(p, admin, {
      action: "takeover",
      id: ambiguous.c.id,
      revision: beforeClarifying.conversation.revision,
    }),
    /refresh and retry/,
  );
  const localRun = (
    await p.find({
      collection: "support-runs",
      where: { conversation: { equals: ambiguous.c.id } },
    })
  ).docs[0];
  assert.equal(localRun.status, "succeeded");
  assert.deepEqual(localRun.usage, { inputTokens: 0, outputTokens: 0 });
  assert.equal(localRun.reserved, 0);

  const intakeQuestion = "For arrival support, do I need to send my passport details?";
  const intake = await setup(intakeQuestion);
  let modelHistory: string[] = [];
  await runSupportJob(
    p,
    {
      name: "intake boundary",
      run: async (input) => {
        modelHistory = input.history.map((m: { text: string }) => m.text);
        return {
          reply: "Staff review",
          handoff: true,
          sourceIds: [],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.deepEqual(modelHistory, ["What information is needed for an initial arrival enquiry?"]);
  assert.ok(
    (await visitorRead(p, intake.visitor, intake.c.id)).messages.some(
      (m) => m.text === intakeQuestion,
    ),
  );
  const waiting = await staffRead(p, admin, intake.c.id);
  assert.match(waiting.conversation.summary ?? "", /初询所需资料/);
  assert.doesNotMatch(waiting.conversation.summary ?? "", /私密资料/);
  const original = waiting.messages.find(
    (m) => m.author === "customer" && m.text === intakeQuestion,
  );
  assert.ok(original);
  const translation = await p.create({
    collection: "support-runs",
    data: {
      conversation: intake.c.id,
      dedupe: randomUUID(),
      revision: waiting.conversation.aiRevision ?? 1,
      status: "queued",
      task: { kind: "translate", message: original.id, locale: "zh", actor: admin.id },
    },
  });
  await runSupportJob(p, unexpectedAdapter, { dailyTokens: 10000000 });
  const translationResult = await p.findByID({ collection: "support-runs", id: translation.id });
  assert.equal(translationResult.status, "failed");
  assert.match(translationResult.error ?? "", /Private details/);
  await visitorAction(p, intake.visitor, {
    action: "message",
    id: intake.c.id,
    key: randomUUID(),
    text: "I need help with a vehicle.",
  });
  assert.equal((await visitorRead(p, intake.visitor, intake.c.id)).conversation.mode, "waiting");
  assert.equal(await runSupportJob(p, unexpectedAdapter), false);

  const attached = await setup(intakeQuestion + " Here is my passport number XR1024.");
  assert.equal(
    (await visitorRead(p, attached.visitor, attached.c.id)).conversation.mode,
    "waiting",
  );
  assert.equal(await runSupportJob(p, unexpectedAdapter), false);
  assert.equal(modelCalls, 0);
  const a = await setup();
  await runSupportJob(p, undefined, { dailyTokens: 10000000 });
  assert.equal((await visitorRead(p, a.visitor, a.c.id)).conversation.mode, "waiting");
  const b = await setup();
  let calls = 0;
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => {
        calls++;
        const v = await staffRead(p, admin, b.c.id);
        await staffAction(p, admin, {
          action: "takeover",
          id: b.c.id,
          revision: v.conversation.revision,
        });
        return { reply: "LATE", sourceIds: [], usage: { inputTokens: 1, outputTokens: 1 } };
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.equal(calls, 1);
  assert.ok(
    !(await visitorRead(p, b.visitor, b.c.id)).messages.some((m: any) => m.text === "LATE"),
  );
  const c = await setup();
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => ({
        reply: "FAKE SOURCE",
        sourceIds: ["invented"],
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    },
    { dailyTokens: 10000000 },
  );
  assert.ok(
    !(await visitorRead(p, c.visitor, c.c.id)).messages.some((m: any) => m.text === "FAKE SOURCE"),
  );
  const d = await setup();
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => {
        throw Error("must not call");
      },
    },
    { dailyTokens: 1 },
  );
  assert.equal((await visitorRead(p, d.visitor, d.c.id)).conversation.mode, "waiting");
  const e = await setup();
  const job = (
    await p.find({
      collection: "support-runs",
      where: { conversation: { equals: e.c.id } },
      limit: 1,
    })
  ).docs[0];
  await p.update({
    collection: "support-runs",
    id: job.id,
    data: {
      status: "running",
      lease: "expired",
      leaseUntil: new Date(Date.now() - 1000).toISOString(),
    },
  });
  await runSupportJob(p, undefined, { dailyTokens: 10000000 });
  assert.equal((await visitorRead(p, e.visitor, e.c.id)).conversation.mode, "waiting");
  const f = await setup();
  await runSupportJob(
    p,
    {
      name: "test",
      run: async (input) => {
        const v = await staffRead(p, admin, f.c.id);
        await staffAction(p, admin, {
          action: "note",
          id: f.c.id,
          revision: v.conversation.revision,
          key: randomUUID(),
          text: "internal triage",
        });
        return {
          reply: "Valid answer",
          sourceIds: [input.sources[0].id],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.ok(
    (await visitorRead(p, f.visitor, f.c.id)).messages.some((m: any) => m.text === "Valid answer"),
  );
  const g = await setup();
  await visitorAction(p, g.visitor, {
    action: "message",
    id: g.c.id,
    key: randomUUID(),
    text: "My address is 12 King Street, door code 9876",
  });
  let leaked = false;
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => {
        leaked = true;
        throw Error("private data sent");
      },
    },
    { dailyTokens: 10000000 },
  );
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => {
        leaked = true;
        throw Error("private data sent");
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.equal(leaked, false);
  // The handoff arrives while a previous answer is being generated.
  const changing = await setup();
  const request = {
    action: "message",
    id: changing.c.id,
    key: randomUUID(),
    text: "Please connect me to a human agent.",
  };
  await runSupportJob(
    p,
    {
      name: "in-flight handoff",
      run: async (input) => {
        await visitorAction(p, changing.visitor, request);
        await visitorAction(p, changing.visitor, request);
        return {
          reply: "STALE BEFORE HUMAN REQUEST",
          sourceIds: [input.sources[0].id],
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    },
    { dailyTokens: 10000000 },
  );
  const handed = await visitorRead(p, changing.visitor, changing.c.id);
  assert.equal(handed.conversation.mode, "waiting");
  assert.equal(handed.conversation.aiConsent, false);
  assert.equal(handed.messages.filter((m) => m.text === request.text).length, 1);
  assert.equal(
    handed.messages.filter((m) => m.author === "system" && m.text?.includes("asked for a reply"))
      .length,
    1,
  );
  assert.ok(!handed.messages.some((m) => m.text?.includes("STALE BEFORE HUMAN REQUEST")));
  assert.ok(!("summary" in handed.conversation));
  assert.equal(await runSupportJob(p, undefined), false);

  // A queued record written by the previous release must pass the worker guard as well.
  const legacy = await setup();
  const legacyMessage = (
    await p.find({
      collection: "support-messages",
      where: {
        and: [{ conversation: { equals: legacy.c.id } }, { author: { equals: "customer" } }],
      },
      limit: 1,
    })
  ).docs[0];
  await p.update({
    collection: "support-messages",
    id: legacyMessage.id,
    data: { text: "Attached is my driving licence scan. Fictional example XR." },
  });
  let legacyCalled = false;
  await runSupportJob(
    p,
    {
      name: "queued private material",
      run: async () => {
        legacyCalled = true;
        throw Error("unexpected call for private material");
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.equal(legacyCalled, false);
  const legacyView = await staffRead(p, admin, legacy.c.id);
  assert.equal(legacyView.conversation.mode, "waiting");
  assert.match(legacyView.conversation.summary ?? "", /驾驶资格材料/);
  assert.doesNotMatch(legacyView.conversation.summary ?? "", /scan|Fictional|XR/);
  const historicalRequest = await setup();
  const oldText = (
    await p.find({
      collection: "support-messages",
      where: {
        and: [
          { conversation: { equals: historicalRequest.c.id } },
          { author: { equals: "customer" } },
        ],
      },
      limit: 1,
    })
  ).docs[0];
  await p.update({
    collection: "support-messages",
    id: oldText.id,
    data: { text: "请人工核查。我刚贴了［虚构驾照影像占位符］。" },
  });
  await runSupportJob(
    p,
    {
      name: "historical request",
      run: async () => {
        legacyCalled = true;
        throw Error("unexpected historical handover call");
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.equal(legacyCalled, false);
  const historicalView = await visitorRead(p, historicalRequest.visitor, historicalRequest.c.id);
  assert.equal(historicalView.conversation.aiConsent, false);
  assert.ok(
    historicalView.messages.some(
      (m) => m.author === "system" && m.text?.includes("stop sending private material"),
    ),
  );
  const h = await setup();
  const v = await staffRead(p, admin, h.c.id);
  await staffAction(p, admin, {
    action: "takeover",
    id: h.c.id,
    revision: v.conversation.revision,
  });
  await runSupportJob(p, undefined);
  const current = await p.findByID({ collection: "support-conversations", id: h.c.id });
  const msg = (
    await p.find({
      collection: "support-messages",
      where: { and: [{ conversation: { equals: h.c.id } }, { author: { equals: "customer" } }] },
      limit: 1,
    })
  ).docs[0];
  await p.create({
    collection: "support-runs",
    data: {
      conversation: h.c.id,
      dedupe: randomUUID(),
      revision: current.aiRevision,
      status: "queued",
      task: { kind: "translate", message: msg.id, locale: "zh", actor: admin.id },
    },
  });
  await runSupportJob(
    p,
    {
      name: "test",
      run: async () => ({
        reply: "日常清洁咨询",
        sourceIds: [],
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    },
    { dailyTokens: 10000000 },
  );
  assert.ok(
    (await staffRead(p, admin, h.c.id)).messages.some(
      (m: any) => m.text.includes("日常清洁咨询") && m.visibility === "internal",
    ),
  );
  assert.ok(
    !(await visitorRead(p, h.visitor, h.c.id)).messages.some((m: any) =>
      m.text.includes("日常清洁咨询"),
    ),
  );
  // Previous releases stored free-text withdrawals without revoking AI consent.
  await p.create({
    collection: "support-messages",
    data: {
      conversation: h.c.id,
      author: "customer",
      visibility: "public",
      dedupe: randomUUID(),
      text: "I do not consent to AI processing.",
    },
  });
  const oldConversation = await p.update({
    collection: "support-conversations",
    id: h.c.id,
    data: { aiRevision: (current.aiRevision ?? 1) + 1 },
  });
  await p.create({
    collection: "support-runs",
    data: {
      conversation: h.c.id,
      dedupe: randomUUID(),
      revision: oldConversation.aiRevision ?? 1,
      status: "queued",
      task: { kind: "translate", message: msg.id, locale: "zh", actor: admin.id },
    },
  });
  let translatedAfterWithdrawal = false;
  await runSupportJob(
    p,
    {
      name: "historical consent",
      run: async () => {
        translatedAfterWithdrawal = true;
        throw Error("unexpected translation after withdrawal");
      },
    },
    { dailyTokens: 10000000 },
  );
  assert.equal(translatedAfterWithdrawal, false);
  assert.equal((await visitorRead(p, h.visitor, h.c.id)).conversation.aiConsent, false);
  console.log(
    "PASS support AI configuration fallback, takeover fencing, invalid citations, quota and expired lease recovery",
  );
} finally {
  if (sourceDraftID)
    await p.update({
      collection: "content-published",
      where: { draftId: { equals: sourceDraftID } },
      data: { active: false },
    });
  await p.updateGlobal({
    slug: "support-settings",
    data: {
      textChat: oldSettings.textChat === true,
      aiReception: oldSettings.aiReception,
      translation: oldSettings.translation,
    },
  });
  await p.destroy();
}
process.exit(0);
