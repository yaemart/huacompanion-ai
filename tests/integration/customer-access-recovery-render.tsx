import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAccessRecovery } from "../../src/components/customer/useAccessRecovery";
function Probe() {
  const recovery = useAccessRecovery(2, { kind: "service-case", id: 8 }, () => {});
  return (
    <>
      {recovery.recovery}
      <section inert={recovery.locked}>
        <button>其他业务写入</button>
      </section>
    </>
  );
}
const html = renderToStaticMarkup(<Probe />);
assert.match(html, /正在核对授权恢复状态/);
assert.match(html, /<section inert=""/);
assert.doesNotMatch(html, /Fictional private evidence|operationKey/);
console.log(
  "PASS recovery SSR: initially frozen, no browser storage or private body before scoped verification",
);
