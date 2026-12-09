import type { Payload, PayloadRequest } from "payload";
import { customerAccessReleased } from "../customer/access-release";

export async function quoteSnapshotReleased(p?: Payload, req?: Partial<PayloadRequest>) {
  const purpose = () => {
    const id = process.env.HUA_QUOTE_SNAPSHOT_RUN_ID ?? "";
    return (
      process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE === "true" &&
      /^[a-f0-9]{32}$/.test(id) &&
      id === process.env.HUA_CRM_RESTORE_RUN_ID
    );
  };
  return purpose() && (await customerAccessReleased(p, req)) && purpose();
}
