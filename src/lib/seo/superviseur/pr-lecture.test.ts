import { describe, expect, it } from "vitest";
import { GithubIndisponible } from "./github";
import { creerPortLecturePr, lirePullRequest, listerPullRequestsFusionnees, routesProbables } from "./pr-lecture";

type Reponse = { status: number; json: unknown };

/** Faux fetch : chaque réponse est choisie selon l'URL ; les adresses appelées sont journalisées. */
function fauxFetch(route: (url: string) => Reponse) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    const r = route(url);
    return { status: r.status, json: async () => r.json } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

const prBrute = (extra: Record<string, unknown> = {}) => ({
  number: 42, state: "closed", merged: true, merged_at: "2026-12-10T23:30:00Z", merge_commit_sha: "a".repeat(40),
  title: "Corrige la page tarifs", html_url: "https://github.com/acme/site/pull/42", head: { ref: "claude/x", sha: "b".repeat(40) },
  base: { ref: "main" }, changed_files: 2, updated_at: "2026-12-11T00:00:00Z", ...extra,
});

describe("lirePullRequest", () => {
  it("renvoie null sur 404", async () => {
    const { fetchFn } = fauxFetch(() => ({ status: 404, json: { message: "Not Found" } }));
    expect(await lirePullRequest("acme/site", 1, { fetch: fetchFn, token: "t" })).toBeNull();
  });

  it("lit une PR fusionnée avec ses fichiers", async () => {
    const { fetchFn } = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: [{ filename: "src/app/tarifs/page.tsx" }, { filename: "README.md" }] } : { status: 200, json: prBrute() }));
    const pr = await lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(pr).toMatchObject({ depot: "acme/site", numero: 42, etat: "MERGED", brancheBase: "main", headSha: "b".repeat(40), mergeCommitSha: "a".repeat(40), fichiersTronques: false, nombreFichiers: 2 });
    expect(pr?.mergedAt?.toISOString()).toBe("2026-12-10T23:30:00.000Z");
    expect(pr?.fichiers).toEqual(["src/app/tarifs/page.tsx", "README.md"]);
  });

  it("pagine les fichiers et tronque à 300", async () => {
    const page = (n: number) => Array.from({ length: 100 }, (_, i) => ({ filename: `f${n}-${i}.ts` }));
    const { fetchFn, urls } = fauxFetch((u) => {
      if (!u.includes("/files")) return { status: 200, json: prBrute({ changed_files: 450 }) };
      return { status: 200, json: page(Number(/page=(\d)/.exec(u)?.[1])) };
    });
    const pr = await lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(pr?.fichiers).toHaveLength(300);
    expect(pr?.fichiersTronques).toBe(true);
    expect(pr?.nombreFichiers).toBe(450);
    expect(urls.filter((u) => u.includes("/files"))).toHaveLength(3);
  });

  it("masque et tronque le titre", async () => {
    const titre = `Ajoute ghp_${"a".repeat(36)} ${"x".repeat(400)}`;
    const { fetchFn } = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: [] } : { status: 200, json: prBrute({ title: titre }) }));
    const pr = await lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(pr?.titre.length).toBeLessThanOrEqual(200);
    expect(pr?.titre).not.toContain("ghp_" + "a".repeat(36));
  });

  it("refuse un dépôt ou un numéro invalide, et l'absence de jeton", async () => {
    const { fetchFn } = fauxFetch(() => ({ status: 200, json: prBrute() }));
    await expect(lirePullRequest("pas un depot", 1, { fetch: fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(lirePullRequest("acme/site", 0, { fetch: fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(lirePullRequest("acme/site", 1, { fetch: fetchFn, token: null })).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("listerPullRequestsFusionnees", () => {
  const liste = [
    prBrute({ number: 5, merged_at: "2026-12-12T10:00:00Z", updated_at: "2026-12-12T10:00:00Z" }),
    prBrute({ number: 4, merged: false, merged_at: null, updated_at: "2026-12-11T10:00:00Z" }),
    prBrute({ number: 3, merged_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:00:00Z", base: { ref: "dev" } }),
    prBrute({ number: 2, merged_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z" }),
    prBrute({ number: 1, merged_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z" }),
  ];

  it("filtre par date de mise à jour, fusion et branche de base, sans fichiers", async () => {
    const { fetchFn, urls } = fauxFetch(() => ({ status: 200, json: liste }));
    const r = await listerPullRequestsFusionnees("acme/site", { depuis: new Date("2026-12-01T00:00:00Z"), max: 10, brancheBase: "main" }, { fetch: fetchFn, token: "t" });
    expect(r.map((p) => p.numero)).toEqual([5]);
    expect(r[0].fichiers).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it("sans branche de base, garde les PR fusionnées récentes et respecte max", async () => {
    const { fetchFn } = fauxFetch(() => ({ status: 200, json: liste }));
    const tout = await listerPullRequestsFusionnees("acme/site", { depuis: new Date("2026-12-01T00:00:00Z"), max: 10 }, { fetch: fetchFn, token: "t" });
    expect(tout.map((p) => p.numero)).toEqual([5, 3]);
    const un = await listerPullRequestsFusionnees("acme/site", { depuis: new Date("2026-12-01T00:00:00Z"), max: 1 }, { fetch: fetchFn, token: "t" });
    expect(un).toHaveLength(1);
  });

  it("borne la pagination à 10 pages", async () => {
    const pleine = Array.from({ length: 100 }, (_, i) => prBrute({ number: 1000 - i, merged_at: "2026-12-12T10:00:00Z", updated_at: "2026-12-12T10:00:00Z", base: { ref: "autre" } }));
    const { fetchFn, urls } = fauxFetch(() => ({ status: 200, json: pleine }));
    const r = await listerPullRequestsFusionnees("acme/site", { depuis: new Date("2026-01-01T00:00:00Z"), max: 5000, brancheBase: "main" }, { fetch: fetchFn, token: "t" });
    expect(r).toEqual([]);
    expect(urls).toHaveLength(10);
  });

  it("signale l'absence de jeton", async () => {
    await expect(listerPullRequestsFusionnees("acme/site", { depuis: new Date(0), max: 1 }, { token: null })).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("creerPortLecturePr", () => {
  it("expose lire et listerFusionnees", async () => {
    const { fetchFn } = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: [] } : u.includes("/pulls?") ? { status: 200, json: [] } : { status: 200, json: prBrute() }));
    const port = creerPortLecturePr({ fetch: fetchFn, token: "t" });
    expect((await port.lire("acme/site", 42))?.numero).toBe(42);
    expect(await port.listerFusionnees("acme/site", { depuis: new Date(0), max: 5 })).toEqual([]);
  });
});

describe("routesProbables", () => {
  it("déduit les routes Next.js, sans doublon, triées", () => {
    expect(routesProbables([
      "src/app/(marketing)/tarifs/page.tsx",
      "app/blog/[slug]/page.mdx",
      "src/app/page.tsx",
      "src/app/tarifs/page.tsx",
      "src/app/api/x/route.ts",
      "src/app/tarifs/layout.tsx",
      "pages/index.js",
      "pages/contact.tsx",
      "pages/api/hello.ts",
      "pages/_app.tsx",
      "src/app/_prive/page.tsx",
      "README.md",
    ])).toEqual(["/", "/blog/[slug]", "/contact", "/tarifs"]);
  });

  it("limite à 20 routes", () => {
    const f = Array.from({ length: 30 }, (_, i) => `app/p${String(i).padStart(2, "0")}/page.tsx`);
    expect(routesProbables(f)).toHaveLength(20);
  });
});
