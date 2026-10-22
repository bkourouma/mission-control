import { describe, expect, it, vi } from "vitest";
import {
  buildIssuePagesCsvUrl,
  buildIssuePagesUrl,
  clampPage,
  formatDetail,
  formatDetailValue,
  humanizeKey,
  loadIssuePages,
  pageIndicator,
  parseIssuePagesResponse,
  shortPath,
  statusLabel,
  statusTone,
  totalLabel,
  totalPageCount,
  type FetchLike,
} from "./issue-pages-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const params = { siteId: "s1", checkId: "title-too-short", auditId: null, page: 1 };
const reply =
  (status: number, body: unknown): FetchLike =>
  async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe("adresses", () => {
  it("encode le contrôle et l'audit", () => {
    const url = buildIssuePagesUrl({ ...params, checkId: "custom:a b&c", auditId: "x/y", page: 3 });
    expect(url).toBe("/api/seo/s1/audit/issues/pages?controle=custom%3Aa+b%26c&audit=x%2Fy&page=3&taille=50");
  });
  it("omet l'audit absent et borne la page", () => {
    expect(buildIssuePagesUrl({ ...params, page: 0 })).toBe("/api/seo/s1/audit/issues/pages?controle=title-too-short&page=1&taille=50");
    expect(buildIssuePagesUrl({ ...params, page: Number.NaN })).toContain("page=1");
  });
  it("export CSV", () => {
    expect(buildIssuePagesCsvUrl("s1", "c1", null)).toBe("/api/seo/s1/audit/export/pages-controle?controle=c1");
    expect(buildIssuePagesCsvUrl("s1", "custom:x", "a1")).toBe("/api/seo/s1/audit/export/pages-controle?controle=custom%3Ax&audit=a1");
  });
});

describe("lecture de la réponse", () => {
  it("réponse complète", () => {
    const v = parseIssuePagesResponse({
      total: 2,
      page: 1,
      pageSize: 50,
      siteLevel: false,
      rows: [{ pageId: 4, url: "https://a.test/", statusCode: 200, title: "T", severity: "ERROR", detail: { a: 1 } }],
    });
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ pageId: 4, severity: "ERROR", detail: { a: 1 } });
    expect(v.total).toBe(2);
  });
  it("tolère les réponses invalides", () => {
    for (const bad of [null, undefined, 42, "x", [], { rows: "no" }]) {
      expect(parseIssuePagesResponse(bad)).toMatchObject({ total: 0, page: 1, pageSize: 50, rows: [], siteLevel: false });
    }
    const v = parseIssuePagesResponse({ rows: [null, 3, { severity: "BIZARRE", detail: [1], url: 5 }] });
    expect(v.rows).toEqual([{ pageId: null, url: null, statusCode: null, title: null, severity: "NOTICE", detail: null }]);
    expect(v.total).toBe(1);
  });
});

describe("pagination", () => {
  it("nombre de pages", () => {
    expect(totalPageCount(0, 50)).toBe(1);
    expect(totalPageCount(50, 50)).toBe(1);
    expect(totalPageCount(51, 50)).toBe(2);
    expect(totalPageCount(120, 0)).toBe(1);
  });
  it("bornes", () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(9, 5)).toBe(5);
    expect(clampPage(Number.NaN, 5)).toBe(1);
    expect(clampPage(2.7, 5)).toBe(2);
  });
  it("libellés", () => {
    expect(norm(pageIndicator(2, 3))).toBe("Page 2 sur 3");
    expect(norm(totalLabel(1))).toBe("1 page concernée");
    expect(norm(totalLabel(1234))).toBe("1 234 pages concernées");
  });
});

describe("code HTTP et adresse", () => {
  it("libellés et tons", () => {
    expect(statusLabel(404)).toBe("404 (erreur client)");
    expect(statusLabel(301)).toBe("301 (redirection)");
    expect(statusLabel(503)).toBe("503 (erreur serveur)");
    expect(statusLabel(200)).toBe("200 (succès)");
    expect(statusLabel(null)).toBe("Code inconnu");
    expect(statusTone(500)).toBe("bad");
    expect(statusTone(302)).toBe("warn");
    expect(statusTone(200)).toBe("good");
    expect(statusTone(null)).toBe("neutral");
  });
  it("chemin court", () => {
    expect(shortPath("https://a.test/x/y?z=1")).toBe("/x/y?z=1");
    expect(shortPath("https://a.test/")).toBe("a.test");
    expect(shortPath("pas une url")).toBe("pas une url");
  });
});

describe("détail", () => {
  it("clés lisibles", () => {
    expect(humanizeKey("titleLength")).toBe("Title length");
    expect(humanizeKey("meta_description-len")).toBe("Meta description len");
  });
  it("objet en phrases courtes", () => {
    expect(formatDetail({ titleLength: 12, ok: true, vide: null })).toEqual(["Title length : 12", "Ok : oui", "Vide : —"]);
    expect(formatDetail(null)).toEqual([]);
  });
  it("tronque les valeurs longues, listes et objets", () => {
    expect(formatDetailValue("x".repeat(500)).length).toBe(120);
    expect(formatDetailValue([1, 2, 3, 4, 5, 6, 7])).toBe("1, 2, 3, 4, 5 … + 2");
    expect(formatDetailValue([])).toBe("aucun");
    expect(formatDetailValue({ aB: "v" })).toBe("a b v");
  });
  it("ne produit que du texte", () => {
    expect(formatDetail({ a: "<b>x</b>" })).toEqual(["A : <b>x</b>"]);
  });
});

describe("loadIssuePages", () => {
  it("succès", async () => {
    expect((await loadIssuePages(reply(200, { total: 1, rows: [] }), params)).kind).toBe("ok");
  });
  it("appelle l'adresse construite avec le signal", async () => {
    const f = vi.fn(reply(200, {}));
    const c = new AbortController();
    await loadIssuePages(f, params, c.signal);
    expect(f).toHaveBeenCalledWith(buildIssuePagesUrl(params), { signal: c.signal });
  });
  it("409 : message du serveur tel quel", async () => {
    expect(await loadIssuePages(reply(409, { error: "Les détails de cet audit ont été purgés." }), params)).toEqual({
      kind: "purged",
      message: "Les détails de cet audit ont été purgés.",
    });
  });
  it("erreur HTTP : message du serveur, sinon message générique", async () => {
    expect(await loadIssuePages(reply(404, { error: "Contrôle introuvable." }), params)).toEqual({ kind: "error", message: "Contrôle introuvable." });
    const generic = await loadIssuePages(reply(500, null), params);
    expect(generic.kind === "error" && generic.message).toContain("Impossible de charger");
  });
  it("réseau en échec : message générique sans détail technique", async () => {
    const out = await loadIssuePages(async () => Promise.reject(new Error("boom secret")), params);
    expect(out.kind).toBe("error");
    expect(JSON.stringify(out)).not.toContain("secret");
  });
  it("annulation : aucune erreur", async () => {
    const c = new AbortController();
    const slow: FetchLike = (_u, init) =>
      new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("annulé", "AbortError"))));
    const p = loadIssuePages(slow, params, c.signal);
    c.abort();
    expect(await p).toEqual({ kind: "aborted" });
  });
  it("réponse arrivée après annulation : ignorée", async () => {
    const c = new AbortController();
    const late: FetchLike = async () => {
      c.abort();
      return { ok: true, status: 200, json: async () => ({ rows: [] }) };
    };
    expect(await loadIssuePages(late, params, c.signal)).toEqual({ kind: "aborted" });
  });
});
