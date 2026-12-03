import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { executeSQL } from "../db-types";
import { customerAccessReleased } from "./access-release";
import { customerAccessWriteToken } from "./access-trusted";
import type { TxReq } from "./access-types";

/** Only the genuinely new account branch calls this within its creation transaction. */
export async function initializeNativeAccess(p: Payload, customerID: number, req: TxReq) {
  if (!(await customerAccessReleased(p, req))) throw new CrmError("本地验收许可已失效", 503);
  const tx = await req.transactionID;
  if (!tx) throw new CrmError("账户初始化需要事务", 503);
  await executeSQL(p, tx, sql`SELECT pg_advisory_xact_lock(726272)`);
  await p.create({
    collection: "customer-access-cutovers",
    req,
    context: { ...req.context, customerAccessWriteToken },
    data: {
      customer: customerID,
      kind: "native",
      revision: 1,
      baselineDigest: createHash("sha256").update('{"sources":[]}').digest("hex"),
      appliedAt: new Date().toISOString(),
      coverage: [],
      reviewCases: [],
    },
  });
}
