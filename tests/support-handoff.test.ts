import assert from "node:assert/strict";
import test from "node:test";
import { handoffSummary, requestsHumanSupport } from "../src/lib/support-handoff.ts";
import { supportText } from "../src/lib/support-copy.ts";

test("the AI-off notice starts with the available guest action and tells visitors where to return", () => {
  assert.match(supportText("en", "unavailable"), /^Leave a message.*this browser.*AI/);
  assert.match(supportText("zh", "unavailable"), /^可直接给人工留言.*本浏览器.*AI/);
});

test("explicit chat handover or withdrawal is distinct from general staffing questions", () => {
  for (const text of [
    "请帮我转人工客服。",
    "我想和真人聊聊！",
    "我刚看完说明。现在我要真人接手。",
    "请停止 AI 回复。",
    "不要用 AI 回复我。",
    "I do not consent to AI processing.",
    "Can you get me a human agent?",
    "Can I talk to a real person?",
    "Could you please connect me with a human agent?",
    "I'd like a human please.",
    "Actually, stop using AI for this chat.",
    "I don’t want to talk to AI. I need a human.",
  ])
    assert.ok(requestsHumanSupport(text), text);
  for (const text of [
    "不用转人工。",
    "以后怎样转人工？",
    "人工服务怎么收费？",
    "我想了解人工接待流程。",
    "I don't need a human.",
    "What does a human agent cost?",
    "Can a driver meet me?",
    "I need a human resources policy.",
    "Please connect me with a human resources consultant.",
  ])
    assert.equal(requestsHumanSupport(text), false, text);
});

test("a staff handover keeps only verified reply topics, latest business facts and safe material categories", () => {
  const customer = (text: string) => ({ author: "customer", visibility: "public", text });
  const ai = {
    author: "ai",
    visibility: "public",
    text: "Rental coordination includes pickup; driving eligibility is separate.",
    citations: [{ id: "guide:rent" }],
  };
  const history = [
    customer("Tell me about rental coordination"),
    ai,
    { author: "staff", visibility: "internal", text: "Internal marker Indigo" },
    customer(
      "Change pickup from the earlier date. Check the final price for Thursday for 4 visitors.",
    ),
  ];
  const summary = handoffSummary(history);
  assert.match(summary, /已答：租车协调/);
  assert.match(summary, /待核：.*正式报价/);
  assert.match(summary, /周四/);
  assert.match(summary, /4人/);
  assert.doesNotMatch(summary, /驾驶资格|Indigo|earlier date/);
  assert.equal(
    handoffSummary([...history, customer("这是我的驾驶证扫描件，XR-EXAMPLE")]),
    "待核：驾驶资格材料。",
  );
  const corrected = handoffSummary([...history, customer("Actually, Friday for 2 visitors.")]);
  assert.match(corrected, /周五、2人/);
  assert.doesNotMatch(corrected, /周四|4人/);
  const thanks = handoffSummary([
    customer("周日请核实七座车型和报价"),
    customer("请转人工"),
    customer("谢谢"),
  ]);
  assert.match(thanks, /周日、七座/);
  const evidenceNote = "拟引用版本已变化，请重新核实。";
  const followup = handoffSummary(history, { previous: "私有旧备注\n依据：" + evidenceNote });
  assert.ok(followup.endsWith("依据：" + evidenceNote));
  assert.doesNotMatch(followup, /私有旧备注/);
  assert.doesNotMatch(handoffSummary(history, { previous: "不受控的备注" }), /不受控|依据：/);
  const intake = handoffSummary([customer("请问抵沪接待需要先提交护照照片吗？")]);
  assert.match(intake, /待核：.*初询所需资料/);
  assert.doesNotMatch(intake, /私密资料|照片/);
});
