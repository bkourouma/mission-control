import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ params: "", queryKeys: [] as unknown[][], data: null as unknown }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.params), usePathname: () => "/crm/demandes", useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@tanstack/react-query", () => ({ useQuery: (input: { queryKey: unknown[] }) => { state.queryKeys.push(input.queryKey); return { data: state.data, isPending: false, error: null, refetch: vi.fn() }; }, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
import { SiteFormInboxView } from "./site-form-inbox-view";

beforeEach(() => { state.params = ""; state.queryKeys = []; state.data = { mode: "real", requests: [], total: 0, page: 1, pageSize: 50, sources: [] }; });
describe("interface de réception", () => {
  it("ouvre les demandes réelles par défaut et explique que les demandes ne sont pas qualifiées", () => {
    const html = renderToStaticMarkup(createElement(SiteFormInboxView));
    expect(state.queryKeys[0][1]).toContain("mode=real");
    expect(html).toContain("Demandes des sites");
    expect(html).toContain("pas un prospect qualifié");
    expect(html).toContain("les demandes à traiter et en cours restent conservées");
  });
  it("isole explicitement la recette et échappe les données reçues plutôt que d'exécuter du HTML", () => {
    state.params = "mode=test";
    state.data = { mode: "test", total: 1, page: 1, pageSize: 50, sources: [], requests: [{ id: "receipt-test", submissionId: "00000000-0000-4000-8000-000000000001", isTest: true, status: "NEW", locale: "fr", workflowId: "mcFormCliniqueV1", workflowExecutionId: "execution-test", receivedAt: "2026-11-20T21:00:00Z", source: { label: "Site recette" }, lead: { name: '<img src="x" onerror="alert(1)">', company: "RECETTE", email: "recette@example.invalid", phone: "+000000000", structure: "Exemple", volume: "1", need: "Essai", role: "Recette" } }] };
    const html = renderToStaticMarkup(createElement(SiteFormInboxView));
    expect(state.queryKeys[0][1]).toContain("mode=test");
    expect(html).toContain("ces demandes de test sont séparées");
    expect(html).toContain("RECETTE");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain('<img src="x"');
    expect(html).toContain('mcFormCliniqueV1');
    expect(html).toContain('execution-test');
    expect(html).toContain('data-receipt-id="receipt-test"');
  });
});
