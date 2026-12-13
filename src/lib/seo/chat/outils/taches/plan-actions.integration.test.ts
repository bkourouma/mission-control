import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";

/** Outils du plan d'actions SEO contre une VRAIE base SQLite temporaire (migrations réelles) : les écritures passent par les services. */

let dir: string;
let db: typeof import("@/lib/db");
// Importé APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./plan-actions");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-plan-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./plan-actions");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => erreurConsole.mockRestore());

beforeEach(async () => {
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (nom: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name: nom, domain: `${nom.toLowerCase()}.com`, scopeValue: `${nom.toLowerCase()}.com`, country: "ci", language: "fr", ...extra } });

const ilYa = (min: number) => new Date(Date.now() - min * 60_000);

function contexte(siteId: string | null, partiel: Partial<ContexteOutil> = {}): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => new Date(), conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null, ...partiel };
}

/** Le chemin du moteur : analyse -> confirmation -> exécution (si aucune confirmation n'est demandée). */
async function appeler(outil: OutilChat, entrees: unknown, ctx: ContexteOutil) {
  const analyse = analyserArguments(outil, entrees);
  if (!analyse.ok) return { etape: "analyse" as const, analyse };
  const evaluation = await evaluerConfirmation(outil, analyse.entrees, ctx);
  if (evaluation.refus) return { etape: "refus" as const, analyse, evaluation };
  if (evaluation.confirmer) return { etape: "confirmation" as const, analyse, evaluation };
  return { etape: "execute" as const, analyse, evaluation, resultat: await lancerOutil(outil, analyse.json, ctx) };
}

/** Exécution après confirmation (entrées enregistrées). */
const executerConfirme = (outil: OutilChat, entrees: unknown, ctx: ContexteOutil) => lancerOutil(outil, JSON.stringify(entrees), { ...ctx, plafondConfirmeUsd: 0 });

const entreeTache = (siteId: string, extra: Record<string, unknown> = {}) => ({
  siteId,
  titre: "Corriger les titres",
  description: null,
  type: "technical",
  priorite: "NORMAL",
  statut: "TODO",
  echeance: null,
  responsable: null,
  page: null,
  motCle: null,
  ...extra,
});

const entreeModif = (siteId: string, tacheId: string, extra: Record<string, unknown> = {}) => ({
  siteId,
  tacheId,
  statut: null,
  titre: null,
  description: null,
  type: null,
  priorite: null,
  echeance: null,
  responsable: null,
  page: null,
  motCle: null,
  effacerEcheance: null,
  effacerDescription: null,
  ...extra,
});

async function mkIdee(siteId: string, extra: Record<string, unknown> = {}) {
  return db.prisma.seoIdea.create({
    data: { siteId, type: "content", source: "gsc", dedupKey: `idea:${siteId}:regle:${Math.random()}`, title: "Enrichir la page services", priority: "high", ...extra },
  });
}

describe("intégrité", () => {
  it("la liste des outils respecte les règles du registre", () => {
    expect(verifierIntegrite(o.OUTILS_PLAN_ACTIONS)).toEqual([]);
    expect(o.OUTILS_PLAN_ACTIONS.map((t) => t.nom)).toEqual([
      "creer_tache",
      "modifier_tache",
      "supprimer_tache",
      "creer_tache_depuis_idee",
      "ecarter_idee_seo",
      "lister_taches_seo",
      "lister_idees_seo",
    ]);
  });
});

describe("creer_tache", () => {
  it("crée la tâche par le service, sans confirmation", async () => {
    const site = await mkSite("Alpha");
    const r = await appeler(o.creerTache, entreeTache(site.id, { description: "Titres trop longs", echeance: "2026-12-20", responsable: "Awa", page: "/services", motCle: "agence seo" }), contexte(site.id));
    expect(r.etape).toBe("execute");
    if (r.etape !== "execute" || !r.resultat.ok) throw new Error("attendu : réussite");
    expect(r.evaluation.coutEstimeUsd).toBe(0);
    expect(r.resultat.resume).toBe("Tâche créée : Corriger les titres");
    expect(r.resultat.texteModele).toContain(`/seo/${site.id}/actions`);
    const lignes = await db.prisma.seoTask.findMany({ where: { siteId: site.id } });
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ title: "Corriger les titres", description: "Titres trop longs", type: "technical", priority: "NORMAL", status: "TODO", dueDate: "2026-12-20", assignee: "Awa", page: "/services", keyword: "agence seo", sourceKind: "manual" });
    expect(r.resultat.texteModele).toContain(lignes[0].id);
    expect(r.resultat.texteModele).toContain('"dejaExistante":false');
  });

  it("statut DONE : la date de fin est posée par le service", async () => {
    const site = await mkSite("Alpha");
    const r = await appeler(o.creerTache, entreeTache(site.id, { statut: "DONE" }), contexte(site.id));
    expect(r.etape).toBe("execute");
    expect((await db.prisma.seoTask.findFirstOrThrow()).completedAt).not.toBeNull();
  });

  it("rejette une entrée invalide (schéma) sans rien écrire", async () => {
    const site = await mkSite("Alpha");
    const ctx = contexte(site.id);
    for (const mauvais of [
      entreeTache(site.id, { titre: "" }),
      entreeTache(site.id, { titre: "x".repeat(201) }),
      entreeTache(site.id, { type: "inconnu" }),
      entreeTache(site.id, { echeance: "2026-02-30" }),
      entreeTache(site.id, { echeance: "demain" }),
      entreeTache(site.id, { description: "x".repeat(5001) }),
      { siteId: site.id, titre: "Sans les autres champs" },
    ]) {
      expect((await appeler(o.creerTache, mauvais, ctx)).etape).toBe("analyse");
    }
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("un titre fait d'espaces est refusé par le service (ENTREES_INVALIDES)", async () => {
    const site = await mkSite("Alpha");
    const r = await appeler(o.creerTache, entreeTache(site.id, { titre: "    " }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: false, code: "ENTREES_INVALIDES" } });
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("site inconnu : INTROUVABLE ; site archivé : INDISPONIBLE", async () => {
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const inconnu = await appeler(o.creerTache, entreeTache("site-inconnu"), contexte(null));
    expect(inconnu).toMatchObject({ etape: "execute", resultat: { ok: false, code: "INTROUVABLE" } });
    const arch = await appeler(o.creerTache, entreeTache(archive.id), contexte(archive.id));
    expect(arch).toMatchObject({ etape: "execute", resultat: { ok: false, code: "INDISPONIBLE" } });
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("site hors du périmètre de la conversation : NON_AUTORISE", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const r = await appeler(o.creerTache, entreeTache(b.id), contexte(a.id));
    expect(r.etape).toBe("refus");
    if (r.etape === "refus") expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("anti-doublon doux : même titre (casse et espaces ignorés) créé il y a moins de 10 minutes", async () => {
    const site = await mkSite("Alpha");
    const ctx = contexte(site.id);
    const premiere = await appeler(o.creerTache, entreeTache(site.id, { titre: "Corriger les titres" }), ctx);
    expect(premiere.etape).toBe("execute");
    const seconde = await appeler(o.creerTache, entreeTache(site.id, { titre: "  corriger   LES titres " }), ctx);
    expect(seconde.etape).toBe("execute");
    if (seconde.etape !== "execute" || !seconde.resultat.ok) throw new Error("attendu : réussite");
    expect(seconde.resultat.texteModele).toContain('"dejaExistante":true');
    expect(seconde.resultat.resume).toMatch(/^Tâche déjà créée/);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("pas de doublon bloqué : tâche ancienne (plus de 10 minutes), terminée, ou d'un autre site", async () => {
    const site = await mkSite("Alpha");
    const autre = await mkSite("Beta");
    const ctx = contexte(site.id);
    await appeler(o.creerTache, entreeTache(site.id), ctx);
    await db.prisma.seoTask.updateMany({ data: { createdAt: ilYa(30) } });
    expect((await appeler(o.creerTache, entreeTache(site.id), ctx)).etape).toBe("execute");
    expect(await db.prisma.seoTask.count({ where: { siteId: site.id } })).toBe(2);

    await db.prisma.seoTask.updateMany({ data: { status: "DONE" } });
    await appeler(o.creerTache, entreeTache(site.id), ctx);
    expect(await db.prisma.seoTask.count({ where: { siteId: site.id } })).toBe(3);

    await appeler(o.creerTache, entreeTache(autre.id), contexte(autre.id));
    expect(await db.prisma.seoTask.count({ where: { siteId: autre.id } })).toBe(1);
  });

  it("limite de 2000 tâches par site : refus propre (INDISPONIBLE)", async () => {
    const site = await mkSite("Alpha");
    await db.prisma.seoTask.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({ siteId: site.id, title: `Tâche ${i}` })) });
    const r = await appeler(o.creerTache, entreeTache(site.id, { titre: "Une de trop" }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: false, code: "INDISPONIBLE" } });
    expect(await db.prisma.seoTask.count()).toBe(2000);
  }, 60_000);
});

describe("modifier_tache", () => {
  async function creer(siteId: string, extra: Record<string, unknown> = {}) {
    return db.prisma.seoTask.create({ data: { siteId, title: "Ancien titre", description: "Détail", dueDate: "2026-12-30", assignee: "Awa", ...extra } });
  }

  it("modifie seulement les champs fournis (null = inchangé), sans confirmation", async () => {
    const site = await mkSite("Alpha");
    const t = await creer(site.id);
    const r = await appeler(o.modifierTache, entreeModif(site.id, t.id, { titre: "Nouveau titre", priorite: "HIGH" }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
    const apres = await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(apres).toMatchObject({ title: "Nouveau titre", priority: "HIGH", description: "Détail", dueDate: "2026-12-30", assignee: "Awa", status: "TODO" });
  });

  it("statut DONE pose la date de fin ; rouvrir la retire", async () => {
    const site = await mkSite("Alpha");
    const t = await creer(site.id);
    await appeler(o.modifierTache, entreeModif(site.id, t.id, { statut: "DONE" }), contexte(site.id));
    expect((await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } })).completedAt).not.toBeNull();
    await appeler(o.modifierTache, entreeModif(site.id, t.id, { statut: "DOING" }), contexte(site.id));
    expect((await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } })).completedAt).toBeNull();
  });

  it("effacerEcheance et effacerDescription retirent la valeur", async () => {
    const site = await mkSite("Alpha");
    const t = await creer(site.id);
    const r = await appeler(o.modifierTache, entreeModif(site.id, t.id, { effacerEcheance: true, effacerDescription: true }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
    expect(await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ dueDate: null, description: null, title: "Ancien titre" });
  });

  it("effacer + nouvelle valeur du même champ : ENTREES_INVALIDES", async () => {
    const site = await mkSite("Alpha");
    const t = await creer(site.id);
    const r = await appeler(o.modifierTache, entreeModif(site.id, t.id, { effacerEcheance: true, echeance: "2027-01-01" }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: false, code: "ENTREES_INVALIDES" } });
    expect((await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } })).dueDate).toBe("2026-12-30");
  });

  it("tous les champs à null (ou effacements à false) : ENTREES_INVALIDES", async () => {
    const site = await mkSite("Alpha");
    const t = await creer(site.id);
    for (const e of [entreeModif(site.id, t.id), entreeModif(site.id, t.id, { effacerEcheance: false, effacerDescription: false })]) {
      expect(await appeler(o.modifierTache, e, contexte(site.id))).toMatchObject({ etape: "execute", resultat: { ok: false, code: "ENTREES_INVALIDES" } });
    }
  });

  it("entrée invalide (schéma) : statut inconnu, échéance invalide, titre trop long", async () => {
    const site = await mkSite("Alpha");
    const ctx = contexte(site.id);
    for (const extra of [{ statut: "FINI" }, { echeance: "2026-13-01" }, { titre: "x".repeat(201) }, { titre: "" }]) {
      expect((await appeler(o.modifierTache, entreeModif(site.id, "t", extra), ctx)).etape).toBe("analyse");
    }
  });

  it("tâche inconnue ou d'un autre site : INTROUVABLE ; site archivé : INDISPONIBLE ; hors périmètre : NON_AUTORISE", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const tb = await creer(b.id);
    const ta = await creer(archive.id);
    expect(await appeler(o.modifierTache, entreeModif(a.id, "inconnue", { titre: "X" }), contexte(a.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect(await appeler(o.modifierTache, entreeModif(a.id, tb.id, { titre: "X" }), contexte(a.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect(await appeler(o.modifierTache, entreeModif(archive.id, ta.id, { titre: "X" }), contexte(archive.id))).toMatchObject({ resultat: { ok: false, code: "INDISPONIBLE" } });
    const refus = await appeler(o.modifierTache, entreeModif(b.id, tb.id, { titre: "X" }), contexte(a.id));
    expect(refus.etape).toBe("refus");
    expect((await db.prisma.seoTask.findUniqueOrThrow({ where: { id: tb.id } })).title).toBe("Ancien titre");
  });
});

describe("supprimer_tache", () => {
  it("exige une confirmation, résumé lu en base, et ne supprime rien avant", async () => {
    const site = await mkSite("Alpha");
    const t = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "Refaire le maillage", dueDate: "2026-12-31", status: "DOING" } });
    const r = await appeler(o.supprimerTache, { siteId: site.id, tacheId: t.id }, contexte(site.id));
    expect(r.etape).toBe("confirmation");
    if (r.etape !== "confirmation") return;
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, siteId: site.id });
    expect(r.evaluation.resume).toBe("Supprimer la tâche « Refaire le maillage » (En cours, échéance 2026-12-31) du site Alpha.");
    expect(await db.prisma.seoTask.count()).toBe(1);

    const fait = await executerConfirme(o.supprimerTache, { siteId: site.id, tacheId: t.id }, contexte(site.id));
    expect(fait.ok).toBe(true);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("le titre du résumé est borné ; sans échéance ; mention de l'idée d'origine", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id, { status: "TASKED" });
    const t = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "T".repeat(190), sourceKind: "idea", sourceId: idee.id } });
    const r = await appeler(o.supprimerTache, { siteId: site.id, tacheId: t.id }, contexte(site.id));
    if (r.etape !== "confirmation") throw new Error("confirmation attendue");
    expect(r.evaluation.resume).toContain("…");
    expect(r.evaluation.resume).toContain("sans échéance");
    expect(r.evaluation.resume).toContain("L'idée d'origine redeviendra disponible.");
    expect(r.evaluation.resume.length).toBeLessThan(400);
  });

  it("après confirmation, l'idée d'origine redevient « NEW » (service)", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id, { status: "TASKED" });
    const t = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "Depuis idée", sourceKind: "idea", sourceId: idee.id } });
    const fait = await executerConfirme(o.supprimerTache, { siteId: site.id, tacheId: t.id }, contexte(site.id));
    expect(fait.ok).toBe(true);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idee.id } })).status).toBe("NEW");
  });

  it("tâche ou site inconnu : INTROUVABLE dès la décision ; tâche d'un autre site non supprimable", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const tb = await db.prisma.seoTask.create({ data: { siteId: b.id, title: "De Beta" } });
    const inconnue = await appeler(o.supprimerTache, { siteId: a.id, tacheId: "inconnue" }, contexte(a.id));
    expect(inconnue.etape).toBe("refus");
    if (inconnue.etape === "refus") expect(inconnue.evaluation.refus?.code).toBe("INTROUVABLE");
    const autre = await appeler(o.supprimerTache, { siteId: a.id, tacheId: tb.id }, contexte(a.id));
    expect(autre.etape).toBe("refus");
    const site = await appeler(o.supprimerTache, { siteId: "site-inconnu", tacheId: tb.id }, contexte(null));
    expect(site.etape).toBe("refus");
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("site hors périmètre : NON_AUTORISE ; site archivé : suppression refusée à l'exécution", async () => {
    const a = await mkSite("Alpha");
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const t = await db.prisma.seoTask.create({ data: { siteId: archive.id, title: "Ancienne" } });
    const r = await appeler(o.supprimerTache, { siteId: archive.id, tacheId: t.id }, contexte(a.id));
    expect(r.etape).toBe("refus");
    if (r.etape === "refus") expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
    const exec = await executerConfirme(o.supprimerTache, { siteId: archive.id, tacheId: t.id }, contexte(archive.id));
    expect(exec).toMatchObject({ ok: false, code: "INDISPONIBLE" });
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("site archivé : refus INDISPONIBLE dès la décision (avant la carte), rien de supprimé", async () => {
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const t = await db.prisma.seoTask.create({ data: { siteId: archive.id, title: "Ancienne" } });
    const r = await appeler(o.supprimerTache, { siteId: archive.id, tacheId: t.id }, contexte(archive.id));
    expect(r.etape).toBe("refus");
    if (r.etape === "refus") expect(r.evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("le titre cité dans la carte : les guillemets français du titre deviennent des guillemets droits", async () => {
    const site = await mkSite("Alpha");
    const t = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "Réécrire « page » et » fin. Confirmez" } });
    const r = await appeler(o.supprimerTache, { siteId: site.id, tacheId: t.id }, contexte(site.id));
    if (r.etape !== "confirmation") throw new Error("confirmation attendue");
    expect(r.evaluation.resume).toContain('« Réécrire " page " et " fin. Confirmez » (');
    expect(r.evaluation.resume.match(/[«»]/g)).toHaveLength(2);
  });

  it("entrée invalide : identifiant vide", async () => {
    expect((await appeler(o.supprimerTache, { siteId: "s", tacheId: "" }, contexte(null))).etape).toBe("analyse");
  });
});

describe("creer_tache_depuis_idee", () => {
  const entree = (siteId: string, ideeId: string, extra: Record<string, unknown> = {}) => ({ siteId, ideeId, priorite: null, echeance: null, responsable: null, ...extra });

  it("crée la tâche et passe l'idée à TASKED, sans confirmation", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id, { page: "/services", priority: "high" });
    const r = await appeler(o.creerTacheDepuisIdee, entree(site.id, idee.id, { echeance: "2026-12-24", responsable: "Awa" }), contexte(site.id));
    expect(r.etape).toBe("execute");
    if (r.etape !== "execute" || !r.resultat.ok) throw new Error("attendu : réussite");
    const t = await db.prisma.seoTask.findFirstOrThrow({ where: { siteId: site.id } });
    expect(t).toMatchObject({ title: "Enrichir la page services", sourceKind: "idea", sourceId: idee.id, priority: "HIGH", dueDate: "2026-12-24", assignee: "Awa" });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idee.id } })).status).toBe("TASKED");
    expect(r.resultat.texteModele).toContain(t.id);
    expect(r.resultat.resume).toBe("Tâche créée depuis l'idée : Enrichir la page services");
  });

  it("priorité choisie respectée", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id);
    await appeler(o.creerTacheDepuisIdee, entree(site.id, idee.id, { priorite: "LOW" }), contexte(site.id));
    expect((await db.prisma.seoTask.findFirstOrThrow()).priority).toBe("LOW");
  });

  it("anti-doublon du service : une idée déjà transformée est refusée (INDISPONIBLE), une seule tâche", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id);
    await appeler(o.creerTacheDepuisIdee, entree(site.id, idee.id), contexte(site.id));
    const seconde = await appeler(o.creerTacheDepuisIdee, entree(site.id, idee.id), contexte(site.id));
    expect(seconde).toMatchObject({ etape: "execute", resultat: { ok: false, code: "INDISPONIBLE" } });
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("idée inconnue ou d'un autre site : INTROUVABLE ; entrée invalide ; site archivé ; hors périmètre", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const ib = await mkIdee(b.id);
    const ia = await mkIdee(archive.id);
    expect(await appeler(o.creerTacheDepuisIdee, entree(a.id, "inconnue"), contexte(a.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect(await appeler(o.creerTacheDepuisIdee, entree(a.id, ib.id), contexte(a.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect((await appeler(o.creerTacheDepuisIdee, entree(a.id, ib.id, { echeance: "pas une date" }), contexte(a.id))).etape).toBe("analyse");
    expect(await appeler(o.creerTacheDepuisIdee, entree(archive.id, ia.id), contexte(archive.id))).toMatchObject({ resultat: { ok: false, code: "INDISPONIBLE" } });
    expect((await appeler(o.creerTacheDepuisIdee, entree(b.id, ib.id), contexte(a.id))).etape).toBe("refus");
    expect(await db.prisma.seoTask.count()).toBe(0);
  });
});

describe("ecarter_idee_seo", () => {
  it("écarte puis rétablit une idée, sans confirmation", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id);
    const ecarte = await appeler(o.ecarterIdeeSeo, { siteId: site.id, ideeId: idee.id, statut: "DISMISSED" }, contexte(site.id));
    expect(ecarte).toMatchObject({ etape: "execute", resultat: { ok: true } });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idee.id } })).status).toBe("DISMISSED");
    const retablie = await appeler(o.ecarterIdeeSeo, { siteId: site.id, ideeId: idee.id, statut: "NEW" }, contexte(site.id));
    expect(retablie).toMatchObject({ etape: "execute", resultat: { ok: true } });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idee.id } })).status).toBe("NEW");
  });

  it("idempotent : demander le statut déjà en place est sans effet", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id, { status: "DISMISSED" });
    const r = await appeler(o.ecarterIdeeSeo, { siteId: site.id, ideeId: idee.id, statut: "DISMISSED" }, contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
  });

  it("idée déjà transformée en tâche : INDISPONIBLE, statut inchangé", async () => {
    const site = await mkSite("Alpha");
    const idee = await mkIdee(site.id, { status: "TASKED" });
    const r = await appeler(o.ecarterIdeeSeo, { siteId: site.id, ideeId: idee.id, statut: "DISMISSED" }, contexte(site.id));
    expect(r).toMatchObject({ resultat: { ok: false, code: "INDISPONIBLE" } });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idee.id } })).status).toBe("TASKED");
  });

  it("entrée invalide, idée inconnue, site archivé, hors périmètre", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const ia = await mkIdee(archive.id);
    const ib = await mkIdee(b.id);
    expect((await appeler(o.ecarterIdeeSeo, { siteId: a.id, ideeId: "x", statut: "TASKED" }, contexte(a.id))).etape).toBe("analyse");
    expect(await appeler(o.ecarterIdeeSeo, { siteId: a.id, ideeId: "inconnue", statut: "NEW" }, contexte(a.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect(await appeler(o.ecarterIdeeSeo, { siteId: archive.id, ideeId: ia.id, statut: "DISMISSED" }, contexte(archive.id))).toMatchObject({ resultat: { ok: false, code: "INDISPONIBLE" } });
    expect((await appeler(o.ecarterIdeeSeo, { siteId: b.id, ideeId: ib.id, statut: "DISMISSED" }, contexte(a.id))).etape).toBe("refus");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: ib.id } })).status).toBe("NEW");
  });
});

describe("lister_taches_seo", () => {
  it("liste les tâches du site, filtres et limite appliqués, sans confirmation", async () => {
    const site = await mkSite("Alpha");
    const autre = await mkSite("Beta");
    await db.prisma.seoTask.createMany({
      data: [
        { siteId: site.id, title: "A", status: "TODO", priority: "HIGH", type: "technical", dueDate: "2026-12-20" },
        { siteId: site.id, title: "B", status: "DONE", priority: "LOW", type: "content" },
        { siteId: site.id, title: "C", status: "TODO", priority: "NORMAL", type: "content" },
        { siteId: autre.id, title: "Autre site", status: "TODO" },
      ],
    });
    const entree = (extra: Record<string, unknown> = {}) => ({ siteId: site.id, statut: null, type: null, priorite: null, limite: null, ...extra });
    const tout = await appeler(o.listerTachesSeo, entree(), contexte(site.id));
    if (tout.etape !== "execute" || !tout.resultat.ok) throw new Error("attendu : réussite");
    expect(tout.evaluation.confirmer).toBe(false);
    expect(tout.resultat.texteModele).toContain('"nombre":3');
    expect(tout.resultat.texteModele).not.toContain("Autre site");
    const filtre = await appeler(o.listerTachesSeo, entree({ statut: "TODO", type: "content" }), contexte(site.id));
    if (filtre.etape !== "execute" || !filtre.resultat.ok) throw new Error("attendu : réussite");
    expect(filtre.resultat.texteModele).toContain('"nombre":1');
    const limite = await appeler(o.listerTachesSeo, entree({ limite: 2 }), contexte(site.id));
    if (limite.etape !== "execute" || !limite.resultat.ok) throw new Error("attendu : réussite");
    expect(limite.resultat.texteModele).toContain('"nombre":2');
    expect(await db.prisma.seoTask.count()).toBe(4);
  });

  it("limite hors bornes refusée ; site inconnu : INTROUVABLE ; hors périmètre : NON_AUTORISE ; site archivé lisible", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const archive = await mkSite("Vieux", { archivedAt: new Date() });
    const entree = (siteId: string, extra: Record<string, unknown> = {}) => ({ siteId, statut: null, type: null, priorite: null, limite: null, ...extra });
    expect((await appeler(o.listerTachesSeo, entree(a.id, { limite: 0 }), contexte(a.id))).etape).toBe("analyse");
    expect((await appeler(o.listerTachesSeo, entree(a.id, { limite: 51 }), contexte(a.id))).etape).toBe("analyse");
    expect(await appeler(o.listerTachesSeo, entree("inconnu"), contexte(null))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect((await appeler(o.listerTachesSeo, entree(b.id), contexte(a.id))).etape).toBe("refus");
    expect(await appeler(o.listerTachesSeo, entree(archive.id), contexte(archive.id))).toMatchObject({ resultat: { ok: true } });
  });
});

describe("lister_idees_seo", () => {
  it("liste les idées du site avec filtres et limite", async () => {
    const site = await mkSite("Alpha");
    const autre = await mkSite("Beta");
    await mkIdee(site.id, { title: "Idée 1", priority: "high", status: "NEW" });
    await mkIdee(site.id, { title: "Idée 2", priority: "low", status: "DISMISSED", type: "technical" });
    await mkIdee(site.id, { title: "Idée 3", priority: "medium", status: "NEW" });
    await mkIdee(autre.id, { title: "Idée d'un autre site" });
    const entree = (extra: Record<string, unknown> = {}) => ({ siteId: site.id, statut: null, type: null, priorite: null, limite: null, ...extra });
    const tout = await appeler(o.listerIdeesSeo, entree(), contexte(site.id));
    if (tout.etape !== "execute" || !tout.resultat.ok) throw new Error("attendu : réussite");
    expect(tout.resultat.texteModele).toContain('"nombre":3');
    expect(tout.resultat.texteModele).not.toContain("autre site");
    const nouvelles = await appeler(o.listerIdeesSeo, entree({ statut: "NEW" }), contexte(site.id));
    if (nouvelles.etape !== "execute" || !nouvelles.resultat.ok) throw new Error("attendu : réussite");
    expect(nouvelles.resultat.texteModele).toContain('"nombre":2');
    const limite = await appeler(o.listerIdeesSeo, entree({ limite: 1, type: "technical" }), contexte(site.id));
    if (limite.etape !== "execute" || !limite.resultat.ok) throw new Error("attendu : réussite");
    expect(limite.resultat.texteModele).toContain('"nombre":1');
    expect(limite.resultat.texteModele).toContain("Idée 2");
  });

  it("site inconnu, hors périmètre, limite invalide", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const entree = (siteId: string, extra: Record<string, unknown> = {}) => ({ siteId, statut: null, type: null, priorite: null, limite: null, ...extra });
    expect(await appeler(o.listerIdeesSeo, entree("inconnu"), contexte(null))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect((await appeler(o.listerIdeesSeo, entree(b.id), contexte(a.id))).etape).toBe("refus");
    expect((await appeler(o.listerIdeesSeo, entree(a.id, { limite: 200 }), contexte(a.id))).etape).toBe("analyse");
  });
});
