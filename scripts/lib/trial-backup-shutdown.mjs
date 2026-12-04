const stages = [
  "quiesce",
  "abort",
  "waitRun",
  "stopNext",
  "closeGateway",
  "closeStore",
  "removeSignals",
];

export async function resumeBackupWhenOpen({ isClosing, stop, start, ready, record }) {
  if (isClosing()) return;
  await stop();
  if (isClosing()) return;
  const target = await start();
  if (isClosing()) return;
  ready(target);
  await record();
}

export function backupShutdown(actions) {
  if (!actions || stages.some((name) => typeof actions[name] !== "function"))
    throw Error("Backup shutdown configuration rejected");
  let phase = "idle";
  let stage = "idle";
  const failedStages = [];
  const snapshot = () =>
    Object.freeze({ phase, stage, failedStages: Object.freeze([...failedStages]) });
  /** @type {Promise<ReturnType<typeof snapshot>> | undefined} */
  let pending;
  const close = async () => {
    for (const name of stages) {
      stage = name;
      try {
        await actions[name]();
      } catch {
        failedStages.push(name);
      }
    }
    phase = failedStages.length ? "failed" : "closed";
    stage = "done";
    if (failedStages.length) throw Error("Backup shutdown incomplete");
    return snapshot();
  };
  const stop = () => {
    if (pending) return pending;
    phase = "stopping";
    const deferred = Promise.withResolvers();
    pending = deferred.promise;
    pending.catch(() => {});
    void close().then(deferred.resolve, deferred.reject);
    return pending;
  };
  /** @returns {Promise<ReturnType<typeof snapshot> & {timedOut: boolean}>} */
  async function observe(timeoutMs) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000)
      throw Error("Backup shutdown observation rejected");
    if (!pending || phase !== "stopping") return { ...snapshot(), timedOut: false };
    let timer;
    try {
      return await Promise.race([
        pending.then(
          () => ({ ...snapshot(), timedOut: false }),
          () => ({ ...snapshot(), timedOut: false }),
        ),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ ...snapshot(), timedOut: true }), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { stop, snapshot, observe };
}
