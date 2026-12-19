const privateHandlingPattern = new RegExp(
  [
    "@",
    "https?:",
    "www\\.",
    "\\b(address|street|road|lane|avenue|passport|password|phone|whatsapp|wechat|pin|iban)\\b",
    "access[ -]?code",
    "door[ -]?code",
    "gate[ -]?code",
    "地址",
    "住在",
    "家住",
    "门禁",
    "密码",
    "证件",
    "护照",
    "微信",
    "电话",
    "住址",
    "(?:街|路|弄|栋|单元|室)\\s*\\d",
    "\\d+\\s*(?:号|栋|单元|室)",
    "direcci[oó]n",
    "calle",
    "contrase[nñ]a",
    "tel[eé]fono",
    "adresse",
    "\\brue\\b",
    "mot de passe",
    "t[eé]l[eé]phone",
    "straße",
    "strasse",
    "passwort",
    "telefon",
    "indirizzo",
    "\\bvia\\b",
    "codice",
    "telefono",
    "عنوان",
    "شارع",
    "رمز",
    "هاتف",
  ].join("|"),
  "iu",
);

const documentName =
  /(?:驾照|驾驶证|身份证|居留证|身分證|駕照|駕駛證)|\b(?:licen[cs]e|identity card|photo id|id card)\b/iu;
const disclosure = [
  /(?:刚|已|已经|我)(?:上传|上傳|附上|发送|贴|貼|发来|发给|粘贴|发了)|(?:这是|這是|附件是|下图是)\s*(?:我的|本人的)?(?:驾照|驾驶证|駕駛證|身份证|居留证)|(?:驾照|驾驶证|駕駛證|身份证)(?:号(?:码)?|號(?:碼)?)\s*[:=]?\s*[A-Z0-9-]*\d/iu,
  /(?:照片|影像|扫描件|影本|号码)(?:如下|在附件|见附件)|\[(?:[^\]\n]{0,35})(?:影像|扫描件|照片)(?:[^\]\n]{0,12})\]/u,
  /\b(?:attached (?:is|are|my|a)|(?:i(?:'ve| have)?\s+)(?:attached|uploaded|pasted|sent)|see (?:the |my )?attach(?:ed|ment))\b/iu,
  /\bhere(?:'s| is| are) (?:a (?:photo|copy|scan) of |my (?:licen[cs]e|driv(?:ing|er's?) licen[cs]e|id card))/iu,
  /\b(?:licen[cs]e|id card)\s+(?:number|no\.)\s*[:#=]?\s*[a-z\d]*\d/iu,
];

function disclosedPrivateDocument(value: string) {
  const text = value.normalize("NFKC").replaceAll("’", "'");
  return text
    .split(/[。！？!?，,;；\n]/u)
    .some(
      (clause) => documentName.test(clause) && disclosure.some((pattern) => pattern.test(clause)),
    );
}

/** Conservative heuristic, not a claim of complete personal-data detection.
 * Ordinary service dates, dimensions, counts and budgets are allowed.
 * Contact/credential/address cues and long identifier-like numbers require staff.
 */
export function requiresPrivateHandling(value: string) {
  const text = value
    .normalize("NFKC")
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
  if (
    privateHandlingPattern.test(text) ||
    disclosedPrivateDocument(text) ||
    /data:(?:image\/|application\/pdf)/iu.test(text)
  )
    return true;
  const withoutDates = text
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, "")
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g, "");
  return /(?:\d[ ()-]*){7,}/u.test(withoutDates) || /\b[A-Z]{1,3}\d{6,}\b/i.test(withoutDates);
}
