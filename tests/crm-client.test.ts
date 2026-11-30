import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
test("CRM missing owner names never attribute another employee's customer to the viewer", async () => {
  const { crmOwnerLabel } = await import("../src/lib/crm-client.ts");
  assert.equal(crmOwnerLabel("admin", 7), "负责人当前不可用");
  assert.equal(crmOwnerLabel("manager", 7), "负责人当前不可用");
  assert.equal(crmOwnerLabel("operations", 7), "本人负责");
  assert.equal(crmOwnerLabel("admin", null), "待分派");
  assert.equal(crmOwnerLabel("manager", 7, "虚构负责人"), "虚构负责人");
});
test("CRM unknown results freeze original payload and key until a valid receipt", async () => {
  assert.ok(existsSync("src/lib/crm-client.ts"));
  const { beginCrmWrite, settleCrmWrite } = await import("../src/lib/crm-client.ts");
  const input = { action: "createClient", displayName: "Original" };
  const started = beginCrmWrite(input, "fixed-key");
  input.displayName = "Changed";
  const unknown = settleCrmWrite(started, undefined, false)!;
  assert.equal(JSON.parse(unknown.payload).displayName, "Original");
  assert.equal(JSON.parse(unknown.payload).operationKey, "fixed-key");
  assert.equal(settleCrmWrite(unknown, 409, false)?.payload, unknown.payload);
  assert.equal(settleCrmWrite(unknown, 200, false)?.unknown, true);
  assert.equal(settleCrmWrite(unknown, 200, true), undefined);
  assert.equal(settleCrmWrite(started, 400, false), undefined);
});
test("CRM unlink result distinguishes remaining, absent and unknown external authority", async () => {
  const { crmRevokeMessage } = await import("../src/lib/crm-client.ts");
  assert.match(crmRevokeMessage(true), /仍|保留/);
  assert.doesNotMatch(crmRevokeMessage(true), /全部.*撤/);
  assert.match(crmRevokeMessage(false), /未发现|无剩余/);
  assert.match(crmRevokeMessage(undefined), /核对|未知/);
});
test("CRM unlink rejects a short codepoint reason as a correctable400", async () => {
  const { parseCrmAction } = await import("../src/lib/crm.ts");
  assert.throws(
    () =>
      parseCrmAction({
        action: "revokeInquiryLink",
        operationKey: "00000000-0000-4000-8000-000000000001",
        clientID: 1,
        linkID: 1,
        expectedRevision: 1,
        expectedClientRevision: 1,
        reason: "abcdef\u{1f600}\u{1f600}",
      }),
    { status: 400 },
  );
});
test("CRM unlink accepts long supplementary-plane reasons within2000codepoints", async () => {
  const { parseCrmAction } = await import("../src/lib/crm.ts");
  const reason = "\u{1f600}".repeat(1001);
  assert.equal(
    parseCrmAction({
      action: "revokeInquiryLink",
      operationKey: "00000000-0000-4000-8000-000000000001",
      clientID: 1,
      linkID: 1,
      expectedRevision: 1,
      expectedClientRevision: 1,
      reason,
    }).reason,
    reason,
  );
});
