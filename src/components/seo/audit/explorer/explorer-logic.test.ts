import { describe, expect, it, vi } from "vitest";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { decodeFilterParam } from "../filter-url";
import { DEFAULT_EXPLORER_COLUMNS } from "../columns-logic";
import {
  DEFAULT_EXPLORER_VIEW,
  DEFAULT_PAGE_SIZE,
  GSC_COLUMNS,
  gscCellText,
  visibleGscColumns,
  ariaSortOf,
  buildExportHref,
  buildExportRequest,
  exportFilenameFrom,
  filterKey,
  readExportError,
  resyncDraft,
  runExport,
  buildQueryBody,
  buildViewHref,
  buildViewSearch,
  cellView,
  isSortableColumn,
  nextSort,
  paginate,
  readExplorerParams,
  readPageSize,
  sortApiParam,
  summaryLabel,
  toExplorerRow,
  unknownColumnKeys,
} from "./explorer-logic";
import { EXPLORER_FILTER } from "./fixtures-explorer";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("lecture de l'adresse", () => {
  it("adresse vide : valeurs par défaut, aucune remarque", () => {
    const r = readExplorerParams({});
    expect(r.filter).toBeNull();
    expect(r.columns).toEqual([...DEFAULT_EXPLORER_COLUMNS]);
    expect(r).toMatchObject({ sort: null, dir: "asc", page: 1, pageSize: DEFAULT_PAGE_SIZE, notices: [] });
  });
  it("relit filtre, colonnes, tri, sens, page et taille (aller-retour)", () => {
    const view = { ...DEFAULT_EXPLORER_VIEW, filter: EXPLORER_FILTER, columns: ["url" as const, "title" as const], sort: "responseMs" as const, dir: "desc" as const, page: 3, pageSize: 100 };
    const search = buildViewSearch(view);
    const lu = readExplorerParams(new URLSearchParams(search));
    expect(lu).toMatchObject({ filter: EXPLORER_FILTER, columns: ["url", "title"], sort: "responseMs", dir: "desc", page: 3, pageSize: 100, notices: [] });
  });
  it("accepte les searchParams de Next (valeur en tableau)", () => {
    expect(readExplorerParams({ page: ["4", "5"], taille: "25" })).toMatchObject({ page: 4, pageSize: 25 });
  });
  it("filtre illisible : remarque en français, pas de filtre", () => {
    const r = readExplorerParams({ filtre: "%%%" });
    expect(r.filter).toBeNull();
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toContain("illisible");
    expect(r.notices[0]).toContain("sans filtre");
  });
  it("colonnes inconnues signalées et ignorées, url toujours présente", () => {
    const r = readExplorerParams({ colonnes: "title,truc,machin" });
    expect(r.columns).toEqual(["url", "title"]);
    expect(r.notices).toEqual(["Colonnes inconnues ignorées : truc, machin."]);
    expect(unknownColumnKeys("title,truc")).toEqual(["truc"]);
    expect(unknownColumnKeys(undefined)).toEqual([]);
  });
  it("tri inconnu ou sur une liste : ordre par défaut avec remarque", () => {
    expect(readExplorerParams({ tri: "nimporte" })).toMatchObject({ sort: null, notices: ["Le tri demandé n'existe pas : l'ordre par défaut est utilisé."] });
    const liste = readExplorerParams({ tri: "schemaTypes", sens: "desc" });
    expect(liste.sort).toBeNull();
    expect(liste.dir).toBe("asc");
    expect(liste.notices[0]).toContain("liste");
  });
  it("taille non permise : 50 par défaut avec remarque", () => {
    expect(readPageSize("200")).toBe(200);
    expect(readPageSize("30")).toBe(50);
    expect(readPageSize(undefined)).toBe(50);
    const r = readExplorerParams({ taille: "30" });
    expect(r.pageSize).toBe(50);
    expect(r.notices[0]).toContain("25, 50, 100, 200");
  });
  it("page invalide : page 1", () => {
    expect(readExplorerParams({ page: "-2" }).page).toBe(1);
    expect(readExplorerParams({ page: "abc" }).page).toBe(1);
  });
});

describe("écriture de l'adresse", () => {
  it("l'état par défaut ne produit aucun paramètre", () => {
    expect(buildViewSearch(DEFAULT_EXPLORER_VIEW)).toBe("");
    expect(buildViewHref("/seo/s1/audit/pages", DEFAULT_EXPLORER_VIEW)).toBe("/seo/s1/audit/pages");
  });
  it("garde colonnes et tri quand on change de page, et la taille quand elle n'est pas 50", () => {
    const href = buildViewHref("/p", { ...DEFAULT_EXPLORER_VIEW, columns: ["url", "title"], sort: "title", dir: "desc", page: 2, pageSize: 25 });
    const p = new URL(href, "http://x").searchParams;
    expect(p.get("colonnes")).toBe("url,title");
    expect(p.get("tri")).toBe("title");
    expect(p.get("sens")).toBe("desc");
    expect(p.get("page")).toBe("2");
    expect(p.get("taille")).toBe("25");
  });
  it("le filtre est encodé dans l'adresse et relisible", () => {
    const p = new URLSearchParams(buildViewSearch({ ...DEFAULT_EXPLORER_VIEW, filter: EXPLORER_FILTER }));
    const r = decodeFilterParam(p.get("filtre") ?? "");
    expect(r).toEqual({ ok: true, filter: EXPLORER_FILTER });
  });
  it("un filtre trop long pour l'adresse en est omis", () => {
    const long = { combinator: "or" as const, children: Array.from({ length: 12 }, (_, i) => ({ field: "url" as const, op: "contains" as const, value: `/chemin-${i}/${"a".repeat(150)}` })) };
    expect(new URLSearchParams(buildViewSearch({ ...DEFAULT_EXPLORER_VIEW, filter: long })).has("filtre")).toBe(false);
  });
});

describe("tri", () => {
  it("bascule croissant, décroissant, puis ordre par défaut", () => {
    let s: ReturnType<typeof nextSort> = { sort: null, dir: "asc" };
    s = nextSort(s, "title");
    expect(s).toEqual({ sort: "title", dir: "asc" });
    s = nextSort(s, "title");
    expect(s).toEqual({ sort: "title", dir: "desc" });
    s = nextSort(s, "title");
    expect(s).toEqual({ sort: null, dir: "asc" });
  });
  it("un autre en-tête repart en croissant", () => {
    expect(nextSort({ sort: "title", dir: "desc" }, "url")).toEqual({ sort: "url", dir: "asc" });
  });
  it("une colonne liste n'est pas triable", () => {
    expect(isSortableColumn("redirectChain")).toBe(false);
    expect(isSortableColumn("title")).toBe(true);
    expect(nextSort({ sort: "title", dir: "desc" }, "hreflang")).toEqual({ sort: "title", dir: "desc" });
  });
  it("aria-sort et paramètre d'API", () => {
    expect(ariaSortOf({ sort: "title", dir: "desc" }, "title")).toBe("descending");
    expect(ariaSortOf({ sort: "title", dir: "asc" }, "title")).toBe("ascending");
    expect(ariaSortOf({ sort: "title", dir: "asc" }, "url")).toBe("none");
    expect(sortApiParam("title", "desc")).toBe("title:desc");
    expect(sortApiParam(null, "asc")).toBeUndefined();
  });
});

describe("pagination et résumé", () => {
  it("« 1–50 sur N »", () => {
    const p = paginate(1234, 1, 50);
    expect(norm(p.rangeLabel)).toBe("1–50 sur 1 234");
    expect(p).toMatchObject({ page: 1, pageCount: 25, hasPrev: false, hasNext: true });
  });
  it("dernière page partielle", () => {
    const p = paginate(1234, 25, 50);
    expect(norm(p.rangeLabel)).toBe("1 201–1 234 sur 1 234");
    expect(p.hasNext).toBe(false);
  });
  it("page hors bornes ramenée dans les bornes ; aucun résultat", () => {
    expect(paginate(10, 99, 25).page).toBe(1);
    expect(paginate(60, 99, 25).page).toBe(3);
    const vide = paginate(0, 1, 50);
    expect(vide).toMatchObject({ page: 1, pageCount: 1, from: 0, to: 0, hasPrev: false, hasNext: false, rangeLabel: "0 sur 0" });
  });
  it("libellés du résumé", () => {
    expect(norm(summaryLabel(1234, true))).toBe("1 234 pages correspondent au filtre");
    expect(summaryLabel(1, true)).toBe("1 page correspond au filtre");
    expect(summaryLabel(0, true)).toBe("Aucune page ne correspond au filtre");
    expect(norm(summaryLabel(1234, false))).toBe("1 234 pages explorées");
    expect(summaryLabel(1, false)).toBe("1 page explorée");
    expect(summaryLabel(0, false)).toBe("Aucune page explorée");
  });
});

describe("export CSV", () => {
  it("le filtre est le JSON brut encodé en paramètre", () => {
    const href = buildExportHref("site 1", "aud1", { filter: EXPLORER_FILTER, columns: ["url", "title"], sort: "title", dir: "desc" });
    expect(href.startsWith("/api/seo/site%201/audit/export/pages?")).toBe(true);
    const p = new URL(href, "http://x").searchParams;
    expect(p.get("audit")).toBe("aud1");
    expect(JSON.parse(p.get("filtre") ?? "null")).toEqual(EXPLORER_FILTER);
    expect(p.get("colonnes")).toBe("url,title");
    expect(p.get("tri")).toBe("title:desc");
  });
  it("sans filtre ni tri : seulement audit et colonnes", () => {
    const p = new URL(buildExportHref("s", "a", { filter: null, columns: ["title"], sort: null, dir: "asc" }), "http://x").searchParams;
    expect([...p.keys()]).toEqual(["audit", "colonnes"]);
    expect(p.get("colonnes")).toBe("url,title");
  });
  it("corps POST", () => {
    expect(buildQueryBody("a", { ...DEFAULT_EXPLORER_VIEW, filter: EXPLORER_FILTER, columns: ["url"], sort: "url", dir: "desc", page: 2, pageSize: 25 })).toEqual({
      audit: "a",
      columns: ["url"],
      page: 2,
      pageSize: 25,
      filter: EXPLORER_FILTER,
      sort: { field: "url", dir: "desc" },
    });
  });
});

describe("lignes et cellules", () => {
  it("conversion : dates en ISO, indéfini en nul, colonnes demandées seulement", () => {
    const row = toExplorerRow({ id: 7, url: "https://a.test/", crawledAt: new Date("2026-10-01T10:00:00Z"), title: undefined, extra: 1 }, ["url", "crawledAt", "title"]);
    expect(row).toEqual({ id: 7, values: { url: "https://a.test/", crawledAt: "2026-10-01T10:00:00.000Z", title: null }, gscImpressions: null, gscClicks: null });
    expect(JSON.parse(JSON.stringify(row))).toEqual(row);
  });
  it("cellule d'adresse : lien seulement pour http(s)", () => {
    expect(cellView("url", "https://a.test/x")).toMatchObject({ href: "https://a.test/x", empty: false });
    expect(cellView("url", "javascript:alert(1)").href).toBeNull();
    expect(cellView("title", "https://a.test/").href).toBeNull();
  });
  it("cellule vide et formats", () => {
    expect(cellView("title", null)).toEqual({ text: "—", href: null, empty: true });
    expect(cellView("indexable", true).text).toBe("Oui");
    expect(norm(cellView("responseMs", 1520).text)).toBe("1 520 ms");
  });
});

describe("resynchronisation du brouillon de filtre", () => {
  const autre: FilterGroup = { combinator: "or", children: [{ field: "statusCode", op: "eq", value: 404 }] };
  it("clé inchangée : le même état est conservé (modifications non appliquées préservées)", () => {
    const etat = { key: filterKey(EXPLORER_FILTER), draft: autre };
    expect(resyncDraft(etat, filterKey(EXPLORER_FILTER), EXPLORER_FILTER)).toBe(etat);
  });
  it("filtre appliqué changé (retour arrière) : le brouillon reprend le filtre de l'adresse", () => {
    const etat = { key: filterKey(EXPLORER_FILTER), draft: EXPLORER_FILTER };
    expect(resyncDraft(etat, filterKey(autre), autre)).toEqual({ key: filterKey(autre), draft: autre });
  });
  it("filtre retiré ou refusé par le serveur : brouillon vidé", () => {
    const etat = { key: filterKey(EXPLORER_FILTER), draft: EXPLORER_FILTER };
    expect(resyncDraft(etat, filterKey(null), null)).toEqual({ key: "", draft: null });
  });
});

describe("requête d'export", () => {
  it("GET quand l'adresse reste courte", () => {
    const r = buildExportRequest("s", "a", { filter: EXPLORER_FILTER, columns: ["url"], sort: null, dir: "asc" });
    expect(r.method).toBe("GET");
    expect(r.url).toContain("/api/seo/s/audit/export/pages?");
  });
  it("POST JSON quand l'adresse dépasse 4 000 caractères", () => {
    const grand: FilterGroup = { combinator: "and", children: [{ field: "title", op: "contains", value: "x".repeat(5000) }] };
    const r = buildExportRequest("s", "a", { filter: grand, columns: ["title"], sort: "title", dir: "desc" });
    expect(r).toEqual({
      method: "POST",
      url: "/api/seo/s/audit/export/pages",
      body: { audit: "a", columns: ["url", "title"], filter: grand, sort: { field: "title", dir: "desc" } },
    });
  });
  it("nom de fichier du Content-Disposition, nettoyé, ou nom par défaut", () => {
    expect(exportFilenameFrom('attachment; filename="exemple-com-pages.csv"')).toBe("exemple-com-pages.csv");
    expect(exportFilenameFrom('attachment; filename="../../x.csv"')).not.toMatch(/[\\/]/);
    expect(exportFilenameFrom(null)).toBe("audit-pages.csv");
    expect(exportFilenameFrom("attachment")).toBe("audit-pages.csv");
  });
});

describe("lecture des erreurs d'export", () => {
  const rep = (status: number, corps: string) => ({ status, text: async () => corps });
  it("400, 404, 409 : message métier du serveur", async () => {
    for (const status of [400, 404, 409]) expect(await readExportError(rep(status, JSON.stringify({ error: "Message métier." })))).toBe("Message métier.");
  });
  it("jamais de JSON brut ni de page d'erreur", async () => {
    expect(await readExportError(rep(500, '{"error":"boom"}'))).toMatch(/n'a pas pu être généré/);
    expect(await readExportError(rep(400, "<html>Erreur</html>"))).toMatch(/n'a pas pu être généré/);
    expect(await readExportError(rep(409, '{"autre":1}'))).toMatch(/n'a pas pu être généré/);
  });
});

describe("exécution de l'export avec un fetch simulé", () => {
  const req = buildExportRequest("s", "a", { filter: null, columns: ["url"], sort: null, dir: "asc" });
  it("succès : blob, nom de fichier et indicateur de troncature", async () => {
    const f = vi.fn().mockResolvedValue(new Response("url\nhttps://x.test/", { status: 200, headers: { "Content-Disposition": 'attachment; filename="p.csv"', "X-Export-Truncated": "1" } }));
    const r = await runExport(req, f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, filename: "p.csv", truncated: true });
    expect(f).toHaveBeenCalledWith(req.url, expect.objectContaining({ method: "GET" }));
  });
  it("POST : corps JSON envoyé", async () => {
    const post = buildExportRequest("s", "a", { filter: { combinator: "and", children: [{ field: "title", op: "contains", value: "x".repeat(5000) }] }, columns: ["url"], sort: null, dir: "asc" });
    const f = vi.fn().mockResolvedValue(new Response("url", { status: 200 }));
    const r = await runExport(post, f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, filename: "audit-pages.csv", truncated: false });
    const init = f.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ audit: "a" });
  });
  it("erreur 409 : message français", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Audit purgé." }), { status: 409 }));
    expect(await runExport(req, f as unknown as typeof fetch)).toEqual({ ok: false, message: "Audit purgé." });
  });
  it("panne réseau : message français, aucune exception", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const r = await runExport(req, f as unknown as typeof fetch);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.message).toMatch(/connexion/);
  });
});

describe("colonnes Search Console", () => {
  it("la ligne porte impressions et clics, nuls si absents ou invalides", () => {
    expect(toExplorerRow({ id: 1, url: "u", gscImpressions: 1200, gscClicks: 0 }, ["url"])).toMatchObject({ gscImpressions: 1200, gscClicks: 0 });
    expect(toExplorerRow({ id: 2, url: "u", gscImpressions: null, gscClicks: Number.NaN }, ["url"])).toMatchObject({ gscImpressions: null, gscClicks: null });
    expect(toExplorerRow({ id: 3, url: "u" }, ["url"])).toMatchObject({ gscImpressions: null, gscClicks: null });
  });
  it("les valeurs Search Console ne polluent pas les colonnes choisies", () => {
    expect(Object.keys(toExplorerRow({ id: 1, url: "u", gscImpressions: 5, gscClicks: 1 }, ["url"]).values)).toEqual(["url"]);
  });
  it("texte de cellule : nombre à la française, « — » si inconnu, 0 reste 0", () => {
    expect(gscCellText(12345).replace(/\s/g, " ")).toBe("12 345");
    expect(gscCellText(0)).toBe("0");
    expect(gscCellText(null)).toBe("—");
    expect(gscCellText(undefined)).toBe("—");
  });
  it("colonnes visibles seulement avec des données Search Console et si non masquées", () => {
    expect(visibleGscColumns(true, true)).toBe(GSC_COLUMNS);
    expect(visibleGscColumns(false, true)).toEqual([]);
    expect(visibleGscColumns(true, false)).toEqual([]);
  });
  it("jamais triables", () => {
    expect(isSortableColumn("gscImpressions")).toBe(false);
    expect(isSortableColumn("gscClicks")).toBe(false);
  });
});
