/**
 * Logique pure du panneau « Liens à récupérer » : adresses d'API, état affiché, textes. Aucun accès réseau ni React.
 * Les adresses et domaines affichés sont des DONNÉES externes : toujours du texte, jamais du HTML.
 */
import type { ReclaimItem, ReclaimProposal, ReclaimReport } from "@/lib/seo/backlinks/reclaim";

export const RECLAIM_PAGE_SIZE = 25;

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/backlinks/a-recuperer`;

export const reclaimUrl = (siteId: string): string => base(siteId);
export const reclaimExportUrl = (siteId: string): string => `${base(siteId)}?format=csv`;
/** Écran de l'audit du site (pour proposer d'en lancer un). */
export const auditScreenUrl = (siteId: string): string => `/seo/${encodeURIComponent(siteId)}/audit`;

export const RECLAIM_INTRO =
  "Des sites font un lien vers des pages de votre site qui n'existent plus : ces liens ne vous profitent plus. Une redirection 301 vers la page la plus proche les récupère.";

export const RECLAIM_301_HELP =
  "Une redirection 301 (permanente) indique aux visiteurs et aux moteurs de recherche que la page a changé d'adresse définitivement : le lien reçu continue d'amener des visiteurs et de la popularité. La règle se colle dans la configuration du serveur de votre site (nginx ou Apache), ou se transmet à la personne qui l'administre.";

export type ReclaimView = "no_snapshot" | "no_audit" | "empty" | "list";

/** Quel état afficher pour un rapport reçu. */
export function reclaimView(report: Pick<ReclaimReport, "status" | "items">): ReclaimView {
  if (report.status === "no_snapshot") return "no_snapshot";
  if (report.status === "no_audit") return "no_audit";
  return report.items.length === 0 ? "empty" : "list";
}

/** Niveau en mots : forte (70 % et plus), moyenne (50 % et plus), faible. */
export function proximityLevel(score: number): "forte" | "moyenne" | "faible" {
  if (score >= 0.7) return "forte";
  if (score >= 0.5) return "moyenne";
  return "faible";
}

/** Texte simple de proximité : « 72 % de proximité (forte) » ; page d'accueil par défaut : mention de vérification. */
export function proximityText(proposal: Pick<ReclaimProposal, "score" | "fallback">): string {
  if (proposal.fallback) return "Aucune page proche trouvée : vérifiez à la main.";
  const pct = Math.round(proposal.score * 100);
  return `${pct} % de proximité (${proximityLevel(proposal.score)})`;
}

/** « 12 octobre 2026 » → phrase sur les données utilisées. */
export function dataDatesText(report: Pick<ReclaimReport, "auditDate" | "snapshotDate">, formatDay: (iso: string | null | undefined) => string): string {
  const parts: string[] = [];
  if (report.auditDate) parts.push(`audit du ${formatDay(report.auditDate)}`);
  if (report.snapshotDate) parts.push(`relevé de liens du ${formatDay(report.snapshotDate)}`);
  return parts.length ? `Données utilisées : ${parts.join(", ")}.` : "";
}

/** Résumé d'une ligne : « 3 liens de 2 sites ». */
export function linksSummary(item: Pick<ReclaimItem, "linkCount" | "domainCount">): string {
  const links = `${item.linkCount} ${item.linkCount > 1 ? "liens" : "lien"}`;
  const sites = `${item.domainCount} ${item.domainCount > 1 ? "sites" : "site"}`;
  return `${links} de ${sites}`;
}

/** Message lu par les lecteurs d'écran après une copie. */
export function copyMessage(kind: "nginx" | "apache", path: string, ok: boolean): string {
  const name = kind === "nginx" ? "nginx" : "Apache";
  return ok ? `Règle ${name} copiée pour ${path}.` : `La copie a échoué : sélectionnez la règle ${name} de ${path} et copiez-la à la main.`;
}

/** Texte « total » quand la liste est tronquée. */
export function truncatedText(shown: number, total: number): string | null {
  return total > shown ? `Seules les ${shown} pages les mieux classées sont affichées sur ${total}.` : null;
}

export function pageOf<T>(rows: readonly T[], page: number, pageSize: number = RECLAIM_PAGE_SIZE): { items: T[]; page: number } {
  const count = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(count, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)));
  return { items: rows.slice((current - 1) * pageSize, current * pageSize), page: current };
}
