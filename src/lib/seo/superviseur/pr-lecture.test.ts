import { describe, expect, it } from "vitest";
import { GithubIndisponible } from "./github";
import { creerPortLecturePr, lireFusionPullRequest, lirePullRequest, listerPullRequestsFusionnees, PR_DIFF_MAX, routesProbables } from "./pr-lecture";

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

  it("donne les anciens chemins des renommages, et rien sans renommage", async () => {
    const fichiers = [{ filename: "docs/archives/tarifs.md", status: "renamed", previous_filename: "src/app/tarifs/page.tsx" }, { filename: "README.md" }];
    const { fetchFn } = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: fichiers } : { status: 200, json: prBrute() }));
    const pr = await lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(pr?.fichiers).toEqual(["docs/archives/tarifs.md", "README.md"]);
    expect(pr?.anciensChemins).toEqual(["src/app/tarifs/page.tsx"]);

    const sans = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: [{ filename: "README.md" }] } : { status: 200, json: prBrute() }));
    expect(await lirePullRequest("acme/site", 42, { fetch: sans.fetchFn, token: "t" })).not.toHaveProperty("anciensChemins");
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

describe("mergedBy", () => {
  const lire = async (mergedBy: unknown, extra: Record<string, unknown> = {}) => {
    const { fetchFn } = fauxFetch((u) => (u.includes("/files") ? { status: 200, json: [] } : { status: 200, json: prBrute({ merged_by: mergedBy, ...extra }) }));
    return lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
  };

  it("login valide conservé (y compris compte bot)", async () => {
    expect((await lire({ login: "octocat" }))?.mergedBy).toBe("octocat");
    expect((await lire({ login: "dependabot[bot]" }))?.mergedBy).toBe("dependabot[bot]");
  });

  it("login douteux, trop long ou mal formé : null", async () => {
    expect((await lire({ login: "<script>" }))?.mergedBy).toBeNull();
    expect((await lire({ login: "a".repeat(41) }))?.mergedBy).toBeNull();
    expect((await lire({ login: "-debut" }))?.mergedBy).toBeNull();
    expect((await lire({ login: "a b" }))?.mergedBy).toBeNull();
    expect((await lire({ login: 12 }))?.mergedBy).toBeNull();
    expect((await lire({ login: "" }))?.mergedBy).toBeNull();
  });

  it("merged_by null ou absent : null ; PR non fusionnée : null même avec un login", async () => {
    expect((await lire(null))?.mergedBy).toBeNull();
    expect((await lire(undefined))?.mergedBy).toBeNull();
    expect((await lire({ login: "octocat" }, { merged: false, merged_at: null, state: "open" }))?.mergedBy).toBeNull();
  });
});

describe("lireFusionPullRequest", () => {
  it("UNE seule requête (pas de fichiers) : état, date, commit et login", async () => {
    const { fetchFn, urls } = fauxFetch(() => ({ status: 200, json: prBrute({ merged_by: { login: "octocat" } }) }));
    const f = await lireFusionPullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain("/files");
    expect(f).toEqual({ depot: "acme/site", numero: 42, etat: "MERGED", mergedAt: new Date("2026-12-10T23:30:00Z"), mergedBy: "octocat", mergeCommitSha: "a".repeat(40) });
  });

  it("PR ouverte : pas de date, de commit ni de login", async () => {
    const { fetchFn } = fauxFetch(() => ({ status: 200, json: prBrute({ state: "open", merged: false, merged_at: null, merge_commit_sha: "e".repeat(40) }) }));
    expect(await lireFusionPullRequest("acme/site", 42, { fetch: fetchFn, token: "t" })).toMatchObject({ etat: "OPEN", mergedAt: null, mergedBy: null, mergeCommitSha: null });
  });

  it("404 : null ; sans jeton, dépôt ou numéro invalide, réponse illisible ou HTTP 500 : GithubIndisponible", async () => {
    const { fetchFn } = fauxFetch(() => ({ status: 404, json: {} }));
    expect(await lireFusionPullRequest("acme/site", 42, { fetch: fetchFn, token: "t" })).toBeNull();
    await expect(lireFusionPullRequest("acme/site", 42, { token: null })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(lireFusionPullRequest("pas un depot", 42, { fetch: fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(lireFusionPullRequest("acme/site", -1, { fetch: fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
    const illisible = fauxFetch(() => ({ status: 200, json: { pas: "une PR" } }));
    await expect(lireFusionPullRequest("acme/site", 42, { fetch: illisible.fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
    const panne = fauxFetch(() => ({ status: 500, json: {} }));
    await expect(lireFusionPullRequest("acme/site", 42, { fetch: panne.fetchFn, token: "t" })).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("lirePullRequest avecDiff", () => {
  const fichiersRoute = (fichiers: unknown[]) => (u: string): Reponse => (u.includes("/files") ? { status: 200, json: fichiers } : { status: 200, json: prBrute() });
  const avecDiff = (fichiers: unknown[]) => {
    const { fetchFn, urls } = fauxFetch(fichiersRoute(fichiers));
    return { urls, pr: lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" }, { avecDiff: true }) };
  };

  it("sans l'option : aucun champ diff, diffTronque ni statistiquesFichiers", async () => {
    const { fetchFn } = fauxFetch(fichiersRoute([{ filename: "a.ts", patch: "@@ -1 +1 @@" }]));
    const pr = await lirePullRequest("acme/site", 42, { fetch: fetchFn, token: "t" });
    expect(pr).not.toHaveProperty("diff");
    expect(pr).not.toHaveProperty("diffTronque");
    expect(pr).not.toHaveProperty("statistiquesFichiers");
  });

  it("reconstitue le diff des patch, sans requête de plus, avec les statistiques par fichier", async () => {
    const { pr, urls } = avecDiff([
      { filename: "src/a.ts", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1,3 @@\n+x" },
      { filename: "img.png", status: "added", additions: 0, deletions: 0 },
    ]);
    const r = await pr;
    expect(urls).toHaveLength(2);
    expect(r?.diff).toContain("--- src/a.ts (modified)\n@@ -1 +1,3 @@\n+x");
    expect(r?.diff).toContain("--- img.png (added)\n(pas de diff texte : fichier binaire ou trop volumineux)");
    expect(r?.diffTronque).toBe(false);
    expect(r?.statistiquesFichiers).toEqual([
      { fichier: "src/a.ts", statut: "modified", ajouts: 3, suppressions: 1 },
      { fichier: "img.png", statut: "added", ajouts: 0, suppressions: 0 },
    ]);
  });

  it("tronque à 20 000 caractères et le signale", async () => {
    const r = await avecDiff([
      { filename: "gros.ts", status: "modified", patch: "x".repeat(30_000) },
      { filename: "suite.ts", status: "modified", patch: "y".repeat(100) },
    ]).pr;
    expect(r?.diff?.length).toBeLessThanOrEqual(PR_DIFF_MAX);
    expect(r?.diffTronque).toBe(true);
    expect(r?.diff).not.toContain("suite.ts");
  });

  it("masque les secrets du diff", async () => {
    const secret = "ghp_" + "a".repeat(36);
    const r = await avecDiff([{ filename: "env.ts", status: "modified", patch: `+TOKEN="${secret}"` }]).pr;
    expect(r?.diff).not.toContain(secret);
  });
});
