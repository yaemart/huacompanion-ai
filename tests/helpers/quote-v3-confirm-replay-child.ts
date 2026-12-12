import { readFile } from "node:fs/promises";
import { quoteCommandPreflight } from "./quote-command-preflight.mjs";

await quoteCommandPreflight();
const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { authenticateQuoteV3Customer } = await import("../../src/server/customer/quote-v3-auth");
  const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
  const principal = await authenticateQuoteV3Customer(p, new Headers({ cookie: input.cookie }));
  const result = await confirmQuoteV3(p, principal, JSON.parse(input.body));
  console.log("RESULT_JSON=" + JSON.stringify({ pid: process.pid, result }));
} finally {
  await p.destroy();
}
process.exit(0);
