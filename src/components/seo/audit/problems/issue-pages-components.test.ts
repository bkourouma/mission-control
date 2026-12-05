import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FIXTURE_ISSUE_PAGES, FIXTURE_ISSUE_PAGES_GSC, FIXTURE_SITE_LEVEL_PAGES } from "./fixtures-issue-pages";
import { IssuePagesBody, IssuePagesPanel, type IssuePagesState } from "./issue-pages-panel";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const base = { siteId: "s1", checkId: "title-too-short", label: "Titre trop court", auditId: null as string | null, siteLevel: false };
const render = (state: IssuePagesState, over: Partial<typeof base> = {}) =>
  norm(renderToStaticMarkup(createElement(IssuePagesBody, { ...base, ...over, state })));

describe("IssuePagesBody", () => {
  it("chargement : squelette, aria-busy, région polie", () => {
    const html = render({ status: "loading" });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("animate-pulse");
    expect(html).toContain("Chargement des pages concernées");
  });
  it("vide", () => {
    const html = render({ status: "ready", data: { total: 0, page: 1, pageSize: 50, rows: [], siteLevel: false, hasGscData: false } });
    expect(html).toContain("Aucune page concernée");
    expect(html).toContain('aria-busy="false"');
  });
  it("erreur : message du serveur et bouton Réessayer", () => {
    const html = render({ status: "error", message: "Contrôle introuvable." });
    expect(html).toContain("Contrôle introuvable.");
    expect(html).toContain("Réessayer");
    expect(html).toContain('role="alert"');
  });
  it("purgé : message tel quel, sans bouton Réessayer", () => {
    const html = render({ status: "purged", message: "Audit purgé : détails supprimés." });
    expect(html).toContain("Audit purgé : détails supprimés.");
    expect(html).not.toContain("Réessayer");
  });
  it("liste : total, pagination, lien sûr, code HTTP, détail", () => {
    const html = render({ status: "ready", data: FIXTURE_ISSUE_PAGES });
    expect(html).toContain("120 pages concernées");
    expect(html).toContain("Page 2 sur 3");
    expect(html).toContain("Précédent");
    expect(html).toContain("Suivant");
    expect(html).toContain('href="https://exemple.test/blog/article-un?utm=a"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('title="https://exemple.test/blog/article-un?utm=a"');
    expect(html).toContain("/blog/article-un?utm=a");
    expect(html).toContain("404 (erreur client)");
    expect(html).toContain("Title length : 12");
    expect(html).toContain("pointer-coarse:min-h-10");
  });
  it("adresse dangereuse : pas de lien, HTML échappé", () => {
    const html = render({ status: "ready", data: FIXTURE_ISSUE_PAGES });
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>gras</b>");
    expect(html).toContain("&lt;script&gt;");
  });
  it("première page : Précédent désactivé", () => {
    const html = render({ status: "ready", data: { ...FIXTURE_ISSUE_PAGES, page: 1 } });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>)[\s\S])*Précédent/);
  });
  it("export CSV", () => {
    expect(render({ status: "loading" })).toContain('href="/api/seo/s1/audit/export/pages-controle?controle=title-too-short"');
    expect(render({ status: "loading" }, { auditId: "a1" })).toContain("controle=title-too-short&amp;audit=a1");
    expect(render({ status: "loading" })).toContain("download");
  });
  it("contrôle de site : encart, pas de liste ni d'export", () => {
    const html = render({ status: "ready", data: FIXTURE_SITE_LEVEL_PAGES }, { siteLevel: true });
    expect(html).toContain("Ce problème concerne le site entier");
    expect(html).toContain("Fichier : sitemap.xml");
    expect(html).not.toContain("Exporter en CSV");
    expect(html).not.toContain("Pagination");
  });
});

describe("IssuePagesBody : Search Console et nouveaux contrôles", () => {
  it("sans données Search Console : aucune ligne d'impressions", () => {
    expect(render({ status: "ready", data: FIXTURE_ISSUE_PAGES })).not.toContain("impressions");
  });
  it("avec données : impressions et clics par page, tiret pour une page inconnue", () => {
    const html = render({ status: "ready", data: FIXTURE_ISSUE_PAGES_GSC });
    expect(html).toContain("1 200 impressions, 34 clics");
    expect(html).toContain("0 impression, 0 clic");
    expect(html).toContain("— (page inconnue de Search Console)");
  });
  it("audit ancien (impressions absentes) : pas de plantage", () => {
    const rows = FIXTURE_ISSUE_PAGES_GSC.rows.map((r) => ({ ...r, impressions: undefined as unknown as null, clicks: undefined as unknown as null }));
    const html = render({ status: "ready", data: { ...FIXTURE_ISSUE_PAGES_GSC, rows: rows as never } });
    expect(html).toContain("— (page inconnue de Search Console)");
  });
  it("page jumelle : lien externe sûr et nombre de pages proches", () => {
    const row = { ...FIXTURE_ISSUE_PAGES.rows[0], detail: { twinUrl: "https://exemple.test/jumelle", distance: 2, similarPages: 3 } };
    const html = render({ status: "ready", data: { ...FIXTURE_ISSUE_PAGES, rows: [row] } }, { checkId: "content-near-duplicate" });
    expect(html).toContain("Page jumelle : ");
    expect(html).toContain('href="https://exemple.test/jumelle"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("3 pages proches au total");
  });
  it("images : nombre", () => {
    const row = { ...FIXTURE_ISSUE_PAGES.rows[0], detail: { count: 3 } };
    expect(render({ status: "ready", data: { ...FIXTURE_ISSUE_PAGES, rows: [row] } }, { checkId: "images-legacy-format" })).toContain("3 images");
  });
  it("adresses connues de Google : liste avec impressions et clics, sans lien dangereux", () => {
    const detail = {
      count: 2,
      windowStart: "2026-11-05",
      windowEnd: "2026-12-02",
      urls: [
        { url: "https://exemple.test/ancienne", impressions: 1500, clicks: 12 },
        { url: "javascript:alert(1)", impressions: 4, clicks: 0 },
      ],
    };
    const data = { ...FIXTURE_SITE_LEVEL_PAGES, rows: [{ ...FIXTURE_SITE_LEVEL_PAGES.rows[0], detail }] };
    const html = render({ status: "ready", data }, { siteLevel: true, checkId: "gsc-known-not-crawled" });
    expect(html).toContain("2 adresses connues de Google");
    expect(html).toContain("du 5 novembre 2026 au 2 décembre 2026");
    expect(html).toContain('href="https://exemple.test/ancienne"');
    expect(html).toContain("1 500 impressions, 12 clics");
    expect(html).not.toContain('href="javascript:');
  });
});

describe("IssuePagesPanel (rendu serveur)", () => {
  it("démarre en chargement", () => {
    expect(norm(renderToStaticMarkup(createElement(IssuePagesPanel, base)))).toContain('aria-busy="true"');
  });
});
