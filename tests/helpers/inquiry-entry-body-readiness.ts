import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  entryBodyText,
  entryBrowserDriver,
  type EntryBrowser,
} from "./inquiry-entry-browser-driver.ts";

export async function inquiryEntryBodyReadiness(browser: EntryBrowser) {
  const { evaluate, until } = browser;
  await until(
    async () => (await evaluate("document.readyState === 'complete' && !!document.body")) === true,
  );
  await evaluate("document.body.remove()");
  await assert.rejects(() => entryBodyText(evaluate), /innerText/);
  assert.equal(await entryBodyText(evaluate, true), "", "A navigation wait must stay pending");
  await evaluate(
    "document.documentElement.appendChild(document.createElement('body')).textContent = 'entry-readiness-marker'",
  );
  await until(async () => (await entryBodyText(evaluate, true)).includes("entry-readiness-marker"));
  assert.equal(await entryBodyText(evaluate), "entry-readiness-marker");
  await evaluate(
    "Object.defineProperty(document, 'body', { configurable: true, get() { throw new Error('entry-unexpected-evaluation'); } })",
  );
  await assert.rejects(() => entryBodyText(evaluate, true), /entry-unexpected-evaluation/);
  await assert.rejects(() => entryBodyText(evaluate), /entry-unexpected-evaluation/);
  await evaluate("delete document.body");
  await evaluate("document.body.textContent = ''");
  console.log(
    "PASS inquiry entry native browser: missing body waits, ready text and errors preserved",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await entryBrowserDriver(inquiryEntryBodyReadiness);
}
