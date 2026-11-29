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

export function primaryImportMessage(result: unknown, inquiryID: number): string | null {
  if (
    !result ||
    typeof result !== "object" ||
    !("issues" in result) ||
    !Array.isArray(result.issues)
  )
    return null;
  const issue = result.issues.find((i) => i && typeof i === "object" && i.inquiryID === inquiryID);
  if (!issue) return null;
  const labels: Record<string, string> = {
    "delivery-recovery-required": "旧邮件发送仍待核实，请先完成发送状态核对后重新预检。",
    "invalid-date": "旧日期异常，请管理员核对原始资料。",
    "cross-team-link": "存在跨团队业务关联，请管理员核对。",
    "missing-team": "咨询缺少团队，请先补齐有效团队。",
    "pending-capacity": "待办事项已达上限，请先处理现有事项。",
  };
  return `接管已阻断：${labels[String(issue.code)] ?? "来源暂不满足接管条件，请管理员重新预检。"}`;
}
