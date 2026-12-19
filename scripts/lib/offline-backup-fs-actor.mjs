import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const fail = () => {
  throw Error("Offline filesystem rejected");
};
const privateStat = (st) => {
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077) fail();
};
const same = (a, b) => {
  if (a.dev !== b.dev || a.ino !== b.ino) fail();
};
const metadata = (st) => ({
  dev: st.dev,
  ino: st.ino,
  uid: st.uid,
  mode: st.mode,
  nlink: st.nlink,
  size: st.size,
  kind: st.isDirectory() ? "directory" : st.isFile() ? "file" : "other",
});

// A dedicated process pins cwd; it never changes its caller's working directory.
function pin(directory, boundary) {
  process.chdir(path.parse(directory).root);
  let cursor = path.parse(directory).root;
  for (const part of directory.slice(cursor.length).split(path.sep).filter(Boolean)) {
    const before = fs.lstatSync(part);
    if (!before.isDirectory() || before.isSymbolicLink()) fail();
    process.chdir(part);
    const after = fs.lstatSync(".");
    same(before, after);
    cursor = path.join(cursor, part);
    if (boundary && (cursor === boundary || cursor.startsWith(boundary + path.sep)))
      privateStat(after);
  }
  const identity = fs.lstatSync(".");
  const check = () => {
    same(identity, fs.lstatSync("."));
    if (fs.realpathSync(".") !== directory) fail();
  };
  check();
  return check;
}
export function operate(request, input = Buffer.alloc(0)) {
  const { op, value, boundary } = request;
  if (typeof value !== "string" || !path.isAbsolute(value) || path.resolve(value) !== value) fail();
  if (
    boundary &&
    (typeof boundary !== "string" ||
      !path.isAbsolute(boundary) ||
      (value !== boundary && !value.startsWith(boundary + path.sep)))
  )
    fail();
  const original = process.cwd();
  try {
    const directoryOp = ["sync", "space"].includes(op);
    const directory = directoryOp ? value : path.dirname(value);
    const check = pin(directory, boundary);
    const name = path.basename(value) || ".";
    let result;
    if (op === "stat") {
      const st = fs.lstatSync(name);
      if (st.isSymbolicLink()) fail();
      result = Buffer.from(JSON.stringify(metadata(st)));
    } else if (op === "read") {
      const before = fs.lstatSync(name);
      const fd = fs.openSync(
        name,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      );
      try {
        const st = fs.fstatSync(fd);
        same(st, before);
        if (
          !st.isFile() ||
          st.nlink !== 1 ||
          st.uid !== process.getuid() ||
          st.mode & 0o077 ||
          st.size > request.limit
        )
          fail();
        const chunks = [];
        let total = 0;
        for (;;) {
          const bytes = Buffer.alloc(Math.min(65536, request.limit + 1 - total));
          const n = fs.readSync(fd, bytes);
          if (!n) break;
          total += n;
          if (total > request.limit) fail();
          chunks.push(bytes.subarray(0, n));
        }
        result = Buffer.concat(chunks);
        same(st, fs.lstatSync(name));
      } finally {
        fs.closeSync(fd);
      }
    } else if (op === "write" || op === "append") {
      privateStat(fs.lstatSync("."));
      const fd = fs.openSync(
        name,
        op === "write"
          ? "wx"
          : fs.constants.O_WRONLY |
              fs.constants.O_APPEND |
              fs.constants.O_NOFOLLOW |
              fs.constants.O_NONBLOCK,
        0o600,
      );
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & 0o077)
          fail();
        if (op === "append" && st.size + input.length > 1048576) fail();
        fs.writeFileSync(fd, input);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      result = Buffer.alloc(0);
    } else if (op === "sync") {
      privateStat(fs.lstatSync("."));
      const fd = fs.openSync(".", fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      result = Buffer.alloc(0);
    } else if (op === "space") {
      privateStat(fs.lstatSync("."));
      if (!/^[a-z-]{1,30}$/.test(request.prefix)) fail();
      const space = fs.statfsSync(".");
      if (space.bavail * space.bsize < request.minimumBytes) fail();
      const child = fs.mkdtempSync(request.prefix);
      result = Buffer.from(JSON.stringify({ name: child, stat: metadata(fs.lstatSync(child)) }));
    } else if (op === "remove") {
      privateStat(fs.lstatSync("."));
      fs.unlinkSync(name);
      result = Buffer.alloc(0);
    } else if (op === "publish") {
      privateStat(fs.lstatSync("."));
      if (!/^[A-Z]+$/.test(request.target)) fail();
      fs.linkSync(name, request.target);
      fs.unlinkSync(name);
      result = Buffer.alloc(0);
    } else fail();
    check();
    return result;
  } finally {
    process.chdir(original);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const request = JSON.parse(process.argv[2]);
    const input = request.op === "write" ? fs.readFileSync(0) : Buffer.alloc(0);
    if (input.length > 67108864) fail();
    fs.writeFileSync(1, operate(request, input));
  } catch (error) {
    const code =
      typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "EREJECTED";
    fs.writeFileSync(2, JSON.stringify({ code }));
    process.exitCode = 1;
  }
}
