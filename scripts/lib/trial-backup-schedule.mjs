import { backupSlot } from "./trial-backup-config.mjs";
export function backupTick({ state, run, clock = () => new Date(), onFatal = () => {} }) {
  let busy = false;
  return async (force = false) => {
    if (busy) return;
    busy = true;
    let value;
    try {
      value = await state.read();
      const slot = backupSlot(clock());
      const sameSlot = value.lastAttemptSlot === slot;
      const recovering = sameSlot && value.inProgress === true && value.attempts === 1;
      if (!force && value.lastAttemptSlot && value.lastAttemptSlot >= slot && !recovering) return;
      value = {
        ...value,
        lastAttemptSlot: slot,
        attempts: sameSlot ? (value.attempts || 0) + 1 : 1,
        inProgress: true,
        phase: "starting",
      };
      await state.write(value);
      const result = await run();
      await state.write({
        ...value,
        phase: "serving",
        inProgress: false,
        lastSuccess: result?.completedAt,
      });
    } catch (error) {
      if (value)
        await state.write({ ...value, phase: "failed", inProgress: false }).catch(() => {});
      const stage =
        /^Backup cycle failed: (freeze|capture|resume|publish)(\.(space|inventory|dump|archive|compare))?$/.test(
          error.message,
        )
          ? error.message
          : "unknown";
      console.error("Trial backup attempt failed: " + stage);
      if (stage === "Backup cycle failed: resume") onFatal();
    } finally {
      busy = false;
    }
  };
}
