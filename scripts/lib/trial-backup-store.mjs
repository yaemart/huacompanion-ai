import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { MAX_FILE_BYTES } from "./trial-backup-config.mjs";
import { boundBackupResponse } from "./trial-backup-response.mjs";
export function backupStore(
  config,
  readOnly = false,
  makeClient = (options) => new S3Client(options),
) {
  const client = makeClient({
    endpoint: config.endpoint,
    region: "auto",
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const input = (Key) => ({ Bucket: config.bucket, Key });
  const send = (command, signal, limit, head = false) => {
    if (limit !== undefined)
      command.middlewareStack.add(
        (next) => async (args) => {
          const result = await next(args);
          boundBackupResponse(result.response, limit, signal, head);
          return result;
        },
        { name: "trialBackupReadLimit", step: "deserialize", priority: "low" },
      );
    return client.send(command, { abortSignal: signal });
  };
  const read = {
    async get(key, signal, maxBytes = MAX_FILE_BYTES) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_FILE_BYTES)
        throw Error("Backup object limit");
      signal?.throwIfAborted();
      const r = await send(new GetObjectCommand(input(key)), signal, maxBytes);
      try {
        signal?.throwIfAborted();
        const chunks = [];
        for await (const chunk of r.Body) {
          signal?.throwIfAborted();
          chunks.push(chunk);
        }
        signal?.throwIfAborted();
        return Buffer.concat(chunks);
      } finally {
        r.Body?.destroy();
      }
    },
    async head(key, signal) {
      const r = await send(new HeadObjectCommand(input(key)), signal, 16384, true);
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
