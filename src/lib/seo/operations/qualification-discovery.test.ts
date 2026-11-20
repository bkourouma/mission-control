import { describe, expect, it, vi } from "vitest";
import { configuredRepositoryDomain, discoverSiteConfiguration, inspectDiscoveryHtml, sameDiscoveryHost, type PublicDiscoveryPage } from "./qualification-discovery";

const now = new Date("2026-11-20T12:00:00Z");
const sha = "a".repeat(40);
const site = { id: "site", domain: "example.test", language: "fr" };
const page: PublicDiscoveryPage = { url: "https://example.test/", status: 200, headers: { "x-commit-sha": sha }, html: '<html lang="fr"><link rel="alternate" hreflang="en" href="https://example.test/en"><link rel="alternate" hreflang="de" href="https://elsewhere.test/de"><script src="/_next/static/x.js"></script><script>gtag("config", "G-EXAMPLE123")</script></html>' };
const analytics = async () => ({ gsc: [], ga4: [], umami: [], limitations: [] });

function github(repos: { full_name: string; homepage?: string; default_branch?: string }[], heads: Record<string, string> = {}, files: Record<string, string> = {}) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url); expect(u.startsWith("https://api.github.com/")).toBe(true);
    expect(init?.redirect).toBe("error");
    if (u.includes("/user/repos?")) return Response.json(repos);
    const contents = u.match(/\/repos\/(.+?)\/contents\/(.+?)\?/);
    if (contents) { const value = files[`${contents[1]}/${contents[2]}`]; return value ? Response.json({ size: value.length, content: Buffer.from(value).toString("base64") }) : new Response(null, { status: 404 }); }
    const head = u.match(/\/repos\/(.+?)\/commits\//);
    if (head) return Response.json({ sha: heads[head[1]] ?? sha });
    return Response.json({ default_branch: "main" });
  }) as unknown as typeof fetch;
}

describe("qualification discovery from actual ownership signals", () => {
  it("discovers a new repository, real languages and accessible analytics without a prefilled association", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: "private-token", publicPage: async () => page, fetch: github([{ full_name: "owner/unrelated-name", homepage: "https://example.test" }]), analytics: async () => ({
      gsc: [{ value: "sc-domain:example.test", permission: "siteOwner" }, { value: "sc-domain:not-example.test", permission: "siteOwner" }],
      ga4: [{ value: "123", uri: "https://example.test/", measurementId: "G-EXAMPLE123" }, { value: "999", uri: "https://example.test/", measurementId: "G-OTHER12345" }],
      umami: [{ value: "umami-1", domain: "example.test", linkedSiteId: null }], limitations: [],
    }) });
    expect(result.selected).toEqual({ repository: "owner/unrelated-name", gscProperty: "sc-domain:example.test", ga4PropertyId: "123", umamiWebsiteId: "umami-1" });
    expect(result.languages).toEqual(["fr", "en"]);
    expect(result.observations.find(o => o.kind === "LANGUAGE" && o.value === "en")).toMatchObject({ state: "DETECTED" });
    expect(result.technology).toBe("NEXTJS");
    expect(result.observations.find(o => o.kind === "REPOSITORY" && o.state === "CONFIRMED")).toMatchObject({ confidence: "HIGH", observedAt: now.toISOString(), expiresAt: "2026-11-20T18:00:00.000Z" });
    expect(JSON.stringify(result)).not.toContain("private-token");
  });
  it("uses domain configuration when the repository homepage and site name give no association", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: "t", publicPage: async () => page, analytics, fetch: github([{ full_name: "owner/r42" }], {}, { "owner/r42/package.json": JSON.stringify({ homepage: "https://example.test" }) }) });
    expect(result.selected.repository).toBe("owner/r42");
    expect(result.observations.some(o => o.evidence.includes("package.json"))).toBe(true);
  });
  it("does not associate a similar name, misleading subdomain or an unattested SHA", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: "t", publicPage: async () => page, analytics, fetch: github([{ full_name: "owner/example.test", homepage: "https://example.test.evil.test" }, { full_name: "owner/other", homepage: "https://example.test" }], { "owner/other": "b".repeat(40) }) });
    expect(result.selected.repository).toBeNull();
    expect(result.observations.some(o => o.value === "owner/example.test")).toBe(false);
  });
  it("refuses two matching repositories instead of choosing the first", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: "t", publicPage: async () => page, analytics, fetch: github([{ full_name: "owner/a", homepage: "https://example.test" }, { full_name: "owner/b", homepage: "https://example.test" }]) });
    expect(result.selected.repository).toBeNull();
    expect(result.limitations).toContain("REPOSITORY_DISCOVERY_AMBIGUOUS");
    expect(result.observations.filter(o => o.kind === "REPOSITORY").every(o => o.state === "AMBIGUOUS")).toBe(true);
  });
  it("does not upgrade a declared repository when public SHA is absent", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: "t", linkedRepository: "owner/a", publicPage: async () => ({ ...page, headers: {} }), analytics, fetch: github([]) });
    expect(result.selected.repository).toBeNull();
    expect(result.observations.filter(o => o.kind === "REPOSITORY").map(o => o.state)).toEqual(["DECLARED", "DETECTED"]);
  });
  it("does not auto-select from a truncated set of matching domain candidates", async () => {
    const repos = Array.from({ length: 11 }, (_, i) => ({ full_name: `owner/r${i}`, homepage: "https://example.test" }));
    const heads = Object.fromEntries(repos.map((r, i) => [r.full_name, i === 0 || i === 10 ? sha : "b".repeat(40)]));
    const result = await discoverSiteConfiguration(site, { now, token: "t", publicPage: async () => page, analytics, fetch: github(repos, heads) });
    expect(result.selected.repository).toBeNull();
    expect(result.limitations).toContain("GITHUB_REPOSITORY_CANDIDATE_SCAN_INCOMPLETE");
  });
  it("does not bind ambiguous GA4, someone else's Umami or a prefixed GSC property", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: null, publicPage: async () => ({ ...page, html: '<html lang="fr">' }), analytics: async () => ({
      gsc: [{ value: "https://example.test/other/", permission: "siteOwner" }],
      ga4: [{ value: "1", uri: "https://example.test/", measurementId: null }, { value: "2", uri: "https://example.test/", measurementId: null }],
      umami: [{ value: "x", domain: "example.test", linkedSiteId: "other-site" }], limitations: [],
    }) });
    expect(result.selected).toEqual({ repository: null, gscProperty: null, ga4PropertyId: null, umamiWebsiteId: null });
    expect(result.limitations).toContain("GA4_PROPERTY_DISCOVERY_AMBIGUOUS");
  });
  it.each(["http://example.test/", "https://www.example.test/", "https://example.test:8443/", "sc-domain:www.example.test"])("does not expand a GSC prefix or domain scope: %s", async property => {
    const result = await discoverSiteConfiguration(site, { now, token: null, publicPage: async () => page, analytics: async () => ({ gsc: [{ value: property, permission: "siteOwner" }], ga4: [], umami: [], limitations: [] }) });
    expect(result.selected.gscProperty).toBeNull();
  });
  it("discovers WordPress from same-host REST without pretending it has publication rights", async () => {
    const result = await discoverSiteConfiguration(site, { now, token: null, analytics, publicPage: async domain => domain.endsWith("/wp-json/") ? { ...page, url: "https://example.test/wp-json/", html: JSON.stringify({ namespaces: ["wp/v2"] }) } : { ...page, html: '<meta name="generator" content="WordPress 7.0">' } });
    expect(result.technology).toBe("WORDPRESS");
    expect(result.observations.some(o => o.kind === "CMS" && o.state === "CONFIRMED")).toBe(true);
    expect(JSON.stringify(result)).not.toContain('"wordpress":true');
  });
  it("rejects conflicting public commit attestations and arbitrary config strings", () => {
    expect(inspectDiscoveryHtml({ ...page, html: `<meta name="commit-sha" content="${"b".repeat(40)}">` }).publishedSha).toBeNull();
    expect(configuredRepositoryDomain("package.json", '{"description":"example.test"}', site.domain)).toBe(false);
    expect(configuredRepositoryDomain("CNAME", "example.test\nevil.test", site.domain)).toBe(false);
    expect(sameDiscoveryHost("https://example.test@evil.test/", site.domain)).toBe(false);
  });
});
