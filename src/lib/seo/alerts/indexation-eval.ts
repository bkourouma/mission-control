/**
 * Alerte « Page importante non indexée » : règle PURE (aucun accès aux données ni au réseau). La lecture des inspections
 * enregistrées et l'écriture en base sont faites par `indexation-tick.ts`.
 *
 *  - Page importante exclue d'après une inspection récente : alerte critique (créée une fois, mise à jour ensuite).
 *  - Exclusion constatée mais inspection périmée : l'alerte déjà ouverte est gardée telle quelle, aucune n'est créée.
 *  - Page indexée, jamais inspectée ou verdict non communiqué : rien (l'alerte ouverte est résolue par l'enregistrement).
 */
import { formatInstantDayFr } from "@/lib/seo/indexation/labels";
import type { PageIndexationStatus, SiteIndexationStatus } from "@/lib/seo/indexation/status";
import type { AlertCandidate, EvaluationResult, OpenAlertRef } from "./eval-types";
import { pageNotIndexedKey, type SeoAlertKind } from "./types";

/** Types gérés par cette règle (sert à `reconcileAlerts` : seuls ces types sont résolus automatiquement). */
export const INDEXATION_EVAL_KINDS = ["page_not_indexed"] as const satisfies readonly SeoAlertKind[];

const MAX_TITLE = 200;
const MAX_NOTE = 500;

function cut(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** Adresse canonique de la page pour la clé et le sujet : https://<domaine sans www><chemin>. */
export function indexationSubject(domain: string, path: string): string {
  const host = domain.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return `https://${host}${path}`;
}

function candidate(siteId: string, domain: string, page: PageIndexationStatus): AlertCandidate {
  const subject = indexationSubject(domain, page.path);
  const reason = page.reason ?? "raison non communiquée";
  const title = page.isHome
    ? `Page d'accueil exclue de l'index Google : ${reason}`
    : `Page exclue de l'index Google : ${page.path} (${reason})`;
  const crawl = page.lastCrawlAt ? `Dernier passage du robot de Google : ${formatInstantDayFr(page.lastCrawlAt)}.` : "Aucun passage du robot de Google connu.";
  const note = `${crawl} Inspection du ${formatInstantDayFr(page.inspectedAt)}. Tant que la page est exclue, elle ne peut pas apparaître dans Google.`;
  return {
    dedupKey: pageNotIndexedKey({ siteId, url: subject }),
    kind: "page_not_indexed",
    subject,
    title: cut(title, MAX_TITLE),
    detail: { page: subject.slice(0, 2000), note: cut(note, MAX_NOTE) },
    severity: "critical",
  };
}

export function buildIndexationCandidates(o: {
  siteId: string;
  status: Pick<SiteIndexationStatus, "domain" | "pages">;
  openAlerts: readonly OpenAlertRef[];
}): EvaluationResult {
  const candidates: AlertCandidate[] = [];
  const keepKeys: string[] = [];
  const open = new Set(o.openAlerts.filter((a) => a.kind === "page_not_indexed").map((a) => a.dedupKey));
  for (const page of o.status.pages) {
    if (page.state === "excluded") {
      candidates.push(candidate(o.siteId, o.status.domain, page));
      continue;
    }
    if (page.state === "stale" && page.lastKnown === "excluded") {
      const key = pageNotIndexedKey({ siteId: o.siteId, url: indexationSubject(o.status.domain, page.path) });
      if (open.has(key)) keepKeys.push(key);
    }
  }
  return { candidates, keepKeys };
}
