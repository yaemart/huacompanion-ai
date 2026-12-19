import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) =>
  readFileSync(new URL("../../../docs/demos/" + name, import.meta.url), "utf8");
function tableRows(markdown) {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .trim()
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

export function readSamples() {
  return read("shanghai-presales-50-dialogues.md")
    .split(/^### /m)
    .slice(1)
    .map((chunk) => {
      const id = chunk.match(/^(\d{2}) ·/)[1];
      const turns = [...chunk.matchAll(/^> 客户：(.+)$/gm)].map((match) => match[1]);
      assert.ok(turns.length, "Missing customer turn " + id);
      const locale = /[\p{Script=Han}]/u.test(turns.at(-1)) ? "zh" : "en";
      return { id, turns, locale };
    });
}

/** @returns {{ id: string, locale: string, route: string, sections: string[] }[]} */
export function readRubric() {
  const rows = tableRows(read("shanghai-presales-source-map.md")).filter(([id]) =>
    /^\d{2}$/.test(id),
  );
  const expected = [
    ...read("shanghai-presales-50-dialogues.md").matchAll(/^- 预期分流：(AI 答完|转人工)$/gm),
  ];
  assert.equal(expected.length, rows.length);
  return rows.map(([id, locale, route, sections], index) => {
    assert.equal(id, String(index + 1).padStart(2, "0"));
    assert.equal(route, expected[index][1] === "AI 答完" ? "AI" : "人工");
    return { id, locale, route, sections: sections === "—" ? [] : sections.split(/\s*\/\s*/) };
  });
}

export function readCards() {
  const rows = tableRows(read("shanghai-presales-source-cards.md")).filter(([key]) =>
    /^[A-Z]{3}\.\d+$/.test(key),
  );
  return new Map(rows.map(([section, zh, en]) => [section, { zh, en }]));
}

export function snapshotsFor(caseID, cards) {
  const snapshots = [];
  for (const locale of ["zh", "en"]) {
    const groups = new Map();
    for (const [section, translations] of cards) {
      const group = section.split(".")[0].toLowerCase();
      if (caseID === "46" && group !== "car") continue;
      if (group === "lab" && section !== (caseID === "47" ? "LAB.2" : "LAB.1")) continue;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ type: "paragraph", text: section + " " + translations[locale] });
    }
    for (const [group, blocks] of groups)
      snapshots.push({
        id: snapshots.length + 1,
        active: group !== "lab" || caseID === "47",
        revision: group === "lab" && caseID === "47" ? 2 : 1,
        body: {
          kind: "guide",
          contentKey: group,
          slug: "demo-" + group,
          title: group.toUpperCase(),
          locale,
          blocks,
          sources: [],
        },
      });
  }
  return snapshots;
}
