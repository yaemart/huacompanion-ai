import assert from "node:assert/strict";
import type { EntryBrowser } from "./inquiry-entry-browser-driver";

export type CopySubjectFixture = { name: string; staff: number; supplier: number };

export async function checkCopyLines(
  { evaluate, send, until }: Pick<EntryBrowser, "evaluate" | "send" | "until">,
  change: (element: string, value: string, kind?: string) => Promise<void>,
  width: number,
  subjects: CopySubjectFixture,
) {
  const editor = "document.querySelector('[aria-label=另存报价新版]')";
  const button = (root: string, label: string) =>
    `[...${root}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  const add = button(editor, "添加费用行");
  assert.equal(await evaluate("!!" + add), true, "B13e editor offers adding a fee row");
  const rows = `[...${editor}.querySelectorAll('fieldset')].filter(f=>/^费用 [0-9]+$/.test(f.firstElementChild?.textContent))`;
  const row = (i: number) => rows + "[" + i + "]";
  const field = (i: number, label: string) =>
    `[...${row(i)}.querySelectorAll('label')].find(l=>[...l.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()===${JSON.stringify(label)})?.control`;
  const lookup = (i: number) => button(row(i), "查询可用价格与执行方");
  const remove = (i: number) => button(row(i), "移除费用行");
  const visible = (expression: string) => until(async () => (await evaluate(expression)) === true);
  async function pressEnter(element: string) {
    await evaluate(element + ".focus()");
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    }
  }
  const params = ["目录产品", "服务动作", "计费单位", "服务语言", "执行方式"] as const;
  const dates = ["服务开始（北京时间）", "服务结束（北京时间）"] as const;
  const read = async (i: number, label: string) =>
    String(await evaluate(field(i, label) + ".value"));
  const source = new Map<string, string>();
  for (const name of [...params, ...dates]) source.set(name, await read(0, name));
  const reference = await read(0, "目录价格");
  assert.ok(Number(reference) > 0);
  assert.equal(await evaluate(remove(0) + ".disabled"), true);
  await pressEnter(add);
  await visible("document.activeElement===" + field(1, "费用名称"));
  assert.equal(await evaluate(field(1, "服务动作") + ".disabled"), true);
  for (const name of [...params, ...dates]) assert.equal(await read(1, name), "");
  const before = await evaluate("window.copyCalls.length");
  await evaluate(lookup(1) + ".click()");
  assert.equal(await evaluate("window.copyCalls.length"), before);
  await change(field(1, "费用名称"), "新增费用 " + width);
  for (const name of params) await change(field(1, name), source.get(name)!, "change");
  for (const name of dates) await change(field(1, name), source.get(name)!);
  const selectOptions = async () => {
    await evaluate(lookup(1) + ".click()");
    await visible("!!" + field(1, "目录价格"));
    for (const name of ["目录价格", "执行方"]) {
      const control = field(1, name);
      assert.equal(await evaluate(control + ".value"), "");
      await change(control, String(await evaluate(control + ".options[1].value")), "change");
    }
  };
  await selectOptions();
  for (const name of params.slice(1)) {
    const control = field(1, name);
    const other = String(
      await evaluate(
        `[...${control}.options].find(o=>o.value && o.value!==${control}.value).value`,
      ),
    );
    await change(control, other, "change");
    assert.equal(
      await evaluate("!!" + field(1, "目录价格")),
      false,
      name + " clears the old selection",
    );
    assert.equal(await read(0, "目录价格"), reference);
    if (name === "执行方式") {
      assert.equal(other, "supplier");
      await selectOptions();
      const options = (index: number) => `[...${field(index, "执行方")}.options]`;
      const ids = (index: number) =>
        evaluate(options(index) + ".filter(o=>o.value).map(o=>Number(o.value))");
      assert.deepEqual(await ids(1), [subjects.supplier]);
      assert.ok(!((await ids(0)) as number[]).includes(subjects.supplier));
      await change(control, "professional-coordination", "change");
      await selectOptions();
      const labels = (await evaluate(
        options(1) + ".map(o=>[o.value,o.textContent])",
      )) as string[][];
      const labelFor = (id: number) => labels.find(([value]) => Number(value) === id)?.[1] ?? "";
      const staff = labelFor(subjects.staff);
      const supplier = labelFor(subjects.supplier);
      assert.deepEqual(
        {
          staff: staff.includes(subjects.name) && staff.includes("员工"),
          supplier: supplier.includes(subjects.name) && supplier.includes("服务商"),
          fits: await evaluate("document.documentElement.scrollWidth<=innerWidth"),
        },
        { staff: true, supplier: true, fits: true },
        "B13e coordination identifies same-name staff and provider by role and original capability",
      );
    }
    await change(control, source.get(name)!, "change");
    await selectOptions();
  }
  const originalProduct = source.get("目录产品")!;
  const alternate =
    originalProduct === "sh-driving-assistance"
      ? "sh-car-rental-coordination"
      : "sh-driving-assistance";
  await evaluate("window.releaseCopy=undefined;window.holdNext=true;" + lookup(1) + ".click()");
  await visible("typeof window.releaseCopy==='function'");
  await change(field(1, "目录产品"), alternate, "change");
  assert.equal(await read(1, "服务动作"), "");
  const alternateAction = String(await evaluate(field(1, "服务动作") + ".options[1].value"));
  assert.equal(
    alternateAction,
    alternate === "sh-driving-assistance" ? "driving-screening" : "rental-needs",
  );
  await change(field(1, "服务动作"), alternateAction, "change");
  await change(field(1, "计费单位"), "per-hour", "change");
  await change(field(1, "服务语言"), "fr", "change");
  await evaluate(lookup(1) + ".click()");
  await visible(row(1) + ".innerText.includes('没有可选价格或执行方')");
  const query = new URL(String(await evaluate("window.copyCalls.at(-1).url")), "http://localhost")
    .searchParams;
  assert.deepEqual(
    ["productKey", "actionCode", "unit", "language", "city"].map((k) => query.get(k)),
    [alternate, alternateAction, "per-hour", "fr", "shanghai"],
  );
  await change(field(1, "目录产品"), originalProduct, "change");
  assert.equal(await read(1, "服务动作"), "");
  for (const name of params.slice(1)) await change(field(1, name), source.get(name)!, "change");
  await evaluate("window.releaseCopy()");
  const settle = () =>
    evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))");
  await settle();
  assert.equal(await evaluate("!!" + field(1, "目录价格")), false);
  await selectOptions();
  const selectedCapability = await read(1, "执行方");
  await evaluate("window.releaseCopy=undefined;window.holdNext=true;" + lookup(0) + ".click()");
  await visible("typeof window.releaseCopy==='function'");
  await pressEnter(remove(0));
  await visible(rows + ".length===1 && document.activeElement===" + field(0, "费用名称"));
  await pressEnter(add);
  await evaluate("window.releaseCopy()");
  await settle();
  assert.equal(await read(0, "费用名称"), "新增费用 " + width);
  assert.equal(await read(0, "目录价格"), reference);
  assert.equal(await read(0, "执行方"), selectedCapability);
  assert.equal(await evaluate("!!" + field(1, "目录价格")), false);
  for (let count = 2; count < 30; count++) await evaluate(add + ".click()");
  assert.equal(await evaluate(add + ".disabled"), true);
  await evaluate(add + ".click()");
  assert.equal(await evaluate(rows + ".length"), 30);
  assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
  for (let i = 29; i > 0; i--) await evaluate(remove(i) + ".click()");
  assert.equal(await evaluate(remove(0) + ".disabled"), true);
  assert.equal(await read(0, "目录价格"), reference);
  await evaluate("window.releaseCopy=undefined");
}
