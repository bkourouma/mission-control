import { AUTOPILOT_GUARDRAILS } from "@/lib/seo-autopilot";
import { buildWriterGuidelines, type GuidelineOptions } from "../../autopilote/consignes";
import type { Recommendation } from "../types";
import type { ExecSite } from "./types";

/** Longueurs maximales de l'issue confiée à Claude (celles que le relais accepte). */
export const ISSUE_TITLE_MAX_CHARS = 200;
export const ISSUE_BODY_MAX_CHARS = 10_000;

/** Part maximale du corps réservée aux garde-fous et consignes ; le reste (au moins 4 000 caractères) va à la recommandation. */
export const ISSUE_TAIL_MAX_CHARS = 6_000;
/** Tailles successives des listes de motifs quand le bloc de consignes est trop long. */
const LIST_SHRINK_STEPS = [60, 30, 15, 8, 3, 0] as const;

const TITLE_PREFIX = "SEO : ";

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * Issue confiée à Claude pour une recommandation de type CODE. Pure : aucun accès à la base.
 * Le corps ne dépasse jamais 10 000 caractères et garde TOUJOURS les garde-fous et les consignes éditoriales partagées avec le
 * vérificateur (c'est le reste qui est tronqué). `guidelines` : fichiers de règles et chemins protégés propres au site (défauts sinon).
 */
export function buildIssue(rec: Recommendation, site: Pick<ExecSite, "domain">, guidelines: GuidelineOptions = {}): { title: string; body: string } {
  const title = clip(`${TITLE_PREFIX}${rec.title.trim()}`, ISSUE_TITLE_MAX_CHARS);

  const parts: string[] = [`Le superviseur SEO du site ${site.domain} recommande la modification suivante.`];
  if (rec.pageUrl) parts.push(`Page concernée : ${rec.pageUrl}`);
  if (rec.detail.trim()) parts.push(`Ce qu'il faut faire :\n${rec.detail.trim()}`);
  if (rec.rationale.trim()) parts.push(`Pourquoi :\n${rec.rationale.trim()}`);
  parts.push(
    [
      "Consigne :",
      "- Retrouvez dans le code le fichier ou le composant qui produit cette page (ou l'élément concerné).",
      "- Appliquez la modification en gardant le ton et le style du site.",
      "- Vérifiez que le lint, les types et la construction (build) passent avant d'ouvrir la pull request.",
    ].join("\n"),
  );
  parts.push(`Recommandation n° ${rec.id} du superviseur SEO.`);

  // Garde-fous + consignes : jamais tronqués, mais bornés. Si les listes du site (règles, chemins protégés) les font trop grossir, on
  // abrège ces listes (« … et N autres ») pour que le texte de la recommandation garde toujours sa place.
  const guidelinesFor = (max: number | undefined) => `\n\n${AUTOPILOT_GUARDRAILS}\n\n${buildWriterGuidelines({ ...guidelines, ...(max === undefined ? {} : { pathListMax: max }) })}`;
  let tail = guidelinesFor(guidelines.pathListMax);
  for (const max of LIST_SHRINK_STEPS) {
    if (tail.length <= ISSUE_TAIL_MAX_CHARS) break;
    tail = guidelinesFor(Math.min(max, guidelines.pathListMax ?? max));
  }
  const room = Math.max(0, ISSUE_BODY_MAX_CHARS - tail.length);
  const head = clip(parts.join("\n\n"), room);
  // Les garde-fous et les consignes éditoriales (sources du site, chemins protégés) ne sont jamais tronqués.
  return { title, body: `${head}${tail}` };
}
