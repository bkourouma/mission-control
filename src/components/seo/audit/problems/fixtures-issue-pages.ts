/** Maquettes des pages d'un contrôle (tests et vérification visuelle ; jamais importées par du code de production). */
import type { IssuePageRowView, IssuePagesData } from "./issue-pages-logic";

export const FIXTURE_ISSUE_ROWS: IssuePageRowView[] = [
  {
    pageId: 1,
    url: "https://exemple.test/blog/article-un?utm=a",
    statusCode: 200,
    title: "Article un",
    severity: "WARNING",
    detail: { titleLength: 12, minimum: 30 },
  },
  { pageId: 2, url: "https://exemple.test/ancienne-page", statusCode: 404, title: null, severity: "ERROR", detail: null },
  { pageId: 3, url: "javascript:alert(1)", statusCode: null, title: "<script>alert(1)</script>", severity: "NOTICE", detail: { note: "<b>gras</b>" } },
];

export const FIXTURE_ISSUE_PAGES: IssuePagesData = { total: 120, page: 2, pageSize: 50, rows: FIXTURE_ISSUE_ROWS, siteLevel: false };

export const FIXTURE_SITE_LEVEL_PAGES: IssuePagesData = {
  total: 1,
  page: 1,
  pageSize: 50,
  rows: [{ pageId: null, url: null, statusCode: null, title: null, severity: "ERROR", detail: { fichier: "sitemap.xml", statut: 404 } }],
  siteLevel: true,
};
