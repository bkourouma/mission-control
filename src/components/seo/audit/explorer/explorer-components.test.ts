import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_EXPLORER_VIEW, paginate } from "./explorer-logic";
import { ExplorerPagination, ExplorerTable } from "./explorer-table";
import { EXPLORER_COLUMNS, EXPLORER_FILTER, EXPLORER_ROWS, EXPLORER_VIEW } from "./fixtures-explorer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }) }));

const noop = () => undefined;
const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("ExplorerTable", () => {
  const rendre = (props: Partial<Parameters<typeof ExplorerTable>[0]> = {}) =>
    renderToStaticMarkup(createElement(ExplorerTable, { columns: EXPLORER_COLUMNS, rows: EXPLORER_ROWS, sort: null, dir: "asc", onSort: noop, ...props }));

  it("affiche les colonnes choisies et les cellules formatées", () => {
    const html = norm(rendre());
    for (const l of ["URL", "Code HTTP", "Titre", "Indexable", "Temps de réponse (ms)"]) expect(html).toContain(l);
    expect(html).toContain("1 520 ms");
    expect(html).toContain("Oui");
    expect(html).toContain("1 redirection");
  });
  it("cellule vide : tiret", () => {
    expect(rendre()).toContain(">—<");
  });
  it("en-têtes triables avec aria-sort, pas de tri sur une liste", () => {
    const html = rendre({ sort: "title", dir: "desc" });
    expect(html).toMatch(/<th[^>]*aria-sort="descending"[^>]*><button[^>]*>Titre/);
    expect(html).toMatch(/<th[^>]*aria-sort="none"[^>]*><button[^>]*>URL/);
    expect(html).toContain("(tri décroissant)");
    expect(html).not.toMatch(/<button[^>]*>Chaîne de redirections/);
  });
  it("URL cliquable seulement si http(s) ; le texte HTML est échappé", () => {
    const html = rendre();
    expect(html).toContain('href="https://exemple.test/"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("javascript:alert(1)");
    expect(html).toContain("Page &lt;b&gt;cassée&lt;/b&gt;");
  });
  it("défilement horizontal dans le tableau seulement (mobile), jamais sur la page", () => {
    const html = rendre();
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("md:overflow-x-visible");
    expect(html).toContain("max-w-full");
  });
  it("occupé : aria-busy et tris suspendus", () => {
    const html = rendre({ loading: true });
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>URL/);
  });
});

describe("ExplorerPagination", () => {
  it("affiche la plage, les tailles et la page courante", () => {
    const html = norm(renderToStaticMarkup(createElement(ExplorerPagination, { info: paginate(1234, 2, 50), pageSize: 50, onPage: noop, onPageSize: noop })));
    expect(html).toContain("51–100 sur 1 234");
    expect(html).toContain("2 / 25");
    for (const n of [25, 50, 100, 200]) expect(html).toContain(`>${n}</option>`);
    expect(html).toContain('aria-label="Page précédente"');
  });
  it("première page : précédent désactivé", () => {
    const html = renderToStaticMarkup(createElement(ExplorerPagination, { info: paginate(100, 1, 50), pageSize: 50, onPage: noop, onPageSize: noop }));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Page précédente"|<button[^>]*aria-label="Page précédente"[^>]*disabled=""/);
  });
});

describe("ExplorerScreen", () => {
  async function rendreEcran(props: { total?: number; rows?: typeof EXPLORER_ROWS; filter?: boolean; notices?: string[] }) {
    const { ExplorerScreen } = await import("./explorer-screen");
    return norm(
      renderToStaticMarkup(
        createElement(ExplorerScreen, {
          siteId: "s1",
          auditId: "aud1",
          view: { ...EXPLORER_VIEW, filter: props.filter ? EXPLORER_FILTER : null },
          total: props.total ?? 3,
          rows: props.rows ?? EXPLORER_ROWS,
          notices: props.notices ?? [],
        }),
      ),
    );
  }

  it("avec résultats : résumé, tableau, pagination, export et enregistrement", async () => {
    const html = await rendreEcran({ filter: true, total: 1234 });
    expect(html).toContain("1 234 pages correspondent au filtre");
    expect(html).toContain("<table");
    expect(html).toContain("1–50 sur 1 234");
    expect(html).toContain("Exporter en CSV");
    expect(html).toContain(">Exporter en CSV</button>");
    expect(html).not.toContain("/api/seo/s1/audit/export/pages?");
    expect(html).toContain("Enregistrer comme contrôle");
    expect(html).toContain(`Colonnes (${EXPLORER_COLUMNS.length})`);
    expect(html).toContain("Filtre des pages");
  });
  it("sans filtre : « pages explorées »", async () => {
    const html = await rendreEcran({ total: 3 });
    expect(html).toContain("3 pages explorées");
  });
  it("aucune page : message et bouton « Effacer le filtre »", async () => {
    const html = await rendreEcran({ filter: true, total: 0, rows: [] });
    expect(html).toContain("Aucune page ne correspond à ce filtre");
    expect(html).toContain("Effacer le filtre");
    expect(html).not.toContain("<table");
  });
  it("aucune page sans filtre : pas de bouton d'effacement du filtre", async () => {
    const html = await rendreEcran({ total: 0, rows: [] });
    expect(html).toContain("Aucune page dans cet audit");
    expect(html).not.toContain("Effacer le filtre");
  });
  it("remarques d'adresse affichées", async () => {
    const html = await rendreEcran({ notices: ["Le filtre de l'adresse est illisible ou incomplet. Les pages s'affichent sans filtre."] });
    expect(html).toContain('role="status"');
    expect(html).toContain("illisible");
  });
  it("l'état par défaut garde la taille de page par défaut", () => {
    expect(EXPLORER_VIEW.pageSize).toBe(DEFAULT_EXPLORER_VIEW.pageSize);
  });
});
