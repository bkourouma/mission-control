import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api-client", () => ({ api: vi.fn() }));

import { SaveCheckButton } from "./save-check-dialog";

const filter: FilterGroup = { combinator: "and", children: [{ field: "statusCode", op: "gte", value: 400 }] };
const rendre = (props: Parameters<typeof SaveCheckButton>[0]) => renderToStaticMarkup(createElement(SaveCheckButton, props));

describe("SaveCheckButton", () => {
  it("actif avec un filtre et un audit", () => {
    const html = rendre({ siteId: "s1", filter, auditId: "a1" });
    expect(html).toContain("Enregistrer comme contrôle");
    expect(html).not.toMatch(/ disabled=|<button[^>]* disabled[ >]/);
  });
  it("désactivé sans filtre, avec explication", () => {
    const html = rendre({ siteId: "s1", filter: null, auditId: "a1" });
    expect(html).toMatch(/<button[^>]* disabled/);
    expect(html).toContain("Ajoutez d&#x27;abord un filtre");
  });
  it("désactivé sans audit, avec explication", () => {
    const html = rendre({ siteId: "s1", filter, auditId: null });
    expect(html).toMatch(/<button[^>]* disabled/);
    expect(html).toContain("Aucun audit");
  });
  it("désactivé par la propriété disabled", () => {
    expect(rendre({ siteId: "s1", filter, auditId: "a1", disabled: true })).toMatch(/<button[^>]* disabled/);
  });
  it("ne rend pas la boîte fermée", () => {
    expect(rendre({ siteId: "s1", filter, auditId: "a1" })).not.toContain("Nom du contrôle");
  });
});
