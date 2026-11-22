import { Parser } from "htmlparser2";
import { createGuardedFetcher } from "../audit/fetch-guard";
import { githubApiBase } from "../github-api-base";
import { githubToken } from "../superviseur/github";
import { discoverAccessibleAnalytics, type AnalyticsDiscovery } from "./qualification-google";

type ObjectValue = Record<string, unknown>;
const obj = (v: unknown): ObjectValue => v && typeof v === "object" && !Array.isArray(v) ? v as ObjectValue : {};
const SHA = /^[a-f0-9]{40}$/;
const REPO = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
export const QUALIFICATION_HTML_MAX_BYTES = 1024 * 1024;
type PublicHtmlErrorCode = "PUBLIC_HTML_TRUNCATED" | "PUBLIC_HTML_TOO_LARGE" | "PUBLIC_HTML_INVALID_UTF8";
class PublicHtmlError extends Error {
  constructor(readonly code: PublicHtmlErrorCode) { super(code); }
}
const language = (v: string) => /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(v) ? v.toLowerCase() : null;
export type DiscoveryState = "DECLARED" | "DETECTED" | "CONFIRMED" | "AMBIGUOUS";
export interface DiscoveryObservation {
  kind: "REPOSITORY" | "CMS" | "LANGUAGE" | "GSC" | "GA4" | "UMAMI" | "DEPLOYMENT";
  value: string;
  state: DiscoveryState;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  source: string;
  evidence: string;
  observedAt: string;
  expiresAt: string;
}
export interface PublicDiscoveryPage { url: string; status: number; html: string; headers: Record<string, string> }
export interface SiteDiscoveryInput {
  id: string; domain: string; scopeValue?: string; language: string;
  gscProperty?: string | null; ga4PropertyId?: string | null; umamiWebsiteId?: string | null;
}
export interface QualificationDiscovery {
  version: 1; checkedAt: string; expiresAt: string;
  page: { url: string; status: number; publishedSha: string | null } | null;
  observations: DiscoveryObservation[];
  selected: { repository: string | null; gscProperty: string | null; ga4PropertyId: string | null; umamiWebsiteId: string | null };
  technology: string | null;
  repositoryProof?: { fullName: string; branch: string; headSha: string };
  languages: string[];
  limitations: string[];
  reconciled?: string[];
}
export interface DiscoveryDeps {
  fetch?: typeof fetch; token?: string | null; now?: Date;
  publicPage?: (domain: string) => Promise<PublicDiscoveryPage>;
  analytics?: () => Promise<AnalyticsDiscovery>;
  inventory?: { fullName: string; siteId: string | null }[];
  linkedRepository?: string | null;
}

/** Exact host matching, with only the conventional www alias. Never substring/display-name matching. */
export function sameDiscoveryHost(a: string, b: string): boolean {
  const host = (v: string) => {
    try {
      const u = new URL(v.includes("://") ? v : `https://${v}`);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.port) return null;
      return u.hostname.toLowerCase().replace(/^www\./, "");
    } catch { return null; }
  };
  const left = host(a); return left !== null && left === host(b);
}

function exactRootProperty(value: string, publicUrl: string): boolean {
  try { const property = new URL(value); const page = new URL(publicUrl); return property.origin === page.origin && property.pathname === "/" && !property.username && !property.password && !property.search && !property.hash; } catch { return false; }
}
function exactDomainProperty(value: string, domain: string): boolean {
  try { return value.slice(10).toLowerCase() === new URL(`https://${domain}`).hostname.toLowerCase(); } catch { return false; }
}

export function configuredRepositoryDomain(path: string, content: string, domain: string): boolean {
  if (path === "CNAME") return sameDiscoveryHost(content.trim(), domain) && !content.trim().includes("\n");
  if (path === "package.json") {
    try { const p = obj(JSON.parse(content)); return typeof p.homepage === "string" && sameDiscoveryHost(p.homepage, domain); } catch { return false; }
  }
  if (path === "vercel.json") {
    try { const config = obj(JSON.parse(content)); return Array.isArray(config.alias) && config.alias.some(v => typeof v === "string" && sameDiscoveryHost(v, domain)); } catch { return false; }
  }
  return false;
}

export function inspectDiscoveryHtml(page: PublicDiscoveryPage) {
  if (Buffer.byteLength(page.html, "utf8") > QUALIFICATION_HTML_MAX_BYTES) throw new PublicHtmlError("PUBLIC_HTML_TOO_LARGE");
  const languages = new Set<string>(); const htmlLanguages = new Set<string>(); const measurementIds = new Set<string>();
  let technology: string | null = null; let wordpress = false;
  let publishedSha = SHA.test(page.headers["x-commit-sha"] ?? page.headers["x-build-sha"] ?? "") ? page.headers["x-commit-sha"] ?? page.headers["x-build-sha"] : null;
  const repositoryLinks = new Set<string>();
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === "html" && language(attrs.lang ?? "")) { languages.add(language(attrs.lang)!); htmlLanguages.add(language(attrs.lang)!); }
      if (name === "link" && /(?:^|\s)alternate(?:\s|$)/i.test(attrs.rel ?? "") && language(attrs.hreflang ?? "")) {
        try { if (sameDiscoveryHost(new URL(attrs.href, page.url).href, page.url)) languages.add(language(attrs.hreflang)!); } catch { /* invalid alternate */ }
      }
      if (name === "meta" && /^(?:git-commit|commit-sha)$/.test(attrs.name ?? "") && SHA.test(attrs.content ?? "")) {
        if (publishedSha && publishedSha !== attrs.content) publishedSha = "CONFLICT";
        else publishedSha = attrs.content;
      }
      if (name === "meta" && (attrs.name ?? "").toLowerCase() === "generator" && /wordpress/i.test(attrs.content ?? "")) wordpress = true;
      if ((name === "script" && /\/_next\//.test(attrs.src ?? "")) || attrs.id === "__NEXT_DATA__") technology = "NEXTJS";
      if (["a", "link"].includes(name) && attrs.href) {
        try { const u = new URL(attrs.href, page.url); const match = u.pathname.match(/^\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\/?$/); if (u.hostname === "github.com" && match) repositoryLinks.add(match[1]); } catch { /* invalid link */ }
      }
      if (name === "link" && /https?:\/\/api\.w\.org\//.test(attrs.rel ?? "")) wordpress = true;
    },
  });
  parser.end(page.html);
  for (const match of page.html.matchAll(/\bG-[A-Z0-9]{5,20}\b/g)) measurementIds.add(match[0]);
  return { languages: [...languages], htmlLanguages: [...htmlLanguages], technology: wordpress ? "WORDPRESS" : technology, publishedSha: publishedSha && SHA.test(publishedSha) ? publishedSha : null, repositoryLinks: [...repositoryLinks], measurementIds: [...measurementIds] };
}

async function defaultPublicPage(domain: string): Promise<PublicDiscoveryPage> {
  const url = new URL(domain.includes("://") ? domain : `https://${domain}/`);
  const fetcher = createGuardedFetcher({ domain: url.hostname, userAgent: "MissionControl-Qualification/1.0", defaultTimeoutMs: 10_000, defaultMaxBytes: QUALIFICATION_HTML_MAX_BYTES });
  const result = await fetcher.fetchFollow({ url: url.href, method: "GET" });
  if (result.response.truncated) throw new PublicHtmlError("PUBLIC_HTML_TRUNCATED");
  if (result.response.body.length > QUALIFICATION_HTML_MAX_BYTES) throw new PublicHtmlError("PUBLIC_HTML_TOO_LARGE");
  if (result.leftDomain || result.loop || result.tooManyRedirects) throw new Error("Public page is incomplete");
  let html: string;
  try { html = new TextDecoder("utf-8", { fatal: true }).decode(result.response.body); }
  catch { throw new PublicHtmlError("PUBLIC_HTML_INVALID_UTF8"); }
  return { url: result.finalUrl, status: result.response.status, headers: result.response.headers, html };
}

export async function discoverSiteConfiguration(site: SiteDiscoveryInput, deps: DiscoveryDeps = {}): Promise<QualificationDiscovery> {
  const now = deps.now ?? new Date(); const checkedAt = now.toISOString(); const expiresAt = new Date(now.getTime() + 6 * 3600_000).toISOString();
  const result: QualificationDiscovery = { version: 1, checkedAt, expiresAt, page: null, observations: [], selected: { repository: null, gscProperty: null, ga4PropertyId: null, umamiWebsiteId: null }, technology: null, languages: [], limitations: [] };
  const add = (kind: DiscoveryObservation["kind"], value: string, state: DiscoveryState, source: string, evidence: string, confidence: DiscoveryObservation["confidence"] = state === "CONFIRMED" ? "HIGH" : "MEDIUM") => result.observations.push({ kind, value, state, confidence, source, evidence, observedAt: checkedAt, expiresAt });
  add("LANGUAGE", site.language, "DECLARED", `Site/${site.id}.language`, "Langue configurée, distincte de la langue réellement servie");
  if (deps.linkedRepository) add("REPOSITORY", deps.linkedRepository, "DECLARED", "ProjectRepo.siteId", "Association existante à vérifier par le SHA public");
  for (const [kind, value] of [["GSC", site.gscProperty], ["GA4", site.ga4PropertyId], ["UMAMI", site.umamiWebsiteId]] as const) if (value) add(kind, value, "DECLARED", `Site/${site.id}`, "Identifiant configuré, pas une preuve de réception de données");
  let publicEvidence: ReturnType<typeof inspectDiscoveryHtml> | null = null;
  try {
    const page = await (deps.publicPage ?? defaultPublicPage)(site.domain);
    if (!sameDiscoveryHost(page.url, site.domain) || page.status !== 200) throw new Error("Unexpected public page");
    publicEvidence = inspectDiscoveryHtml(page);
    result.page = { url: page.url, status: page.status, publishedSha: publicEvidence.publishedSha };
    result.languages = publicEvidence.languages;
    result.technology = publicEvidence.technology;
    for (const lang of result.languages) add("LANGUAGE", lang, publicEvidence.htmlLanguages.includes(lang) ? "CONFIRMED" : "DETECTED", page.url, publicEvidence.htmlLanguages.includes(lang) ? "Attribut html.lang observé sur la page servie" : "Langue annoncée par hreflang de même domaine ; page alternative non visitée");
    if (result.technology) add("CMS", result.technology, "DETECTED", page.url, "Signature HTML observée ; aucun droit CMS déduit");
    if (result.technology === "WORDPRESS") {
      // Public REST discovery proves the CMS, never publication permission.
      const api = await (deps.publicPage ?? defaultPublicPage)(`${site.domain}/wp-json/`).catch(() => null);
      if (api && sameDiscoveryHost(api.url, site.domain) && api.status === 200) {
        try { const json = obj(JSON.parse(api.html)); if (Array.isArray(json.namespaces) && json.namespaces.includes("wp/v2")) add("CMS", "WORDPRESS", "CONFIRMED", `https://${site.domain}/wp-json/`, "Namespace WordPress wp/v2 publié par le même hôte"); } catch { /* HTML fallback is only detection */ }
      }
    }
  } catch (error) {
    result.limitations.push("PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE");
    if (error instanceof PublicHtmlError) result.limitations.push(error.code);
  }

  const token = deps.token === undefined ? githubToken() : deps.token;
  if (!token) result.limitations.push("GITHUB_DISCOVERY_TOKEN_MISSING");
  else {
    const read = async (path: string): Promise<unknown> => {
      const response = await (deps.fetch ?? fetch)(`${githubApiBase()}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, redirect: "error", signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error("GitHub inventory unavailable");
      const text = await response.text(); if (text.length > 1_000_000) throw new Error("GitHub inventory too large"); return JSON.parse(text);
    };
    try {
      const candidates = new Map<string, { homepage: string | null; branch?: string; source: string; configurationSha?: string }>();
      if (deps.linkedRepository && REPO.test(deps.linkedRepository)) candidates.set(deps.linkedRepository, { homepage: null, source: "ProjectRepo.siteId" });
      // Listing is needed for new sites; linked sites still get independently verified against public SHA.
      if (!deps.linkedRepository) {
        let complete = false;
        const configurationCandidates: { name: string; branch: string }[] = [];
        for (let page = 1; page <= 2; page++) {
          const response = await read(`/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
          if (!Array.isArray(response)) throw new Error("GitHub inventory invalid");
          for (const raw of response) {
            const repo = obj(raw); const fullName = String(repo.full_name ?? "");
            if (!REPO.test(fullName) || repo.archived === true) continue;
            const homepage = typeof repo.homepage === "string" && sameDiscoveryHost(repo.homepage, site.domain) ? repo.homepage : null;
            if (homepage || publicEvidence?.repositoryLinks.includes(fullName)) candidates.set(fullName, { homepage, branch: typeof repo.default_branch === "string" ? repo.default_branch : "main", source: homepage ? "GitHub repository.homepage" : "Lien GitHub sur la page publique" });
            else configurationCandidates.push({ name: fullName, branch: String(repo.default_branch ?? "main") });
          }
          if (response.length < 100) { complete = true; break; }
        }
        if (!complete) result.limitations.push("GITHUB_REPOSITORY_INVENTORY_INCOMPLETE");
        // Domain configuration is evidence; repository names and descriptions never are.
        // Limit the fallback, avoiding a crawl of every file in every accessible repository.
        if (configurationCandidates.length > 12) result.limitations.push("GITHUB_DOMAIN_CONFIGURATION_SCAN_BOUNDED_TO_12_REPOSITORIES");
        for (const candidate of configurationCandidates.slice(0, 12)) {
          const head = obj(await read(`/repos/${candidate.name}/commits/${encodeURIComponent(candidate.branch)}`));
          if (!SHA.test(String(head.sha ?? ""))) continue;
          for (const path of ["CNAME", "package.json", "vercel.json"]) {
            try {
              const file = obj(await read(`/repos/${candidate.name}/contents/${path}?ref=${String(head.sha)}`));
              if (typeof file.content !== "string" || Number(file.size) > 100_000) continue;
              if (configuredRepositoryDomain(path, Buffer.from(file.content, "base64").toString("utf8"), site.domain)) {
                candidates.set(candidate.name, { homepage: null, branch: candidate.branch, source: `Domaine exact dans ${path} au SHA ${String(head.sha)}`, configurationSha: String(head.sha) }); break;
              }
            } catch { /* Optional domain configuration absent or unreadable. */ }
          }
        }
        for (const repo of (deps.inventory ?? []).filter(r => !r.siteId).slice(0, 30)) if (REPO.test(repo.fullName) && !candidates.has(repo.fullName)) {
          const meta = obj(await read(`/repos/${repo.fullName}`));
          if (typeof meta.homepage === "string" && sameDiscoveryHost(meta.homepage, site.domain)) candidates.set(repo.fullName, { homepage: meta.homepage, branch: String(meta.default_branch ?? "main"), source: "ProjectRepo + GitHub repository.homepage" });
        }
      }
      const confirmed: string[] = [];
      const proofs = new Map<string, { fullName: string; branch: string; headSha: string }>();
      if (candidates.size > 10) result.limitations.push("GITHUB_REPOSITORY_CANDIDATE_SCAN_INCOMPLETE");
      for (const [name, candidate] of [...candidates.entries()].slice(0, 10)) {
        if (!candidate.branch) { const meta = obj(await read(`/repos/${name}`)); candidate.branch = String(meta.default_branch ?? "main"); }
        const head = obj(await read(`/repos/${name}/commits/${encodeURIComponent(candidate.branch)}`));
        const matches = Boolean(publicEvidence?.publishedSha && head.sha === publicEvidence.publishedSha && (!candidate.configurationSha || candidate.configurationSha === head.sha));
        add("REPOSITORY", name, matches ? "CONFIRMED" : "DETECTED", `${githubApiBase()}/repos/${name}/commits/${encodeURIComponent(candidate.branch)}`, `${candidate.source} ; ${matches ? "SHA de la branche publiée identique au SHA public complet" : "SHA public absent ou différent : aucun rattachement automatique"}`);
        if (matches) { confirmed.push(name); proofs.set(name, { fullName: name, branch: candidate.branch, headSha: String(head.sha) }); }
      }
      if (confirmed.length === 1 && !result.limitations.some(l => l === "GITHUB_REPOSITORY_INVENTORY_INCOMPLETE" || l === "GITHUB_REPOSITORY_CANDIDATE_SCAN_INCOMPLETE")) { result.selected.repository = confirmed[0]; result.repositoryProof = proofs.get(confirmed[0]); }
      else if (confirmed.length > 1) { result.limitations.push("REPOSITORY_DISCOVERY_AMBIGUOUS"); for (const o of result.observations) if (o.kind === "REPOSITORY" && confirmed.includes(o.value)) o.state = "AMBIGUOUS"; }
    } catch { result.limitations.push("GITHUB_REPOSITORY_DISCOVERY_UNAVAILABLE"); }
  }

  try {
    const analytics = await (deps.analytics ?? discoverAccessibleAnalytics)();
    result.limitations.push(...analytics.limitations);
    const gsc = analytics.gsc.filter(p => p.permission !== "siteUnverifiedUser" && (p.value.startsWith("sc-domain:") ? exactDomainProperty(p.value, site.domain) : exactRootProperty(p.value, result.page?.url ?? `https://${site.domain}/`)));
    for (const p of gsc) add("GSC", p.value, "CONFIRMED", "Google Search Console sites.list", "Propriété accessible et domaine exact ; ne prouve pas la fraîcheur d'une collecte");
    const declaredDomainProperty = analytics.gsc.find(p => p.value === site.gscProperty && p.permission !== "siteUnverifiedUser" && p.value.startsWith("sc-domain:"));
    if (declaredDomainProperty && !gsc.includes(declaredDomainProperty)) {
      const parent = declaredDomainProperty.value.slice(10).toLowerCase();
      if (/^[a-z0-9.-]+$/.test(parent) && site.domain.toLowerCase().endsWith(`.${parent}`)) add("GSC", declaredDomainProperty.value, "CONFIRMED", "Google Search Console sites.list", "Propriété de domaine parent accessible couvrant le sous-domaine explicitement configuré ; aucun rattachement automatique d'une propriété plus large");
    }
    const preferredGsc = gsc.filter(p => p.value.startsWith("sc-domain:"));
    const selectionGsc = preferredGsc.length ? preferredGsc : gsc.filter(p => p.value.startsWith("https://"));
    if (selectionGsc.length === 1) result.selected.gscProperty = selectionGsc[0].value;
    else if (selectionGsc.length > 1) result.limitations.push("GSC_PROPERTY_DISCOVERY_AMBIGUOUS");
    const ga4 = analytics.ga4.filter(p => sameDiscoveryHost(p.uri, site.domain) && (!publicEvidence?.measurementIds.length || (p.measurementId !== null && publicEvidence.measurementIds.includes(p.measurementId))));
    for (const p of ga4) add("GA4", p.value, "CONFIRMED", `https://analyticsadmin.googleapis.com/v1beta/properties/${p.value}/dataStreams`, `Flux web accessible au domaine exact${publicEvidence?.measurementIds.length ? " et identifiant de mesure observé dans le HTML" : " ; réception des événements à vérifier séparément"}`);
    const ga4Ids = [...new Set(ga4.map(p => p.value))];
    if (ga4Ids.length === 1 && !analytics.limitations.some(l => l.startsWith("GA4_") && (l.includes("INCOMPLETE") || l.includes("UNAVAILABLE") || l.includes("EXCEEDS")))) result.selected.ga4PropertyId = ga4Ids[0];
    else if (ga4Ids.length > 1) result.limitations.push("GA4_PROPERTY_DISCOVERY_AMBIGUOUS");
    const umami = analytics.umami.filter(p => sameDiscoveryHost(p.domain, site.domain) && (!p.linkedSiteId || p.linkedSiteId === site.id));
    for (const p of umami) add("UMAMI", p.value, "CONFIRMED", "Umami websites inventory", "Domaine exact et site non rattaché ailleurs ; aucune visite inventée");
    if (umami.length === 1) result.selected.umamiWebsiteId = umami[0].value;
    else if (umami.length > 1) result.limitations.push("UMAMI_WEBSITE_DISCOVERY_AMBIGUOUS");
  } catch { result.limitations.push("ANALYTICS_DISCOVERY_UNAVAILABLE"); }
  result.limitations = [...new Set(result.limitations)];
  return result;
}
