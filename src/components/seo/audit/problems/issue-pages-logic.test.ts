import { describe, expect, it, vi } from "vitest";
import {
  buildIssuePagesCsvUrl,
  buildIssuePagesUrl,
  clampPage,
  describeDetail,
  formatDetail,
  formatDetailValue,
  humanizeKey,
  impactPairText,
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
    expect(v.rows).toEqual([{ issueId: null, impressions: null, clicks: null, pageId: null, url: null, statusCode: null, title: null, severity: "NOTICE", detail: null }]);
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
  it("clés du moteur d'audit traduites, clé inconnue affichée en clair", () => {
    expect(formatDetail({ count: 1, limit: 3, minLength: 30, lignesInvalides: 2 })).toEqual(["Nombre : 1", "Seuil : 3", "Longueur minimale conseillée : 30", "Lignes invalides : 2"]);
    expect(formatDetailValue([{ type: "Product", property: "name" }])).toBe("type Product, propriété name");
    expect(humanizeKey("constructor")).toBe("Constructor");
    expect(formatDetail({ nouvelleCle: "x" })).toEqual(["Nouvelle cle : x"]);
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

describe("lecture des champs Search Console", () => {
  it("garde issueId, impressions, clics et hasGscData ; absents : null / faux", () => {
    const r = parseIssuePagesResponse({ rows: [{ issueId: 7, pageId: 1, impressions: 120, clicks: 4 }, { pageId: 2 }], hasGscData: true });
    expect(r.hasGscData).toBe(true);
    expect(r.rows[0]).toMatchObject({ issueId: 7, impressions: 120, clicks: 4 });
    expect(r.rows[1]).toMatchObject({ issueId: null, impressions: null, clicks: null });
    expect(parseIssuePagesResponse({ rows: [] }).hasGscData).toBe(false);
  });
});

describe("impactPairText", () => {
  it("accord au singulier et tiret", () => {
    expect(impactPairText(1, 1)).toBe("1 impression, 1 clic");
    expect(norm(impactPairText(1200, 0))).toBe("1 200 impressions, 0 clic");
    expect(impactPairText(null, undefined)).toBe("— impressions, — clics");
  });
});

describe("describeDetail", () => {
  const text = (lines: { text: string }[][]) => lines.map((l) => l.map((p) => p.text).join(""));

  it("content-near-duplicate : jumelle en lien et pages proches", () => {
    const v = describeDetail("content-near-duplicate", { twinUrl: "https://a.test/x", distance: 1, similarPages: 4 });
    expect(text(v.lines)).toEqual(["Page jumelle : https://a.test/x", "4 pages proches au total (jumelle comprise)"]);
    expect(v.lines[0][1].href).toBe("https://a.test/x");
    expect(text(describeDetail("content-near-duplicate", { twinUrl: "https://a.test/x", similarPages: 1 }).lines)[1]).toBe("Une seule page proche : la jumelle");
  });
  it("adresse non http : texte sans lien", () => {
    const v = describeDetail("content-near-duplicate", { twinUrl: "javascript:alert(1)", similarPages: 2 });
    expect(v.lines[0][1].href).toBeUndefined();
  });
  it("canonical-chain : canonique puis cible", () => {
    const v = describeDetail("canonical-chain", { canonical: "https://a.test/b", targetCanonical: "https://a.test/c" });
    expect(text(v.lines)).toEqual(["Canonique : https://a.test/b puis https://a.test/c"]);
    expect(v.lines[0][3].href).toBe("https://a.test/c");
  });
  it("images : un ou plusieurs", () => {
    expect(text(describeDetail("images-legacy-format", { count: 3 }).lines)).toEqual(["3 images"]);
    expect(text(describeDetail("images-without-size", { count: 1 }).lines)).toEqual(["1 image"]);
  });
  it("gsc-known-not-crawled : total, fenêtre, liste de 50 au plus", () => {
    const urls = Array.from({ length: 60 }, (_, i) => ({ url: `https://a.test/${i}`, impressions: 1000 - i, clicks: i }));
    const v = describeDetail("gsc-known-not-crawled", { count: 80, windowStart: "2026-11-05", windowEnd: "2026-12-02", urls });
    expect(v.list).toHaveLength(50);
    expect(norm(text(v.lines)[0])).toBe("80 adresses connues de Google mais introuvables par l'exploration, du 5 novembre 2026 au 2 décembre 2026");
    expect(norm(text(v.lines)[1])).toBe("Les 50 premières sont listées (30 de plus).");
    expect(norm(text(v.list)[0])).toBe("https://a.test/0 — 1 000 impressions, 0 clic");
  });
  it("détail inattendu ou sans détail : lecture générique, jamais d'exception", () => {
    expect(describeDetail("canonical-chain", { canonical: 3 })).toEqual({ lines: [[{ text: "Adresse canonique : 3" }]], list: [] });
    expect(describeDetail("gsc-known-not-crawled", { count: 2, urls: [] }).list).toEqual([]);
    expect(describeDetail("security-hsts-missing", null)).toEqual({ lines: [], list: [] });
    expect(describeDetail(null, { a: 1 }).lines).toHaveLength(1);
    expect(describeDetail("title-too-short", { titleLength: 12 }).lines.map((l) => l[0].text)).toEqual(["Title length : 12"]);
  });
});

describe("describeDetail : en-têtes de sécurité (contrôles de site)", () => {
  const flat = (lines: { text: string }[][]) => lines.map((l) => l.map((p) => p.text).join(""));
  it("détail complet : phrase, « Exemples : » et adresses (liens http(s), texte brut sinon)", () => {
    const v = describeDetail("security-hsts-missing", { pages: 12, measuredPages: 40, sampleUrls: ["https://a.test/x", "ftp://a.test/y"] });
    expect(flat(v.lines)).toEqual(["Absent sur 12 pages explorées (sur 40 pages mesurées).", "Exemples :"]);
    expect(v.list[0][0]).toEqual({ text: "https://a.test/x", href: "https://a.test/x" });
    expect(v.list[1][0].href).toBeUndefined();
    expect(v.list[1][0].text).toBe("ftp://a.test/y");
  });
  it("accords au singulier", () => {
    const v = describeDetail("security-csp-missing", { pages: 1, measuredPages: 1, sampleUrls: [] });
    expect(flat(v.lines)).toEqual(["Absent sur 1 page explorée (sur 1 page mesurée)."]);
    expect(v.list).toEqual([]);
  });
  it("sampleUrls absent : seulement la phrase", () => {
    const v = describeDetail("security-referrer-policy-missing", { pages: 3, measuredPages: 5 });
    expect(flat(v.lines)).toEqual(["Absent sur 3 pages explorées (sur 5 pages mesurées)."]);
    expect(v.list).toEqual([]);
  });
  it("détail vide ou illisible : lecture générique, sans exception", () => {
    expect(describeDetail("security-hsts-missing", {})).toEqual({ lines: [], list: [] });
    expect(describeDetail("security-frame-protection-missing", null)).toEqual({ lines: [], list: [] });
    expect(flat(describeDetail("security-x-content-type-options-missing", { pages: "x" }).lines)).toEqual(["Pages : x"]);
  });
});

describe("dates ISO du détail", () => {
  it("écrit en français une date ISO, lue en UTC", () => {
    expect(formatDetail({ expireLe: "2027-03-12T23:59:59.000Z" })).toEqual(["Expire le : 12 mars 2027"]);
    expect(formatDetailValue("2027-03-12")).toBe("12 mars 2027");
    expect(formatDetailValue("2027-03-12T23:30:00-02:00")).toBe("13 mars 2027");
  });
  it("laisse les autres valeurs inchangées", () => {
    for (const v of ["2027-02-30", "2027-13-01", "Vu le 2027-03-12", "2027-03", "20270312", "https://a.test/2027-03-12", "12"]) {
      expect(formatDetailValue(v)).toBe(v);
    }
  });
});
