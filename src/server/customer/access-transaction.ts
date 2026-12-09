import type { Payload } from "payload";
import { transactionSession } from "../db-types";
import type { TxReq } from "./access-types";
import { quoteV3Boundary, quoteV3Scope } from "../business/quote-v3-transaction";
export async function accessTransaction<T>(
  p: Payload,
  mode: "read" | "write" | "cutover",
  fn: (req: TxReq) => Promise<T>,
): Promise<T> {
  quoteV3Boundary(true);
  const id = await p.db.beginTransaction();
  if (!id) throw Error("Transaction required");
  const owner = quoteV3Scope.owner("legacy");
  try {
    const db = transactionSession(p, id).db;
    await db.execute(
      mode === "read"
        ? "SET TRANSACTION ISOLATION LEVEL READ COMMITTED, READ ONLY"
        : "SET TRANSACTION ISOLATION LEVEL READ COMMITTED",
    );
    if (mode === "cutover") await db.execute("SELECT pg_advisory_xact_lock(726280)");
    await db.execute("SELECT pg_advisory_xact_lock(726281)");
    await db.execute("SELECT pg_advisory_xact_lock(726283)");
    await db.execute("SELECT pg_advisory_xact_lock(726272)");
    return await owner.run(async () => {
      const result = await fn({ transactionID: id });
      await p.db.commitTransaction(id);
      return result;
    });
  } catch (error) {
    await p.db.rollbackTransaction(id);
    throw error;
  } finally {
    owner.close();
  }
}
