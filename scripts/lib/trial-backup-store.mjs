import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { MAX_FILE_BYTES } from "./trial-backup-config.mjs";
export function backupStore(config, readOnly = false) {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: "auto",
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const input = (Key) => ({ Bucket: config.bucket, Key });
  const send = (command, signal) => client.send(command, { abortSignal: signal });
  const read = {
    async get(key, signal) {
      const r = await send(new GetObjectCommand(input(key)), signal);
      if (r.ContentLength > MAX_FILE_BYTES) {
        r.Body?.destroy();
        throw Error("Backup object limit");
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of r.Body) {
        size += chunk.length;
        if (size > MAX_FILE_BYTES) {
          r.Body.destroy();
          throw Error("Backup object limit");
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
    async head(key, signal) {
      const r = await send(new HeadObjectCommand(input(key)), signal);
      return { bytes: r.ContentLength };
    },
    close: () => client.destroy(),
  };
  if (readOnly) return read;
  return {
    ...read,
    putIfAbsent: (key, bytes, signal) =>
      send(
        new PutObjectCommand({
          ...input(key),
          Body: bytes,
          IfNoneMatch: "*",
          ContentType: "application/octet-stream",
        }),
        signal,
      ),
    putIndex: (bytes, signal) =>
      send(
        new PutObjectCommand({
          ...input("latest.json"),
          Body: bytes,
          ContentType: "application/json",
        }),
        signal,
      ),
  };
}
