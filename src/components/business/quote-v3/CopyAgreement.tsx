import {
  blankRole,
  emptyAgreement,
  manualParty,
  paymentChange,
  paymentLabels,
  roleLabels,
  type Agreement,
  type Choice,
  type Directory,
  type Method,
  type Role,
} from "./copy-agreement";

type Props = {
  agreement?: Agreement;
  directory: Directory;
  executor?: Choice;
  change: (a: Agreement) => void;
};
function kindLabel(key: string) {
  const kind = key.split("/").at(-1)?.split(":")[0];
  if (kind === "staff") return "员工";
  if (kind === "provider") return "服务商";
  return kind === "company" ? "公司" : "手填待审核";
}
function textField(label: string, value: string, set: (value: string) => void, maxLength = 2000) {
  return (
    <label>
      {label}
      <textarea
        required
        maxLength={maxLength}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}

export function CopyAgreement({ agreement, directory, executor, change }: Props) {
  const a = agreement ?? emptyAgreement();
  const company = { key: "company", name: directory.company };
  const collecting = a.method === "hua-collects-for-third-party";
  const providers = directory.members.filter((m) => m.key.startsWith("provider:"));
  const roles = (Object.keys(roleLabels) as Role[]).filter(
    (r) => r !== "beneficiary" || collecting,
  );
  function rowFor(role: Role) {
    const stored = a.roles[role];
    const fixed = role === "execution" ? executor : role === "huaCommitment" ? company : undefined;
    if (role === "execution" || role === "huaCommitment") {
      if (!fixed) return blankRole;
      return stored?.key === fixed.key && stored.name === fixed.name
        ? stored
        : { ...blankRole, ...fixed };
    }
    return stored ?? blankRole;
  }
  function roleEditor(role: Role) {
    const label = roleLabels[role];
    const row = rowFor(role);
    const fixed = role === "huaCommitment" || role === "execution";
    const choices =
      role === "beneficiary" || (role === "payee" && a.method === "pay-third-party")
        ? providers
        : role === "payee"
          ? a.method
            ? [company]
            : []
          : [company, ...directory.members, manualParty];
    function setRow(next: typeof row, replace = false) {
      change({
        ...a,
        roles: { ...a.roles, [role]: next },
        ...(replace && role === "beneficiary" && { reason: "", note: "" }),
      });
    }
    return (
      <fieldset key={role}>
        <legend>{label}</legend>
        {fixed ? (
          <p>{row.key ? `${kindLabel(row.key)} · ${row.name}` : "请先选择本行目录执行方"}</p>
        ) : (
          <label>
            {label + "主体"}
            <select
              required
              value={row.key}
              onChange={(e) =>
                setRow({ ...blankRole, ...choices.find((c) => c.key === e.target.value) }, true)
              }
            >
              <option value="">请选择</option>
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.key.includes(":") ? kindLabel(c.key) + " #" + c.key.split(":")[1] + " · " : ""}
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {row.key === "manual" &&
          textField(label + "手填名称", row.manual, (v) => setRow({ ...row, manual: v }), 200)}
        {row.key && (
          <>
            {textField(label + "对客职责", row.duty, (v) => setRow({ ...row, duty: v }))}
            {textField(label + "内部依据", row.basis, (v) => setRow({ ...row, basis: v }))}
            {role === "huaCommitment" &&
              textField("华伴承诺限制", a.limits, (limits) =>
                change({ ...a, roles: { ...a.roles, huaCommitment: row }, limits }),
              )}
          </>
        )}
      </fieldset>
    );
  }
  return (
    <details data-quote-agreement>
      <summary>编辑六方责任与收款</summary>
      <label>
        收款安排
        <select
          required
          value={a.method}
          onChange={(e) => change(paymentChange(a, e.target.value as Method))}
        >
          <option value="">请选择</option>
          {(Object.keys(paymentLabels) as (keyof typeof paymentLabels)[])
            .filter((m) => m !== "hua-collects-for-third-party" || directory.collect)
            .map((m) => (
              <option key={m} value={m}>
                {paymentLabels[m]}
              </option>
            ))}
        </select>
      </label>
      {roles.map(roleEditor)}
      {collecting && (
        <>
          {textField("代收内部原因", a.reason, (reason) => change({ ...a, reason }))}
          {textField("对客代收说明", a.note, (note) => change({ ...a, note }))}
        </>
      )}
      {textField("第三方费用说明", a.fee, (fee) => change({ ...a, fee }))}
      {textField("押金说明", a.deposit, (deposit) => change({ ...a, deposit }))}
      <section aria-label="本行对客预览">
        <h3>本行对客预览</h3>
        <dl>
          {roles.map((role) => {
            const row = rowFor(role);
            return (
              <div key={role}>
                <dt>{roleLabels[role]}</dt>
                <dd>
                  {row.key && `${kindLabel(row.key)} · `}
                  {(row.key === "manual" ? row.manual : row.name) || "待选择"} ·{" "}
                  {row.duty || "职责待补"}
                </dd>
              </div>
            );
          })}
        </dl>
        <p>华伴承诺限制：{a.limits || "待补"}</p>
        <p>收款安排：{a.method ? paymentLabels[a.method] : "待选择"}</p>
        {collecting && <p>对客代收说明：{a.note || "待补"}</p>}
        <p>
          第三方费用：{a.fee || "待补"}
          <br />
          押金：{a.deposit || "待补"}
        </p>
      </section>
    </details>
  );
}
