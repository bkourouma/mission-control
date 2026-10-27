import { AUTOPILOT_GUARDRAILS } from "@/lib/seo-autopilot";
import type { Recommendation } from "../types";
import type { ExecSite } from "./types";

/** Longueurs maximales de l'issue confiée à Claude (celles que le relais accepte). */
export const ISSUE_TITLE_MAX_CHARS = 200;
export const ISSUE_BODY_MAX_CHARS = 10_000;

const TITLE_PREFIX = "SEO : ";

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * Issue confiée à Claude pour une recommandation de type CODE. Pure : aucun accès à la base.
 * Le corps ne dépasse jamais 10 000 caractères et garde TOUJOURS les garde-fous (c'est le reste qui est tronqué).
 */
export function buildIssue(rec: Recommendation, site: Pick<ExecSite, "domain">): { title: string; body: string } {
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

  const tail = `\n\n${AUTOPILOT_GUARDRAILS}`;
  const room = Math.max(0, ISSUE_BODY_MAX_CHARS - tail.length);
  const head = clip(parts.join("\n\n"), room);
  // Les garde-fous ne sont jamais tronqués.
  return { title, body: `${head}${tail}` };
}
