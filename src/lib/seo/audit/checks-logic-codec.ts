/**
 * Passage d'une ligne Prisma `AuditPage` (listes en JSON texte) à `PageRow` (listes décodées) et retour.
 * Un JSON illisible ne fait jamais planter une lecture : la liste est alors vide.
 */
import type { AuditPage } from "@/generated/prisma/client";
import type { PageRow } from "./checks-logic-types";
import { parseSchemaDoc, serializeSchemaDoc } from "./structured-doc";
import type { HreflangEntry, RedirectHop, SecurityHeadersFacts } from "./types";

function parseList<T>(raw: string | null | undefined, keep: (x: unknown) => x is T): T[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(keep) : [];
  } catch {
    return [];
  }
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isHop = (x: unknown): x is RedirectHop => isObj(x) && typeof x.url === "string" && typeof x.status === "number";
const isHreflang = (x: unknown): x is HreflangEntry => isObj(x) && typeof x.lang === "string" && typeof x.url === "string";
const isStr = (x: unknown): x is string => typeof x === "string";

const SECURITY_KEYS = ["hsts", "csp", "xContentTypeOptions", "xFrameOptions", "referrerPolicy"] as const;

/**
 * Décode AuditPage.securityHeaders. null si la colonne est vide, illisible ou incomplète (une clé absente ou non booléenne) :
 * on ne déduit jamais l'absence d'un en-tête d'une valeur douteuse.
 */
export function parseSecurityHeaders(raw: string | null | undefined): SecurityHeadersFacts | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isObj(v)) return null;
    for (const k of SECURITY_KEYS) if (typeof v[k] !== "boolean") return null;
    return { hsts: v.hsts as boolean, csp: v.csp as boolean, xContentTypeOptions: v.xContentTypeOptions as boolean, xFrameOptions: v.xFrameOptions as boolean, referrerPolicy: v.referrerPolicy as boolean };
  } catch {
    return null;
  }
}

/** JSON compact de AuditPage.securityHeaders (clés dans l'ordre du contrat de données) ; null si absent. */
export function serializeSecurityHeaders(h: SecurityHeadersFacts | null | undefined): string | null {
  if (!h) return null;
  return JSON.stringify({ hsts: h.hsts, csp: h.csp, xContentTypeOptions: h.xContentTypeOptions, xFrameOptions: h.xFrameOptions, referrerPolicy: h.referrerPolicy });
}

export function decodeAuditPage(row: AuditPage): PageRow {
  const { auditId: _auditId, redirectChain, hreflang, schemaTypes, schemaItems, securityHeaders, ...rest } = row;
  void _auditId;
  return {
    ...rest,
    redirectChain: parseList(redirectChain, isHop),
    hreflang: parseList(hreflang, isHreflang),
    schemaTypes: parseList(schemaTypes, isStr),
    schemaItems: parseSchemaDoc(schemaItems),
    securityHeaders: parseSecurityHeaders(securityHeaders),
  };
}

/** Colonnes ajoutées par le chantier « seo-rivaliser » : facultatives à l'écriture (null en base = page explorée avant ces mesures). */
type RivaliserPageColumns = "simhash" | "securityHeaders" | "imagesLegacyFormat" | "imagesWithoutSize";

/** Données de création d'une ligne AuditPage à partir d'une page décodée (sans `id`). */
export function encodeAuditPage(
  auditId: string,
  p: Omit<PageRow, "id"> & { id?: number },
): Omit<AuditPage, "id" | "crawledAt" | "schemaItems" | RivaliserPageColumns> & { crawledAt?: Date; schemaItems?: string | null } & Partial<Pick<AuditPage, RivaliserPageColumns>> {
  const { id: _id, redirectChain, hreflang, schemaTypes, schemaItems, crawledAt, securityHeaders, simhash, imagesLegacyFormat, imagesWithoutSize, ...rest } = p;
  void _id;
  return {
    ...rest,
    auditId,
    redirectChain: JSON.stringify(redirectChain),
    hreflang: JSON.stringify(hreflang),
    schemaTypes: JSON.stringify(schemaTypes),
    schemaItems: schemaItems ? serializeSchemaDoc(schemaItems) : null,
    simhash: simhash ?? null,
    securityHeaders: serializeSecurityHeaders(securityHeaders),
    imagesLegacyFormat: imagesLegacyFormat ?? null,
    imagesWithoutSize: imagesWithoutSize ?? null,
    ...(crawledAt ? { crawledAt } : {}),
  };
}
