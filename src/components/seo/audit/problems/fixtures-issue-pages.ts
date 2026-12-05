/** Maquettes des pages d'un contrôle (tests et vérification visuelle ; jamais importées par du code de production). */
import type { IssuePageRowView, IssuePagesData } from "./issue-pages-logic";

export const FIXTURE_ISSUE_ROWS: IssuePageRowView[] = [
  {
    issueId: 11,
    pageId: 1,
    url: "https://exemple.test/blog/article-un?utm=a",
    statusCode: 200,
    title: "Article un",
    severity: "WARNING",
    detail: { titleLength: 12, minimum: 30 },
    impressions: 1200,
    clicks: 34,
  },
  { issueId: 12, pageId: 2, url: "https://exemple.test/ancienne-page", statusCode: 404, title: null, severity: "ERROR", detail: null, impressions: null, clicks: null },
  {
    issueId: 13,
    pageId: 3,
    url: "javascript:alert(1)",
    statusCode: null,
    title: "<script>alert(1)</script>",
    severity: "NOTICE",
    detail: { note: "<b>gras</b>" },
    impressions: 0,
    clicks: 0,
  },
];

export const FIXTURE_ISSUE_PAGES: IssuePagesData = { total: 120, page: 2, pageSize: 50, rows: FIXTURE_ISSUE_ROWS, siteLevel: false, hasGscData: false };

/** Mêmes pages, site avec données Search Console. */
export const FIXTURE_ISSUE_PAGES_GSC: IssuePagesData = { ...FIXTURE_ISSUE_PAGES, hasGscData: true };

export const FIXTURE_SITE_LEVEL_PAGES: IssuePagesData = {
  total: 1,
  page: 1,
  pageSize: 50,
  rows: [{ issueId: 21, pageId: null, url: null, statusCode: null, title: null, severity: "ERROR", detail: { fichier: "sitemap.xml", statut: 404 }, impressions: null, clicks: null }],
  siteLevel: true,
  hasGscData: false,
};
