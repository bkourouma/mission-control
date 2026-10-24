import { computeOriginality } from "@/lib/seo/originality/engine";
import type { ComputeOriginality, EngineSource } from "@/lib/seo/originality/ports";
import type { PageScore, TextEntry } from "./ports";
import type { PageDuplicate } from "./types";

const MAX_DUPLICATES = 20;
const TWIN_ID = "twin";

export function scorePage(
  target: TextEntry,
  sources: TextEntry[],
  twins: { url: string; title: string | null }[],
  compute: ComputeOriginality = computeOriginality,
): PageScore {
  const engineSources: EngineSource[] = sources.map((s) => ({
    id: s.id,
    kind: s.kind === "PAGE" ? "COMPETITOR" : "SITE_DOCUMENT",
    label: s.label,
    url: s.url,
    documentId: s.documentId,
    position: null,
    text: s.text,
  }));
  if (twins.length > 0) {
    engineSources.push({
      id: TWIN_ID,
      kind: "COMPETITOR",
      label: twins[0].title ?? twins[0].url,
      url: twins[0].url,
      documentId: null,
      position: null,
      text: target.text,
    });
  }
  const report = compute({ text: target.text, sources: engineSources });

  const bySource = new Map<string, number>();
  for (const p of report.passages) {
    if (p.sourceId === TWIN_ID) continue;
    bySource.set(p.sourceId, (bySource.get(p.sourceId) ?? 0) + p.wordCount);
  }
  const duplicates: PageDuplicate[] = [];
  for (const [sourceId, shared] of bySource) {
    const src = sources.find((s) => s.id === sourceId);
    if (!src) continue;
    const ratio = report.wordCount > 0 ? Math.round(Math.min(1, shared / report.wordCount) * 1000) / 1000 : 0;
    duplicates.push({ kind: src.kind, url: src.url, documentId: src.documentId, label: src.label, sharedWordCount: shared, ratio });
  }
  for (const t of twins) {
    duplicates.push({ kind: "PAGE", url: t.url, documentId: null, label: t.title ?? t.url, sharedWordCount: report.wordCount, ratio: 1 });
  }
  duplicates.sort((a, b) => b.sharedWordCount - a.sharedWordCount || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return { score: report.score, level: report.level, duplicates: duplicates.slice(0, MAX_DUPLICATES) };
}
