import { readFile } from "node:fs/promises";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const data = JSON.parse(await readFile(process.argv[2], "utf8"));
  const actor = { id: data.id, headers: new Headers({ authorization: `JWT ${data.token}` }) };
  const result = await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(p, actor, data.command, req),
  );
  console.log("REPLAY_CHILD_RESULT:" + JSON.stringify(result));
} finally {
  await p.destroy();
}
process.exit(0);
