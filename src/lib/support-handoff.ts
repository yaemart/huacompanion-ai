import { requiresPrivateHandling } from "./support-privacy.ts";
import { receptionQuery } from "./support-enquiry.ts";

const humanRole =
  "(?:a |an |the |your )?(?:human(?! resources?\\b)(?: agent)?|person|agent|representative|staff member|real person|live agent)";
const directRequest = [
  /^(?:麻烦|请问|可以|能否|能不能|请|现在|先|帮我|给我|我想|我需要|我要|我希望|让我|跟|和|找|转接|转|接通|安排|一位|个|联系|叫|用|\s)*(?:真人|人工(?:客服|接待|服务)?)(?:[吧吗呢啊]?|(?:帮我|沟通|处理|核查|核实|接手|回复|交流|联系|接待|说话|聊).*)$/u,
  /^(?:请|我要|我想|现在|先|请先|请你)?(?:停止|停用|关闭|不要再?用|不用|别用)\s*ai(?:了|回复|处理|接待|回答|我|的|消息|这段对话|本次对话|\s)*$/iu,
  new RegExp(
    "^(?:(?:can|could|may) i |i(?: would like| want| need|'d like| still want) to |please |let me )" +
      "(?:speak|talk|chat) (?:to|with) " +
      humanRole +
      "\\b",
    "iu",
  ),
  new RegExp(
    "^(?:(?:can|could|would) you (?:please )?|please )?(?:get me |(?:connect|transfer|put) me (?:through )?(?:to|with) )" +
      humanRole +
      "\\b",
    "iu",
  ),
  new RegExp(
    "^(?:please |i (?:still )?(?:want|need) |i(?:'d| would) like )" +
      humanRole +
      "(?: (?:now|please|to (?:reply|answer|help|respond)(?: me)?))?$",
    "iu",
  ),
  /^(?:please )?(?:stop using ai|turn off ai|stop ai processing|do not use ai|don't use ai|i (?:do not|don't) consent to ai|i withdraw (?:my )?(?:ai )?consent)\b/iu,
  /^(?:human|human agent|live agent|real person)(?: please)?$/iu,
];

export function requestsHumanSupport(value: string) {
  return value
    .normalize("NFKC")
    .replaceAll("’", "'")
    .split(/[。.?!！？;；,，\n]+/u)
    .some((clause) => directRequest.some((pattern) => pattern.test(clause.trim())));
}

const courtesyOnly =
  /^(?:谢谢(?:你|您)?|好的|收到|多谢|thanks(?: a lot)?|thank you(?: very much)?|ok(?:ay)?)[。.!！\s]*$/iu;

type Message = { author: string; visibility: string; text: string; citations?: unknown };
type Topic = readonly [RegExp, string];

const serviceTopics: Topic[] = [
  [/租车|租赁|出租方|\brent(?:al|ing)?\b|pickup and return/iu, "租车协调"],
  [/驾照|驾驶|licen[cs]e|driving eligibility/iu, "驾驶资格协助"],
  [/落地|抵达|抵沪|\barrival\b/iu, "抵达接待"],
  [/家政|清洁|cleaning|housekeeping/iu, "家政服务"],
  [/展会|exhibition/iu, "展会服务"],
];
const reviewTopics: Topic[] = [
  [/初次咨询落地服务|initial arrival enquiry/iu, "初询所需资料"],
  [/接待|能否都接|人员|meet me|staffing|teams\b|arrivals?|arrive\b/iu, "接待人员与时段"],
  [/地点|meeting point|locations?/iu, "会合地点"],
  [/报价|总价|quote|total\b|final price/iu, "正式报价"],
  [/等待费|waiting (?:time|fee|charge)/iu, "等待费用"],
  [/驾照|驾驶资格|合法开车|driving eligib|drive legally/iu, "个人驾驶资格"],
  [/印章|translation stamp/iu, "翻译印章要求"],
  [/预约|号源|appointment|(?:real|available) slot/iu, "预约号源"],
  [/押金|deposit/iu, "押金条款"],
  [/退款|退还|refund|get back/iu, "退还金额与时间"],
  [/车型|座车|库存|车辆|lock in a car|vehicle|car availability/iu, "车辆可用性"],
  [/保险|保单|insurance|rental policy/iu, "保单承保范围"],
  [/取消|替补|替换|另一家|cancel|replacement/iu, "供应商取消或替换"],
  [/差价|价差|price difference/iu, "差价承担"],
  [/旧单|查看权|旧记录|她所有|past orders/iu, "业务查看授权"],
  [/代公司|批准人|代表权|authorized representative/iu, "企业代表确认权"],
  [/开票|invoice|invoicing/iu, "开票主体"],
  [/公司.{0,5}(?:报价|总价)|company (?:quote|total)/iu, "企业报价"],
  [/币种|currency|euros?/iu, "报价币种"],
  [/账期|days to pay|payment term/iu, "付款账期"],
  [
    /旧对话|员工.{0,8}对话|他上次说|同事.{0,15}(?:聊天|对话)|colleague.{0,12}chat/iu,
    "会话访问授权",
  ],
  [/企业额度|年度额度|allowance/iu, "企业额度"],
  [/会员|年费|年卡|全年|annual pass|membership/iu, "会员费用与条款"],
  [/打折|折扣|折|discount/iu, "折扣适用范围"],
  [/导盲犬|guide dog|service dog/iu, "导盲犬接待要求及场地核实"],
  [/豁免|免.{0,4}材料|document waiver/iu, "材料豁免"],
];
const details: Topic[] = [
  [/周一|星期一|\bmonday\b/iu, "周一"],
  [/周二|星期二|\btuesday\b/iu, "周二"],
  [/周三|星期三|\bwednesday\b/iu, "周三"],
  [/周四|星期四|\bthursday\b/iu, "周四"],
  [/周五|星期五|\bfriday\b/iu, "周五"],
  [/周六|星期六|\bsaturday\b/iu, "周六"],
  [/周日|周天|星期[天日]|\bsunday\b/iu, "周日"],
  [/明天|明早|明晚|\btomorrow\b/iu, "明天"],
  [/本月|这个月|this month/iu, "本月"],
  [/午夜|凌晨零点|midnight/iu, "午夜"],
  [/早上|明早|上午|\bmorning\b/iu, "上午"],
  [/晚上|明晚|晚间|\bevenings?\b/iu, "晚间"],
  [/两个不同地点|不同地点|different locations/iu, "多个地点"],
  [/欧元|\beuros?\b|\bEUR\b/iu, "欧元"],
  [/美元|\bUSD\b/iu, "美元"],
  [/人民币|\bCNY\b|\bRMB\b/iu, "人民币"],
  [/母公司|parent company/iu, "母公司"],
  [/上海以外|上海市外|outside shanghai/iu, "上海市外"],
];

function labels(text: string, topics: Topic[]) {
  return topics.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

// Only enumerated topics, small quantities with a business unit, and coarse time windows enter a staff summary.
function suppliedDetails(text: string) {
  const result = labels(text, details);
  const words = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
  ];
  const units: Record<string, string> = {
    people: "人",
    colleagues: "人",
    visitors: "人",
    arrivals: "次抵达",
    evenings: "晚",
    seats: "座",
    seater: "座",
    days: "天",
  };
  for (const m of text.matchAll(
    /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)[ -](?:different )?(people|colleagues|visitors|arrivals|evenings|seats|seater|days)\b/giu,
  )) {
    const n = words.indexOf(m[1].toLowerCase());
    result.push((n < 0 ? String(Number(m[1])) : String(n)) + units[m[2].toLowerCase()]);
  }
  for (const m of text.matchAll(
    /(?<![\d一二两三四五六七八九十])(\d{1,3}|[一二两三四五六七八九十]{1,3})(座|位|人|晚|天)(上午|下午|晚上)?/gu,
  )) {
    result.push(m[1] + m[2] + (m[3] ?? ""));
  }
  return [...new Set(result)].slice(0, 7);
}

function privateTopic(text: string) {
  return /驾照|驾驶证|駕照|駕駛證|licen[cs]e/iu.test(text) ? "驾驶资格材料" : "私密资料";
}

const evidenceNotes = {
  changed: "拟引用版本已变化，请重新核实。",
  uncited: "本轮没有可用于回答的引用。",
} as const;
export type HandoffContext = { evidence?: keyof typeof evidenceNotes; previous?: string | null };

export function handoffSummary(messages: Message[], context: HandoffContext = {}) {
  const publicMessages = messages.filter((m) => m.visibility === "public");
  const visible = publicMessages
    .slice(publicMessages.findLastIndex((m) => m.author === "staff") + 1)
    .map((m) => (m.author === "customer" ? { ...m, text: receptionQuery(m.text) } : m));
  const last = visible.findLast((m) => m.author === "customer");
  if (last && requiresPrivateHandling(last.text)) return "待核：" + privateTopic(last.text) + "。";
  const answered = visible.findLastIndex(
    (m) => m.author === "ai" && Array.isArray(m.citations) && m.citations.length > 0,
  );
  const previousAnswer = visible[answered];
  const previousQuestion = visible.slice(0, answered).findLast((m) => m.author === "customer");
  const asked = previousQuestion ? labels(previousQuestion.text, serviceTopics) : [];
  const covered = previousAnswer
    ? labels(previousAnswer.text, serviceTopics).filter((label) => asked.includes(label))
    : [];
  const pending = visible
    .slice(answered + 1)
    .filter((m) => m.author === "customer" && !courtesyOnly.test(m.text.trim()))
    .slice(-3);
  const subjects = pending.flatMap(({ text }) => {
    if (requiresPrivateHandling(text)) return [privateTopic(text)];
    const recognized = labels(text, reviewTopics);
    return recognized.length ? recognized : labels(text, serviceTopics);
  });
  const detailMessage = pending.findLast(
    (m) => !requestsHumanSupport(m.text) || suppliedDetails(m.text).length > 0,
  );
  const facts =
    detailMessage && !requiresPrivateHandling(detailMessage.text)
      ? suppliedDetails(detailMessage.text)
      : [];
  const evidence = context.evidence
    ? evidenceNotes[context.evidence]
    : Object.values(evidenceNotes).find((note) => context.previous?.endsWith("\n依据：" + note));
  return (
    [
      "已答：" +
        (covered.join("、") || (previousAnswer ? "见最近有引用的公开答复" : "暂无有来源的答复")),
      "待核：" + ([...new Set(subjects)].join("、") || "请人员查看本会话的接待请求"),
      "客户已给：" + (facts.join("、") || "无须另行转录的信息"),
    ].join("。\n") +
    "。" +
    (evidence ? "\n依据：" + evidence : "")
  );
}
