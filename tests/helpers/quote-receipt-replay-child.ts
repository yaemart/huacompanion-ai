import { readFile } from "node:fs/promises";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { authenticateCrm } from "../../src/server/crm/access";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { readQuoteV3Receipt } from "../../src/server/business/quote-v3-receipts";

assertCrmTarget(process.env.DATABASE_URL ?? "");
const fixture = JSON.parse(await readFile(process.argv[2], "utf8")) as {
  email: string;
  password: string;
  body: string;
};
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const login = await p.login({
    collection: "staff",
    data: { email: fixture.email, password: fixture.password },
  });
  const actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
  const result = await quoteV3Transaction(
    p,
    (req) => readQuoteV3Receipt(p, actor, fixture.body, req),
    { readOnly: true },
  );
  console.log(`RESULT_JSON=${JSON.stringify({ pid: process.pid, result })}`);
} finally {
  await p.destroy();
}
process.exit(0);
