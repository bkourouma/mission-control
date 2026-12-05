/**
 * Logique pure de l'onglet « Nouvelles pages » (testée dans pages-logic.test.ts) : dates lisibles, texte de la liste et
 * phrase de résumé pour lecteurs d'écran. Aucune valeur inconnue n'est transformée en 0.
 */
import { NEW_PAGES_WINDOW_DAYS, referenceMessage, type CompetitorPagesCard } from "@/lib/seo/competitors-pages-logic";

export const FREE_WATCH_NOTE = "Veille gratuite : lecture du plan du site (sitemap) public du concurrent, une fois par semaine.";
export const SITEMAP_HELP = "Le sitemap est un fichier public où un site liste ses pages pour les moteurs de recherche. Quand un concurrent publie une page, elle y apparaît.";
export const NEW_PAGES_TITLE = `Nouvelles pages publiées (${NEW_PAGES_WINDOW_DAYS} derniers jours)`;

const DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const DATE_TIME = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** « 2026-12-05T10:00:00Z » → « 5 décembre 2026 » ; valeur illisible ou absente : « — ». */
export function formatDay(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? DATE.format(d) : "—";
}

/** « 2026-12-05T10:00:00Z » → « 5 décembre 2026 à 10:00 (UTC) » ; absent : « jamais ». */
export function formatCheckedAt(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "jamais";
  return `${DATE_TIME.format(d).replace(" à ", " à ")} (UTC)`;
}

/** Texte de la lecture de référence d'une carte, ou null si elle ne s'applique pas. */
export function cardReferenceText(card: Pick<CompetitorPagesCard, "referenceOnly" | "baselineAt" | "status">): string | null {
  if (!card.referenceOnly || !card.baselineAt) return null;
  return referenceMessage(formatDay(card.baselineAt));
}

/** Texte affiché sous le titre de la liste quand il n'y a aucune nouvelle page ; null s'il y en a ou si rien ne s'applique. */
export function emptyListText(card: Pick<CompetitorPagesCard, "status" | "referenceOnly" | "newPages" | "baselineAt">): string | null {
  if (card.newPages.length > 0) return null;
  if (card.referenceOnly) return null;
  if (card.status === "ok" && card.baselineAt) return `Aucune nouvelle page publiée dans les ${NEW_PAGES_WINDOW_DAYS} derniers jours.`;
  if (card.status === null) return "Lancez une première vérification pour enregistrer l'état actuel du plan du site.";
  return null;
}

/** Ligne de suite quand la liste est bornée : « 50 autres nouvelles pages ne sont pas affichées. » ; null sinon. */
export function hiddenPagesText(card: Pick<CompetitorPagesCard, "newPages" | "newPagesCount">): string | null {
  const hidden = card.newPagesCount - card.newPages.length;
  if (hidden <= 0) return null;
  return `${hidden} autre${hidden > 1 ? "s" : ""} nouvelle${hidden > 1 ? "s" : ""} page${hidden > 1 ? "s ne sont pas affichées" : " n'est pas affichée"}.`;
}

/** « 12 pages connues » / « 1 page connue » / « aucune page connue » ; null = jamais lu. */
export function knownPagesText(total: number | null): string {
  if (total === null) return "aucune page connue pour l'instant";
  return `${total.toLocaleString("fr-FR")} page${total > 1 ? "s" : ""} connue${total > 1 ? "s" : ""}`;
}
