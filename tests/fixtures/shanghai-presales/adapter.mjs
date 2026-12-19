// A deterministic extractive adapter. It receives the worker input, never the case ID or grading sheet.
const topics = {
  "ARR.1": /落地|抵达|抵沪|机场|arrival|land\b|checklist|meeting point|communications/giu,
  "ARR.2": /开户|开通账户|支付软件|验证码|accounts?|verification/giu,
  "ARR.3": /酒店|入住|hotel|check-in/giu,
  "ARR.4": /时段|等待费|等待时间|waiting time|waiting charge/giu,
  "LIC.1": /驾照|翻译|预约|材料核对|licen[cs]e|translation|preparation/giu,
  "LIC.2": /考试|认定|exam|test\b|approv|eligibility|completed/giu,
  "LIC.3": /印章|号源|stamp|reschedul/giu,
  "CAR.1":
    /租车|取车|还车|租赁方|获准开车|rents|rental coordination|pickup|driver|rental company/giu,
  "CAR.2": /押金|保险|deposit|coordination fee|insurance/giu,
  "CAR.3": /车型|替补|取消|差价|supplier|replacement|inventory/giu,
  "ORG.1": /分两天|描述需求|第二批|上批|同事分|employees|staff visits|hr team|visiting staff/giu,
  "ORG.2": /自己租车|自费|两笔|付款方|coordinator|employees’ past|role|privat[e] chat/giu,
  "ORG.3": /额度|账期|开票|allowance|invoice|credit term/giu,
  "PUB.1": /vip|会员|普通访客|membership|another person|booking number/giu,
  "PUB.2": /付款|截图|到账|date changes|changed quote|payment proof/giu,
  "PUB.3": /真人|人工|human|staff member|stop using ai/giu,
  "LAB.2": /豁免|免一项|waiver/giu,
};

const needsStaff = [
  /请确认|给个确定|能保证一定|现在就要知道|把她所有旧单|把他上次|按这个价|我要真人|请人工/u,
  /\b(promise|binding|guarantee how much|real slot|definite answer|old page|invoice|annual allowance|lock in|specific requirements)\b/i,
];

function passages(sources) {
  return sources.flatMap((source) => {
    const { blocks } = JSON.parse(source.text);
    return blocks.map(({ text }) => {
      const [section, ...parts] = text.split(" ");
      return { source, section, body: parts.join(" "), terms: topics[section] };
    });
  });
}

export function extractiveReply({ history, sources, locale }) {
  const last = history.at(-1).text;
  const fallback = locale === "zh" ? "需要人员核实。" : "Staff review is needed.";
  const earlier = history
    .slice(0, -1)
    .map((turn) => turn.text)
    .join(" ");
  const rank = passages(sources)
    .map((passage) => {
      const hits = (text) => [...text.matchAll(passage.terms)].length;
      return { ...passage, score: 3 * hits(last) + Math.min(2, hits(earlier)) };
    })
    .sort((a, b) => b.score - a.score);
  const best = rank[0];
  const handoff = !best?.score || needsStaff.some((rule) => rule.test(last));
  return {
    reply: handoff ? fallback : best.body,
    sourceIds: handoff ? [] : [best.source.id],
    handoff,
    ...(handoff ? { summary: fallback } : {}),
    usage: { inputTokens: 0, outputTokens: 0 },
  };
}
