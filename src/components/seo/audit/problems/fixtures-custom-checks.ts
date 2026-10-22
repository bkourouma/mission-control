import type { CustomCheckDto } from "@/lib/seo/audit/custom-checks";
import { customCheckToView, type CustomCheckView } from "./custom-checks-logic";

const base = { siteId: "site-1", createdAt: new Date("2026-10-01T08:00:00Z"), updatedAt: new Date("2026-10-12T09:30:00Z"), enabled: true, filterError: null };

export const DTO_SIMPLE: CustomCheckDto = {
  ...base,
  id: "c1",
  name: "Pages en erreur indexables",
  severity: "ERROR",
  report: "exploration",
  filter: { combinator: "and", children: [{ field: "statusCode", op: "gte", value: 400 }, { field: "indexable", op: "eq", value: true }] },
};

export const DTO_NESTED: CustomCheckDto = {
  ...base,
  id: "c2",
  name: "Titres à revoir",
  severity: "WARNING",
  report: null,
  enabled: false,
  filter: {
    combinator: "and",
    children: [
      { field: "indexable", op: "eq", value: false },
      { combinator: "or", children: [{ field: "title", op: "isEmpty" }, { field: "titleLength", op: "gt", value: 60 }] },
    ],
  },
};

export const DTO_BROKEN: CustomCheckDto = { ...base, id: "c3", name: "Ancien filtre", severity: "NOTICE", report: "balisage", filter: null, filterError: "Champ inconnu : « foo »." };

export const VIEW_SIMPLE: CustomCheckView = customCheckToView(DTO_SIMPLE);
export const VIEW_NESTED: CustomCheckView = customCheckToView(DTO_NESTED);
export const VIEW_BROKEN: CustomCheckView = customCheckToView(DTO_BROKEN);
