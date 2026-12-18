import path from "node:path";
import { parseReaderRecord } from "./trial-backup-reader-config.mjs";
import { BATCH_PATTERN, verifyBackupRead } from "./trial-backup-verify.mjs";
import { FILE_NAMES, sha256 } from "./trial-backup-config.mjs";
import {
  privateDirectory,
  readPrivate,
  writePrivate,
  ownedSpace,
  syncDirectory,
  commitMarker,
  existsPrivate,
} from "./offline-backup-files.mjs";

function approvalRecord(bytes) {
  const r = parseReaderRecord(bytes);
  const keys = [
    "version",
    "kind",
    "operationID",
    "sourceSHA",
    "b0",
    "previousBatch",
    "lastSuccess",
    "batch",
    "completeSHA256",
  ];
  if (
    Object.keys(r).sort().join() !== keys.sort().join() ||
    r.version !== 1 ||
    r.kind !== "synthetic-v1" ||
    typeof r.operationID !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(r.operationID) ||
    typeof r.sourceSHA !== "string" ||
    !/^[a-f0-9]{40}$/.test(r.sourceSHA) ||
    typeof r.batch !== "string" ||
    !BATCH_PATTERN.test(r.batch) ||
    typeof r.completeSHA256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(r.completeSHA256) ||
    (r.previousBatch !== null &&
      (typeof r.previousBatch !== "string" || !BATCH_PATTERN.test(r.previousBatch)))
  )
    throw Error("Offline approval rejected");
  for (const time of [r.b0, r.lastSuccess])
    if (typeof time !== "string" || new Date(time).toISOString() !== time)
      throw Error("Offline timestamp rejected");
  return { ...r, mode: "verify" };
}
function bound(receipt, record) {
  if (receipt.batch !== record.batch || receipt.completeSHA256 !== record.completeSHA256)
    throw Error("Offline batch rejected");
}
export async function materialize({
  approval,
  input,
  parent,
  signal = AbortSignal.timeout(60000),
}) {
  signal.throwIfAborted();
  const approvalBytes = await readPrivate(approval, 16384);
  const record = approvalRecord(approvalBytes);
  await privateDirectory(input);
  await privateDirectory(parent);
  const captured = new Map();
  let closed = false;
  const read = async (key, limit) => {
    if (
      closed ||
      !(
        key === "latest.json" ||
        key === record.batch + "/complete.json" ||
        FILE_NAMES.some((name) => key === record.batch + "/" + name)
      )
    )
      throw Error("Offline object rejected");
    const bytes = await readPrivate(path.join(input, key), limit, input);
    if (captured.has(key) && !captured.get(key).equals(bytes))
      throw Error("Offline object changed");
    captured.set(key, bytes);
    return bytes;
  };
  const store = {
    get: (key, _signal, limit) => read(key, limit),
    head: async (key) => ({ bytes: (await read(key)).length }),
    close: async () => {
      closed = true;
    },
  };
  let receipt;
  try {
    receipt = await verifyBackupRead(store, record, { signal });
    bound(receipt, record);
  } finally {
    await store.close();
  }
  signal.throwIfAborted();
  const work = await ownedSpace(parent, "bundle-", 256 * 1024 * 1024);
  await writePrivate(path.join(work.directory, "INCOMPLETE"), "synthetic-v1\n");
  const contents = {
    "approval.json": approvalBytes,
    "latest.json": captured.get("latest.json"),
    "complete.json": captured.get(record.batch + "/complete.json"),
    ...Object.fromEntries(
      FILE_NAMES.map((name) => [name, captured.get(record.batch + "/" + name)]),
    ),
  };
  for (const [name, bytes] of Object.entries(contents)) {
    signal.throwIfAborted();
    await work.check();
    await writePrivate(path.join(work.directory, name), bytes);
  }
  const receiptBytes = Buffer.from(JSON.stringify({ ...receipt, kind: "synthetic-v1" }));
  await writePrivate(path.join(work.directory, "receipt.json"), receiptBytes);
  await work.check();
  await syncDirectory(work.directory);
  signal.throwIfAborted();
  await commitMarker(work.directory, "COMPLETE", Buffer.from(sha256(receiptBytes)), signal);
  return { directory: work.directory, receipt };
}
export async function readPackage(directory, signal = AbortSignal.timeout(60000)) {
  signal.throwIfAborted();
  await privateDirectory(directory);
  if (await existsPrivate(path.join(directory, "INVALID"))) throw Error("Offline package invalid");
  const receiptBytes = await readPrivate(path.join(directory, "receipt.json"), 16384);
  const seal = await readPrivate(path.join(directory, "COMPLETE"), 64);
  if (seal.toString() !== sha256(receiptBytes)) throw Error("Offline seal rejected");
  const storedReceipt = JSON.parse(receiptBytes);
  if (storedReceipt.kind !== "synthetic-v1") throw Error("Offline kind rejected");
  const record = approvalRecord(await readPrivate(path.join(directory, "approval.json"), 16384));
  /** @type {Record<string, Buffer>} */
  const files = {};
  for (const name of [...FILE_NAMES, "latest.json", "complete.json"])
    files[name] = await readPrivate(path.join(directory, name));
  const get = async (key, _signal, limit = 16384) => {
    const name =
      key === "latest.json"
        ? key
        : key.startsWith(record.batch + "/")
          ? key.slice(record.batch.length + 1)
          : "";
    if (!Object.hasOwn(files, name) || files[name].length > limit)
      throw Error("Offline key rejected");
    return files[name];
  };
  const receipt = await verifyBackupRead(
    { get, head: async (key) => ({ bytes: (await get(key, signal, 67108864)).length }) },
    record,
    { signal },
  );
  bound(receipt, record);
  if (!("sourceSHA" in receipt)) throw Error("Offline receipt incomplete");
  for (const key of ["batch", "sourceSHA", "indexSHA256", "completeSHA256", "operationID"])
    if (receipt[key] !== storedReceipt[key]) throw Error("Offline receipt rejected");
  if (await existsPrivate(path.join(directory, "INVALID"))) throw Error("Offline package invalid");
  return { record, receipt, files };
}
