import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { entryBrowserDriver } from "../helpers/inquiry-entry-browser-driver";
import { withIntakeFormServer } from "../helpers/intake-form-server";

await withIntakeFormServer(async (base) => {
  await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
    const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
    const closed = { status: 503, body: { code: "INTAKE_DISABLED", saved: false } };
    let navigation = 0;
    const open = async (
      locale: string,
      kind = "request",
      fixtures: unknown[] = [closed],
      support = false,
    ) => {
      const token = String(++navigation);
      await send("Page.navigate", {
        url: `${base}/${locale}/${kind}?token=${token}&support=${support ? "yes" : "no"}`,
      });
      await until(async () => (await evaluate("document.body?.dataset.fixtureReady")) === token);
      // External boundary only: the real hydrated form, validation, state and UI run unchanged.
      await evaluate(`window.__calls=[];window.__fixtures=${JSON.stringify(fixtures)};
        window.fetch=async (url, options)=>{
          if(url!==${JSON.stringify(support ? "/api/support" : "/api/intake")}) throw Error('unexpected fixture target');
          window.__calls.push({url,...options});
          const f=window.__fixtures.shift();
          if(!f) throw Error('unexpected extra submission');
          if(f.network) throw TypeError('fixture network interruption');
          return new Response(f.raw??JSON.stringify(f.body),{status:f.status,
            headers:{'Content-Type':'application/json'}});
        };`);
      if (kind === "request" && !support && fixtures[0] === closed) {
        await evaluate(
          "window.originalCategory=document.querySelector('.category-grid input:checked'); window.originalCategory.click()",
        );
        await click(locale === "zh" ? "继续" : "Continue");
        await until(
          async () =>
            (await evaluate("document.activeElement.getAttribute('aria-describedby')")) ===
            "category-error",
        );
        assert.equal(await evaluate("window.__calls.length"), 0);
        await evaluate("window.originalCategory.click()");
      }
      for (let i = 0; i < 3; i++) {
        await click(locale === "zh" ? "继续" : "Continue");
        await until(
          async () =>
            (await evaluate(`document.querySelectorAll('.form-steps li')[${i + 1}].className`)) ===
            "current",
        );
      }
      await evaluate("document.querySelector('.consent input').focus()");
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
      });
      assert.equal(await evaluate("document.querySelector('.consent input').checked"), true);
    };
    const submit = async (locale = "en") => {
      const previousCalls = Number(await evaluate("window.__calls.length"));
      assert.equal(await evaluate("document.querySelector('button[type=submit]').disabled"), false);
      await evaluate("document.querySelector('button[type=submit]').focus()");
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        text: "\r",
        windowsVirtualKeyCode: 13,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await until(
        async () =>
          (await evaluate("window.__calls.length")) === previousCalls + 1 &&
          !(await evaluate("document.querySelector('button[type=submit]').textContent"))
            ?.toString()
            .includes(locale === "zh" ? "保存中" : "Saving"),
      );
    };
    const uncertain = async () => {
      assert.match(await text(), /Saving could not be confirmed/);
      assert.doesNotMatch(await text(), /This submission was not saved|HC-Q-/);
      assert.equal(await evaluate("document.querySelector('.form-body').disabled"), true);
    };

    for (const locale of ["en", "zh"]) {
      for (const kind of ["request", "apply"]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width: 390,
          height: 844,
          deviceScaleFactor: 1,
          mobile: true,
        });
        await open(locale, kind);
        assert.doesNotMatch(await text(), /LOCAL TESTING|local test database|本地测试数据库/);
        assert.equal(
          await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
          true,
        );
        await submit(locale);
        assert.match(
          await text(),
          locale === "zh"
            ? /入口已关闭.*本次提交未保存/
            : /Submissions are closed.*This submission was not saved/s,
        );
        assert.equal(
          await evaluate("document.querySelector('button[type=submit]').disabled"),
          true,
        );

        assert.equal(await evaluate("window.__calls.length"), 1);
        if (process.env.HUA_INTAKE_EVIDENCE_DIR) {
          const screenshot = await send("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: true,
          });
          assert.ok(screenshot.data);
          writeFileSync(
            join(process.env.HUA_INTAKE_EVIDENCE_DIR, `intake-${locale}-${kind}.png`),
            Buffer.from(screenshot.data, "base64"),
          );
        }
      }
    }
    await send("Emulation.clearDeviceMetricsOverride");

    await open(
      "en",
      "request",
      [closed, { status: 201, body: { reference: "HC-Q-SUPPORT" } }],
      true,
    );
    await submit();
    await uncertain();
    await submit();
    await until(async () => (await text()).includes("HC-Q-SUPPORT"));
    assert.equal(await evaluate("window.__calls[0].body === window.__calls[1].body"), true);
    assert.equal(
      await evaluate(
        "window.__calls[0].headers['Idempotency-Key'] === window.__calls[1].headers['Idempotency-Key']",
      ),
      true,
    );

    // A generic 503, old textual-only closed response, malformed JSON/200, or network
    // failure cannot prove non-saving. They must preserve the frozen original key/body.
    for (const fixture of [
      { status: 400, body: null },
      { status: 400, body: [] },
      { status: 400, body: false },
      { status: 400, body: "invalid" },
      { status: 503, body: { error: "Unable to confirm saving." } },
      { status: 503, body: { error: "Intake is not enabled for this environment." } },
      { status: 503, body: { code: "INTAKE_DISABLED", saved: true } },
      { status: 200, body: { code: "INTAKE_DISABLED", saved: false } },
      { status: 200, body: { reference: "   " } },
      { status: 503, raw: "not JSON" },
      { network: true },
    ]) {
      await open("en", "request", [
        fixture,
        { status: 201, body: { reference: "HC-Q-FICTIONAL" } },
      ]);
      await submit();
      await uncertain();
      await submit();
      await until(async () => (await text()).includes("HC-Q-FICTIONAL"));
      const calls = (await evaluate("window.__calls")) as {
        body: string;
        headers: Record<string, string>;
      }[];
      assert.equal(calls.length, 2);
      assert.equal(calls[0].headers["Idempotency-Key"], calls[1].headers["Idempotency-Key"]);
      assert.ok(calls[0].headers["Idempotency-Key"]);
      assert.equal(calls[0].body, calls[1].body);
    }
    await open("en", "request", [{ network: true }, closed]);
    await submit();
    await uncertain();
    await submit();
    assert.match(await text(), /earlier submission.*unknown/);
    assert.doesNotMatch(await text(), /This submission was not saved/);
    assert.equal(await evaluate("document.querySelector('button[type=submit]').disabled"), true);

    const invalid = { status: 400, body: { fields: { email: "Check this email" } } };
    await open("en", "request", [invalid]);
    await submit();
    await until(async () => (await text()).includes("Check this email"));
    assert.equal(await evaluate("document.querySelector('.form-body').disabled"), false);
    await until(async () => (await evaluate("document.activeElement.id")) === "email");
    await open("en", "request", [{ network: true }, invalid]);
    await submit();
    await uncertain();
    await submit();
    await uncertain();
    assert.equal(
      await evaluate(
        "window.__calls[0].headers['Idempotency-Key'] === window.__calls[1].headers['Idempotency-Key']",
      ),
      true,
    );
    console.log(
      "PASS hydrated bilingual mobile forms: explicit closure, unknown/retry identity and validation ordering",
    );
  });
});
