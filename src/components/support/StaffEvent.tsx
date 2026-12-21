const actions: Record<string, string> = {
  assign: "已调整团队或负责人",
  takeover: "已由人工接手",
  resolve: "已标记为解决",
  resume: "已恢复 AI 接待",
  followup: "已更新跟进时间",
};

export function StaffEvent({ text }: { text: string }) {
  let label = "";
  try {
    const event = JSON.parse(text);
    if (typeof event?.action === "string" && Object.hasOwn(actions, event.action))
      label = actions[event.action];
  } catch {
    // Earlier system events can be plain text.
  }
  return label ? (
    <details>
      <summary>{label} · 查看详情</summary>
      <p>{text}</p>
    </details>
  ) : (
    <p>{text}</p>
  );
}
