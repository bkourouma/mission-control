import type { PageOriginalityItem, PageOriginalityScan } from "@/lib/seo/page-originality/types";
import type { PageOriginalityResponse } from "@/lib/seo/page-originality/ports";

export function scan(over: Partial<PageOriginalityScan> = {}): PageOriginalityScan {
  return { id: "sc1", status: "DONE", origin: "audit", pagesPlanned: 4, pagesRead: 4, pagesScored: 3, error: null, startedAt: "2026-10-24T10:00:00.000Z", finishedAt: "2026-10-24T10:03:05.000Z", ...over };
}

export function item(over: Partial<PageOriginalityItem> = {}): PageOriginalityItem {
  return { id: "i1", url: "https://exemple.ci/a", title: "Page A", wordCount: 500, score: 90, level: "good", duplicates: [], readError: null, ...over };
}

export const ITEMS: PageOriginalityItem[] = [
  item({ id: "i1", url: "https://exemple.ci/bon", title: "Page bonne", wordCount: 900, score: 95, level: "good" }),
  item({
    id: "i2",
    url: "https://exemple.ci/copie",
    title: "Page très reprise",
    wordCount: 300,
    score: 20,
    level: "low",
    duplicates: [
      { kind: "PAGE", url: "https://exemple.ci/bon", documentId: null, label: "Page bonne", sharedWordCount: 120, ratio: 0.4 },
      { kind: "DOCUMENT", url: null, documentId: "doc-9", label: "Brouillon de l'éditeur", sharedWordCount: 60, ratio: 0.2 },
    ],
  }),
  item({ id: "i3", url: "https://exemple.ci/moyen", title: "Page moyenne", wordCount: 600, score: 70, level: "watch" }),
  item({ id: "i4", url: "https://exemple.ci/casse", title: null, wordCount: 0, score: null, level: null, readError: "La page répond avec une erreur 404." }),
];

export function response(over: Partial<PageOriginalityResponse> = {}): PageOriginalityResponse {
  return { scan: scan(), items: ITEMS, total: ITEMS.length, history: [scan(), scan({ id: "sc0", status: "CANCELED", startedAt: "2026-10-20T08:00:00.000Z", finishedAt: "2026-10-20T08:01:00.000Z" })], ...over };
}
