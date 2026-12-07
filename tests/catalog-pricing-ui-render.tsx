import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VersionEditor from "../src/components/catalog-pricing/VersionEditor";

test("catalog maintenance starts with an empty team-scoped workspace", () => {
  const html = renderToStaticMarkup(
    createElement(VersionEditor, {
      staffID: 9,
      initialTeamID: undefined,
      administrator: true,
      observedAt: "2026-12-06T00:00:00.000Z",
    }),
  );
  assert.match(html, /选择团队/);
  assert.match(html, /选择团队后加载版本/);
  assert.match(html, /不代表可接单/);
  assert.doesNotMatch(html, /¥|￥|已可接单|已收款。|保办成功/);
});

test("a manager draft form does not preselect currency or calculation unit", () => {
  const html = renderToStaticMarkup(
    createElement(VersionEditor, {
      staffID: 9,
      initialTeamID: 4,
      administrator: false,
      observedAt: "2026-12-06T00:00:00.000Z",
    }),
  );
  assert.match(html, /请选择币种/);
  assert.match(html, /请选择计量单位/);
  assert.doesNotMatch(html, /value="CNY" selected|value="per-action" selected/);
});
