import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Dispatcher + journal + état du centre contre une VRAIE base SQLite temporaire. Seul le service d'audit est simulé
 * (pas de Chromium) ; il crée une vraie ligne `SiteAudit` pour que le suivi du run fonctionne de bout en bout.
 */

const audit = vi.hoisted(() => ({ refus: null as null | { status: 400 | 409; message: string; code?: string }, creer: null as null | (() => Promise<string>) }));
vi.mock("@/lib/seo/audit/job-queue", () => ({
  enqueueAudit: vi.fn(async () => {
    if (audit.refus) return { ok: false, ...audit.refus };
    return { ok: true, audit: { id: await audit.creer!() } };
  }),
}));

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let centre: typeof import("./index");
let journal: typeof import("../journal-executions");
let etat: typeof import("../etat");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-lanceurs-"));
  const url = toUrl(join(dir, "lanceurs.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  centre = await import("./index");
  journal = await import("../journal-executions");
  etat = await import("../etat");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteA: { id: string };
let siteB: { id: string };

beforeEach(async () => {
  audit.refus = null;
  await db.prisma.seoCentreExecution.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
  siteA = await db.prisma.site.create({ data: { name: "a", domain: "a.test", scopeValue: "a.test" } });
  siteB = await db.prisma.site.create({ data: { name: "b", domain: "b.test", scopeValue: "b.test", archivedAt: new Date() } });
  audit.creer = async () => (await db.prisma.siteAudit.create({ data: { siteId: siteA.id, status: "QUEUED", trigger: "MANUAL" } })).id;
});

const etatAudit = async () => (await etat.lireEtatCentre({ siteIds: [siteA.id] })).find((e) => e.actionId === "AUDIT_TECHNIQUE")!;

describe("lancerAction : chaîne complète", () => {
  it("lance, journalise, suit le run puis l'état passe EN_FILE -> OK ; site archivé refusé sans bloquer les autres", async () => {
    const r = await centre.lancerAction({ actionId: "AUDIT_TECHNIQUE", siteIds: [siteB.id, siteA.id, "inconnu"], declencheur: "MANUEL" });
    expect(r.map((x) => [x.ok, x.code])).toEqual([[false, "INDISPONIBLE"], [true, undefined], [false, "INDISPONIBLE"]]);
    expect(r[1]).toMatchObject({ siteId: siteA.id, statut: "EN_FILE" });
    const refId = r[1]!.refId!;

    const lignes = await db.prisma.seoCentreExecution.findMany();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ siteId: siteA.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", status: "EN_FILE", refId, attempt: 1 });
    expect(await etatAudit()).toMatchObject({ statut: "EN_FILE", refId });

    await db.prisma.siteAudit.update({ where: { id: refId }, data: { status: "SUCCESS", finishedAt: new Date(), healthScore: 88 } });
    expect(await journal.synchroniserExecutions()).toMatchObject({ misesAJour: 1 });
    expect(await db.prisma.seoCentreExecution.findFirstOrThrow()).toMatchObject({ status: "OK" });
    const e = await etatAudit();
    expect(e.statut).toBe("OK");
    expect(e.dernierSucces).toBeTruthy();
  });

  it("un refus du service (audit déjà actif) : DEJA_EN_COURS, aucune ligne restante", async () => {
    audit.refus = { status: 409, message: "Un audit est déjà en cours ou en file pour ce site.", code: "AUDIT_ALREADY_RUNNING" };
    const r = await centre.lancerAction({ actionId: "AUDIT_TECHNIQUE", siteIds: [siteA.id], declencheur: "MANUEL" });
    expect(r[0]).toMatchObject({ ok: false, code: "DEJA_EN_COURS" });
    expect(await db.prisma.seoCentreExecution.count()).toBe(0);
  });

  it("une erreur inattendue laisse une ligne ECHEC ; la RELANCE suivante a attempt + 1", async () => {
    audit.creer = async () => {
      throw new Error("base cassée : détail interne");
    };
    const r = await centre.lancerAction({ actionId: "AUDIT_TECHNIQUE", siteIds: [siteA.id], declencheur: "AUTO" });
    expect(r[0]).toMatchObject({ ok: false, code: "ERREUR" });
    expect(r[0]!.message).not.toContain("détail interne");
    expect(await db.prisma.seoCentreExecution.findFirstOrThrow()).toMatchObject({ status: "ECHEC", attempt: 1, trigger: "AUTO" });
    expect((await etatAudit()).statut).toBe("ECHEC");

    audit.creer = async () => (await db.prisma.siteAudit.create({ data: { siteId: siteA.id, status: "QUEUED", trigger: "MANUAL" } })).id;
    await centre.lancerAction({ actionId: "AUDIT_TECHNIQUE", siteIds: [siteA.id], declencheur: "RELANCE" });
    const derniere = await journal.derniereExecution(siteA.id, "AUDIT_TECHNIQUE");
    expect(derniere).toMatchObject({ trigger: "RELANCE", attempt: 2, status: "EN_FILE" });
  });

  it("action payante sans plafond : DEVIS_REQUIS, rien d'écrit ; devisAction d'un site inconnu : indisponible", async () => {
    const r = await centre.lancerAction({ actionId: "VISIBILITE_IA", siteIds: [siteA.id], declencheur: "MANUEL" });
    expect(r[0]!.ok).toBe(false);
    expect(["DEVIS_REQUIS", "INDISPONIBLE"]).toContain(r[0]!.code);
    expect(await db.prisma.seoCentreExecution.count()).toBe(0);
    expect(await centre.devisAction("AUDIT_TECHNIQUE", "inconnu")).toMatchObject({ disponible: false, requis: false });
  });
});
