import type { Locale } from "./locales.ts";

const copy = {
  notice: {
    en:
      "Restricted testing: use fictional details only. Submission availability is controlled by " +
      "this test environment. A reference appears only after saving is confirmed. No real booking or payment.",
    zh: "受限测试：仅使用虚构资料。能否提交取决于测试环境设置；确认保存后才会显示编号，不构成真实预约或付款。",
  },
  consent: {
    en: " and agree to store this fictional test information in the restricted test environment if submission is enabled.",
    zh: "，并同意在提交功能启用时将本次虚构测试信息保存在受限测试环境。",
  },
  saved: {
    en: "Test submission saved in the restricted test environment.",
    zh: "测试信息已保存到受限测试环境。",
  },
  receipt: {
    en: "This is a fictional test record, not a real booking, payment or service commitment.",
    zh: "这是虚构测试记录，不代表真实预约、付款或服务承诺。",
  },
  privacy: {
    en:
      "This restricted test environment is for fictional records accessible only to authorised staff. " +
      "Do not enter real customer details, identity documents, medical records or payment credentials. " +
      "Submission is subject to environment controls; only a confirmed receipt establishes saving. " +
      "Test backups may retain copies. Operating identity and material handling rules still require approval.",
    zh:
      "受限测试环境仅用于虚构记录，仅授权员工可访问。请勿填写真实客户资料、证件、病历或支付凭据。" +
      "提交受环境设置控制，只有明确回执才表示保存已确认。测试备份可能保留副本；经营主体及材料处理规则仍待确认。",
  },
  closed: {
    en:
      "Submission is currently closed. This attempt was not processed. If an earlier attempt has an unknown " +
      "result, keep its original information and request key for verification; do not create a new submission.",
    zh: "提交入口当前未开放，本次请求未处理。若此前提交结果未知，请保留原信息和原请求键等待核实，不要创建新提交。",
  },
} as const;

export function trialFormText(locale: Locale, key: keyof typeof copy): string {
  return copy[key][locale === "zh" ? "zh" : "en"];
}

export function intakeClosed(status: number, result: unknown): boolean {
  return (
    status === 503 &&
    typeof result === "object" &&
    result !== null &&
    "code" in result &&
    result.code === "INTAKE_DISABLED"
  );
}
