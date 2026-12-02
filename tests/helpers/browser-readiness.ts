export function debuggerPort(raw: string): number | undefined {
  const [port, endpoint] = raw.split("\n");
  if (!/^[1-9][0-9]{3,4}$/.test(port) || !endpoint?.startsWith("/devtools/browser/")) return;
  const value = Number(port);
  return value >= 1024 && value <= 65535 ? value : undefined;
}
export async function verifyReadyAccount(
  d: {
    until: (check: () => Promise<boolean>) => Promise<void>;
    evaluate: (expression: string) => Promise<unknown>;
    input: (value: string) => Promise<void>;
    click: (label: string) => Promise<unknown>;
    text: () => Promise<string>;
  },
  value: string,
  marker: string,
) {
  await d.until(
    async () =>
      (await d.evaluate(
        "(()=>{const e=document.querySelector('input[type=email]');return !!e&&!e.matches(':disabled')&&!e.closest('[inert]');})()",
      )) === true,
  );
  await d.input(value);
  await d.until(
    async () =>
      (await d.evaluate(
        "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='核验客户'&&!b.matches(':disabled')&&!b.closest('[inert]'))",
      )) === true,
  );
  await d.click("核验客户");
  await d.until(
    async () =>
      String(await d.text()).includes(marker) &&
      (marker === "无法核验" ||
        (await d.evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='更换客户')",
        )) === true),
  );
}
export const portalSubmitReady =
  "document.querySelector('button[type=submit]')?.disabled === false";
export async function waitUnknownRecovery(d: {
  until: (check: () => Promise<boolean>) => Promise<void>;
  record: () => Promise<unknown>;
}) {
  await d.until(async () => {
    const value = await d.record();
    return !!value && typeof value === "object" && "state" in value && value.state === "unknown";
  });
}
export async function clickPortalAuth(
  d: {
    until: (check: () => Promise<boolean>) => Promise<void>;
    evaluate: (source: string) => Promise<unknown>;
    click: (label: string) => Promise<unknown>;
  },
  label: string,
) {
  await d.until(
    async () =>
      (await d.evaluate("navigator.locks.query().then(q=>!q.held.length&&!q.pending.length)")) ===
      true,
  );
  await d.click(label);
}
