import test from "node:test";
import assert from "node:assert/strict";
import { requiresPrivateHandling } from "../src/lib/support-privacy.ts";
test("business dates, counts, dimensions and budgets remain usable", () => {
  for (const s of [
    "2026-11-02, 3 people, budget CNY 2000",
    "80平方米，2个房间，预算500元，11月2日",
    "2 personas, presupuesto 200 euros",
    "موعد ٢٠٢٦-١١-٠٢، ٣ أشخاص",
  ])
    assert.equal(requiresPrivateHandling(s), false, s);
});
test("contact, credential and specific address cues trigger private handling", () => {
  for (const s of [
    "My address is 12 King Street, door code 9876",
    "email me at a@example.com",
    "+86 138 1234 5678",
    "passport number AB1234567",
    "门禁密码是蓝色",
    "上海市某路8号",
    "رقم الهاتف ١٣٨١٢٣٤٥٦٧٨",
    "contraseña azul",
    "mot de passe secret",
  ])
    assert.equal(requiresPrivateHandling(s), true, s);
});

test("disclosed document images are private, including common bilingual descriptions", () => {
  for (const s of [
    "我刚贴了［虚构驾照影像占位符］",
    "这是我的驾驶证扫描件",
    "驾驶证号码：X1234",
    "Attached is my driving licence scan.",
    "Here is a photo of my driver's license.",
    "data:image/png;base64,EXAMPLE",
  ]) {
    assert.equal(requiresPrivateHandling(s), true, s);
  }
  for (const s of [
    "现在有必要发驾照照片才能弄清区别吗？",
    "Do I need to send a driving licence photo?",
    "这是我第一次在上海租车，外国驾照需要翻译吗？",
    "Here is my question: does my driving licence need translation?",
  ]) {
    assert.equal(requiresPrivateHandling(s), false, s);
  }
});
