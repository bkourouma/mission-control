/**
 * Panneau « Publication » de l'éditeur : logique pure (champs, comparaison, corps du PATCH, validation des sources,
 * aperçu des données structurées). Testée dans `publication-logic.test.ts`.
 */
import { validateSlug } from "@/lib/seo/writing/slug";
import {
  PUBLICATION_LIMITS,
  isHttpUrl,
  lengthStatus,
  type LengthKind,
  type UpdateDocumentRequest,
  type WritingDocumentDto,
  type WritingSourceLink,
} from "@/lib/seo/writing/types";

export interface PublicationFields {
  seoTitle: string;
  metaDescription: string;
  slug: string;
  authorName: string;
  authorBio: string;
  sources: WritingSourceLink[];
}

/** Champs de publication d'un document ; un document antérieur (champs absents ou nuls) donne « » et []. */
export function publicationFieldsOf(doc: WritingDocumentDto): PublicationFields {
  return {
    seoTitle: doc.seoTitle ?? "",
    metaDescription: doc.metaDescription ?? "",
    slug: doc.slug ?? "",
    authorName: doc.authorName ?? "",
    authorBio: doc.authorBio ?? "",
    sources: (doc.sources ?? []).map((s) => ({ titre: s.titre ?? "", url: s.url ?? "" })),
  };
}

export function samePublication(a: PublicationFields, b: PublicationFields): boolean {
  return (
    a.seoTitle === b.seoTitle &&
    a.metaDescription === b.metaDescription &&
    a.slug === b.slug &&
    a.authorName === b.authorName &&
    a.authorBio === b.authorBio &&
    a.sources.length === b.sources.length &&
    a.sources.every((s, i) => s.titre === b.sources[i]?.titre && s.url === b.sources[i]?.url)
  );
}

/** Une ligne de source est « vide » quand ni le titre ni l'adresse ne sont renseignés. */
export function isBlankSource(source: WritingSourceLink): boolean {
  return source.titre.trim() === "" && source.url.trim() === "";
}

/** Message d'erreur d'une ligne de source (adresse non http/https, titre trop long) ; null si valide ou vide. */
export function sourceError(source: WritingSourceLink): string | null {
  if (isBlankSource(source)) return null;
  if (source.url.trim() === "") return "Indiquez l'adresse de la source (http:// ou https://).";
  if (!isHttpUrl(source.url)) return "L'adresse doit commencer par http:// ou https://.";
  if (source.titre.trim().length > PUBLICATION_LIMITS.sourceTitle) {
    return `Le titre d'une source ne peut pas dépasser ${PUBLICATION_LIMITS.sourceTitle} caractères.`;
  }
  return null;
}

/** Sources utilisables : adresse http(s) valide, titre coupé aux espaces et borné ; les lignes vides ou invalides sont ignorées. */
export function validSources(sources: readonly WritingSourceLink[]): WritingSourceLink[] {
  const out: WritingSourceLink[] = [];
  for (const source of sources) {
    if (isBlankSource(source) || !isHttpUrl(source.url)) continue;
    out.push({ titre: source.titre.trim().slice(0, PUBLICATION_LIMITS.sourceTitle), url: source.url.trim() });
    if (out.length >= PUBLICATION_LIMITS.sources) break;
  }
  return out;
}

/**
 * Champs à envoyer dans le PATCH du document : chaînes coupées (chaîne vide = effacer côté serveur) ;
 * slug envoyé seulement s'il est valide (sinon clé absente) ; sources : seulement les entrées valides.
 */
export function publicationPatch(
  fields: PublicationFields,
): Pick<UpdateDocumentRequest, "seoTitle" | "metaDescription" | "slug" | "authorName" | "authorBio" | "sources"> {
  const patch: Pick<UpdateDocumentRequest, "seoTitle" | "metaDescription" | "slug" | "authorName" | "authorBio" | "sources"> = {
    seoTitle: fields.seoTitle.trim(),
    metaDescription: fields.metaDescription.trim(),
    authorName: fields.authorName.trim(),
    authorBio: fields.authorBio.trim(),
    sources: validSources(fields.sources),
  };
  const slug = fields.slug.trim();
  if (validateSlug(slug) === null) patch.slug = slug;
  return patch;
}

/** Message du slug saisi (null si valide ou vide). */
export function slugMessage(slug: string): string | null {
  return validateSlug(slug);
}

/** Aperçu de l'adresse : « /mon-slug » ; chaîne vide si aucun slug. */
export function slugPreview(slug: string): string {
  const s = slug.trim();
  return s ? `/${s}` : "";
}

export type SeoTextStatus = "empty" | "short" | "ok" | "long";

/** État d'un texte SEO (titre ou méta-description) d'après les bornes de longueur ; texte vide = « empty ». */
export function seoTextState(kind: LengthKind, text: string): { count: number; status: SeoTextStatus } {
  const count = text.trim().replace(/\s+/g, " ").length;
  return { count, status: count === 0 ? "empty" : lengthStatus(kind, text) };
}

export function seoTextMessage(status: SeoTextStatus, count: number): string {
  const unit = count > 1 ? "caractères" : "caractère";
  if (status === "empty") return "Aucun texte saisi.";
  if (status === "short") return `${count} ${unit} : un peu court.`;
  if (status === "long") return `${count} ${unit} : trop long, risque d'être coupé dans Google.`;
  return `${count} ${unit} : bonne longueur.`;
}

/** Libellé français d'un type d'affirmation. */
export const CLAIM_KIND_LABEL = {
  nombre: "Nombre",
  pourcentage: "Pourcentage",
  date: "Date",
  montant: "Montant",
} as const;

/** Aperçu lisible du JSON-LD : texte indenté ; texte non JSON renvoyé tel quel. */
export function formatStructuredData(json: string | null): string {
  if (!json || json.trim() === "") return "";
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

/** Types schema.org présents dans le JSON-LD (« Article », « FAQPage »…), sans doublon ; liste vide si illisible. */
export function structuredDataTypes(json: string | null): string[] {
  if (!json || json.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(json);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const out: string[] = [];
    for (const item of items) {
      if (typeof item !== "object" || item === null) continue;
      const type = (item as Record<string, unknown>)["@type"];
      const types = Array.isArray(type) ? type : [type];
      for (const t of types) if (typeof t === "string" && !out.includes(t)) out.push(t);
    }
    return out;
  } catch {
    return [];
  }
}

/** Constats triés : erreurs d'abord, puis avertissements (ordre d'origine conservé dans chaque groupe). */
export function sortFindings<T extends { severity: "error" | "warning" }>(findings: readonly T[]): T[] {
  return [...findings.filter((f) => f.severity === "error"), ...findings.filter((f) => f.severity !== "error")];
}

/** Texte affiché quand on redemande l'envoi d'un article déjà publié. */
export const ALREADY_PUBLISHED_MESSAGE = "Cet article est déjà publié.";
export const ALREADY_PUBLISHED_LINK_LABEL = "Voir l'article en ligne";

/**
 * Lit la réponse 409 de l'envoi WordPress : si le code est « ALREADY_LIVE », renvoie le message clair et l'adresse publique
 * (http/https uniquement) quand elle est connue ; `null` pour toute autre réponse.
 */
export function alreadyPublishedNotice(payload: unknown): { message: string; linkLabel: string; url: string | null } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { code, liveUrl } = payload as { code?: unknown; liveUrl?: unknown };
  if (code !== "ALREADY_LIVE") return null;
  const url = typeof liveUrl === "string" && isHttpUrl(liveUrl) ? liveUrl : null;
  return { message: ALREADY_PUBLISHED_MESSAGE, linkLabel: ALREADY_PUBLISHED_LINK_LABEL, url };
}
