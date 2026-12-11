import { readFile } from "node:fs/promises";
import { getPayload } from "payload";
import config from "../../src/payload.config";
import { authenticateCrm } from "../../src/server/crm/access";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const p = await getPayload({ config });
try {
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
