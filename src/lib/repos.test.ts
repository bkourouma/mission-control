import { describe, expect, it } from "vitest";
import { activityOf, commitTitle, matchReported, normalizeRepoName, repoKey, repoUrl, shortRepoName, STALE_AFTER_DAYS, worstCi } from "@/lib/repos";
import { projectCreateSchema, projectPatchSchema, repoIngestSchema } from "@/lib/schemas";

describe("normalizeRepoName", () => {
  it("accepte « proprietaire/depot » et conserve la casse", () => {
    expect(normalizeRepoName("bkourouma/OpenSEO")).toBe("bkourouma/OpenSEO");
    expect(normalizeRepoName("  bkourouma/docuprov11  ")).toBe("bkourouma/docuprov11");
    expect(normalizeRepoName("bkourouma/ACC-STANDARD-ARCHITECTURE")).toBe("bkourouma/ACC-STANDARD-ARCHITECTURE");
    expect(normalizeRepoName("bkourouma/immotopia_website_v2")).toBe("bkourouma/immotopia_website_v2");
  });

  it("extrait le dépôt d'une adresse GitHub", () => {
    expect(normalizeRepoName("https://github.com/bkourouma/immotopia")).toBe("bkourouma/immotopia");
    expect(normalizeRepoName("https://github.com/bkourouma/immotopia/")).toBe("bkourouma/immotopia");
    expect(normalizeRepoName("https://github.com/bkourouma/immotopia.git")).toBe("bkourouma/immotopia");
    expect(normalizeRepoName("github.com/bkourouma/immotopia/tree/main/src")).toBe("bkourouma/immotopia");
    expect(normalizeRepoName("https://www.github.com/bkourouma/immotopia?tab=readme#top")).toBe("bkourouma/immotopia");
    expect(normalizeRepoName("git@github.com:bkourouma/immotopia.git")).toBe("bkourouma/immotopia");
  });

  it("refuse ce qui n'est pas un dépôt", () => {
    for (const bad of ["", "immotopia", "bkourouma/", "/immotopia", "a/b/c", "bkourouma/immo topia", "../etc", "bkourouma/..", "./x", "https://github.com/bkourouma", "https://github.com/", "https://exemple.com/a/b", "a/b;rm -rf"]) {
      expect(normalizeRepoName(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("noms de dépôts", () => {
  it("ignore la casse pour comparer, pas pour afficher", () => {
    expect(repoKey("Bkourouma/OpenSEO")).toBe(repoKey("bkourouma/openseo"));
    expect(shortRepoName("bkourouma/immotopia")).toBe("immotopia");
    expect(repoUrl("bkourouma/immotopia")).toBe("https://github.com/bkourouma/immotopia");
  });

  it("garde la première ligne d'un message de commit", () => {
    expect(commitTitle("Corrige le login\n\nDétails…\nCo-authored-by: x")).toBe("Corrige le login");
    expect(commitTitle("  Titre seul  ")).toBe("Titre seul");
    expect(commitTitle("a".repeat(500))).toHaveLength(200);
    expect(commitTitle("")).toBe("");
  });
});

describe("matchReported", () => {
  const tracked = [
    { id: "1", fullName: "bkourouma/OpenSEO" },
    { id: "2", fullName: "bkourouma/immotopia" },
  ];

  it("rapproche sans tenir compte de la casse et signale les dépôts inconnus", () => {
    const out = matchReported(tracked, [{ fullName: "BKourouma/openseo", n: 1 }, { fullName: "bkourouma/inconnu", n: 2 }, { fullName: "bkourouma/immotopia", n: 3 }]);
    expect(out.matched.map((m) => [m.repo.id, m.report.n])).toEqual([["1", 1], ["2", 3]]);
    expect(out.unmatched).toEqual(["bkourouma/inconnu"]);
  });

  it("ne crée jamais rien : tout inconnu → unmatched", () => {
    expect(matchReported([], [{ fullName: "a/b" }])).toEqual({ matched: [], unmatched: ["a/b"] });
    expect(matchReported(tracked, [])).toEqual({ matched: [], unmatched: [] });
  });
});

describe("activité et CI", () => {
  const now = new Date("2026-10-01T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

  it("distingue actif, sans activité et inconnu", () => {
    expect(activityOf(null, now)).toBe("unknown");
    expect(activityOf(undefined, now)).toBe("unknown");
    expect(activityOf(daysAgo(0), now)).toBe("active");
    expect(activityOf(daysAgo(STALE_AFTER_DAYS), now)).toBe("active"); // exactement 7 jours : pas encore « sans activité »
    expect(activityOf(daysAgo(STALE_AFTER_DAYS + 1), now)).toBe("stale");
  });

  it("retient le pire état de CI d'un projet", () => {
    const repo = (status: "SUCCESS" | "FAILURE" | "PENDING" | "NONE" | null) => ({ ci: status ? { status, url: null } : null });
    expect(worstCi([])).toBeNull();
    expect(worstCi([repo(null)])).toBeNull();
    expect(worstCi([repo("SUCCESS"), repo("FAILURE"), repo("PENDING")])).toBe("FAILURE");
    expect(worstCi([repo("SUCCESS"), repo("PENDING")])).toBe("PENDING");
    expect(worstCi([repo("SUCCESS"), repo("NONE"), repo(null)])).toBe("SUCCESS");
    expect(worstCi([repo("NONE")])).toBe("NONE");
  });
});

describe("schémas : dépôts d'un projet", () => {
  it("normalise les dépôts saisis", () => {
    const out = projectCreateSchema.parse({ name: "P", repos: ["https://github.com/bkourouma/immotopia.git", " bkourouma/OpenSEO "] });
    expect(out.repos).toEqual(["bkourouma/immotopia", "bkourouma/OpenSEO"]);
  });

  it("nomme le dépôt invalide dans le message d'erreur", () => {
    const res = projectPatchSchema.safeParse({ repos: ["bkourouma/ok", "n'importe quoi"] });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0].message).toContain("n'importe quoi");
  });

  it("un patch sans `repos` ne touche pas à la liste", () => {
    expect(projectPatchSchema.parse({ name: "X" })).toEqual({ name: "X" });
    expect(projectPatchSchema.parse({ repos: [] })).toEqual({ repos: [] }); // liste vide = tout retirer
  });
});

describe("schéma du rapport OpenClaw", () => {
  const base = { fullName: "bkourouma/immotopia" };

  it("accepte un rapport complet et ne garde que la première ligne du message", () => {
    const { repos } = repoIngestSchema.parse({
      repos: [
        {
          ...base,
          defaultBranch: "main",
          lastCommit: { sha: "a1b2c3d", message: "Corrige le login\n\nLong détail", author: "Baba", date: "2026-10-01T09:30:00Z" },
          commits7d: 12,
          openPrs: 2,
          ci: { status: "FAILURE", url: "https://github.com/bkourouma/immotopia/actions/runs/1" },
        },
      ],
    });
    expect(repos[0].lastCommit?.message).toBe("Corrige le login");
    expect(repos[0].lastCommit?.date).toBeInstanceOf(Date);
  });

  it("distingue champ absent (inchangé) et null (inconnu)", () => {
    const [r] = repoIngestSchema.parse({ repos: [{ ...base, ci: null, openPrs: null }] }).repos;
    expect(r.ci).toBeNull();
    expect(r.openPrs).toBeNull();
    expect(r.lastCommit).toBeUndefined();
    expect(r.commits7d).toBeUndefined();
  });

  it("refuse les valeurs incohérentes", () => {
    const bad = (patch: object) => repoIngestSchema.safeParse({ repos: [{ ...base, ...patch }] }).success;
    expect(bad({})).toBe(true);
    expect(bad({ commits7d: -1 })).toBe(false);
    expect(bad({ openPrs: 1.5 })).toBe(false);
    expect(bad({ ci: { status: "VERT" } })).toBe(false);
    expect(bad({ ci: { status: "SUCCESS", url: "javascript:alert(1)" } })).toBe(false); // l'adresse devient un lien
    expect(bad({ lastCommit: { sha: "x", message: "m", date: "pas une date" } })).toBe(false);
    expect(repoIngestSchema.safeParse({ repos: [] }).success).toBe(false);
    expect(repoIngestSchema.safeParse({ repos: [{ fullName: "nimporte quoi" }] }).success).toBe(false);
  });

  it("explique clairement une date de commit invalide (le script de relevé affiche ce message)", () => {
    const res = repoIngestSchema.safeParse({ repos: [{ ...base, lastCommit: { sha: "x", message: "m", date: "hier" } }] });
    expect(res.error?.issues[0].message).toContain("ISO 8601");
  });
});
