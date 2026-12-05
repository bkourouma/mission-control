import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { filterToWhere, queryAuditPages, type PageQueryResult } from "@/lib/seo/audit/page-query";
import { resolveReadableAudit } from "@/lib/seo/audit/score-route";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { normalizeColumns } from "../columns-logic";
import { validateFilter } from "../filter-builder-logic";
import { paginate, readExplorerParams, sortApiParam, toExplorerRow, type ExplorerRowView, type ExplorerView } from "./explorer-logic";

/**
 * Chargeur serveur de l'explorateur de pages : lit l'adresse, trouve l'audit lisible, interroge les pages.
 * Le résultat est entièrement sérialisable (aucune fonction, aucune Date) : il passe tel quel au composant client.
 */

export type ExplorerData =
  | { kind: "none" }
  | { kind: "purged" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      auditId: string;
      /** Affichage réellement appliqué (filtre retiré si le serveur l'a refusé, page ramenée dans les bornes). */
      view: ExplorerView;
      total: number;
      rows: ExplorerRowView[];
      /** Le site a des données Search Console : les colonnes impressions et clics sont proposées. */
      hasGscData: boolean;
      /** Dernier jour Search Console (AAAA-MM-JJ) quand ses données sont trop anciennes pour l'audit, sinon null. */
      gscStaleLastDay: string | null;
      /** Remarques sur les paramètres d'adresse ignorés ou sur un filtre refusé. */
      notices: string[];
    };

const MESSAGE_GENERIQUE = "Les pages n'ont pas pu être lues pour le moment. Réessayez dans un instant.";

/** Message à afficher : celui du moteur pour une erreur métier (`HttpError`), un texte générique sans détail technique sinon. */
export function messageOfError(e: unknown): string {
  return e instanceof HttpError ? e.message : MESSAGE_GENERIQUE;
}

/**
 * Valide le filtre AVANT la requête (contrat partagé, puis refus de « % » et « _ » dans les recherches de texte, puis
 * traduction du moteur) : renvoie la remarque française à afficher, ou nul si le filtre est utilisable.
 */
export function filterProblem(filter: FilterGroup): string | null {
  const r = validateFilter(filter);
  if (!r.ok) return r.error;
  try {
    filterToWhere(r.filter);
  } catch {
    return "Ce filtre n'est pas pris en charge.";
  }
  return null;
}

function runQuery(auditId: string, view: ExplorerView, page: number): Promise<PageQueryResult> {
  const tri = sortApiParam(view.sort, view.dir);
  return queryAuditPages({
    auditId,
    filter: view.filter ?? undefined,
    columns: normalizeColumns(view.columns),
    sort: tri && view.sort ? { field: view.sort, dir: view.dir } : undefined,
    page,
    pageSize: view.pageSize,
  });
}

/** Charge l'explorateur pour l'adresse reçue (`searchParams` de Next). Ne lève jamais d'exception. */
export async function loadExplorer(siteId: string, search: Record<string, string | string[] | undefined>): Promise<ExplorerData> {
  try {
    const params = readExplorerParams(search);
    const { notices, ...lu } = params;
    let view: ExplorerView = { ...lu, columns: normalizeColumns(lu.columns) };
    const notes = [...notices];

    const audit = await resolveReadableAudit(siteId);
    if (!audit) {
      const purge = await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS", detailsPurgedAt: { not: null } }, select: { id: true } });
      return purge ? { kind: "purged" } : { kind: "none" };
    }

    // Filtre refusé (par exemple « % » dans une recherche) : remarque claire, puis affichage sans filtre.
    if (view.filter) {
      const probleme = filterProblem(view.filter);
      if (probleme) {
        notes.push(`Le filtre n'a pas pu être appliqué : ${probleme} Les pages s'affichent sans filtre.`);
        view = { ...view, filter: null, page: 1 };
      }
    }

    let res = await runQuery(audit.id, view, view.page);

    // Page au-delà de la dernière : retour sur la dernière page existante.
    const info = paginate(res.total, view.page, view.pageSize);
    if (res.total > 0 && res.rows.length === 0 && info.page !== view.page) {
      view = { ...view, page: info.page };
      res = await runQuery(audit.id, view, info.page);
    }

    return {
      kind: "ready",
      auditId: audit.id,
      view,
      total: res.total,
      rows: res.rows.map((r) => toExplorerRow(r, res.columns)),
      hasGscData: res.hasGscData === true,
      gscStaleLastDay: typeof res.gscStaleLastDay === "string" ? res.gscStaleLastDay : null,
      notices: notes,
    };
  } catch (e) {
    return { kind: "error", message: messageOfError(e) };
  }
}
