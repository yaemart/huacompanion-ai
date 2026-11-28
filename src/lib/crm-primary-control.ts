export function beijingInput(utc: string) {
  return new Date(Date.parse(utc) + 8 * 3600000).toISOString().slice(0, 16);
}
export function beijingUTC(input: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input)) throw new Error("请选择有效的北京时间");
  const date = new Date(input + ":00+08:00");
  if (!Number.isFinite(date.getTime()) || beijingInput(date.toISOString()) !== input)
    throw new Error("请选择有效的北京时间");
  return date.toISOString();
}
export function primaryBaseline(
  data: Record<string, unknown> | undefined,
  saved: {
    nextFollowUp: string | null;
    legacyFollowUps: unknown;
    context: { kind: string; id?: number; updatedAt?: string };
  },
) {
  return {
    ...data,
    nextFollowUp: saved.nextFollowUp,
    followUps: saved.legacyFollowUps,
    updatedAt: saved.context.updatedAt,
  };
}

export function canArrangePrimary(snapshot: {
  state: string;
  currentTask: unknown;
  nextFollowUp: string | null;
}) {
  return (
    !snapshot.currentTask &&
    (snapshot.state === "managed" || (snapshot.state === "unmapped" && !snapshot.nextFollowUp))
  );
}
