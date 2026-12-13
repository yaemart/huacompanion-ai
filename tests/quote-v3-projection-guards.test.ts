import assert from "node:assert/strict";
import test from "node:test";
import { publicQuote } from "../src/lib/business.ts";
import { quoteLinesView } from "../src/lib/quote-lines.ts";
import { quoteMargin } from "../src/server/business/quote-margin.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadPortalModule } from "./helpers/portal-memory.ts";
import { createRequire } from "node:module";

test("legacy public projection refuses a valid frozen format3 instead of dropping its contract", () => {
  assert.throws(() => publicQuote({ ...quoteV3ContractFixture(), status: "sent" }));
});
test("legacy line projection refuses format3 instead of showing only basic fees", () => {
  const q = quoteV3ContractFixture();
  assert.throws(() => quoteLinesView(q.lines, q.lineFormat));
});
test("legacy margin refuses format3 even when an old aggregate cost says zero", () => {
  const q = { ...quoteV3ContractFixture(), internalCostMinor: 0 };
  assert.throws(() => quoteMargin(q.lines, q, []));
});
for (const expired of [false, true])
  test(
    "old staff desk keeps safe authorization and recovery while closing format3; expired=" +
      expired,
    () => {
      let index = 0;
      let navigate: ((event: { preventDefault(): void }) => void) | undefined;
      const Desk = loadPortalModule("src/components/business/BusinessDesk.tsx", (name) => {
        if (name === "react")
          return {
            useState(value: unknown) {
              const slot = index++;
              const current =
                slot === 2
                  ? {
                      quotes: [quoteV3ContractFixture()],
                      case: { id: 17 },
                      inquiry: { id: 5 },
                      features: { customerCenter: true },
                    }
                  : slot === 21
                    ? expired
                    : value;
              return [typeof current === "function" ? current() : current, () => {}];
            },
            useCallback: <T>(value: T) => value,
            useEffect() {},
            useRef: <T>(value: T) => ({ current: value }),
          };
        if (name.includes("useStaffQuotePanel"))
          return { useStaffQuotePanel: () => ({ locked: false }) };
        if (name.includes("useAccessRecovery"))
          return {
            useAccessRecovery: () => ({
              panel: createElement("p", null, "恢复原授权操作"),
              canNavigate: () => false,
            }),
          };
        if (name.endsWith("/CustomerLink"))
          return { default: () => createElement("button", null, "撤销客户授权") };
        if (name.includes("useDraftProtection")) return { useUnsavedDraft: () => ({}) };
        if (name === "react/jsx-runtime") {
          const runtime = createRequire(import.meta.url)(name);
          return {
            ...runtime,
            jsx(type: unknown, props: Record<string, unknown>, key: unknown) {
              if (
                type === "a" &&
                props.href === "/business-center" &&
                typeof props.onClick === "function"
              )
                navigate = props.onClick as typeof navigate;
              return runtime.jsx(type, props, key);
            },
          };
        }
        return {};
      }).default;
      const html = renderToStaticMarkup(
        createElement(Desk, { initialCaseID: 17, staffID: 1, administrator: false }),
      );
      assert.match(html, /role="alert"/);
      assert.doesNotMatch(html, /Fictional frozen quote|保存安排|发送报价|BusinessAI|<form|<input/);
      if (expired) {
        assert.match(html, /登录身份已失效/);
        assert.doesNotMatch(html, /恢复原授权操作|撤销客户授权/);
      } else {
        assert.match(html, /恢复原授权操作/);
        assert.match(html, /撤销客户授权/);
        assert.match(html, /href="\/business-center"/);
        assert.equal(
          typeof navigate,
          "function",
          "safe return must retain pending recovery navigation guard",
        );
        let prevented = false;
        navigate!({
          preventDefault() {
            prevented = true;
          },
        });
        assert.equal(prevented, true);
      }
    },
  );
const old = {
  id: 7,
  revision: 2,
  status: "sent",
  title: "Old",
  currency: "CNY",
  totalMinor: 100,
  lines: [
    {
      label: "Fee",
      quantity: 1,
      unitMinor: 100,
      lineId: "a",
      serviceName: "Provider",
      providerId: 99,
    },
  ],
};
test("format1 public DTO preserves exact historical keys, nulls and byte order", () => {
  assert.equal(
    JSON.stringify(publicQuote(old)),
    '{"id":7,"revision":2,"status":"sent","title":"Old","scope":null,"included":null,' +
      '"excluded":null,"terms":null,"currency":"CNY","totalMinor":100,"expiresAt":null,' +
      '"sentAt":null,"confirmedAt":null,"lines":[{"label":"Fee","quantity":1,"unitMinor":100}]}',
  );
});
test("format2 public DTO preserves exact historical keys and strips private provider identity", () => {
  assert.equal(
    JSON.stringify(publicQuote({ ...old, lineFormat: 2 })),
    '{"id":7,"revision":2,"status":"sent","title":"Old","scope":null,"included":null,' +
      '"excluded":null,"terms":null,"currency":"CNY","totalMinor":100,"expiresAt":null,' +
      '"sentAt":null,"confirmedAt":null,"lines":[{"label":"Fee","quantity":1,"unitMinor":100,' +
      '"lineId":"a","serviceName":"Provider"}]}',
  );
});
