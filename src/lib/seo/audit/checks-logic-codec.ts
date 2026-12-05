/**
 * Passage d'une ligne Prisma `AuditPage` (listes en JSON texte) à `PageRow` (listes décodées) et retour.
 * Un JSON illisible ne fait jamais planter une lecture : la liste est alors vide.
 */
import type { AuditPage } from "@/generated/prisma/client";
import type { PageRow } from "./checks-logic-types";
import { parseSchemaDoc, serializeSchemaDoc } from "./structured-doc";
import type { HreflangEntry, RedirectHop } from "./types";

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

export function decodeAuditPage(row: AuditPage): PageRow {
  const { auditId: _auditId, redirectChain, hreflang, schemaTypes, schemaItems, ...rest } = row;
  void _auditId;
  return {
    ...rest,
    redirectChain: parseList(redirectChain, isHop),
    hreflang: parseList(hreflang, isHreflang),
    schemaTypes: parseList(schemaTypes, isStr),
    schemaItems: parseSchemaDoc(schemaItems),
  };
}

/**
 * Colonnes ajoutées par le chantier « seo-rivaliser » (migration seo_rivaliser_fondations) : facultatives à l'écriture tant
 * que `AuditPageData` ne les porte pas (null en base = page explorée avant ces mesures).
 */
type RivaliserPageColumns = "simhash" | "securityHeaders" | "imagesLegacyFormat" | "imagesWithoutSize";

/** Données de création d'une ligne AuditPage à partir d'une page décodée (sans `id`). */
export function encodeAuditPage(
  auditId: string,
  p: Omit<PageRow, "id"> & { id?: number },
): Omit<AuditPage, "id" | "crawledAt" | "schemaItems" | RivaliserPageColumns> & { crawledAt?: Date; schemaItems?: string | null } & Partial<Pick<AuditPage, RivaliserPageColumns>> {
  const { id: _id, redirectChain, hreflang, schemaTypes, schemaItems, crawledAt, ...rest } = p;
  void _id;
  return { ...rest, auditId, redirectChain: JSON.stringify(redirectChain), hreflang: JSON.stringify(hreflang), schemaTypes: JSON.stringify(schemaTypes), schemaItems: schemaItems ? serializeSchemaDoc(schemaItems) : null, ...(crawledAt ? { crawledAt } : {}) };
}
