import { z } from "zod";
import { HttpError } from "@/lib/http";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { auditReferenceDate, loadGscPageMetrics, metricsForPage, type GscPageMetrics } from "./gsc-impact";
import { AUDIT_PAGE_FIELDS, getPageField, isFilterGroup, parsePageFilter, type FilterCondition, type FilterGroup, type FilterNode, type FilterValue } from "./types-filter";

/**
 * Explorateur de pages : traduit un filtre ET / OU (types-filter.ts) en requête Prisma, sur une LISTE BLANCHE de champs.
 * Aucune requête SQL écrite à la main, aucun $queryRaw : les valeurs de l'utilisateur ne passent que par les paramètres de Prisma.
 *
 * Sémantique (identique pour l'explorateur et pour les contrôles personnalisés) :
 * - texte : `eq` égalité exacte, sensible à la casse ; `neq` inclut les valeurs nulles ; `contains`, `startsWith`, `endsWith`
 *   cherchent une sous-chaîne, insensibles à la casse pour l'ASCII (LIKE de SQLite) ; `notContains` inclut les valeurs nulles ;
 *   `isEmpty` = nul ou chaîne vide ; `isNotEmpty` = le contraire.
 * - nombre : `eq`, `neq` (inclut les nulles), `gt`, `gte`, `lt`, `lte` (une valeur nulle ne satisfait jamais gt, gte, lt, lte) ;
 *   `isEmpty` = nul ; `isNotEmpty` = non nul.
 * - booléen : `eq` seulement.
 * - liste (redirectChain, hreflang, schemaTypes ; stockées en JSON texte) : `contains v` = la valeur, d'abord échappée comme dans
 *   une chaîne JSON (guillemets, antislash), est une sous-chaîne du TEXTE JSON stocké. Pour redirectChain et hreflang elle porte donc
 *   sur les adresses, les codes de langue et les codes de statut. Limite connue : les noms de clés techniques (`url`, `status`, `lang`)
 *   peuvent correspondre pour une valeur de moins de 4 lettres. `notContains` = négation ; `isEmpty` = texte « [] » (ou vide) ;
 *   `isNotEmpty` = le contraire.
 * - Limite connue : Prisma n'échappe PAS les jokers du LIKE de SQLite (le pourcentage et le tiret bas). Une valeur de recherche de
 *   sous-chaîne (contains, notContains, startsWith, endsWith, y compris sur les listes) qui en contient est donc REFUSÉE (Error
 *   en français) plutôt que de renvoyer des correspondances trop larges. `eq` et `neq` acceptent ces caractères (égalité exacte).
 * Un champ hors liste blanche, un opérateur non permis ou une valeur mal typée lève une Error.
 */

/** Taille maximale d'un filtre (JSON.stringify) et d'un corps de requête lu comme texte. */
export const FILTER_MAX_CHARS = 20_000;
export const BODY_MAX_CHARS = 64_000;

/** Message d'erreur si le filtre brut est démesuré (texte ou valeur décodée), sinon nul. À appeler avant toute validation. */
export function filterSizeError(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  let size: number;
  if (typeof v === "string") size = v.length;
  else {
    try {
      size = JSON.stringify(v)?.length ?? 0;
    } catch {
      return "Le filtre n'est pas un JSON valide.";
    }
  }
  return size > FILTER_MAX_CHARS ? `Le filtre est trop volumineux (${FILTER_MAX_CHARS} caractères au plus).` : null;
}

/** Lève une 400 en français si le filtre brut est démesuré. */
export function assertFilterSize(v: unknown): void {
  const e = filterSizeError(v);
  if (e) throw new HttpError(400, e);
}

/** Colonnes Prisma non nulles (les autres acceptent NULL). */
const NON_NULLABLE = new Set<string>([
  "url", "redirectChain", "h1Count", "indexable", "blockedByRobots", "hreflang", "internalLinksOut", "externalLinksOut",
  "brokenLinksOut", "inlinks", "imagesCount", "imagesWithoutAlt", "schemaTypes", "mixedContentCount", "schemaInvalidCount",
  "inSitemap", "rendered",
]);

type Where = Prisma.AuditPageWhereInput;

function w(field: string, cond: unknown): Where {
  return { [field]: cond } as Where;
}

/** Sous-chaîne littérale : refuse les jokers LIKE que Prisma ne neutralise pas. */
function textLike(field: string, kind: "contains" | "startsWith" | "endsWith", value: string): Where {
  if (/[%_]/.test(value)) {
    throw new Error("Les caractères « % » et « _ » ne sont pas permis dans une recherche « contient », « commence par » ou « se termine par ».");
  }
  return w(field, { [kind]: value });
}

function nullOr(field: string, cond: Where): Where {
  return NON_NULLABLE.has(field) ? cond : { OR: [w(field, null), cond] };
}

function condToWhere(c: FilterCondition): Where {
  const def = getPageField(String(c.field));
  if (!def) throw new Error(`Champ inconnu : « ${String(c.field).slice(0, 40)} ».`);
  if (!def.operators.includes(c.op)) throw new Error(`Opérateur « ${c.op} » non permis pour le champ « ${def.key} ».`);
  const field = def.key as string;
  const v: FilterValue | undefined = c.value;
  const needText = (): string => {
    if (typeof v !== "string") throw new Error(`Le champ « ${field} » attend un texte.`);
    return v;
  };
  const needNumber = (): number => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`Le champ « ${field} » attend un nombre.`);
    return v;
  };

  switch (def.type) {
    case "boolean": {
      if (typeof v !== "boolean") throw new Error(`Le champ « ${field} » attend oui ou non.`);
      return w(field, { equals: v });
    }
    case "number": {
      switch (c.op) {
        case "eq": return w(field, { equals: needNumber() });
        case "neq": return nullOr(field, w(field, { not: needNumber() }));
        case "gt": return w(field, { gt: needNumber() });
        case "gte": return w(field, { gte: needNumber() });
        case "lt": return w(field, { lt: needNumber() });
        case "lte": return w(field, { lte: needNumber() });
        case "isEmpty": return NON_NULLABLE.has(field) ? { id: { in: [] } } : w(field, null);
        case "isNotEmpty": return NON_NULLABLE.has(field) ? {} : w(field, { not: null });
      }
      break;
    }
    case "text": {
      switch (c.op) {
        case "eq": return w(field, { equals: needText() });
        case "neq": return nullOr(field, w(field, { not: needText() }));
        case "contains": return textLike(field, "contains", needText());
        case "startsWith": return textLike(field, "startsWith", needText());
        case "endsWith": return textLike(field, "endsWith", needText());
        case "notContains": return nullOr(field, { NOT: textLike(field, "contains", needText()) });
        case "isEmpty": return NON_NULLABLE.has(field) ? w(field, "") : { OR: [w(field, null), w(field, "")] };
        case "isNotEmpty": return NON_NULLABLE.has(field) ? { NOT: w(field, "") } : { AND: [w(field, { not: null }), { NOT: w(field, "") }] };
      }
      break;
    }
    case "list": {
      const emptyList: Where = { OR: [w(field, "[]"), w(field, "")] };
      // Valeur échappée comme dans une chaîne JSON (guillemets, antislash), sans les guillemets englobants.
      const escaped = (): string => JSON.stringify(needText()).slice(1, -1);
      switch (c.op) {
        case "contains": return textLike(field, "contains", escaped());
        case "notContains": return { NOT: textLike(field, "contains", escaped()) };
        case "isEmpty": return emptyList;
        case "isNotEmpty": return { NOT: emptyList };
      }
      break;
    }
  }
  throw new Error(`Opérateur « ${c.op} » non permis pour le champ « ${field} ».`);
}

function nodeToWhere(node: FilterNode): Where {
  if (!isFilterGroup(node)) return condToWhere(node);
  const parts = node.children.map(nodeToWhere);
  return node.combinator === "and" ? { AND: parts } : { OR: parts };
}

/** Traduit l'arbre ET / OU en requête Prisma (liste blanche de champs ; champ inconnu = Error). */
export function filterToWhere(filter: FilterGroup): Prisma.AuditPageWhereInput {
  return nodeToWhere(filter);
}

/** Colonnes affichables : tous les champs de la liste blanche. */
export const AUDIT_PAGE_COLUMNS: readonly string[] = AUDIT_PAGE_FIELDS.map((f) => f.key);
export const DEFAULT_PAGE_COLUMNS: readonly string[] = ["url", "statusCode", "title", "depth", "responseMs", "inlinks", "indexable"];

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;

export type PageSort = { field: string; dir: "asc" | "desc" };

export type PageQueryInput = {
  auditId: string;
  filter?: FilterGroup;
  columns?: string[];
  sort?: PageSort;
  page?: number;
  pageSize?: number;
  /** Métriques Search Console déjà chargées par l'appelant (un export en charge une seule fois pour tous ses paquets) ; sinon lues ici. */
  gscMetrics?: GscPageMetrics;
};

/** `gscImpressions` et `gscClicks` : 28 derniers jours disponibles ; nuls sans données Search Console ou si la page y est inconnue. */
export type PageQueryRow = { id: number; gscImpressions: number | null; gscClicks: number | null } & Record<string, unknown>;

export type PageQueryResult = {
  /** Vrai si le site a des données Search Console (sinon gscImpressions et gscClicks sont nuls partout). */
  hasGscData: boolean;
  /** Dernier jour Search Console (AAAA-MM-JJ) si les données sont trop anciennes pour cet audit (alors gscImpressions et gscClicks sont nuls) ; sinon null. */
  gscStaleLastDay: string | null;
  total: number;
  page: number;
  pageSize: number;
  columns: string[];
  rows: PageQueryRow[];
};

function decodeList(raw: unknown): unknown[] {
  if (typeof raw !== "string" || raw === "") return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Pages d'un audit, filtrées, triées et paginées. Toujours bornée à `auditId`. */
export async function queryAuditPages(input: PageQueryInput): Promise<PageQueryResult> {
  const columns = [...new Set(input.columns && input.columns.length > 0 ? input.columns : DEFAULT_PAGE_COLUMNS)];
  for (const c of columns) if (!AUDIT_PAGE_COLUMNS.includes(c)) throw new Error(`Colonne inconnue : « ${c.slice(0, 40)} ».`);

  const sort: PageSort = input.sort ?? { field: "url", dir: "asc" };
  const sortDef = getPageField(sort.field);
  if (!sortDef) throw new Error(`Tri impossible : champ inconnu « ${sort.field.slice(0, 40)} ».`);
  if (sortDef.type === "list") throw new Error(`Tri impossible sur « ${sortDef.label} » (liste).`);
  if (sort.dir !== "asc" && sort.dir !== "desc") throw new Error("Sens de tri invalide.");

  const page = Math.max(1, Math.floor(input.page ?? 1));
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Math.floor(input.pageSize ?? PAGE_SIZE_DEFAULT)));

  const where: Prisma.AuditPageWhereInput = input.filter ? { AND: [{ auditId: input.auditId }, filterToWhere(input.filter)] } : { auditId: input.auditId };
  // url et finalUrl sont toujours lues (rapprochement Search Console), même si elles ne sont pas demandées.
  const select = Object.fromEntries([["id", true], ["url", true], ["finalUrl", true], ...columns.map((c) => [c, true])]) as Prisma.AuditPageSelect;

  // Métriques Search Console : fournies par l'appelant (export), sinon lues une fois par appel (le site vient de l'audit).
  let gsc: GscPageMetrics | null = input.gscMetrics ?? null;
  if (!gsc) {
    const audit = await prisma.siteAudit.findUnique({ where: { id: input.auditId }, select: { siteId: true, finishedAt: true, startedAt: true, queuedAt: true } });
    gsc = audit ? await loadGscPageMetrics(audit.siteId, { referenceDate: auditReferenceDate(audit) }) : null;
  }

  const [total, found] = await Promise.all([
    prisma.auditPage.count({ where }),
    prisma.auditPage.findMany({
      where,
      select,
      orderBy: [{ [sort.field]: sort.dir }, { id: "asc" }] as Prisma.AuditPageOrderByWithRelationInput[],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const rows = (found as unknown as Record<string, unknown>[]).map((r) => {
    const m = gsc?.hasData ? metricsForPage({ url: String(r.url ?? ""), finalUrl: typeof r.finalUrl === "string" ? r.finalUrl : null }, gsc.byKey) : null;
    const out: Record<string, unknown> = { id: r.id, gscImpressions: m ? m.impressions : null, gscClicks: m ? m.clicks : null };
    for (const c of columns) out[c] = getPageField(c)?.type === "list" ? decodeList(r[c]) : r[c];
    return out as PageQueryRow;
  });
  return { total, page, pageSize, columns, rows, hasGscData: gsc?.hasData ?? false, gscStaleLastDay: gsc?.stale ? gsc.lastDay : null };
}

/** Schéma zod d'une requête de l'explorateur (routes). Le filtre est validé par parsePageFilter. */
export const pageQueryInputSchema = z.object({
  filter: z
    .unknown()
    .optional()
    .transform((v, ctx): FilterGroup | undefined => {
      if (v === undefined || v === null) return undefined;
      const tooBig = filterSizeError(v);
      if (tooBig) {
        ctx.addIssue({ code: "custom", message: tooBig });
        return z.NEVER;
      }
      const r = parsePageFilter(v);
      if (!r.ok) {
        ctx.addIssue({ code: "custom", message: r.error });
        return z.NEVER;
      }
      try {
        filterToWhere(r.filter);
      } catch (e) {
        ctx.addIssue({ code: "custom", message: e instanceof Error ? e.message : "Filtre non pris en charge." });
        return z.NEVER;
      }
      return r.filter;
    }),
  columns: z
    .array(z.string().refine((c) => AUDIT_PAGE_COLUMNS.includes(c), { message: "Colonne inconnue." }), { error: "Les colonnes doivent être une liste de noms." })
    .max(AUDIT_PAGE_COLUMNS.length, "Trop de colonnes.")
    .optional(),
  sort: z
    .object({
      field: z.string().refine((f) => {
        const d = getPageField(f);
        return !!d && d.type !== "list";
      }, { message: "Tri impossible sur ce champ." }),
      dir: z.enum(["asc", "desc"], { error: "Le sens de tri doit être « asc » ou « desc »." }),
    })
    .strict()
    .optional(),
  page: z.number({ error: "La page doit être un nombre." }).int("La page doit être un entier.").min(1, "La page commence à 1.").optional(),
  pageSize: z
    .number({ error: "La taille de page doit être un nombre." })
    .int("La taille de page doit être un entier.")
    .min(1, "La taille de page est de 1 au moins.")
    .max(PAGE_SIZE_MAX, `La taille de page est de ${PAGE_SIZE_MAX} au plus.`)
    .optional(),
});
export type PageQueryParams = z.infer<typeof pageQueryInputSchema>;
