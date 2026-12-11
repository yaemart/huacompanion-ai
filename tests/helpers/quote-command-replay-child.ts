import { readFile } from "node:fs/promises";
import { quoteCommandPreflight } from "./quote-command-preflight.mjs";

await quoteCommandPreflight();
const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { authenticateCrm } = await import("../../src/server/crm/access");
  const { quoteV3Action } = await import("../../src/server/business/quote-v3-service");
  const login = await p.login({
    collection: "staff",
    data: { email: input.email, password: input.password },
  });
  const actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
  const result = await quoteV3Action(p, actor, JSON.parse(input.body));
  console.log("RESULT_JSON=" + JSON.stringify({ pid: process.pid, result }));
} finally {
  await p.destroy();
}
process.exit(0);
