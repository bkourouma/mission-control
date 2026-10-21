import { DEFAULT_PAGE_COLUMNS } from "@/lib/seo/audit/page-query";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { AUDIT_PAGE_FIELDS, OPERATOR_LABELS } from "@/lib/seo/audit/types-filter";

export const dynamic = "force-dynamic";

/**
 * Colonnes de l'explorateur : libellés français et opérateurs permis. Route statique (aucune base, site non vérifié) ;
 * l'authentification reste assurée par le proxy.
 */
export function GET() {
  return jsonNoStore({
    columns: AUDIT_PAGE_FIELDS.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      sortable: f.type !== "list",
      default: DEFAULT_PAGE_COLUMNS.includes(f.key),
      operators: f.operators.map((op) => ({ id: op, label: OPERATOR_LABELS[op] })),
    })),
  });
}
