import { gzipSync } from "node:zlib";

export function mediaTar(entries) {
  const blocks = [];
  for (const entry of entries) {
    const bytes = entry.bytes || Buffer.alloc(0);
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, "ascii");
    header.write("0000600\0", 100, "ascii");
    header.write((entry.size ?? bytes.length).toString(8).padStart(11, "0") + "\0", 124, "ascii");
    header.fill(32, 148, 156);
    header.write(entry.type || "0", 156, "ascii");
    header.write("ustar\0", 257, "ascii");
    header.write("00", 263, "ascii");
    if (entry.gnu) header.write("ustar  \0", 257, "ascii");
    const sum = header.reduce((s, b) => s + b, 0);
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
    blocks.push(header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
export const mediaGzip = (entries) => gzipSync(mediaTar(entries));
