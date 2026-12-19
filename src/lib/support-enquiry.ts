// Recognize a whole question about the initial arrival enquiry. Only category names are allowed;
// an extra clause, an identifier or a supplied value keeps the original input under the privacy guard.
const categoryZh =
  "(?:全程|完整|详细|我的)?(?:航班|酒店|行程|护照|证件)(?:号(?:码)?|资料|信息|照片|复印件|详情)?";
const arrivalQuestionZh = new RegExp(
  "^(?:请问)?(?:我?(?:只是|只想|想)?(?:问问?|咨询|了解)(?:一下)?)?(?:初次|首次)?" +
    "(?:落地|抵沪|抵达)(?:接待|服务|协助)?[,， ]*" +
    "(?:是否需要|需要|要不要|要|必须)(?:先)?(?:把)?(?:提供|提交|发送|发|交|上传)?" +
    categoryZh +
    "(?:(?:、|和|及|与)" +
    categoryZh +
    ")*" +
    "(?:都|一起)?(?:发来|发给你们|提供|提交|发送|上传|交)?(?:吗|么)?[?？]?$",
  "u",
);
const categoryEn =
  "(?:(?:my|the|full|complete) )*(?:passport|flight|hotel|itinerary|identity document)(?: details| information| number| photo| copy)?";
const arrivalQuestionEn = new RegExp(
  "^(?:for (?:an? |my )?(?:initial )?arrival (?:enquiry|inquiry|support|assistance),? )" +
    "(?:do i (?:need|have) to|must i|should i) (?:send|share|provide|upload|submit) " +
    categoryEn +
    "(?:(?:, |,? and | or )" +
    categoryEn +
    ")*\\?$",
  "iu",
);

export function receptionQuery(value: string) {
  const text = value.normalize("NFKC").trim();
  if (/[?？]$|[吗么]$|是否|要不要|^请问/u.test(text) && arrivalQuestionZh.test(text))
    return "初次咨询落地服务，需要提供哪些信息？";
  if (arrivalQuestionEn.test(text))
    return "What information is needed for an initial arrival enquiry?";
  return value;
}

const vagueVehicleZh =
  /^(?:请问|你好[,，]?)?(?:我|我们)?(?:想要|需要|想问问?|想咨询|想了解)(?:一点|一些|有关|关于)?(?:用车|车子?|车辆)(?:方面)?的?(?:帮助|协助|服务|问题)[。.!！?？]?$/u;
const vagueVehicleEn =
  /^(?:(?:i|we) (?:need|want) (?:some )?(?:help|assistance) (?:with|regarding)|(?:can|could) you help (?:me|us) with) (?:a |the )?(?:car|vehicle)[.?!]?$/iu;

export function vehicleClarification(text: string, locale: string) {
  const value = text.normalize("NFKC").trim();
  if (!vagueVehicleZh.test(value) && !vagueVehicleEn.test(value)) return;
  if (locale === "zh") return "你想了解租车、办理驾驶资格的步骤，还是其他用车事项？";
  if (locale === "en")
    return "Are you asking about renting a car, the steps for driving eligibility, or another vehicle matter?";
}
