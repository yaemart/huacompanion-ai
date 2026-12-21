import assert from "node:assert/strict";
import { getPayload } from "payload";
import config from "../../src/payload.config";
import { entryBrowserDriver } from "../helpers/inquiry-entry-browser-driver";
import { handoffMessage } from "../../src/lib/support-recovery";

const base = "http://127.0.0.1:3000";
const url = new URL(process.env.DATABASE_URL!);
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.APP_URL, base);
assert.equal(process.env.CI, "true");
assert.equal(url.host, "127.0.0.1:55438");
assert.equal(url.pathname, "/hua_companion");

const p = await getPayload({ config });
const settings = await p.findGlobal({ slug: "support-settings" });
const enable = (textChat: boolean) =>
  p.updateGlobal({ slug: "support-settings", data: { textChat } });
try {
  for (const language of ["zh", "en"] as const) {
    const zh = language === "zh";
    await enable(true);
    await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
      const wait = async (check: string) => {
        try {
          await until(async () => Boolean(await evaluate("!!(" + check + ")")));
        } catch (error) {
          throw Error("Missing mobile support state " + check, { cause: error });
        }
      };
      const fit = async (width: number) => {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 844,
          deviceScaleFactor: 1,
          mobile: true,
        });
        await wait("innerWidth === " + width);
        assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
      };
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `
        window.writes=[];
        const original=window.fetch.bind(window);
        window.fetch=async (url,options)=>{
          if(url!=='/api/support'||options?.method!=='POST')return original(url,options);
          const body=JSON.parse(options.body);
          window.writes.push(body);
          const response=await original(url,options);
          if(response.ok && body.action==='message' && window.lose){
            window.lose=false;
            throw Error('Mock lost response after real commit');
          }
          return response;
        };
      `,
      });
      await send("Page.navigate", { url: base + "/" + language + "/support" });
      await wait("document.querySelector('#current-chat button.button:enabled')");
      await fit(390);
      await evaluate("document.querySelector('#current-chat button.button').click()");
      await wait("document.querySelector('.chat-compose textarea')");
      const message = zh
        ? "第二批改为周五抵达，请核实接机时间。"
        : "Please check pickup for our second group on Friday.";
      await evaluate("document.querySelector('.chat-compose textarea').focus()");
      await send("Input.insertText", { text: message });
      await click(zh ? "转人工／留言" : "Human support / leave a message");
      await wait("document.querySelector('.handoff-review blockquote')");
      assert.equal(
        await evaluate("document.querySelector('.handoff-review blockquote').textContent"),
        handoffMessage(language, message),
      );
      assert.equal(await evaluate("window.writes.length"), 1);
      for (const width of [320, 430, 1440, 390]) await fit(width);
      await evaluate("window.lose=true");
      const submit = zh ? "确认发送给人工" : "Send to staff";
      await click(submit);
      await wait("document.querySelector('#current-chat [role=alert]')");
      assert.equal(
        await evaluate("document.querySelector('.chat-compose textarea').value"),
        message,
      );
      const first = await evaluate("window.writes[1]");
      assert.equal(await evaluate("window.writes[1].action"), "message");
      await send("Page.reload");
      await wait("window.writes?.length === 0");
      await wait("document.querySelector('.handoff-review blockquote')");
      await click(submit);
      await wait("document.querySelector('.chat-receipt')");
      assert.deepEqual(await evaluate("window.writes"), [first]);
      await wait("document.querySelector('.support-message.customer')");
      assert.equal(
        await evaluate("document.querySelectorAll('.support-message.customer').length"),
        1,
      );
      assert.equal(
        await evaluate("document.querySelector('.support-message.customer p').textContent"),
        handoffMessage(language, message),
      );
      assert.equal(
        await evaluate(
          "document.querySelectorAll('.staff-mobile-save, a[href*=support-center]').length",
        ),
        0,
      );
      await click(zh ? "转人工／留言" : "Human support / leave a message");
      await wait("document.querySelector('.handoff-review')");
      assert.equal(await evaluate("!!document.querySelector('.handoff-review blockquote')"), false);
      await click(zh ? "返回对话" : "Back to chat");
      await wait("!document.querySelector('.handoff-review')");
      assert.deepEqual(await evaluate("window.writes"), [first]);
      await enable(false);
      await wait("document.querySelector('main a[href=\"/" + language + "/contact\"]')");
      assert.equal(
        await evaluate("document.querySelectorAll('.chat-compose,.support-message').length"),
        0,
      );
      console.log(
        "PASS",
        language,
        "mobile handover review, real committed loss, identical retry, one message, live closure",
      );
    });
  }
} finally {
  await enable(settings.textChat === true);
  await p.destroy();
}

process.exit(0);
