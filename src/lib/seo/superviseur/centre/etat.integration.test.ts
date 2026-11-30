import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CentreActionEtat, CentreActionId } from "./types";

/** État du centre contre une VRAIE base SQLite temporaire. */

const ia = vi.hoisted(() => ({ configured: true }));
/** Search Console : même critère que le lanceur, `sharedGscClient()` (null = non configuré, lève = clé illisible). */
const gsc = vi.hoisted(() => ({ mode: "ok" as "ok" | "absent" | "illisible" }));
vi.mock("@/lib/gsc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/gsc")>();
  return {
    ...real,
    sharedGscClient: () => {
      if (gsc.mode === "illisible") throw new Error("clé illisible");
      return gsc.mode === "absent" ? null : ({} as never);
    },
  };
});
vi.mock("@/lib/seo/ai/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/seo/ai/client")>();
  return {
    ...real,
    getAiState: () => ({ configured: ia.configured, model: "test", message: ia.configured ? null : "L'IA n'est pas configurée : clé absente." }),
  };
});

/** Le pilote SQLite utilisé par l'adaptateur Prisma (copie imbriquée de better-sqlite3), pour compter les requêtes SELECT. */
const requireAdaptateur = createRequire(createRequire(join(process.cwd(), "package.json")).resolve("@prisma/adapter-better-sqlite3"));
type Pilote = { prototype: { prepare: (...a: unknown[]) => unknown } };

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-11-30T12:00:00.000Z");
const ilYa = (min: number) => new Date(NOW.getTime() - min * 60_000);

let dir: string;
let db: typeof import("@/lib/db");
let etat: typeof import("./etat");
let journal: typeof import("./journal-executions");
let registre: typeof import("./registre");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-etat-"));
  const url = toUrl(join(dir, "etat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  etat = await import("./etat");
  journal = await import("./journal-executions");
  registre = await import("./registre");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ENVS = ["PAGESPEED_API_KEY", "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"] as const;
function toutConfigure(): void {
  gsc.mode = "ok";
  process.env.PAGESPEED_API_KEY = "cle";
  process.env.DATAFORSEO_LOGIN = "l";
  process.env.DATAFORSEO_PASSWORD = "p";
  ia.configured = true;
}

beforeEach(async () => {
  const p = db.prisma;
  await p.seoCentreExecution.deleteMany();
  await p.seoSupervisorPass.deleteMany();
  await p.claudeRun.deleteMany();
  await p.site.deleteMany();
  toutConfigure();
});

afterEach(() => {
  for (const k of ENVS) delete process.env[k];
});

const mkSite = (domain: string, extra: { umamiWebsiteId?: string; gscProperty?: string; archivedAt?: Date; createdAt?: Date } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const trouver = (r: CentreActionEtat[], siteId: string, a: CentreActionId) => r.find((e) => e.siteId === siteId && e.actionId === a)!;
const lire = (siteIds?: string[]) => etat.lireEtatCentre({ siteIds, now: NOW });

describe("lireEtatCentre : structure", () => {
  it("un état par site actif et par action, dans l'ordre du registre, sites par date de création", async () => {
    const b = await mkSite("b.test", { createdAt: ilYa(100) });
    const a = await mkSite("a.test", { createdAt: ilYa(200) });
    await mkSite("archive.test", { archivedAt: ilYa(1) });
    const r = await lire();
    expect(r).toHaveLength(2 * registre.CENTRE_ACTIONS_LISTE.length);
    expect(r.slice(0, 11).map((e) => e.siteId)).toEqual(Array(11).fill(a.id));
    expect(r.slice(11).every((e) => e.siteId === b.id)).toBe(true);
    expect(r.slice(0, 11).map((e) => e.actionId)).toEqual(registre.CENTRE_ACTIONS_LISTE.map((d) => d.id));
    expect(trouver(r, a.id, "AUDIT_TECHNIQUE").lienSuivi).toBe(`/seo/${a.id}/audit`);
  });

  it("filtre par siteIds, ignore les inconnus et les archivés", async () => {
    const a = await mkSite("a.test");
    const arch = await mkSite("arch.test", { archivedAt: ilYa(1) });
    await mkSite("b.test");
    const r = await lire([a.id, arch.id, "inconnu"]);
    expect(new Set(r.map((e) => e.siteId))).toEqual(new Set([a.id]));
    expect(await lire(["inconnu"])).toEqual([]);
  });

  it("JAMAIS sans aucune exécution ni run natif", async () => {
    const s = await mkSite("a.test", { umamiWebsiteId: "u", gscProperty: "sc-domain:a.test" });
    const e = trouver(await lire(), s.id, "AUDIT_TECHNIQUE");
    expect(e.statut).toBe("JAMAIS");
    expect(e.derniereExecution).toBeUndefined();
    expect(e.dernierSucces).toBeUndefined();
  });
});

describe("lireEtatCentre : sources", () => {
  it("run natif : le plus récent l'emporte, dernierSucces = dernière fin réussie", async () => {
    const s = await mkSite("a.test");
    await db.prisma.siteAudit.create({ data: { siteId: s.id, status: "SUCCESS", trigger: "MANUAL", queuedAt: ilYa(300), startedAt: ilYa(300), finishedAt: ilYa(290), healthScore: 70, errorCount: 5 } });
    const ko = await db.prisma.siteAudit.create({ data: { siteId: s.id, status: "FAILED", trigger: "MANUAL", queuedAt: ilYa(60), startedAt: ilYa(60), finishedAt: ilYa(55), error: "Site injoignable" } });
    const e = trouver(await lire(), s.id, "AUDIT_TECHNIQUE");
    expect(e).toMatchObject({ statut: "ECHEC", message: "Site injoignable", refId: ko.id });
    expect(e.derniereExecution).toBe(ilYa(60).toISOString());
    expect(e.dernierSucces).toBe(ilYa(290).toISOString());
  });

  it("passage du superviseur : global, appliqué à tous les sites", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    await db.prisma.seoSupervisorPass.create({ data: { startedAt: ilYa(20), finishedAt: ilYa(18), sitesChecked: 2, newRecommendations: 4 } });
    const r = await lire();
    for (const s of [a, b]) {
      expect(trouver(r, s.id, "PASSAGE_SUPERVISEUR")).toMatchObject({ statut: "OK", message: "2 sites, 4 nouvelles recommandations" });
      expect(trouver(r, s.id, "PASSAGE_SUPERVISEUR").dernierSucces).toBe(ilYa(18).toISOString());
    }
  });

  it("agent SEO : relie le run Claude (identifiant Umami) au bon site", async () => {
    const a = await mkSite("a.test", { umamiWebsiteId: "umami-a" });
    const b = await mkSite("b.test", { umamiWebsiteId: "umami-b" });
    await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "umami-a", title: "t", status: "RUNNING", createdAt: ilYa(2) } });
    await db.prisma.claudeRun.create({ data: { kind: "ISSUE", siteId: "umami-b", title: "t", status: "RUNNING" } });
    const r = await lire();
    expect(trouver(r, a.id, "AGENT_SEO").statut).toBe("EN_COURS");
    expect(trouver(r, b.id, "AGENT_SEO").statut).toBe("JAMAIS");
  });

  it("sources à date seule : backlinks, vitesse, idées, relevés de positions", async () => {
    const s = await mkSite("a.test");
    await db.prisma.seoBacklinkSnapshot.create({ data: { siteId: s.id, date: "2026-11-20", createdAt: ilYa(1000) } });
    await db.prisma.seoIdea.create({ data: { siteId: s.id, type: "content", source: "gsc", dedupKey: "k1", title: "Idée", lastSeenAt: ilYa(50) } });
    const r = await lire();
    expect(trouver(r, s.id, "BACKLINKS_RELEVE")).toMatchObject({ statut: "OK", dernierSucces: ilYa(1000).toISOString() });
    expect(trouver(r, s.id, "IDEES_ACTUALISER")).toMatchObject({ statut: "OK", derniereExecution: ilYa(50).toISOString() });
    expect(trouver(r, s.id, "VITESSE_PAGESPEED").statut).toBe("JAMAIS");
  });

  it("journal : ligne sans run natif conservée ; ligne EN_COURS résolue en direct sans écrire en base", async () => {
    const s = await mkSite("a.test");
    // Ligne du journal sans table native (vitesse) : échec.
    const l = await journal.enregistrerExecution({ siteId: s.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(30) });
    await journal.cloreExecution(l.id, { status: "ECHEC", message: "Quota PageSpeed atteint", finishedAt: ilYa(29) });
    // Ligne EN_COURS dont l'audit est en réalité terminé (ancienne que la fenêtre native ? non : résolue via la ligne native).
    const audit = await db.prisma.siteAudit.create({ data: { siteId: s.id, status: "SUCCESS", trigger: "MANUAL", queuedAt: ilYa(10), startedAt: ilYa(10), finishedAt: ilYa(5), healthScore: 88, errorCount: 0 } });
    const ligne = await journal.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", refId: audit.id, startedAt: ilYa(10) });
    // Positions : journal EN_COURS avec refId d'un relevé inconnu : reste EN_COURS (sans run suivable trouvé).
    await journal.enregistrerExecution({ siteId: s.id, actionId: "POSITIONS_RELEVE", trigger: "MANUEL", refId: "999", startedAt: ilYa(1) });

    const r = await lire();
    expect(trouver(r, s.id, "VITESSE_PAGESPEED")).toMatchObject({ statut: "ECHEC", message: "Quota PageSpeed atteint" });
    expect(trouver(r, s.id, "AUDIT_TECHNIQUE")).toMatchObject({ statut: "OK", refId: audit.id, message: "score de santé 88, 0 erreur" });
    expect(trouver(r, s.id, "POSITIONS_RELEVE")).toMatchObject({ statut: "EN_COURS", refId: "999" });
    // Aucune écriture : la ligne du journal est toujours EN_COURS.
    expect((await db.prisma.seoCentreExecution.findUniqueOrThrow({ where: { id: ligne.id } })).status).toBe("EN_COURS");
  });
});

describe("lireEtatCentre : indisponibilités", () => {
  it("raisons par action, et un historique reste renseigné", async () => {
    const s = await mkSite("a.test");
    gsc.mode = "absent";
    delete process.env.PAGESPEED_API_KEY;
    delete process.env.DATAFORSEO_LOGIN;
    ia.configured = false;
    await db.prisma.siteAudit.create({ data: { siteId: s.id, status: "SUCCESS", trigger: "MANUAL", queuedAt: ilYa(10), finishedAt: ilYa(9) } });
    await db.prisma.seoAiVisibilityRun.create({ data: { siteId: s.id, state: "DONE", startedAt: ilYa(40), finishedAt: ilYa(39) } });
    const r = await lire();
    const raison = (a: CentreActionId) => trouver(r, s.id, a).raisonIndisponible;
    expect(raison("SEARCH_CONSOLE_SYNC")).toBe("Aucune propriété Search Console liée");
    expect(raison("AGENT_SEO")).toBe("Aucun site Umami lié");
    expect(raison("VITESSE_PAGESPEED")).toBe("Clé PageSpeed absente");
    expect(raison("POSITIONS_RELEVE")).toBe("DataForSEO n'est pas configuré sur le serveur");
    expect(raison("BACKLINKS_RELEVE")).toBe("DataForSEO n'est pas configuré sur le serveur");
    expect(raison("RAPPORTS_PRODUIRE")).toBe("Aucun modèle de rapport configuré");
    expect(raison("VISIBILITE_IA")).toContain("IA");
    expect(raison("AUDIT_TECHNIQUE")).toBeUndefined();
    const ia2 = trouver(r, s.id, "VISIBILITE_IA");
    expect(ia2.statut).toBe("INDISPONIBLE");
    expect(ia2.dernierSucces).toBe(ilYa(39).toISOString());
    expect(ia2.derniereExecution).toBe(ilYa(40).toISOString());
  });

  it("Search Console : propriété liée mais clés serveur absentes ; tout configuré -> disponible", async () => {
    const s = await mkSite("a.test", { gscProperty: "sc-domain:a.test", umamiWebsiteId: "u" });
    gsc.mode = "absent";
    expect(trouver(await lire(), s.id, "SEARCH_CONSOLE_SYNC").raisonIndisponible).toBe("Search Console n'est pas configuré sur le serveur");
    gsc.mode = "illisible"; // clé illisible = non configuré, comme dans le lanceur
    expect(trouver(await lire(), s.id, "SEARCH_CONSOLE_SYNC").statut).toBe("INDISPONIBLE");
    gsc.mode = "ok";
    const r = await lire();
    expect(trouver(r, s.id, "SEARCH_CONSOLE_SYNC").statut).toBe("JAMAIS");
    expect(trouver(r, s.id, "AGENT_SEO").statut).toBe("JAMAIS");
  });

  it("ligne EN_COURS sans refId plus vieille que la péremption : affichée ECHEC « interrompue » sans écrire en base ; récente : EN_COURS", async () => {
    const s = await mkSite("a.test");
    const t = await mkSite("b.test");
    const vieille = await journal.enregistrerExecution({ siteId: s.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(4 * 60) });
    await journal.enregistrerExecution({ siteId: t.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(30) });
    const r = await lire();
    expect(trouver(r, s.id, "VITESSE_PAGESPEED")).toMatchObject({ statut: "ECHEC" });
    expect(trouver(r, s.id, "VITESSE_PAGESPEED").message).toContain("interrompue");
    expect(trouver(r, t.id, "VITESSE_PAGESPEED").statut).toBe("EN_COURS");
    expect((await db.prisma.seoCentreExecution.findUniqueOrThrow({ where: { id: vieille.id } })).status).toBe("EN_COURS");
  });

  it("un run en cours reste affiché tel quel même si l'action est indisponible", async () => {
    const s = await mkSite("a.test");
    await db.prisma.seoSyncRun.create({ data: { siteId: s.id, source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: ilYa(2) } });
    const e = trouver(await lire(), s.id, "SEARCH_CONSOLE_SYNC");
    expect(e.statut).toBe("EN_COURS");
    expect(e.raisonIndisponible).toBeUndefined();
  });
});

describe("lireEtatCentre : volume", () => {
  it("30 sites x 11 actions avec données : requêtes bornées et durée raisonnable", async () => {
    const sites = [];
    for (let i = 0; i < 30; i++) sites.push(await mkSite(`s${i}.test`, { umamiWebsiteId: `um-${i}`, gscProperty: `sc-domain:s${i}.test` }));
    const p = db.prisma;
    await p.seoSupervisorPass.create({ data: { startedAt: ilYa(20), finishedAt: ilYa(19), sitesChecked: 30 } });
    await p.siteAudit.createMany({ data: sites.map((s, i) => ({ siteId: s.id, status: "SUCCESS" as const, trigger: "MANUAL" as const, finishedAt: ilYa(10 + i), healthScore: 80 })) });
    await p.seoSyncRun.createMany({ data: sites.map((s) => ({ siteId: s.id, source: "GSC" as const, kind: "DAILY" as const, status: "SUCCESS" as const, finishedAt: ilYa(3) })) });
    await p.seoPageOriginalityScan.createMany({ data: sites.map((s) => ({ siteId: s.id, status: "DONE", origin: "audit", finishedAt: ilYa(4) })) });
    await p.seoAiVisibilityRun.createMany({ data: sites.map((s) => ({ siteId: s.id, state: "DONE", finishedAt: ilYa(5) })) });
    await p.claudeRun.createMany({ data: sites.map((_, i) => ({ kind: "SEO_AUDIT" as const, siteId: `um-${i}`, title: "t", status: "SUCCESS" as const, finishedAt: ilYa(6) })) });
    await p.seoBacklinkSnapshot.createMany({ data: sites.map((s) => ({ siteId: s.id, date: "2026-11-01" })) });
    await p.seoIdea.createMany({ data: sites.map((s, i) => ({ siteId: s.id, type: "content", source: "gsc", dedupKey: `k${i}`, title: "i" })) });
    await p.seoCentreExecution.createMany({
      data: sites.flatMap((s) =>
        registre.CENTRE_ACTIONS_LISTE.map((d) => ({ siteId: s.id, actionId: d.id, trigger: "AUTO", status: "OK", startedAt: ilYa(60), finishedAt: ilYa(59) })),
      ),
    });

    let requetes = 0;
    const Pilote = requireAdaptateur("better-sqlite3") as Pilote;
    const original = Pilote.prototype.prepare;
    const espion = vi.spyOn(Pilote.prototype, "prepare").mockImplementation(function (this: unknown, ...args: unknown[]) {
      if (/^\s*select/i.test(String(args[0]))) requetes++;
      return original.apply(this, args);
    });
    const debut = Date.now();
    let r: CentreActionEtat[];
    try {
      r = await lire();
    } finally {
      espion.mockRestore();
    }
    const duree = Date.now() - debut;
    expect(r).toHaveLength(30 * 11);
    expect(requetes).toBeGreaterThan(5);
    expect(requetes).toBeLessThanOrEqual(60);
    expect(duree).toBeLessThan(3000);
    expect(trouver(r, sites[0]!.id, "AUDIT_TECHNIQUE").statut).toBe("OK");
    expect(trouver(r, sites[29]!.id, "AGENT_SEO").statut).toBe("OK");
  }, 60_000);
});
