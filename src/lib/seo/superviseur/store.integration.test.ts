import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendationCandidate, RecommendationPriority, RecommendationStatus } from "./types";
import { NO_CHANGE_GUARD_DAYS, NO_CHANGE_PREFIX, NO_CHANGE_UNCONFIRMED_PREFIX, DETAIL_MAX_CHARS, DISMISS_REASON_MAX_CHARS, ERRORS_MAX_CHARS, TITLE_MAX_CHARS } from "./types";

/** Stockage des recommandations du superviseur contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("./store");
let statuts: typeof import("./statuts");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-superviseur-"));
  const url = toUrl(join(dir, "superviseur.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  store = await import("./store");
  statuts = await import("./statuts");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });

const T0 = new Date("2026-10-01T08:00:00.000Z");
const T1 = new Date("2026-10-02T08:00:00.000Z");
const T2 = new Date("2026-10-03T08:00:00.000Z");

const cand = (siteId: string, over: Partial<RecommendationCandidate> = {}): RecommendationCandidate => ({
  siteId,
  source: "AUDIT",
  key: "meta-description|/accueil",
  title: "Ajouter une meta description",
  ...over,
});

const setStatus = (id: string, status: RecommendationStatus) => db.prisma.seoRecommendation.update({ where: { id }, data: { status } });

describe("dépôt d'une recommandation", () => {
  it("crée en PROPOSED avec les valeurs par défaut puis compte le redépôt sans doublon", async () => {
    const site = await mkSite();
    const first = await store.upsertRecommendation(cand(site.id), T0);
    expect(first.created).toBe(true);
    expect(first.recommendation).toMatchObject({
      siteId: site.id,
      source: "AUDIT",
      status: "PROPOSED",
      priority: "MEDIUM",
      effort: "MEDIUM",
      kind: "CODE",
      detail: "",
      rationale: "",
      seenCount: 1,
      firstSeenAt: T0,
      lastSeenAt: T0,
      decidedAt: null,
    });
    expect(first.recommendation.fingerprint).toHaveLength(32);

    const second = await store.upsertRecommendation(cand(site.id), T1);
    expect(second.created).toBe(false);
    expect(second.recommendation).toMatchObject({ id: first.recommendation.id, seenCount: 2, lastSeenAt: T1, firstSeenAt: T0 });
    expect(await db.prisma.seoRecommendation.count()).toBe(1);
  });

  it("borne le titre, le détail et le motif", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(
      cand(site.id, { title: "t".repeat(TITLE_MAX_CHARS + 50), detail: "d".repeat(DETAIL_MAX_CHARS + 50), rationale: "r".repeat(5000) }),
      T0,
    );
    expect(recommendation.title).toHaveLength(TITLE_MAX_CHARS);
    expect(recommendation.detail).toHaveLength(DETAIL_MAX_CHARS);
    expect(recommendation.rationale).toHaveLength(2000);
  });

  it("deux sites avec la même clé donnent deux lignes", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const ra = await store.upsertRecommendation(cand(a.id), T0);
    const rb = await store.upsertRecommendation(cand(b.id), T0);
    expect(ra.created).toBe(true);
    expect(rb.created).toBe(true);
    expect(ra.recommendation.id).not.toBe(rb.recommendation.id);
    expect(await db.prisma.seoRecommendation.count()).toBe(2);
  });

  it("une clé qui ne diffère que par la casse, les accents ou la barre finale retombe sur la même ligne", async () => {
    const site = await mkSite();
    const a = await store.upsertRecommendation(cand(site.id, { key: "Balise Titre|/Été/" }), T0);
    const b = await store.upsertRecommendation(cand(site.id, { key: "balise titre|/ete" }), T1);
    expect(b.created).toBe(false);
    expect(b.recommendation.id).toBe(a.recommendation.id);
    expect(b.recommendation.seenCount).toBe(2);
    expect(await db.prisma.seoRecommendation.count()).toBe(1);
  });

  it("deux dépôts simultanés de la même clé ne créent qu'une ligne", async () => {
    const site = await mkSite();
    const results = await Promise.all(Array.from({ length: 5 }, () => store.upsertRecommendation(cand(site.id), T0)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.prisma.seoRecommendation.count()).toBe(1);
    const row = await db.prisma.seoRecommendation.findFirstOrThrow();
    expect(row.seenCount).toBe(5);
  });

  it.each<RecommendationStatus>(["DISMISSED", "DONE", "MERGED"])("ne rouvre jamais une recommandation %s mais compte le passage", async (status) => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await setStatus(recommendation.id, status);
    const again = await store.upsertRecommendation(cand(site.id, { title: "Autre titre", priority: "HIGH" }), T2);
    expect(again.created).toBe(false);
    expect(again.recommendation).toMatchObject({
      status,
      seenCount: 2,
      lastSeenAt: T2,
      title: "Ajouter une meta description",
      priority: "MEDIUM",
    });
  });

  it("ne rafraîchit le texte que tant que la recommandation est PROPOSED", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id, { detail: "ancien", pageUrl: "/a" }), T0);
    const refreshed = await store.upsertRecommendation(
      cand(site.id, { title: "Nouveau titre", detail: "nouveau", rationale: "motif", priority: "HIGH", effort: "SMALL", pageUrl: "/b", sourceRef: "ref-1", kind: "WORDPRESS_DRAFT" }),
      T1,
    );
    expect(refreshed.recommendation).toMatchObject({
      title: "Nouveau titre",
      detail: "nouveau",
      rationale: "motif",
      priority: "HIGH",
      effort: "SMALL",
      pageUrl: "/b",
      sourceRef: "ref-1",
      kind: "CODE", // le type n'est pas rafraîchi
      seenCount: 2,
    });

    await setStatus(recommendation.id, "DISMISSED");
    const frozen = await store.upsertRecommendation(cand(site.id, { title: "Encore autre", detail: "autre" }), T2);
    expect(frozen.recommendation).toMatchObject({ title: "Nouveau titre", detail: "nouveau", seenCount: 3 });
  });

  it("conserve les champs non fournis lors du rafraîchissement", async () => {
    const site = await mkSite();
    await store.upsertRecommendation(cand(site.id, { detail: "à garder", priority: "LOW" }), T0);
    const { recommendation } = await store.upsertRecommendation(cand(site.id, { title: "Titre neuf" }), T1);
    expect(recommendation).toMatchObject({ title: "Titre neuf", detail: "à garder", priority: "LOW" });
  });

  it.each<RecommendationStatus>(["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "FAILED"])(
    "ne touche pas au statut ni au texte d'une recommandation %s",
    async (status) => {
      const site = await mkSite();
      const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
      await setStatus(recommendation.id, status);
      const again = await store.upsertRecommendation(cand(site.id, { title: "Autre", priority: "LOW" }), T1);
      expect(again.recommendation).toMatchObject({ status, title: "Ajouter une meta description", priority: "MEDIUM", seenCount: 2, lastSeenAt: T1 });
    },
  );
});

describe("lecture et liste", () => {
  it("getRecommendation renvoie null pour un identifiant inconnu", async () => {
    expect(await store.getRecommendation("inconnu")).toBeNull();
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    expect(await store.getRecommendation(recommendation.id)).toEqual(recommendation);
  });

  it("toRecommendation retombe sur des défauts sûrs pour des valeurs inconnues", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const row = await db.prisma.seoRecommendation.update({
      where: { id: recommendation.id },
      data: { source: "X", priority: "X", effort: "X", kind: "X", status: "X", prState: "X", ciState: "X", integrationState: "X" },
    });
    expect(store.toRecommendation(row)).toMatchObject({
      source: "SUPERVISOR",
      priority: "MEDIUM",
      effort: "MEDIUM",
      kind: "EXTERNAL_MANUAL",
      status: "PROPOSED",
      prState: null,
      ciState: null,
      integrationState: null,
    });
  });

  it("filtre par site, statut, priorité, type, source et recherche", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const r1 = await store.upsertRecommendation(cand(a.id, { key: "k1", title: "Réparer les liens cassés", priority: "HIGH", source: "AUDIT", kind: "CODE", pageUrl: "https://a.com/Blog" }), T0);
    const r2 = await store.upsertRecommendation(cand(a.id, { key: "k2", title: "Écrire un article", detail: "Sujet : LOGICIEL immo", priority: "LOW", source: "IDEA", kind: "WORDPRESS_DRAFT" }), T0);
    const r3 = await store.upsertRecommendation(cand(b.id, { key: "k3", title: "Créer un profil", priority: "MEDIUM", source: "AGENT", kind: "EXTERNAL_MANUAL" }), T0);
    await setStatus(r3.recommendation.id, "APPROVED");
    const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();

    expect(ids(await store.listRecommendations({}))).toEqual([r1, r2, r3].map((r) => r.recommendation.id).sort());
    expect(ids(await store.listRecommendations({ siteIds: [a.id] }))).toEqual([r1, r2].map((r) => r.recommendation.id).sort());
    expect(ids(await store.listRecommendations({ siteIds: [a.id, b.id] }))).toHaveLength(3);
    expect(ids(await store.listRecommendations({ statuses: ["APPROVED"] }))).toEqual([r3.recommendation.id]);
    expect(ids(await store.listRecommendations({ priorities: ["HIGH", "LOW"] }))).toEqual([r1, r2].map((r) => r.recommendation.id).sort());
    expect(ids(await store.listRecommendations({ kinds: ["WORDPRESS_DRAFT"] }))).toEqual([r2.recommendation.id]);
    expect(ids(await store.listRecommendations({ sources: ["AUDIT", "AGENT"] }))).toEqual([r1, r3].map((r) => r.recommendation.id).sort());
    expect(ids(await store.listRecommendations({ search: "liens" }))).toEqual([r1.recommendation.id]);
    expect(ids(await store.listRecommendations({ search: "logiciel" }))).toEqual([r2.recommendation.id]); // détail, casse ignorée
    expect(ids(await store.listRecommendations({ search: "a.com/blog" }))).toEqual([r1.recommendation.id]); // adresse de page
    expect(ids(await store.listRecommendations({ search: "introuvable" }))).toEqual([]);
    expect(ids(await store.listRecommendations({ siteIds: [b.id], statuses: ["PROPOSED"] }))).toEqual([]);
  });

  it("un tableau vide fourni ne renvoie rien (et non tous)", async () => {
    const site = await mkSite();
    await store.upsertRecommendation(cand(site.id), T0);
    for (const filter of [{ siteIds: [] }, { statuses: [] }, { priorities: [] }, { kinds: [] }, { sources: [] }]) {
      expect(await store.listRecommendations(filter)).toEqual({ items: [], total: 0 });
    }
  });

  it("trie par priorité (HIGH, MEDIUM, LOW puis plus récent) et reste correct avec la pagination", async () => {
    const site = await mkSite();
    // 8 lignes : priorité et date de dernière vue croisées pour détecter un tri alphabétique ou non paginé correctement.
    const spec: Array<[string, RecommendationPriority, number]> = [
      ["l1", "LOW", 1],
      ["m1", "MEDIUM", 2],
      ["h1", "HIGH", 3],
      ["l2", "LOW", 4],
      ["h2", "HIGH", 5],
      ["m2", "MEDIUM", 6],
      ["h3", "HIGH", 1],
      ["m3", "MEDIUM", 7],
    ];
    for (const [key, priority, day] of spec) {
      await store.upsertRecommendation(cand(site.id, { key, title: key, priority }), new Date(Date.UTC(2026, 9, day)));
    }
    const expected = ["h2", "h1", "h3", "m3", "m2", "m1", "l2", "l1"];

    const all = await store.listRecommendations({ sort: "priority" });
    expect(all.total).toBe(8);
    expect(all.items.map((i) => i.title)).toEqual(expected);
    expect((await store.listRecommendations({})).items.map((i) => i.title)).toEqual(expected); // tri par défaut

    const pages: string[] = [];
    for (let offset = 0; offset < 9; offset += 3) {
      const page = await store.listRecommendations({ sort: "priority", limit: 3, offset });
      expect(page.total).toBe(8);
      pages.push(...page.items.map((i) => i.title));
    }
    expect(pages).toEqual(expected);
    expect((await store.listRecommendations({ limit: 3, offset: 20 })).items).toEqual([]);
  });

  it("trie par récence décroissante, avec pagination et total", async () => {
    const site = await mkSite();
    for (let day = 1; day <= 7; day++) {
      await store.upsertRecommendation(
        cand(site.id, { key: `k${day}`, title: `r${day}`, priority: day % 2 ? "LOW" : "HIGH" }),
        new Date(Date.UTC(2026, 9, day)),
      );
    }
    const page1 = await store.listRecommendations({ sort: "recent", limit: 3, offset: 0 });
    const page2 = await store.listRecommendations({ sort: "recent", limit: 3, offset: 3 });
    const page3 = await store.listRecommendations({ sort: "recent", limit: 3, offset: 6 });
    expect([...page1.items, ...page2.items, ...page3.items].map((i) => i.title)).toEqual(["r7", "r6", "r5", "r4", "r3", "r2", "r1"]);
    expect(page1.total).toBe(7);
    expect(page3.items).toHaveLength(1);
  });

  it("le total est le nombre de lignes avant pagination et la limite est plafonnée à 200", async () => {
    const site = await mkSite();
    await db.prisma.seoRecommendation.createMany({
      data: Array.from({ length: 205 }, (_, i) => ({ siteId: site.id, source: "AUDIT", fingerprint: `fp-${i}`, title: `t${i}` })),
    });
    const capped = await store.listRecommendations({ limit: 1000 });
    expect(capped.items).toHaveLength(200);
    expect(capped.total).toBe(205);
    expect((await store.listRecommendations({})).items).toHaveLength(50);
    expect((await store.listRecommendations({ sort: "recent", limit: 1000 })).items).toHaveLength(200);
  });

  it("countByStatus renvoie tous les statuts, 0 par défaut, et respecte les sites", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const r1 = await store.upsertRecommendation(cand(a.id, { key: "k1" }), T0);
    await store.upsertRecommendation(cand(a.id, { key: "k2" }), T0);
    const r3 = await store.upsertRecommendation(cand(b.id, { key: "k3" }), T0);
    await setStatus(r1.recommendation.id, "DISMISSED");
    await setStatus(r3.recommendation.id, "DISMISSED");

    const all = await store.countByStatus();
    expect(Object.keys(all)).toHaveLength(14);
    expect(all).toMatchObject({ PROPOSED: 1, DISMISSED: 2, APPROVED: 0, FAILED: 0, DONE: 0 });
    expect(await store.countByStatus([a.id])).toMatchObject({ PROPOSED: 1, DISMISSED: 1 });
    expect(Object.values(await store.countByStatus([]))).toEqual(Array(14).fill(0));
  });
});

describe("décisions et déplacements", () => {
  it("approuve (decidedAt posé), rejette puis rouvre", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const approved = await store.approveRecommendation(recommendation.id, T1);
    expect(approved).toMatchObject({ status: "APPROVED", decidedAt: T1 });

    const other = await store.upsertRecommendation(cand(site.id, { key: "autre" }), T0);
    const dismissed = await store.dismissRecommendation(other.recommendation.id, { reason: "Hors sujet pour ce site", now: T1 });
    expect(dismissed).toMatchObject({ status: "DISMISSED", decidedAt: T1, dismissReason: "Hors sujet pour ce site" });
    const reopened = await store.reopenRecommendation(other.recommendation.id, T2);
    expect(reopened).toMatchObject({ status: "PROPOSED", dismissReason: null });
    expect((await store.getRecommendation(other.recommendation.id))?.status).toBe("PROPOSED");
  });

  it("refuse une transition interdite sans rien écrire", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await expect(store.moveRecommendation(recommendation.id, "MERGED", { lastError: "x" })).rejects.toBeInstanceOf(statuts.TransitionRefusee);
    await expect(store.reopenRecommendation(recommendation.id)).rejects.toBeInstanceOf(statuts.TransitionRefusee);
    const row = await store.getRecommendation(recommendation.id);
    expect(row).toMatchObject({ status: "PROPOSED", lastError: null, decidedAt: null });
    expect(row?.updatedAt).toEqual(recommendation.updatedAt);
  });

  it("lève une erreur française pour une recommandation introuvable", async () => {
    await expect(store.approveRecommendation("inconnue")).rejects.toBeInstanceOf(store.RecommendationIntrouvable);
    await expect(store.approveRecommendation("inconnue")).rejects.toThrow(/introuvable/);
    await expect(store.linkClaudeRun("inconnue", null)).rejects.toBeInstanceOf(store.RecommendationIntrouvable);
  });

  it("contrôle optimiste : de deux déplacements concurrents depuis le même statut, un seul réussit", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const outcomes = await Promise.allSettled([store.approveRecommendation(recommendation.id, T1), store.approveRecommendation(recommendation.id, T2)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect([store.StatutModifieEntreTemps, statuts.TransitionRefusee].some((C) => rejected[0].reason instanceof C)).toBe(true);
  });

  it("lève « Le statut a changé entre-temps » quand le statut change entre la lecture et l'écriture", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    // Simule un concurrent : le statut est modifié juste après la lecture de moveRecommendation.
    const real = db.prisma.seoRecommendation.findUnique.bind(db.prisma.seoRecommendation);
    let first = true;
    const spy = (db.prisma.seoRecommendation as { findUnique: unknown }).findUnique;
    (db.prisma.seoRecommendation as { findUnique: unknown }).findUnique = (async (args: Parameters<typeof real>[0]) => {
      const result = await real(args);
      if (first) {
        first = false;
        await db.prisma.seoRecommendation.updateMany({ where: { id: recommendation.id }, data: { status: "DISMISSED" } });
      }
      return result;
    }) as unknown;
    try {
      await expect(store.approveRecommendation(recommendation.id)).rejects.toThrow("Le statut a changé entre-temps, rechargez");
    } finally {
      (db.prisma.seoRecommendation as { findUnique: unknown }).findUnique = spy;
    }
    expect((await store.getRecommendation(recommendation.id))?.status).toBe("DISMISSED");
  });

  it("markFailed passe en FAILED et borne lastError", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.approveRecommendation(recommendation.id, T1);
    const failed = await store.markFailed(recommendation.id, "e".repeat(ERRORS_MAX_CHARS + 500), T2);
    expect(failed.status).toBe("FAILED");
    expect(failed.lastError).toHaveLength(ERRORS_MAX_CHARS);
    const retried = await store.moveRecommendation(recommendation.id, "APPROVED", { lastError: null }, T2);
    expect(retried).toMatchObject({ status: "APPROVED", lastError: null });
  });

  it("markFailed masque un jeton ghp_… et une URL https://x-access-token:…@github.com avant de borner", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.approveRecommendation(recommendation.id, T1);
    const jeton = "ghp_" + "a1B2c3D4e5F6g7H8i9J0".repeat(2);
    const message = `push refusé : https://x-access-token:${jeton}@github.com/o/r.git ; GITHUB_TOKEN=${jeton} ; mot de passe: MOT_DE_PASSE=hunter2hunter2`;
    const failed = await store.markFailed(recommendation.id, message, T2);
    expect(failed.lastError).not.toContain(jeton);
    expect(failed.lastError).not.toContain("hunter2hunter2");
    expect(failed.lastError).toContain("https://[masqué]@github.com/o/r.git");
    // le masquage précède la borne : un secret coupé en deux par la borne ne reste jamais à moitié visible
    const long = "x".repeat(ERRORS_MAX_CHARS - 10) + ` ${jeton}`;
    const again = await store.moveRecommendation(recommendation.id, "APPROVED", {}, T2);
    expect(again.status).toBe("APPROVED");
    const failed2 = await store.markFailed(recommendation.id, long, T2);
    expect((failed2.lastError ?? "").length).toBeLessThanOrEqual(ERRORS_MAX_CHARS);
    expect(failed2.lastError).not.toContain("ghp_");
  });

  it("moveRecommendation écrit les champs de suivi fournis et refuse les valeurs invalides", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.approveRecommendation(recommendation.id, T0);
    const moved = await store.moveRecommendation(recommendation.id, "IN_PROGRESS", { prState: "OPEN", ciState: "PENDING" });
    expect(moved).toMatchObject({ status: "IN_PROGRESS", prState: "OPEN", ciState: "PENDING" });
    await expect(store.moveRecommendation(recommendation.id, "PR_OPEN", { prState: "BIZARRE" as never })).rejects.toBeInstanceOf(
      store.ValeurRecommandationInvalide,
    );
    expect((await store.getRecommendation(recommendation.id))?.status).toBe("IN_PROGRESS");
  });
});

describe("recommandation résolue d'elle-même (RESOLVED)", () => {
  it("resolveRecommendation passe PROPOSED en RESOLVED sans poser decidedAt", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const resolved = await store.resolveRecommendation(recommendation.id, T1);
    expect(resolved).toMatchObject({ status: "RESOLVED", decidedAt: null });
  });

  it("refuse RESOLVED depuis un statut en cours", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.approveRecommendation(recommendation.id, T1);
    await expect(store.resolveRecommendation(recommendation.id)).rejects.toBeInstanceOf(statuts.TransitionRefusee);
  });

  it("un nouveau dépôt ROUVRE une recommandation RESOLVED (PROPOSED) et rafraîchit son texte", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id, { detail: "ancien" }), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    const again = await store.upsertRecommendation(cand(site.id, { title: "Titre neuf", detail: "nouveau" }), T2);
    expect(again).toMatchObject({ created: false, reopened: true });
    expect(again.recommendation).toMatchObject({ status: "PROPOSED", title: "Titre neuf", detail: "nouveau", seenCount: 2, lastSeenAt: T2, decidedAt: null });
  });

  it("ne rouvre pas une RESOLVED « rien à modifier » : statut, texte et lastError conservés, seenCount avance", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id, { detail: "ancien" }), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    const lastError = `${NO_CHANGE_PREFIX} : la page est déjà conforme.`;
    await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { lastError } });
    const again = await store.upsertRecommendation(cand(site.id, { title: "Titre neuf", detail: "nouveau" }), T2);
    expect(again).toMatchObject({ created: false, reopened: false });
    expect(again.recommendation).toMatchObject({ status: "RESOLVED", detail: "ancien", lastError, seenCount: 2, lastSeenAt: T2 });
    expect(again.recommendation.title).not.toBe("Titre neuf");
  });

  it("la garde « rien à modifier » est bornée : rouverte (lastError effacé) 30 jours après la dernière exécution", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { lastError: `${NO_CHANGE_PREFIX} : déjà conforme.` } });
    const lastRun = new Date(T1.getTime());
    await db.prisma.seoActionRun.create({ data: { recommendationId: recommendation.id, kind: "CODE", status: "SUCCEEDED", startedAt: lastRun, finishedAt: lastRun } });
    const justBefore = new Date(lastRun.getTime() + (NO_CHANGE_GUARD_DAYS - 1) * 86_400_000);
    expect((await store.upsertRecommendation(cand(site.id), justBefore)).recommendation.status).toBe("RESOLVED");
    const after = new Date(lastRun.getTime() + (NO_CHANGE_GUARD_DAYS + 1) * 86_400_000);
    const reopened = await store.upsertRecommendation(cand(site.id), after);
    expect(reopened).toMatchObject({ reopened: true });
    expect(reopened.recommendation).toMatchObject({ status: "PROPOSED", lastError: null });
  });

  it("une RESOLVED « aucune modification faite » (sans marqueur confirmé) est rouverte tout de suite", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { lastError: `${NO_CHANGE_UNCONFIRMED_PREFIX} : résumé libre` } });
    const again = await store.upsertRecommendation(cand(site.id), T2);
    expect(again).toMatchObject({ reopened: true });
    expect(again.recommendation).toMatchObject({ status: "PROPOSED", lastError: null });
  });

  it("la rouverture à la main RESOLVED -> PROPOSED efface lastError", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { lastError: `${NO_CHANGE_PREFIX} : déjà conforme.` } });
    const reopened = await store.reopenRecommendation(recommendation.id, T2);
    expect(reopened).toMatchObject({ status: "PROPOSED", lastError: null });
  });

  it("une RESOLVED ordinaire (lastError null) est toujours rouverte", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    const again = await store.upsertRecommendation(cand(site.id), T2);
    expect(again).toMatchObject({ reopened: true });
    expect(again.recommendation.status).toBe("PROPOSED");
  });

  it("un dépôt sur une recommandation PROPOSED ne la signale pas comme rouverte", async () => {
    const site = await mkSite();
    await store.upsertRecommendation(cand(site.id), T0);
    const again = await store.upsertRecommendation(cand(site.id), T1);
    expect(again.reopened).toBe(false);
  });

  it.each<RecommendationStatus>(["DISMISSED", "DONE", "MERGED"])("ne rouvre jamais une recommandation %s", async (status) => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await setStatus(recommendation.id, status);
    const again = await store.upsertRecommendation(cand(site.id), T1);
    expect(again).toMatchObject({ reopened: false });
    expect(again.recommendation.status).toBe(status);
  });

  it("RESOLVED peut être rejetée à la main", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    await store.resolveRecommendation(recommendation.id, T1);
    expect(await store.dismissRecommendation(recommendation.id, { now: T2 })).toMatchObject({ status: "DISMISSED", decidedAt: T2 });
  });
});

describe("motif de rejet et branche d'intégration", () => {
  it("dismissRecommendation pose le motif (masqué, borné à 500) ; sans motif il reste vide ; reopen l'efface", async () => {
    const site = await mkSite();
    const a = await store.upsertRecommendation(cand(site.id, { key: "a" }), T0);
    expect((await store.dismissRecommendation(a.recommendation.id)).dismissReason).toBeNull();
    await store.reopenRecommendation(a.recommendation.id);

    const b = await store.upsertRecommendation(cand(site.id, { key: "b" }), T0);
    const long = await store.dismissRecommendation(b.recommendation.id, { reason: "m".repeat(DISMISS_REASON_MAX_CHARS + 100) });
    expect(long.dismissReason).toHaveLength(DISMISS_REASON_MAX_CHARS);
    expect((await store.reopenRecommendation(b.recommendation.id)).dismissReason).toBeNull();

    const c = await store.upsertRecommendation(cand(site.id, { key: "c" }), T0);
    const secret = await store.dismissRecommendation(c.recommendation.id, { reason: "voir GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789" });
    expect(secret.dismissReason).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");

    const d = await store.upsertRecommendation(cand(site.id, { key: "d" }), T0);
    expect((await store.dismissRecommendation(d.recommendation.id, { reason: "   " })).dismissReason).toBeNull();
  });

  it("setIntegration pose la branche d'intégration et la conserve si elle n'est pas fournie", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    expect(recommendation.integrationBranch).toBeNull();
    const a = await store.setIntegration(recommendation.id, { integrationState: "MERGED", integrationBranch: " claude/integration " });
    expect(a.integrationBranch).toBe("claude/integration");
    const b = await store.setIntegration(recommendation.id, { integrationState: "PREVIEW_READY" });
    expect(b.integrationBranch).toBe("claude/integration");
    const c = await store.setIntegration(recommendation.id, { integrationState: "PENDING", integrationBranch: null });
    expect(c.integrationBranch).toBeNull();
  });
});

describe("liens", () => {
  it("rattache un run, une pull request et l'intégration sans changer le statut", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const run = await db.prisma.claudeRun.create({ data: { title: "Run de test" } });

    const withRun = await store.linkClaudeRun(recommendation.id, run.id);
    expect(withRun).toMatchObject({ claudeRunId: run.id, status: "PROPOSED" });

    const withPr = await store.linkPullRequest(recommendation.id, { prUrl: "https://github.com/o/r/pull/12", prNumber: 12, prState: "OPEN", ciState: "PENDING" });
    expect(withPr).toMatchObject({ prUrl: "https://github.com/o/r/pull/12", prNumber: 12, prState: "OPEN", ciState: "PENDING", status: "PROPOSED" });

    const noOverwrite = await store.linkPullRequest(recommendation.id, { prUrl: "https://github.com/o/r/pull/12", prNumber: 12 });
    expect(noOverwrite).toMatchObject({ prState: "OPEN", ciState: "PENDING" });

    const integ = await store.setIntegration(recommendation.id, { integrationState: "PREVIEW_READY", previewUrl: "http://localhost:4010" });
    expect(integ).toMatchObject({ integrationState: "PREVIEW_READY", previewUrl: "http://localhost:4010", status: "PROPOSED" });
    const keepUrl = await store.setIntegration(recommendation.id, { integrationState: "MERGED" });
    expect(keepUrl).toMatchObject({ integrationState: "MERGED", previewUrl: "http://localhost:4010" });
  });

  it("refuse les valeurs hors des listes", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const pr = { prUrl: "https://github.com/o/r/pull/1", prNumber: 1 };
    await expect(store.linkPullRequest(recommendation.id, { ...pr, prState: "X" as never })).rejects.toBeInstanceOf(store.ValeurRecommandationInvalide);
    await expect(store.linkPullRequest(recommendation.id, { ...pr, ciState: "X" as never })).rejects.toBeInstanceOf(store.ValeurRecommandationInvalide);
    await expect(store.linkPullRequest(recommendation.id, { ...pr, prNumber: 0 })).rejects.toBeInstanceOf(store.ValeurRecommandationInvalide);
    await expect(store.setIntegration(recommendation.id, { integrationState: "X" as never })).rejects.toBeInstanceOf(store.ValeurRecommandationInvalide);
    expect(await store.getRecommendation(recommendation.id)).toMatchObject({ prUrl: null, prNumber: null, prState: null, ciState: null, integrationState: null });
  });
});

describe("cascades", () => {
  it("supprime les recommandations avec le site", async () => {
    const site = await mkSite();
    await store.upsertRecommendation(cand(site.id), T0);
    await db.prisma.site.delete({ where: { id: site.id } });
    expect(await db.prisma.seoRecommendation.count()).toBe(0);
  });

  it("met claudeRunId à null à la suppression du run", async () => {
    const site = await mkSite();
    const { recommendation } = await store.upsertRecommendation(cand(site.id), T0);
    const run = await db.prisma.claudeRun.create({ data: { title: "Run éphémère" } });
    await store.linkClaudeRun(recommendation.id, run.id);
    await db.prisma.claudeRun.delete({ where: { id: run.id } });
    const row = await store.getRecommendation(recommendation.id);
    expect(row).not.toBeNull();
    expect(row?.claudeRunId).toBeNull();
  });
});

describe("rejet et pull request GitHub", () => {
  const PR_URL = "https://github.com/acme/site/pull/12";

  async function mkWithPr(over: { status?: RecommendationStatus; prUrl?: string | null; prNumber?: number | null; prState?: string | null; linkedRepo?: string | null } = {}) {
    const site = await mkSite();
    const linkedRepo = over.linkedRepo === undefined ? "acme/site" : over.linkedRepo;
    if (linkedRepo) {
      await db.prisma.projectRepo.deleteMany({ where: { fullName: { in: [linkedRepo, linkedRepo.toLowerCase()] } } });
      const project = await db.prisma.project.create({ data: { name: "P-" + Math.random() } });
      await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: linkedRepo, siteId: site.id } });
    }
    return db.prisma.seoRecommendation.create({
      data: {
        siteId: site.id,
        source: "AUDIT",
        fingerprint: "fp-" + Math.random(),
        title: "Titre",
        kind: "CODE",
        status: over.status ?? "PR_OPEN",
        prUrl: over.prUrl === undefined ? PR_URL : over.prUrl,
        prNumber: over.prNumber === undefined ? 12 : over.prNumber,
        prState: over.prState === undefined ? "OPEN" : over.prState,
        claudeRunId: null,
      },
    });
  }
  const row = (id: string) => db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } });
  const closer = (impl: () => Promise<{ closed: boolean; alreadyClosed: boolean; merged: boolean }> = async () => ({ closed: true, alreadyClosed: false, merged: false })) => vi.fn(impl) as unknown as typeof import("./github").closePullRequest & ReturnType<typeof vi.fn>;

  it("ferme la pull request ouverte avec un commentaire (motif masqué) et passe prState à CLOSED", async () => {
    const r = await mkWithPr();
    const close = closer();
    const res = await store.dismissRecommendationDetailed(r.id, { reason: "Hors sujet ghp_abcdefghijklmnopqrstuvwxyz0123456789", now: T1, github: { closePullRequest: close } });
    expect(close).toHaveBeenCalledTimes(1);
    const [repo, num, opts] = (close as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(repo).toBe("acme/site");
    expect(num).toBe(12);
    expect(opts.comment).toContain("Fermée depuis Mission Control : recommandation rejetée. Motif : Hors sujet");
    expect(opts.comment).not.toContain("ghp_");
    expect(res).toMatchObject({ prClosed: true, prCloseError: null });
    expect(await row(r.id)).toMatchObject({ status: "DISMISSED", prState: "CLOSED" });
  });

  it("pull request déjà fusionnée côté GitHub : prState MERGED, prClosed faux, rejet conservé", async () => {
    const r = await mkWithPr();
    const close = closer(async () => ({ closed: false, alreadyClosed: false, merged: true }));
    const res = await store.dismissRecommendationDetailed(r.id, { now: T1, github: { closePullRequest: close } });
    expect(close).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ prClosed: false, prCloseError: null });
    expect(await row(r.id)).toMatchObject({ status: "DISMISSED", prState: "MERGED" });
  });

  it("pull request d'un autre dépôt que celui du site : non fermée, lastError le dit, rejet conservé", async () => {
    for (const linkedRepo of ["acme/autre", null]) {
      const r = await mkWithPr({ linkedRepo });
      const close = closer();
      const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const res = await store.dismissRecommendationDetailed(r.id, { now: T1, github: { closePullRequest: close } });
        expect(res.prClosed).toBe(false);
        expect(res.prCloseError).toContain("PR hors du dépôt du site");
      } finally {
        spy.mockRestore();
      }
      expect(close).not.toHaveBeenCalled();
      const after = await row(r.id);
      expect(after).toMatchObject({ status: "DISMISSED", prState: "OPEN" });
      expect(after.lastError).toContain("PR hors du dépôt du site");
    }
  });

  it("dépôt du site comparé sans tenir compte de la casse", async () => {
    const r = await mkWithPr({ linkedRepo: "Acme/Site" });
    const close = closer();
    expect((await store.dismissRecommendationDetailed(r.id, { now: T1, github: { closePullRequest: close } })).prClosed).toBe(true);
  });

  it("prState nul et statut IN_PROGRESS avec adresse : fermée aussi ; dismissRecommendation renvoie la recommandation", async () => {
    const r = await mkWithPr({ status: "IN_PROGRESS", prState: null });
    const close = closer();
    const rec = await store.dismissRecommendation(r.id, { now: T1, github: { closePullRequest: close } });
    expect(rec.status).toBe("DISMISSED");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("une recommandation en cours de vérification (VERIFYING) voit aussi sa pull request fermée au rejet", async () => {
    const r = await mkWithPr({ status: "VERIFYING" });
    const close = closer();
    const res = await store.dismissRecommendationDetailed(r.id, { now: T1, github: { closePullRequest: close } });
    expect(res.prClosed).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("échec de la fermeture : le rejet est conservé et la trace est dans lastError", async () => {
    const r = await mkWithPr();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const close = closer(async () => {
      throw new Error("Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.");
    });
    try {
      const res = await store.dismissRecommendationDetailed(r.id, { reason: "Non", now: T1, github: { closePullRequest: close } });
      expect(res.prClosed).toBe(false);
      expect(res.prCloseError).toContain("n°12");
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    const after = await row(r.id);
    expect(after.status).toBe("DISMISSED");
    expect(after.prState).toBe("OPEN");
    expect(after.lastError).toContain("La pull request n°12 n'a pas pu être fermée automatiquement");
    expect(after.lastError).toContain("fermez-la vous-même sur GitHub");
  });

  it("adresse qui n'est pas une pull request github.com : rien n'est fermé", async () => {
    for (const prUrl of ["https://gitlab.com/acme/site/pull/12", "https://github.com/acme/site/issues/12", "https://evil.example/github.com/acme/site/pull/12", "n'importe quoi"]) {
      const r = await mkWithPr({ prUrl });
      const close = closer();
      const res = await store.dismissRecommendationDetailed(r.id, { now: T1, github: { closePullRequest: close } });
      expect(close).not.toHaveBeenCalled();
      expect(res).toMatchObject({ prClosed: null, prCloseError: null });
      expect((await row(r.id)).status).toBe("DISMISSED");
    }
  });

  it("sans pull request, ou pull request déjà fermée/fusionnée : closePullRequest n'est pas appelé", async () => {
    const close = closer();
    const none = await mkWithPr({ prUrl: null, prNumber: null, prState: null });
    const merged = await mkWithPr({ prState: "MERGED" });
    const closed = await mkWithPr({ prState: "CLOSED" });
    for (const r of [none, merged, closed]) await store.dismissRecommendation(r.id, { now: T1, github: { closePullRequest: close } });
    expect(close).not.toHaveBeenCalled();
  });

  it("statut hors cycle d'une pull request (PROPOSED, DISMISSED) : non appelé ; DISMISSED vers DISMISSED refusé", async () => {
    const close = closer();
    const proposed = await mkWithPr({ status: "PROPOSED" });
    await store.dismissRecommendation(proposed.id, { now: T1, github: { closePullRequest: close } });
    const dismissed = await mkWithPr({ status: "DISMISSED" });
    await expect(store.dismissRecommendation(dismissed.id, { github: { closePullRequest: close } })).rejects.toBeInstanceOf(statuts.TransitionRefusee);
    expect(close).not.toHaveBeenCalled();
  });
});

describe("Réessayer : FAILED vers APPROVED", () => {
  it("vide lastError et le suivi, garde claudeRunId", async () => {
    const site = await mkSite();
    const run = await db.prisma.claudeRun.create({ data: { repo: "acme/site", title: "Run" } });
    const r = await db.prisma.seoRecommendation.create({
      data: {
        siteId: site.id,
        source: "AUDIT",
        fingerprint: "fp-r",
        title: "T",
        kind: "CODE",
        status: "FAILED",
        lastError: "boum",
        claudeRunId: run.id,
        prUrl: "https://github.com/acme/site/pull/1",
        prNumber: 1,
        prState: "OPEN",
        ciState: "FAILURE",
        reviewState: "CHANGES_REQUESTED",
        hasConflicts: true,
        fixState: "RUNNING",
        integrationState: "CONFLICT",
        previewUrl: "https://p.example",
        integrationBranch: "int/x",
      },
    });
    const after = await store.moveRecommendation(r.id, "APPROVED", {}, T1);
    expect(after).toMatchObject({ status: "APPROVED", lastError: null, claudeRunId: run.id, prUrl: null, prNumber: null, prState: null, ciState: null, reviewState: null, hasConflicts: null, fixState: null, integrationState: null, previewUrl: null, integrationBranch: null });
  });
});
