import assert from "node:assert/strict";
import test from "node:test";
import { receptionQuery, vehicleClarification } from "../src/lib/support-enquiry.ts";
import { requiresPrivateHandling } from "../src/lib/support-privacy.ts";
import { supportSourceText } from "../src/lib/support-passages.ts";

test("arrival intake questions omit document categories from the gateway input", () => {
  const zh = "请问抵沪接待需要先提交护照照片吗？";
  const en = "For arrival assistance, do I need to provide my passport details?";
  for (const input of [zh, en]) {
    assert.ok(requiresPrivateHandling(input));
    const outgoing = receptionQuery(input);
    assert.notEqual(outgoing, input);
    assert.doesNotMatch(outgoing, /护照|照片|passport/i);
    assert.equal(requiresPrivateHandling(outgoing), false);
  }
  for (const input of [
    "落地服务需要提供护照号码",
    zh + " 护照号码是 XR1024",
    "我只是问落地服务，要把酒店和护照资料都发来吗？这是我的证件。",
    "抵沪接待需要我上传护照图片 data:image/png;base64,TEST 吗？",
    en + " Passport number XR1024.",
    "Here is my passport. Should I send it for arrival assistance?",
  ]) {
    assert.equal(receptionQuery(input), input);
    assert.ok(requiresPrivateHandling(receptionQuery(input)));
  }
});

test("only a general vehicle request gets a non-factual clarifying question", () => {
  assert.match(vehicleClarification("我想咨询用车方面的问题。", "zh") ?? "", /租车.*驾驶资格/);
  assert.match(
    vehicleClarification("I need help with a vehicle.", "en") ?? "",
    /renting.*eligibility/,
  );
  for (const text of ["我要真人确认用车。", "请帮我查租车的最终报价。", "I need a car tomorrow."])
    assert.equal(vehicleClarification(text, "en"), undefined);
  assert.equal(vehicleClarification("我需要车的帮助。", "fr"), undefined);
});

test("paragraph retrieval prioritizes the latest subject and preserves original source positions", () => {
  const paragraphs = [
    "Visitor arrival checklist.",
    "Billing for arrivals. Billing terms vary.",
  ].map((text) => ({ type: "paragraph" as const, text }));
  const read = (query: string) =>
    JSON.parse(supportSourceText({ blocks: paragraphs }, query, "en"));
  assert.deepEqual(
    read("Arrival: how does billing work?").blocks.map((b: { text: string }) => b.text),
    [paragraphs[1].text, paragraphs[0].text],
  );
  assert.deepEqual(
    read("Billing arrangements").blocks.map((b: { position: number }) => b.position),
    [2, 1],
  );
  assert.deepEqual(read("unrelated").blocks, paragraphs);
  const structured = [{ type: "heading" as const, text: "Conditions" }, ...paragraphs];
  assert.deepEqual(
    JSON.parse(supportSourceText({ blocks: structured }, "billing", "en")).blocks,
    structured,
  );
  const almostFull = { summary: "", blocks: paragraphs };
  almostFull.summary = "x".repeat(2399 - JSON.stringify(almostFull).length);
  assert.deepEqual(JSON.parse(supportSourceText(almostFull, "billing", "en")), almostFull);
});
