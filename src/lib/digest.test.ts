import { describe, expect, it } from "vitest";
import { activeProjects, composeProjectsDigest, DIGEST_MAX_CHARS, isDemoProject } from "@/lib/digest";
import type { CiStatus, ProjectSummaryDto, RepoDto } from "@/lib/types";

const NOW = new Date("2026-10-01T09:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const APP = "https://mc.exemple.com/";

const repo = (ci: CiStatus | null, o: Partial<RepoDto> = {}): RepoDto => ({
  id: `r-${Math.random()}`,
  fullName: "o/d",
  url: "https://github.com/o/d",
  defaultBranch: "main",
  lastCommit: null,
  commits7d: null,
  openPrs: null,
  ci: ci ? { status: ci, url: null } : null,
  syncedAt: ago(0),
  ...o,
});

const project = (name: string, o: Partial<ProjectSummaryDto> = {}): ProjectSummaryDto => ({
  id: `p-${name}`,
  name,
  description: null,
  status: "ACTIVE",
  color: "#6366f1",
  progress: 0,
  counts: { TODO: 0, DOING: 0, BLOCKED: 0, DONE: 0 },
  overdue: 0,
  blockers: [],
  repos: [],
  lastCommitAt: null,
  updatedAt: ago(0),
  ...o,
});

const digest = (projects: ProjectSummaryDto[], title?: string) => composeProjectsDigest(projects, { now: NOW, appUrl: APP, title });

describe("projets concernés", () => {
  it("détecte les projets de démonstration par leur suffixe", () => {
    expect(isDemoProject({ name: "Boutique (démo)" })).toBe(true);
    expect(isDemoProject({ name: "Boutique (démo) " })).toBe(true);
    expect(isDemoProject({ name: "Boutique" })).toBe(false);
    expect(isDemoProject({ name: "(démo) Boutique" })).toBe(false);
  });
  it("activeProjects ne garde que les projets ACTIFS non démo", () => {
    const list = [project("A"), project("B", { status: "PAUSED" }), project("C", { status: "DONE" }), project("D (démo)")];
    expect(activeProjects(list).map((p) => p.name)).toEqual(["A"]);
  });
});

describe("composeProjectsDigest", () => {
  it("bilan en tête, titre par défaut et lien en pied", () => {
    const t = digest([project("Alpha"), project("Beta")]);
    const lines = t.split("\n");
    expect(lines[0]).toBe("📊 Point projets — Mission Control");
    expect(lines[1]).toBe("🗂️ 2 projets actifs · 0 bloqué · 0 CI en échec · 0 sans activité");
    expect(lines.at(-1)).toBe("https://mc.exemple.com/projects");
  });
  it("titre personnalisé", () => {
    expect(digest([project("A")], "☀️ Bonjour").startsWith("☀️ Bonjour\n")).toBe(true);
  });
  it("singulier / pluriel du bilan", () => {
    const one = digest([project("Alpha", { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 } })]);
    expect(one).toContain("🗂️ 1 projet actif · 1 bloqué · 0 CI en échec · 0 sans activité");
    const many = digest([project("A", { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 } }), project("B", { counts: { TODO: 0, DOING: 0, BLOCKED: 3, DONE: 0 } })]);
    expect(many).toContain("2 projets actifs · 2 bloqués");
  });

  it("emoji de CI : verte, en échec, en cours, pas de CI / inconnue", () => {
    const t = digest([
      project("Vert", { repos: [repo("SUCCESS")] }),
      project("Rouge", { repos: [repo("FAILURE")] }),
      project("Orange", { repos: [repo("PENDING")] }),
      project("Blanc", { repos: [repo("NONE")] }),
      project("Inconnu", { repos: [repo(null)] }),
      project("SansDepot"),
    ]);
    expect(t).toContain("• 🟢 Vert");
    expect(t).toContain("• 🔴 Rouge");
    expect(t).toContain("• 🟠 Orange");
    expect(t).toContain("• ⚪ Blanc");
    expect(t).toContain("• ⚪ Inconnu");
    expect(t).toContain("• ⚪ SansDepot");
  });
  it("un seul dépôt en échec suffit à rendre la CI du projet rouge", () => {
    expect(digest([project("P", { repos: [repo("SUCCESS"), repo("FAILURE")] })])).toContain("• 🔴 P");
  });

  it("annotations : bloquées, en retard, sans commit depuis N jours", () => {
    const t = digest([
      project("Lent", {
        counts: { TODO: 0, DOING: 0, BLOCKED: 2, DONE: 0 },
        overdue: 1,
        lastCommitAt: ago(12.4),
        repos: [repo("SUCCESS", { lastCommit: { sha: "a", message: "m", author: null, at: ago(12.4) } })],
      }),
    ]);
    expect(t).toContain("• 🟢 Lent — 🚧 2 bloquées · ⏰ 1 en retard · 💤 12 j");
    expect(t).toContain("1 bloqué · 0 CI en échec · 1 sans activité"); // CI verte : 0 en échec
  });
  it("une tâche bloquée s'accorde au singulier", () => {
    expect(digest([project("P", { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 } })])).toContain("🚧 1 bloquée");
  });
  it("« sans activité » : 7 jours pile = encore actif, 8 jours = sans activité ; pas de commit connu = pas de 💤", () => {
    expect(digest([project("P", { lastCommitAt: ago(7) })])).not.toContain("💤");
    expect(digest([project("P", { lastCommitAt: ago(8) })])).toContain("💤 8 j");
    expect(digest([project("P", { lastCommitAt: null })])).not.toContain("💤");
  });

  it("tri par urgence : bloqués / CI rouge / en retard d'abord, puis inactifs, puis le reste par nom", () => {
    const stale = { lastCommitAt: ago(20) };
    const t = digest([
      project("Zen"),
      project("Alpha"),
      project("Dormant", stale),
      project("Retard", { overdue: 2 }),
      project("Cassé", { repos: [repo("FAILURE")] }),
      project("Bloqué", { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 } }),
      project("Tout", { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 }, repos: [repo("FAILURE")], overdue: 1, ...stale }),
    ]);
    const order = t.split("\n").filter((l) => l.startsWith("• ")).map((l) => /^• \S+ (\S+)/.exec(l)?.[1]);
    expect(order).toEqual(["Tout", "Bloqué", "Cassé", "Retard", "Dormant", "Alpha", "Zen"]);
  });

  it("ignore pause, terminé et démo (jamais comptés dans le bilan)", () => {
    const t = digest([project("Actif"), project("Pause", { status: "PAUSED" }), project("Fini", { status: "DONE" }), project("Test (démo)", { counts: { TODO: 0, DOING: 0, BLOCKED: 5, DONE: 0 } })]);
    expect(t).toContain("1 projet actif");
    expect(t).toContain("• ⚪ Actif");
    for (const hidden of ["Pause", "Fini", "démo"]) expect(t).not.toContain(hidden);
  });
  it("aucun projet actif : message court, sans bilan", () => {
    const t = digest([project("Pause", { status: "PAUSED" }), project("X (démo)")]);
    expect(t).toBe("📊 Point projets — Mission Control\n\n🗂️ Aucun projet actif pour l'instant.\n\nhttps://mc.exemple.com/projects");
    expect(digest([])).toContain("Aucun projet actif");
  });

  it("long nom de projet tronqué", () => {
    const t = digest([project("N".repeat(200))]);
    expect(t.split("\n").find((l) => l.startsWith("• "))?.length).toBeLessThan(70);
  });

  describe("limite de longueur", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => project(`Projet numéro ${String(i).padStart(3, "0")} avec un nom assez long`, { counts: { TODO: 0, DOING: 0, BLOCKED: 1, DONE: 0 }, overdue: 3, lastCommitAt: ago(30) }));

    it("reste sous 1500 caractères et finit par « … et N autres » avant le lien", () => {
      const t = digest(many(60));
      expect(t.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
      const shown = t.split("\n").filter((l) => l.startsWith("• ")).length;
      expect(shown).toBeGreaterThan(5);
      expect(shown).toBeLessThan(60);
      const lines = t.split("\n");
      expect(lines.at(-3)).toBe(`… et ${60 - shown} autres`);
      expect(lines.at(-1)).toBe("https://mc.exemple.com/projects");
      expect(t).toContain("🗂️ 60 projets actifs"); // le bilan reste celui de TOUS les projets
    });
    it("garde les plus urgents quand il faut couper", () => {
      const list = [...many(60), project("Cassé tout de suite", { repos: [repo("FAILURE")], counts: { TODO: 0, DOING: 0, BLOCKED: 2, DONE: 0 }, overdue: 9, lastCommitAt: ago(40) })];
      expect(digest(list)).toContain("Cassé tout de suite");
    });
    it("« … et 1 autre » au singulier ; rien si tout tient", () => {
      for (let n = 1; n <= 60; n++) {
        const t = digest(many(n));
        expect(t.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
        if (t.includes("… et ")) {
          const m = /… et (\d+) (autres?)/.exec(t);
          expect(m?.[2]).toBe(Number(m?.[1]) > 1 ? "autres" : "autre");
        }
      }
      expect(digest(many(3))).not.toContain("… et");
    });
  });
});
