import type { Block, ContentBody } from "./content-model.ts";

const stopWords = new Set(
  "about all and are can do does for from how in is it me my of on or that the their to what when with you your".split(
    " ",
  ),
);

/** Only plain paragraph sources can be presented as excerpts. Keep structured articles in order. */
function supportPassages(blocks: Block[], query: string, locale: string) {
  if (blocks.length < 2 || blocks.some((b) => b.type !== "paragraph")) return blocks;
  const segmenter = new Intl.Segmenter(locale, { granularity: "word" });
  const terms = (text: string) =>
    [...segmenter.segment(text.toLowerCase())]
      .filter((w) => w.isWordLike && w.segment.length > 1 && !stopWords.has(w.segment))
      .map((w) => w.segment);
  const wanted = new Set(terms(query));
  const ranked = blocks.map((block, index) => {
    const counts = new Map<string, number>();
    for (const word of terms(block.text ?? "")) {
      if (wanted.has(word)) counts.set(word, Math.min(2, 1 + (counts.get(word) ?? 0)));
    }
    return {
      block,
      index,
      score: [...counts.values()].reduce((total, count) => total + 1 + count / 4, 0),
    };
  });
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.every((entry, index) => entry.index === index)) return blocks;
  return ranked.map(({ block, index }) => ({ ...block, position: index + 1 }));
}

type Source = Pick<ContentBody, "blocks" | "summary" | "catalog" | "exhibition" | "institution">;

export function supportSourceText(source: Source, query: string | undefined, locale: string) {
  const body = {
    summary: source.summary,
    blocks: source.blocks,
    catalog: source.catalog,
    exhibition: source.exhibition,
    institution: source.institution,
  };
  const original = JSON.stringify(body);
  const limit = 2400;
  if (!query || original.length > limit || (locale !== "en" && locale !== "zh"))
    return original.slice(0, limit);
  const blocks = supportPassages(body.blocks, query, locale);
  if (blocks === body.blocks) return original;
  const ranked = JSON.stringify({ ...body, blocks });
  return ranked.length <= limit ? ranked : original;
}
