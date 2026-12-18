import { createGunzip } from "node:zlib";
import path from "node:path";
import { ownedSpace, writePrivate } from "./offline-backup-files.mjs";
import { MAX_FILE_BYTES, sha256 } from "./trial-backup-config.mjs";

const fail = () => {
  throw Error("Offline media rejected");
};
const zero = (bytes) => bytes.every((b) => b === 0);
function text(bytes) {
  const end = bytes.indexOf(0);
  if (end >= 0 && !zero(bytes.subarray(end))) fail();
  const value = end < 0 ? bytes : bytes.subarray(0, end);
  if (value.some((b) => b > 127)) fail();
  return value.toString("ascii");
}
function octal(bytes) {
  const value = bytes
    .toString("ascii")
    .replace(/[\0 ]+$/g, "")
    .trim();
  if (!/^[0-7]+$/.test(value)) fail();
  const n = Number.parseInt(value, 8);
  if (!Number.isSafeInteger(n)) fail();
  return n;
}
function member(header) {
  const expected = octal(header.subarray(148, 156));
  const actual = header.reduce((sum, b, i) => sum + (i >= 148 && i < 156 ? 32 : b), 0);
  const format = header.subarray(257, 265);
  const standard = format.equals(Buffer.from("ustar\0" + "00", "ascii"));
  const gnu = format.equals(Buffer.from("ustar  \0", "ascii"));
  if (
    expected !== actual ||
    (!standard && !gnu) ||
    text(header.subarray(345, 500)) !== "" ||
    text(header.subarray(157, 257)) !== ""
  )
    fail();
  const name = text(header.subarray(0, 100));
  const type = String.fromCharCode(header[156]);
  const size = octal(header.subarray(124, 136));
  if (size > MAX_FILE_BYTES) fail();
  if ((name === "./" || name === ".") && type === "5" && size === 0) return { root: true, size };
  const filename = name.startsWith("./") ? name.slice(2) : name;
  if (!["0", "\0"].includes(type) || !/^[a-f0-9-]+\.webp$/.test(filename)) fail();
  return { filename, size };
}

export async function unpackMedia(bytes, parent, inventory, signal = AbortSignal.timeout(60000)) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length > MAX_FILE_BYTES ||
    !inventory ||
    typeof inventory !== "object" ||
    Array.isArray(inventory)
  )
    fail();
  const names = Object.keys(inventory);
  if (names.length > 10000) fail();
  for (const name of names) {
    const f = inventory[name];
    if (
      !/^[a-f0-9-]+\.webp$/.test(name) ||
      !f ||
      !Number.isSafeInteger(f.bytes) ||
      f.bytes < 0 ||
      f.bytes > MAX_FILE_BYTES ||
      typeof f.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(f.sha256)
    )
      fail();
  }
  signal.throwIfAborted();
  const work = await ownedSpace(parent, "media-");
  const stream = createGunzip();
  const iterator = stream[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0);
  let offset = 0;
  let expanded = 0;
  const abort = () => stream.destroy(Error("Offline media interrupted"));
  signal.addEventListener("abort", abort, { once: true });
  stream.end(bytes);
  const read = async (n, eof = false) => {
    const result = Buffer.alloc(n);
    let count = 0;
    while (count < n) {
      signal.throwIfAborted();
      if (offset === chunk.length) {
        const next = await iterator.next();
        if (next.done) {
          if (eof && count === 0) return null;
          fail();
        }
        chunk = next.value;
        offset = 0;
        expanded += chunk.length;
        if (expanded > 1024 * 1024 * 1024 + 10002 * 1024) fail();
      }
      const take = Math.min(n - count, chunk.length - offset);
      chunk.copy(result, count, offset, offset + take);
      offset += take;
      count += take;
    }
    return result;
  };
  try {
    const seen = new Set();
    let root = false;
    let total = 0;
    for (;;) {
      const header = await read(512);
      if (zero(header)) {
        if (!zero(await read(512))) fail();
        for (;;) {
          const rest = await read(512, true);
          if (rest === null) break;
          if (!zero(rest)) fail();
        }
        break;
      }
      const item = member(header);
      if (item.root) {
        if (root) fail();
        root = true;
        continue;
      }
      if (seen.has(item.filename) || seen.size >= 10000 || !Object.hasOwn(inventory, item.filename))
        fail();
      total += item.size;
      if (total > 1024 * 1024 * 1024) fail();
      const content = await read(item.size);
      const padding = await read((512 - (item.size % 512)) % 512);
      if (
        !zero(padding) ||
        inventory[item.filename].bytes !== content.length ||
        inventory[item.filename].sha256 !== sha256(content)
      )
        fail();
      await work.check();
      signal.throwIfAborted();
      await writePrivate(path.join(work.directory, item.filename), content);
      seen.add(item.filename);
    }
    if (seen.size !== names.length) fail();
    signal.throwIfAborted();
    return work.directory;
  } finally {
    signal.removeEventListener("abort", abort);
    stream.destroy();
  }
}
