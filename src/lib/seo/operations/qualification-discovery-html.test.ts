import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGuardedFetcher } from "../audit/fetch-guard";
import { discoverSiteConfiguration, inspectDiscoveryHtml, QUALIFICATION_HTML_MAX_BYTES } from "./qualification-discovery";

const { fetchFollow } = vi.hoisted(() => ({ fetchFollow: vi.fn() }));
vi.mock("../audit/fetch-guard", () => ({ createGuardedFetcher: vi.fn(() => ({ fetchFollow })) }));

const sha = "a".repeat(40);
const url = "https://example.test/";
const site = { id: "site", domain: "example.test", language: "fr" };
const deps = {
  token: "test-token",
  linkedRepository: "owner/site",
  now: new Date("2026-11-20T20:00:00Z"),
  analytics: async () => ({ gsc: [], ga4: [], umami: [], limitations: [] }),
  fetch: vi.fn(async (input: string | URL | Request) => Response.json(String(input).includes("/commits/") ? { sha } : { default_branch: "main" })) as unknown as typeof fetch,
};

function response(body: Buffer, truncated = false) {
  fetchFollow.mockResolvedValue({
    finalUrl: url,
    leftDomain: null,
    loop: false,
    tooManyRedirects: false,
    response: { status: 200, headers: { "x-commit-sha": sha }, body, truncated },
  });
}

/** Exact byte size, with multibyte text preserved before late attestations. */
function paddedHtml(bytes: number, tail: string) {
  const prefix = '<html><body>é😀<!--';
  const suffix = `-->${tail}</body></html>`;
  return prefix + "x".repeat(bytes - Buffer.byteLength(prefix + suffix, "utf8")) + suffix;
}

describe("bounded complete public HTML qualification", () => {
  beforeEach(() => vi.clearAllMocks());

  it("qualifies a complete page larger than 256 kB and reads its late language, CMS and measurement evidence", async () => {
    const html = paddedHtml(302_303, '<html lang="fr"><script src="/_next/static/app.js"></script><script>gtag("config","G-LATE12345")</script>');
    response(Buffer.from(html));
    const result = await discoverSiteConfiguration(site, deps);
    expect(createGuardedFetcher).toHaveBeenCalledWith(expect.objectContaining({ defaultMaxBytes: 1024 * 1024, defaultTimeoutMs: 10_000 }));
    expect(result.selected.repository).toBe("owner/site");
    expect(result.page?.publishedSha).toBe(sha);
    expect(result.languages).toEqual(["fr"]);
    expect(result.technology).toBe("NEXTJS");
    expect(inspectDiscoveryHtml({ url, status: 200, headers: {}, html }).measurementIds).toEqual(["G-LATE12345"]);
    expect(result.limitations).not.toContain("PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE");
  });

  it("accepts exactly one MiB of complete UTF-8 and checks attestations near its end", async () => {
    const html = paddedHtml(QUALIFICATION_HTML_MAX_BYTES, `<meta name="commit-sha" content="${sha}">`);
    expect(Buffer.byteLength(html, "utf8")).toBe(QUALIFICATION_HTML_MAX_BYTES);
    response(Buffer.from(html));
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.selected.repository).toBe("owner/site");
    expect(result.page?.publishedSha).toBe(sha);
  });

  it("refuses a contradictory SHA near the one-MiB boundary instead of parsing only the prefix", async () => {
    response(Buffer.from(paddedHtml(QUALIFICATION_HTML_MAX_BYTES, `<meta name="commit-sha" content="${"b".repeat(40)}">`)));
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.page?.publishedSha).toBeNull();
    expect(result.selected.repository).toBeNull();
    expect(result.observations.some(o => o.kind === "REPOSITORY" && o.state === "CONFIRMED")).toBe(false);
  });

  it("refuses a body above the byte limit even when a transport omits its truncation flag", async () => {
    const html = paddedHtml(QUALIFICATION_HTML_MAX_BYTES + 1, "");
    response(Buffer.from(html));
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.page).toBeNull();
    expect(result.selected.repository).toBeNull();
    expect(result.limitations).toContain("PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE");
    expect(result.limitations).toContain("PUBLIC_HTML_TOO_LARGE");
    expect(result.limitations).not.toContain("PUBLIC_HTML_TRUNCATED");
    expect(() => inspectDiscoveryHtml({ url, status: 200, headers: { "x-commit-sha": sha }, html })).toThrow("PUBLIC_HTML_TOO_LARGE");
  });

  it("still refuses a truncated body at the allowed limit", async () => {
    response(Buffer.from(paddedHtml(QUALIFICATION_HTML_MAX_BYTES, "")), true);
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.page).toBeNull();
    expect(result.selected.repository).toBeNull();
    expect(result.limitations).toContain("PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE");
    expect(result.limitations).toContain("PUBLIC_HTML_TRUNCATED");
    expect(result.limitations).not.toContain("PUBLIC_HTML_TOO_LARGE");
  });

  it("does not silently replace an incomplete UTF-8 sequence with an attested public page", async () => {
    response(Buffer.concat([Buffer.from('<html lang="fr">'), Buffer.from([0xe2, 0x82])]));
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.page).toBeNull();
    expect(result.selected.repository).toBeNull();
    expect(result.limitations).toContain("PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE");
    expect(result.limitations).toContain("PUBLIC_HTML_INVALID_UTF8");
    expect(result.limitations).not.toContain("PUBLIC_HTML_TRUNCATED");
    expect(result.limitations).not.toContain("PUBLIC_HTML_TOO_LARGE");
  });

  it("does not expose arbitrary transport details or trust a foreign error code", async () => {
    fetchFollow.mockRejectedValue(Object.assign(new Error("private transport detail"), { code: "PUBLIC_HTML_INVALID_UTF8" }));
    const result = await discoverSiteConfiguration(site, deps);
    expect(result.limitations).toEqual(["PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE"]);
    expect(JSON.stringify(result)).not.toContain("private transport detail");
  });
});
