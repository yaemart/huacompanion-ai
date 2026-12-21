"use client";
import { ClosedEnquiry, usePublicNavigation } from "./PublicNavigation";
import { InquiryReceipt } from "./InquiryReceipt";
import { HousekeepingIntakeFields } from "./HousekeepingIntakeFields";
import { homeText } from "@/lib/housekeeping-copy";
import { homeRequestFields, homeProviderFields } from "@/lib/housekeeping";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { services } from "@/lib/content";
import { catalogCities } from "@/lib/catalog-options";
import { locales, localeNames, type Locale } from "@/lib/locales";
import { formText, type FormCopyKey } from "@/lib/form-copy";
import { intakeClosed as intakeResponseClosed, trialFormText } from "@/lib/trial-form-copy";
import {
  validateStep,
  errorStep,
  visibleReviewValues,
  type Values,
  type FormKind,
} from "@/lib/forms";
import { randomClientID } from "@/lib/client-id";
import { Icon } from "./Icon";
export type CatalogSelection = {
  source?: import("@/lib/catalog").CatalogSource;
  summary?: string;
  city?: string;
  error?: string;
};
export function InquiryForm({
  locale,
  kind,
  initialService,
  catalogSelection,
  supportConversation,
  initialValues,
}: {
  locale: Locale;
  kind: FormKind;
  initialService?: string;
  supportConversation?: number;
  initialValues?: Record<string, string>;
  catalogSelection?: CatalogSelection;
}) {
  const navigation = usePublicNavigation();
  const testMode = ["local", "trial"].includes(process.env.NEXT_PUBLIC_FORM_MODE || "");
  const trialMode = process.env.NEXT_PUBLIC_FORM_MODE === "trial";
  const [contactFax, setContactFax] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [saveError, setSaveError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [intakeClosed, setIntakeClosed] = useState(false);
  const unconfirmed = useRef(false);
  const request = useRef<{ key: string; body: string } | null>(null);
  const c = (key: FormCopyKey, _chinese?: string) => formText(locale, key);
  const partner = kind === "apply";
  const [step, setStep] = useState(0),
    [values, setValues] = useState<Values>({
      categories: services.some((s) => s.slug === initialService) ? [initialService!] : [],
      city: catalogSelection?.city || "",
      stayType: "short",
      datesUnknown: false,
      language: localeNames[locale],
      people: "1",
      channel: "email",
      ...initialValues,
    }),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [checked, setChecked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusError = useRef(false);
  useEffect(() => {
    if (!focusError.current || saving || attempted) return;
    focusError.current = false;
    const invalid = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? heading.current)?.focus();
  }, [errors, saving, attempted, step]);
  const paused =
    !partner &&
    !supportConversation &&
    navigation?.intakeOpen === false &&
    (locale === "zh" || locale === "en") &&
    !attempted;
  // Restricted rehearsals exercise the real disabled endpoint. Public deep links retain attribution only.
  const readOnly = paused && !navigation.restrictedTrial;
  if (readOnly && !catalogSelection)
    return (
      <section className="section">
        <h1>{c("Tell us about your plans.")}</h1>
        <ClosedEnquiry locale={locale} />
      </section>
    );
  const labels: Record<string, string> = {
    ...Object.fromEntries(
      [...homeRequestFields, ...homeProviderFields].map((k) => [k, homeText(locale, k)]),
    ),
    organisation: c("Organisation name", "机构名称"),
    city: partner ? c("Service areas", "服务区域") : c("Preferred city", "希望服务的城市"),
    people: c("Number of people", "人数"),
    arrivalDate: c("Expected arrival date", "预计来华日期"),
    industry: c("Industry / products", "行业／产品"),
    purpose: c("Exhibition or visit purpose", "展会或访问目的"),
    flight: c("Flight / train details", "航班／车次"),
    pickup: c("Pickup location", "上车地点"),
    dropoff: c("Drop-off location", "下车地点"),
    luggage: c("Luggage / vehicle needs", "行李／用车需求"),
    checkIn: c("Check-in date", "入住日期"),
    checkOut: c("Check-out date", "退房日期"),
    area: c("Preferred area", "偏好区域"),
    facilities: c("Room type and facilities", "房型与设施"),
    leaseLength: c("Expected lease duration", "预计租期"),
    rentalNeeds: c("Lease and move-in needs", "租赁与入住需求"),
    destinations: c("Destinations", "目的地"),
    interests: c("Interests and travelling companions", "兴趣与同行情况"),
    interpretation: c("Language pair and setting", "翻译语言与场景"),
    arrivalHelp: c("Everyday support needed", "需要的生活协助"),
    medicalHelp: c("Coordination needed (no medical history)", "协调需求（请勿填写病史）"),
    budget: c("Budget range and currency (optional)", "预算范围与币种（可选）"),
    description: c("Anything else to help us understand?", "其他需求说明"),
    name: c("Contact name", "联系人姓名"),
    email: c("Email", "电子邮箱"),
    phone: c("Phone", "电话"),
    contact: c("Additional contact details (optional)", "其他联系方式（可选）"),
    language: c("Communication language", "沟通语言"),
    website: c("Website or public introduction", "官网或公开介绍链接"),
    languages: c("Supported languages", "支持语言"),
    capabilities: c("Service capabilities", "服务能力"),
    hours: c("Operating hours", "营业时段"),
    cooperation: c("Preferred cooperation arrangements", "合作方式"),
    qualification: c("Qualification type and number (if relevant)", "资质类型与编号（如适用）"),
    notes: c("Additional notes", "补充说明"),
  };
  const set = (key: string, value: string | boolean | string[]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });
    setChecked(false);
  };
  const val = (key: string) => (typeof values[key] === "string" ? (values[key] as string) : "");
  const field = (key: string, type = "text", required = false) => (
    <div className={`field ${type === "textarea" ? "full" : ""}`} key={key}>
      <label htmlFor={key}>
        {labels[key]}
        {required && <span className="required"> *</span>}
      </label>
      {key === "city" && !partner ? (
        <select
          id="city"
          value={val("city")}
          onChange={(e) => set("city", e.target.value)}
          aria-required="true"
          aria-invalid={!!errors.city}
          aria-describedby={errors.city ? "city-error" : undefined}
        >
          <option value="">— {labels.city} —</option>
          {catalogCities.map((city) => (
            <option key={city.code} value={city.en}>
              {city[locale]}
            </option>
          ))}
        </select>
      ) : type === "textarea" ? (
        <textarea
          id={key}
          value={val(key)}
          onChange={(e) => set(key, e.target.value)}
          rows={3}
          maxLength={2000}
          aria-invalid={!!errors[key]}
          aria-describedby={errors[key] ? `${key}-error` : undefined}
        />
      ) : (
        <input
          id={key}
          type={type}
          value={val(key)}
          onChange={(e) => set(key, e.target.value)}
          maxLength={key === "email" ? 254 : 300}
          min={type === "number" ? 1 : undefined}
          step={type === "number" ? 1 : undefined}
          autoComplete={["name", "email"].includes(key) ? key : undefined}
          aria-invalid={!!errors[key]}
          aria-describedby={errors[key] ? `${key}-error` : undefined}
        />
      )}{" "}
      {errors[key] && (
        <span className="field-error" id={`${key}-error`}>
          {errors[key]}
        </span>
      )}
    </div>
  );
  const categories = values.categories as string[];
  const steps = partner
    ? [
        c("Organisation", "机构信息"),
        c("Capabilities", "服务能力"),
        c("Contact", "联系方式"),
        c("Review", "核对信息"),
      ]
    : [
        c("Your needs", "服务需求"),
        c("Visit details", "行程细节"),
        c("Stay in touch", "联系方式"),
        c("Review", "核对信息"),
      ];
  const move = (n: number) => {
    setStep(n);
    setErrors({});
    setChecked(false);
    setTimeout(() => heading.current?.focus(), 0);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    if (catalogSelection?.error) {
      setSaveError(catalogSelection.error);
      return;
    }
    const found = validateStep(kind, step, values, locale);
    setErrors(found);
    if (Object.keys(found).length) {
      focusError.current = true;
      return;
    }
    if (step < 3) move(step + 1);
    else if (!testMode) setChecked(true);
    else {
      if (saving || receipt || intakeClosed) return;
      request.current ??= {
        key: randomClientID(),
        body: JSON.stringify({
          kind,
          locale,
          values,
          ...(!supportConversation ? { contactFax } : {}),
          ...(catalogSelection?.source ? { source: catalogSelection.source } : {}),
        }),
      };
      setSaving(true);
      setSaveError("");
      setAttempted(true);
      try {
        const response = await fetch(supportConversation ? "/api/support" : "/api/intake", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": request.current.key,
          },
          body: supportConversation
            ? JSON.stringify({
                action: "confirm",
                id: supportConversation,
                key: request.current.key,
                payload: JSON.parse(request.current.body),
              })
            : request.current.body,
        });
        const result = await response.json();
        if (result === null || typeof result !== "object" || Array.isArray(result))
          throw new Error("Unconfirmed intake response");
        if (!response.ok) {
          if (!supportConversation && intakeResponseClosed(response.status, result)) {
            setIntakeClosed(true);
            setSaveError(
              c(
                unconfirmed.current
                  ? "Submissions are closed. The earlier submission's save status is still unknown. Keep this page and contact the test administrator."
                  : "Submissions are closed. This submission was not saved. Contact the test administrator before trying again.",
              ),
            );
            return;
          }
          if (response.status === 400 && !unconfirmed.current) {
            request.current = null;
            setAttempted(false);
            setErrors(result.fields || {});
            setStep(errorStep(kind, result.fields || {}));
            focusError.current = true;
            setSaveError(
              result.fields?.source || c("Please check the highlighted fields before continuing."),
            );
            return;
          }
          throw new Error("Unconfirmed intake response");
        }
        if (typeof result?.reference !== "string" || !result.reference.trim())
          throw new Error("Unconfirmed intake receipt");
        setReceipt(result.reference);
      } catch {
        unconfirmed.current = true;
        setSaveError(
          c(
            "Saving could not be confirmed. Retry with the same information; do not start a new submission.",
          ),
        );
      } finally {
        setSaving(false);
      }
    }
  };
  const section = (title: string, children: React.ReactNode) => (
    <fieldset className="form-section">
      <legend>{title}</legend>
      <div className="fields">{children}</div>
    </fieldset>
  );
  return (
    <section className="form-page">
      <div className="form-intro">
        <span className="eyebrow">
          {partner
            ? c("BECOME A PARTNER", "申请合作")
            : c("LET’S PLAN YOUR VISIT", "整理您的来华需求")}
        </span>
        <h1>
          {partner
            ? c("Good work starts with a connection.", "好的合作，始于相互了解。")
            : c("Tell us about your plans.", "从您的计划说起。")}
        </h1>
        <p>
          {partner
            ? c(
                "Introduce your organisation and the services you can deliver. Applications are reviewed before any partnership is confirmed.",
                "介绍您的机构与服务能力。申请经审核后再确认合作，不自动公开展示。",
              )
            : c(
                "A few details help us understand what you need. You do not need to have everything decided.",
                "一些初步信息，帮助我们理解您的需要。不必提前确定所有细节。",
              )}
        </p>
        <div className="form-reassurance">
          <Icon name="leaf" />
          <p>
            {c(
              "Clear scope. Thoughtful coordination. Your plans, at your pace.",
              "清楚的范围，用心的协调。按您的节奏，一步步安排。",
            )}
          </p>
        </div>
        {paused && <ClosedEnquiry locale={locale} />}
        <div className="form-preview-note">
          {trialMode
            ? trialFormText(locale, "notice")
            : c(
                testMode
                  ? "Test environment: fictional details only. Data is saved in the test database only when submissions are enabled. No service is booked."
                  : "Preview only: please use fictional details. Nothing entered here is submitted or saved.",
                testMode
                  ? "测试环境：请仅用虚构资料。仅在启用提交时保存到测试数据库，不构成服务预约。"
                  : "仅供预览：请使用虚构测试资料。这里填写的信息不会提交或保存。",
              )}
        </div>
        <Link className="text-link" href={`/${locale}/${partner ? "partners" : "services"}`}>
          ← {partner ? c("About collaboration", "了解合作") : c("Explore services", "了解服务")}
        </Link>
      </div>
      <div className="form-panel">
        <ol className="form-steps">
          {steps.map((s, i) => (
            <li
              key={i}
              className={step === i ? "current" : step > i ? "done" : ""}
              aria-current={step === i ? "step" : undefined}
            >
              <span>{step > i ? "✓" : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
        {catalogSelection && (
          <div
            className="notice"
            role={catalogSelection.error ? "alert" : "status"}
            style={{
              padding: 20,
              border: "1px solid #9aafa5",
              marginBottom: 20,
            }}
          >
            <strong>{c("Selected service", "所选服务")}</strong>
            <p>{catalogSelection.error || catalogSelection.summary}</p>
            <p>
              {c(
                "Hua handles the enquiry. Availability and price require confirmation.",
                "由华伴统一承接咨询，档期和价格需另行确认。",
              )}
            </p>
            {!readOnly && (
              <Link href={`/${locale}/request`}>
                {c("Remove selection and start a general enquiry", "移除选择，重新填写一般咨询")}
              </Link>
            )}
          </div>
        )}
        <form ref={form} onSubmit={submit} noValidate>
          {!supportConversation && (
            <div hidden aria-hidden="true">
              <label htmlFor="contactFax">Leave this field empty</label>
              <input
                id="contactFax"
                name="contactFax"
                type="text"
                value={contactFax}
                onChange={(event) => setContactFax(event.target.value)}
                autoComplete="off"
                tabIndex={-1}
              />
            </div>
          )}
          <fieldset
            className="form-body"
            disabled={readOnly || saving || !!receipt || attempted || !!catalogSelection?.error}
          >
            <div className="form-heading">
              <span className="eyebrow">
                {c("STEP", "步骤")} {step + 1} / 4
              </span>
              <h2 ref={heading} tabIndex={-1}>
                {steps[step]}
              </h2>
              <p>{c("Fields marked * are required.", "标有 * 的为必填项。")}</p>
            </div>
            {step === 0 && (
              <>
                {partner && field("organisation", "text", true)}
                <fieldset className="category-field">
                  <legend>
                    {c("How can we help? Select all that apply.", "服务类别（可多选）")} *
                  </legend>
                  <div className="category-grid">
                    {services.map((s, index) => (
                      <label key={s.slug} className={categories.includes(s.slug) ? "chosen" : ""}>
                        <input
                          type="checkbox"
                          aria-invalid={index === 0 && errors.categories ? true : undefined}
                          aria-describedby={
                            index === 0 && errors.categories ? "category-error" : undefined
                          }
                          checked={categories.includes(s.slug)}
                          onChange={() =>
                            set(
                              "categories",
                              categories.includes(s.slug)
                                ? categories.filter((x) => x !== s.slug)
                                : [...categories, s.slug],
                            )
                          }
                        />
                        <Icon name={s.icon} size={22} />
                        <span>{s.title[locale]}</span>
                      </label>
                    ))}
                  </div>
                  {errors.categories && (
                    <p id="category-error" role="alert" className="field-error">
                      {errors.categories}
                    </p>
                  )}
                </fieldset>
                {field("city", "text", true)}
                <p className="helper">
                  {partner
                    ? c(
                        "List the cities or regions where you can actually deliver services.",
                        "请填写能够实际提供服务的城市或区域。",
                      )
                    : c(
                        "Our initial base is Shanghai. Other cities depend on confirmed resources.",
                        "初期以上海为基地，其他城市根据可确认资源安排。",
                      )}
                </p>
              </>
            )}
            {step === 1 && !partner && (
              <>
                {!(categories.length === 1 && categories[0] === "housekeeping") &&
                  section(
                    c("Travel basics", "基本行程"),
                    <>
                      {field("people", "number", true)}
                      <div className="field">
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={!!values.datesUnknown}
                            onChange={(e) => set("datesUnknown", e.target.checked)}
                          />
                          {c("Dates not decided yet", "日期尚未确定")}
                        </label>
                      </div>
                      {!values.datesUnknown && field("arrivalDate", "date", true)}
                      {field("budget")}
                    </>,
                  )}
                {categories.includes("housekeeping") && (
                  <>
                    <HousekeepingIntakeFields
                      kind="request"
                      locale={locale}
                      values={values}
                      set={set}
                      errors={errors}
                    />
                    {categories.length === 1 && field("budget")}
                  </>
                )}
                {categories.includes("business") &&
                  section(
                    c("Business visit", "商务访问"),
                    <>
                      {field("industry")}
                      {field("purpose", "textarea")}
                    </>,
                  )}
                {categories.includes("transport") &&
                  section(
                    c("Transport", "交通安排"),
                    <>
                      {field("flight")}
                      {field("luggage")}
                      {field("pickup")}
                      {field("dropoff")}
                    </>,
                  )}
                {categories.includes("stays") &&
                  section(
                    c("Accommodation", "住宿安排"),
                    <>
                      <div className="field full">
                        <label htmlFor="stayType">{c("Stay type", "住宿类型")}</label>
                        <select
                          id="stayType"
                          value={val("stayType")}
                          onChange={(e) => set("stayType", e.target.value)}
                        >
                          <option value="short">{c("Hotel / short stay", "酒店／短住")}</option>
                          <option value="long">{c("Long-term rental", "长期租赁")}</option>
                        </select>
                      </div>
                      {values.stayType === "long" ? (
                        <>
                          {field("leaseLength", "text", true)}
                          {field("rentalNeeds", "textarea")}
                          <p className="helper full">
                            {c(
                              "Deposit, lease term, service fees and move-out conditions need separate confirmation.",
                              "押金、租期、服务费及退租条件需单独确认。",
                            )}
                          </p>
                        </>
                      ) : (
                        <>
                          {field("checkIn", "date")}
                          {field("checkOut", "date")}
                        </>
                      )}
                      {field("area")}
                      {field("facilities")}
                    </>,
                  )}
                {categories.includes("travel") &&
                  section(
                    c("Travel interests", "旅行偏好"),
                    <>
                      {field("destinations")}
                      {field("interests", "textarea")}
                    </>,
                  )}
                {categories.includes("interpretation") && field("interpretation", "textarea")}
                {categories.includes("arrival") && field("arrivalHelp", "textarea")}
                {categories.includes("medical") && (
                  <div className="notice compact">
                    {c(
                      "Do not include detailed medical history, records or identification numbers. Only describe the type of coordination needed.",
                      "请勿填写详细病史、病历或证件号码，仅说明所需协调类型。",
                    )}
                    {field("medicalHelp", "textarea")}
                  </div>
                )}
                {field("description", "textarea")}
              </>
            )}
            {step === 1 && partner && (
              <>
                {categories.includes("housekeeping") && (
                  <HousekeepingIntakeFields
                    kind="apply"
                    locale={locale}
                    values={values}
                    set={set}
                    errors={errors}
                  />
                )}
                {field("languages", "text", true)}
                {field("capabilities", "textarea", true)}
                {field("hours")}
                {field("cooperation", "textarea")}
                {field("qualification")}
                {field("notes", "textarea")}
                <p className="helper">
                  {c(
                    "Do not upload certificates here. Any required documents will be requested through a controlled follow-up process.",
                    "此处不上传证件。所需材料将通过后续受控流程收集。",
                  )}
                </p>
              </>
            )}
            {step === 2 && (
              <>
                <div className="fields">
                  {field("name", "text", true)}
                  {field("email", "email", true)}
                  {partner ? (
                    <>
                      {field("phone", "tel", true)}
                      {field("website", "url")}
                    </>
                  ) : (
                    <>
                      <div className="field">
                        <label htmlFor="language">
                          {labels.language}
                          <span className="required"> *</span>
                        </label>
                        <select
                          id="language"
                          value={val("language")}
                          onChange={(e) => set("language", e.target.value)}
                          aria-invalid={!!errors.language}
                          aria-describedby={errors.language ? "language-error" : undefined}
                        >
                          {locales.map((code) => (
                            <option key={code} value={localeNames[code]} lang={code}>
                              {localeNames[code]}
                            </option>
                          ))}
                        </select>
                        {errors.language && (
                          <span className="field-error" id="language-error">
                            {errors.language}
                          </span>
                        )}
                      </div>
                      <div className="field">
                        <label htmlFor="channel">
                          {c("Preferred contact channel", "首选联系渠道")}
                        </label>
                        <select
                          id="channel"
                          value={val("channel")}
                          onChange={(e) => set("channel", e.target.value)}
                        >
                          <option value="email">{c("Email")}</option>
                          <option value="phone">{c("Phone", "电话")}</option>
                          <option value="wechat">WeChat</option>
                          <option value="whatsapp">WhatsApp</option>
                        </select>
                      </div>
                      {field("contact")}
                    </>
                  )}
                </div>
                <p className="helper">
                  {c(
                    "Please do not include passwords, verification codes or identity document numbers.",
                    "请勿填写密码、验证码或证件号码。",
                  )}
                </p>
              </>
            )}
            {step === 3 && (
              <>
                <div className="review-summary">
                  <h3>{c("Your information", "您填写的信息")}</h3>
                  <dl>
                    <dt>{c("Services", "服务类别")}</dt>
                    <dd>
                      {categories
                        .map((s) => services.find((x) => x.slug === s)?.title[locale])
                        .join(" · ")}
                    </dd>
                    {Object.entries(visibleReviewValues(values, kind))
                      .filter(
                        ([k, v]) =>
                          labels[k] &&
                          typeof v === "string" &&
                          v &&
                          !(k === "arrivalDate" && values.datesUnknown) &&
                          !(values.stayType === "long" && ["checkIn", "checkOut"].includes(k)) &&
                          !(
                            values.stayType === "short" &&
                            ["leaseLength", "rentalNeeds"].includes(k)
                          ),
                      )
                      .map(([k, v]) => (
                        <div className="review-row" key={k}>
                          <dt>{labels[k]}</dt>
                          <dd>
                            {k === "city" && !partner
                              ? catalogCities.find((city) => city.en === v)?.[locale] || String(v)
                              : String(v)}
                          </dd>
                        </div>
                      ))}
                    {values.datesUnknown && (
                      <>
                        <dt>{c("Arrival", "抵达日期")}</dt>
                        <dd>{c("Not decided yet", "尚未确定")}</dd>
                      </>
                    )}
                  </dl>
                </div>
                <label className="checkbox-label consent">
                  <input
                    type="checkbox"
                    checked={!!values.consent}
                    onChange={(e) => set("consent", e.target.checked)}
                    aria-invalid={!!errors.consent}
                  />
                  <span>
                    {c("I have read the ", "我已阅读")}
                    <Link href={`/${locale}/privacy`} target="_blank">
                      {c("privacy notice", "隐私说明")}
                    </Link>
                    {trialMode
                      ? trialFormText(locale, "consent")
                      : c(
                          testMode
                            ? " and agree to save this fictional submission in the test database if submissions are enabled."
                            : " and understand this preview does not send or save my information.",
                          testMode
                            ? "，并同意在启用提交时将本次虚构测试信息保存到测试数据库。"
                            : "，并了解本预览不会发送或保存我的信息。",
                        )}
                  </span>
                </label>
                {errors.consent && (
                  <p role="alert" className="field-error">
                    {errors.consent}
                  </p>
                )}
                {checked && (
                  <div role="status" className="preview-result">
                    <b>
                      {c(
                        "Preview check complete — nothing submitted.",
                        "预览检查完成 — 未提交任何信息。",
                      )}
                    </b>
                    <p>
                      {c(
                        "Your entries passed this preview’s checks. This preview did not send a submission or create an enquiry or application.",
                        "填写内容已通过本预览的检查。本预览没有发送提交，也没有创建咨询或合作申请。",
                      )}
                    </p>
                  </div>
                )}
              </>
            )}
            {Object.keys(errors).length > 0 && (
              <p role="alert" className="error-summary">
                {c(
                  "Please check the highlighted fields before continuing.",
                  "请检查提示的字段，再继续。",
                )}
              </p>
            )}
          </fieldset>
          <InquiryReceipt locale={locale} kind={kind} reference={receipt} />
          {saveError && (
            <p role="alert" className="error-summary">
              {saveError}
            </p>
          )}
          {!readOnly && (
            <div className="form-navigation">
              {step > 0 ? (
                <button
                  disabled={saving || !!receipt || attempted || !!catalogSelection?.error}
                  className="back-button"
                  type="button"
                  onClick={() => move(step - 1)}
                >
                  ← {c("Back", "上一步")}
                </button>
              ) : (
                <span />
              )}
              <button
                className="button"
                type="submit"
                disabled={saving || !!receipt || intakeClosed}
              >
                {step === 3
                  ? saving
                    ? c("Saving…", "保存中…")
                    : receipt
                      ? c("Saved", "已保存")
                      : testMode
                        ? c("Submit test request", "提交测试信息")
                        : c("Check preview", "检查预览")
                  : c("Continue", "继续")}
                <Icon name="arrow" size={20} />
              </button>
            </div>
          )}
        </form>
      </div>
    </section>
  );
}
