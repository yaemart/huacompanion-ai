import assert from "node:assert/strict";
import { test } from "node:test";
import { formSubmit, trialFormFixture } from "./helpers/trial-form-fixture.ts";

for (const result of [null, [], "invalid", false]) {
  test(`malformed first 400 ${JSON.stringify(result)} keeps the frozen original request`, async () => {
    const posts: RequestInit[] = [];
    const ui = trialFormFixture("trial", (async (_url, init) => {
      posts.push(init!);
      return Response.json(result, { status: 400 });
    }) as typeof fetch);
    const props = { locale: "en", kind: "request" };
    ui.render("InquiryForm", "InquiryForm", props);
    ui.state[6] = 3;
    ui.state[7] = {
      categories: ["transport"],
      datesUnknown: true,
      name: "Fictional",
      email: "fictional@example.invalid",
      consent: true,
    };
    const submit = async () =>
      formSubmit(ui.render("InquiryForm", "InquiryForm", props))({ preventDefault() {} });
    await submit();
    assert.equal(ui.state[4], true, "an invalid error body cannot unfreeze editing");
    assert.match(String(ui.state[3]), /Saving could not be confirmed/);
    await submit();
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[1], posts[0]);
  });
}

for (const locale of ["en", "zh"] as const) {
  test(`trial ${locale} form, consent, receipt and privacy do not claim local storage or business reply`, () => {
    const ui = trialFormFixture("trial");
    const form = ui.html("InquiryForm", "InquiryForm", { locale, kind: "request" });
    assert.match(form, locale === "en" ? /Restricted testing/ : /受限测试/);
    assert.doesNotMatch(form, /local test database|本地测试数据库/);
    ui.state[6] = 3;
    assert.doesNotMatch(
      ui.html("InquiryForm", "InquiryForm", { locale, kind: "apply" }),
      /local test database|本地测试数据库/,
    );
    const receipt = ui.html("InquiryReceipt", "InquiryReceipt", {
      locale,
      kind: "request",
      reference: "HC-Q-FICTIONAL",
    });
    assert.match(receipt, /HC-Q-FICTIONAL/);
    assert.doesNotMatch(receipt, /local test database|本地测试数据库|1 business day|1 个工作日/);
    assert.equal(
      ui.html("InquiryReceipt", "InquiryReceipt", { locale, kind: "request", reference: "" }),
      "",
    );
    const privacy = trialFormFixture("trial").html("Site", "Site", { locale, slug: ["privacy"] });
    assert.match(privacy, locale === "en" ? /restricted test environment/ : /受限测试环境/);
    assert.doesNotMatch(privacy, /on this computer|本机 PostgreSQL/);
    const terms = trialFormFixture("trial").html("Site", "Site", { locale, slug: ["terms"] });
    assert.doesNotMatch(terms, /on this computer|本机 PostgreSQL/);
  });
}
test("local receipt retains approved reply and preview never claims saving", () => {
  const ui = trialFormFixture("local");
  assert.match(
    ui.html("InquiryReceipt", "InquiryReceipt", {
      locale: "en",
      kind: "request",
      reference: "HC-Q-LOCAL",
    }),
    /local test database|1 business day/,
  );
  const html = trialFormFixture("").html("InquiryForm", "InquiryForm", {
    locale: "en",
    kind: "request",
  });
  assert.match(html, /Nothing entered here is submitted or saved/);
});
test("unknown then 400 then explicit closure retains original intent and prevents further POST", async () => {
  const posts: RequestInit[] = [];
  const ui = trialFormFixture("trial", (async (_url, init) => {
    posts.push(init!);
    if (posts.length === 1) throw TypeError("fictional response loss");
    return posts.length === 2
      ? Response.json({ fields: { name: "fixture invalid" } }, { status: 400 })
      : Response.json({ code: "INTAKE_DISABLED", saved: false }, { status: 503 });
  }) as typeof fetch);
  const props = { locale: "en", kind: "request" };
  ui.render("InquiryForm", "InquiryForm", props);
  ui.state[6] = 3;
  ui.state[7] = {
    categories: ["transport"],
    city: "Shanghai",
    people: "1",
    datesUnknown: true,
    name: "Fictional",
    email: "fictional@example.invalid",
    language: "English",
    consent: true,
  };
  const submit = async () =>
    formSubmit(ui.render("InquiryForm", "InquiryForm", props))({ preventDefault() {} });
  await submit();
  assert.match(String(ui.state[3]), /Saving could not be confirmed/);
  await submit();
  assert.match(String(ui.state[3]), /Saving could not be confirmed/);
  assert.equal(ui.state[4], true);
  assert.equal(ui.state[6], 3);
  await submit();
  assert.match(String(ui.state[3]), /earlier.*unknown/i);
  assert.match(String(ui.state[3]), /Keep this page/);
  assert.equal(ui.state[5], true);
  await submit();
  assert.equal(posts.length, 3);
  assert.equal(ui.state[2], "");
  assert.deepEqual(posts[1], posts[0]);
  assert.deepEqual(posts[2], posts[0]);
});

for (const [status, result, support] of [
  [503, { error: "unknown" }, false],
  [503, { code: "INTAKE_DISABLED" }, false],
  [503, { code: "INTAKE_DISABLED", saved: true }, false],
  [503, { code: "WRONG_CODE" }, false],
  [500, { code: "INTAKE_DISABLED" }, false],
  [503, { code: "INTAKE_DISABLED", saved: false }, true],
  [503, null, false],
] as const) {
  test(`other failure ${status}/${JSON.stringify(result)}/support=${support} remains unknown`, async () => {
    const posts: RequestInit[] = [];
    const ui = trialFormFixture("trial", (async (_url, init) => {
      posts.push(init!);
      return result === null
        ? new Response("invalid-json", { status })
        : Response.json(result, { status });
    }) as typeof fetch);
    const props = {
      locale: "en",
      kind: "request",
      ...(support ? { supportConversation: 42 } : {}),
    };
    ui.render("InquiryForm", "InquiryForm", props);
    ui.state[6] = 3;
    ui.state[7] = {
      categories: ["transport"],
      datesUnknown: true,
      name: "Fictional",
      email: "fictional@example.invalid",
      consent: true,
    };
    for (let i = 0; i < 2; i++)
      await formSubmit(ui.render("InquiryForm", "InquiryForm", props))({ preventDefault() {} });
    assert.doesNotMatch(String(ui.state[3]), /Submissions are closed/);
    assert.match(String(ui.state[3]), /confirm/i);
    assert.equal(ui.state[4], true);
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[1], posts[0]);
  });
}
