export type SupportDraft = { key: string; text: string; handoff?: "en" | "zh" };

export function handoffMessage(locale: "en" | "zh", text: string) {
  const request = locale === "zh" ? "请转人工。" : "Please connect me with a human agent.";
  return text.trim() ? request + "\n" + text.trim() : "";
}

export function recoverMessage(raw: string | null): SupportDraft | null {
  try {
    const v = JSON.parse(raw || "null");
    if (
      typeof v?.text !== "string" ||
      v.text.length > 4000 ||
      typeof v.key !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v.key) ||
      (v.handoff !== undefined && v.handoff !== "en" && v.handoff !== "zh")
    )
      return null;
    return { key: v.key, text: v.text, ...(v.handoff && { handoff: v.handoff }) };
  } catch {
    return null;
  }
}
