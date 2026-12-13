import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";

/** Outils du kanban des projets contre une VRAIE base SQLite temporaire : les écritures passent par `@/lib/projects`. */

let dir: string;
let db: typeof import("@/lib/db");
// Importé APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./kanban");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-kanban-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./kanban");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => erreurConsole.mockRestore());

beforeEach(async () => {
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkProjet = (name = "Refonte site") => db.prisma.project.create({ data: { name } });
const mkCarte = (projectId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.milestone.create({ data: { projectId, title: "Carte", ...extra } });
const ilYa = (min: number) => new Date(Date.now() - min * 60_000);

function contexte(siteId: string | null = null, partiel: Partial<ContexteOutil> = {}): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => new Date(), conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null, ...partiel };
}

async function appeler(outil: OutilChat, entrees: unknown, ctx: ContexteOutil) {
  const analyse = analyserArguments(outil, entrees);
  if (!analyse.ok) return { etape: "analyse" as const, analyse };
  const evaluation = await evaluerConfirmation(outil, analyse.entrees, ctx);
  if (evaluation.refus) return { etape: "refus" as const, analyse, evaluation };
  if (evaluation.confirmer) return { etape: "confirmation" as const, analyse, evaluation };
  return { etape: "execute" as const, analyse, evaluation, resultat: await lancerOutil(outil, analyse.json, ctx) };
}

const executerConfirme = (outil: OutilChat, entrees: unknown, ctx: ContexteOutil) => lancerOutil(outil, JSON.stringify(entrees), { ...ctx, plafondConfirmeUsd: 0 });

const entreeCarte = (projetId: string, extra: Record<string, unknown> = {}) => ({
  projetId,
  titre: "Préparer la maquette",
  description: null,
  colonne: null,
  priorite: null,
  motifBlocage: null,
  echeance: null,
  ...extra,
});

const entreeModif = (carteId: string, extra: Record<string, unknown> = {}) => ({
  carteId,
  titre: null,
  description: null,
  priorite: null,
  motifBlocage: null,
  echeance: null,
  colonne: null,
  position: null,
  ...extra,
});

describe("intégrité", () => {
  it("la liste des outils respecte les règles du registre", () => {
    expect(verifierIntegrite(o.OUTILS_KANBAN)).toEqual([]);
    expect(o.OUTILS_KANBAN.map((t) => t.nom)).toEqual(["creer_carte", "modifier_carte", "supprimer_carte", "lister_cartes_kanban"]);
  });
});

describe("creer_carte", () => {
  it("crée la carte par le service (valeurs par défaut), sans confirmation, avancement recalculé", async () => {
    const p = await mkProjet();
    const r = await appeler(o.creerCarte, entreeCarte(p.id), contexte());
    expect(r.etape).toBe("execute");
    if (r.etape !== "execute" || !r.resultat.ok) throw new Error("attendu : réussite");
    expect(r.evaluation.coutEstimeUsd).toBe(0);
    expect(r.resultat.resume).toBe("Carte créée : Préparer la maquette");
    const c = await db.prisma.milestone.findFirstOrThrow({ where: { projectId: p.id } });
    expect(c).toMatchObject({ title: "Préparer la maquette", status: "TODO", priority: "NORMAL", position: 0, dueDate: null });
    expect(r.resultat.texteModele).toContain(c.id);
    expect(r.resultat.texteModele).toContain(`/projects/${p.id}`);
  });

  it("tous les champs : colonne BLOCKED avec motif, priorité, échéance ; rang en bas de colonne", async () => {
    const p = await mkProjet();
    await mkCarte(p.id, { status: "BLOCKED", position: 0 });
    const r = await appeler(o.creerCarte, entreeCarte(p.id, { description: "Détail", colonne: "BLOCKED", priorite: "URGENT", motifBlocage: "Attente du client", echeance: "2026-12-24" }), contexte());
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
    const c = await db.prisma.milestone.findFirstOrThrow({ where: { projectId: p.id, title: "Préparer la maquette" } });
    expect(c).toMatchObject({ description: "Détail", status: "BLOCKED", priority: "URGENT", blocker: "Attente du client", position: 1 });
    expect(c.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-24");
  });

  it("le motif de blocage est ignoré hors colonne BLOCKED ; DONE met l'avancement à jour", async () => {
    const p = await mkProjet();
    await appeler(o.creerCarte, entreeCarte(p.id, { motifBlocage: "Ignoré" }), contexte());
    expect((await db.prisma.milestone.findFirstOrThrow({ where: { projectId: p.id } })).blocker).toBeNull();
    await appeler(o.creerCarte, entreeCarte(p.id, { titre: "Finie", colonne: "DONE" }), contexte());
    expect((await db.prisma.project.findUniqueOrThrow({ where: { id: p.id } })).progress).toBe(50);
  });

  it("entrées invalides (schéma) : rien n'est écrit", async () => {
    const p = await mkProjet();
    for (const mauvais of [
      entreeCarte(p.id, { titre: "" }),
      entreeCarte(p.id, { titre: "x".repeat(201) }),
      entreeCarte(p.id, { colonne: "ARCHIVE" }),
      entreeCarte(p.id, { priorite: "MAX" }),
      entreeCarte(p.id, { echeance: "2026-02-31" }),
      entreeCarte(p.id, { description: "x".repeat(4001) }),
      entreeCarte(p.id, { motifBlocage: "x".repeat(501) }),
      { projetId: p.id, titre: "Incomplet" },
    ]) {
      expect((await appeler(o.creerCarte, mauvais, contexte())).etape).toBe("analyse");
    }
    expect(await db.prisma.milestone.count()).toBe(0);
  });

  it("titre fait d'espaces : refusé par le service ; projet inconnu : INTROUVABLE", async () => {
    const p = await mkProjet();
    expect(await appeler(o.creerCarte, entreeCarte(p.id, { titre: "   " }), contexte())).toMatchObject({ resultat: { ok: false, code: "ENTREES_INVALIDES" } });
    expect(await appeler(o.creerCarte, entreeCarte("projet-inconnu"), contexte())).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect(await db.prisma.milestone.count()).toBe(0);
  });

  it("anti-doublon doux : même titre (casse et espaces ignorés) créé il y a moins de 10 minutes dans le même projet", async () => {
    const p = await mkProjet();
    const autre = await mkProjet("Autre projet");
    await appeler(o.creerCarte, entreeCarte(p.id), contexte());
    const seconde = await appeler(o.creerCarte, entreeCarte(p.id, { titre: "  préparer   LA maquette " }), contexte());
    if (seconde.etape !== "execute" || !seconde.resultat.ok) throw new Error("attendu : réussite");
    expect(seconde.resultat.texteModele).toContain('"dejaExistante":true');
    expect(await db.prisma.milestone.count({ where: { projectId: p.id } })).toBe(1);
    // Autre projet : pas de doublon.
    await appeler(o.creerCarte, entreeCarte(autre.id), contexte());
    expect(await db.prisma.milestone.count({ where: { projectId: autre.id } })).toBe(1);
  });

  it("pas de doublon bloqué : carte ancienne ou terminée", async () => {
    const p = await mkProjet();
    await appeler(o.creerCarte, entreeCarte(p.id), contexte());
    await db.prisma.milestone.updateMany({ data: { createdAt: ilYa(30) } });
    await appeler(o.creerCarte, entreeCarte(p.id), contexte());
    expect(await db.prisma.milestone.count()).toBe(2);
    await db.prisma.milestone.updateMany({ data: { status: "DONE" } });
    await appeler(o.creerCarte, entreeCarte(p.id), contexte());
    expect(await db.prisma.milestone.count()).toBe(3);
  });
});

describe("modifier_carte", () => {
  it("modifie les champs fournis seulement (null = inchangé), sans confirmation", async () => {
    const p = await mkProjet();
    const c = await mkCarte(p.id, { title: "Ancien", description: "Détail", priority: "LOW" });
    const r = await appeler(o.modifierCarte, entreeModif(c.id, { titre: "Nouveau", priorite: "HIGH", echeance: "2027-01-15" }), contexte());
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
    const apres = await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } });
    expect(apres).toMatchObject({ title: "Nouveau", description: "Détail", priority: "HIGH", status: "TODO" });
    expect(apres.dueDate?.toISOString().slice(0, 10)).toBe("2027-01-15");
  });

  it("description vide : efface la description", async () => {
    const p = await mkProjet();
    const c = await mkCarte(p.id, { description: "Détail" });
    await appeler(o.modifierCarte, entreeModif(c.id, { description: "" }), contexte());
    expect((await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).description).toBeNull();
  });

  it("changement de colonne : arrive en bas, motif de blocage posé puis effacé, avancement recalculé", async () => {
    const p = await mkProjet();
    await mkCarte(p.id, { title: "Déjà là", status: "DOING", position: 0 });
    const c = await mkCarte(p.id, { title: "À bouger", status: "TODO", position: 0 });
    await appeler(o.modifierCarte, entreeModif(c.id, { colonne: "DOING" }), contexte());
    expect(await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "DOING", position: 1 });
    await appeler(o.modifierCarte, entreeModif(c.id, { colonne: "BLOCKED", motifBlocage: "Attente" }), contexte());
    expect(await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "BLOCKED", blocker: "Attente" });
    await appeler(o.modifierCarte, entreeModif(c.id, { colonne: "DONE" }), contexte());
    expect(await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "DONE", blocker: null });
    expect((await db.prisma.project.findUniqueOrThrow({ where: { id: p.id } })).progress).toBe(50);
  });

  it("position : place la carte au rang demandé dans la colonne d'arrivée (fournie ou actuelle)", async () => {
    const p = await mkProjet();
    const a = await mkCarte(p.id, { title: "A", status: "TODO", position: 0 });
    const b = await mkCarte(p.id, { title: "B", status: "TODO", position: 1 });
    const c = await mkCarte(p.id, { title: "C", status: "TODO", position: 2 });
    const d = await mkCarte(p.id, { title: "D", status: "DOING", position: 0 });
    // Même colonne : C passe en tête.
    await appeler(o.modifierCarte, entreeModif(c.id, { position: 0 }), contexte());
    const todo = await db.prisma.milestone.findMany({ where: { projectId: p.id, status: "TODO" }, orderBy: { position: "asc" } });
    expect(todo.map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    // Autre colonne avec rang : D va en TODO au rang 1.
    const r = await appeler(o.modifierCarte, entreeModif(d.id, { colonne: "TODO", position: 1 }), contexte());
    expect(r).toMatchObject({ resultat: { ok: true } });
    const todo2 = await db.prisma.milestone.findMany({ where: { projectId: p.id, status: "TODO" }, orderBy: { position: "asc" } });
    expect(todo2.map((x) => x.id)).toEqual([c.id, d.id, a.id, b.id]);
  });

  it("colonne BLOCKED + motif + rang : le motif est conservé", async () => {
    const p = await mkProjet();
    const c = await mkCarte(p.id, { status: "TODO" });
    await appeler(o.modifierCarte, entreeModif(c.id, { colonne: "BLOCKED", motifBlocage: "Validation", position: 0 }), contexte());
    expect(await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "BLOCKED", blocker: "Validation", position: 0 });
  });

  it("aucune modification : ENTREES_INVALIDES ; carte inconnue : INTROUVABLE", async () => {
    const p = await mkProjet();
    const c = await mkCarte(p.id);
    expect(await appeler(o.modifierCarte, entreeModif(c.id), contexte())).toMatchObject({ etape: "execute", resultat: { ok: false, code: "ENTREES_INVALIDES" } });
    expect(await appeler(o.modifierCarte, entreeModif("inconnue", { titre: "X" }), contexte())).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
  });

  it("entrées invalides (schéma) : colonne, rang négatif ou trop grand, échéance, titre vide", async () => {
    for (const extra of [{ colonne: "X" }, { position: -1 }, { position: 10001 }, { position: 1.5 }, { echeance: "bientôt" }, { titre: "" }, { titre: "x".repeat(201) }]) {
      expect((await appeler(o.modifierCarte, entreeModif("c", extra), contexte())).etape).toBe("analyse");
    }
  });
});

describe("supprimer_carte", () => {
  it("exige une confirmation, résumé lu en base (titre, colonne, projet), rien n'est supprimé avant", async () => {
    const p = await mkProjet("Refonte site");
    const c = await mkCarte(p.id, { title: "Maquette", status: "DOING" });
    const r = await appeler(o.supprimerCarte, { carteId: c.id }, contexte());
    expect(r.etape).toBe("confirmation");
    if (r.etape !== "confirmation") return;
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, siteId: null });
    expect(r.evaluation.resume).toBe("Supprimer la carte « Maquette » (En cours) du projet « Refonte site »");
    expect(await db.prisma.milestone.count()).toBe(1);

    const fait = await executerConfirme(o.supprimerCarte, { carteId: c.id }, contexte());
    expect(fait.ok).toBe(true);
    expect(await db.prisma.milestone.count()).toBe(0);
  });

  it("recalcule l'avancement du projet après suppression", async () => {
    const p = await mkProjet();
    await mkCarte(p.id, { status: "DONE" });
    const c = await mkCarte(p.id, { status: "TODO" });
    await executerConfirme(o.supprimerCarte, { carteId: c.id }, contexte());
    expect((await db.prisma.project.findUniqueOrThrow({ where: { id: p.id } })).progress).toBe(100);
  });

  it("titre trop long : résumé borné ; carte inconnue : INTROUVABLE dès la décision ; déjà supprimée : INTROUVABLE", async () => {
    const p = await mkProjet();
    const c = await mkCarte(p.id, { title: "T".repeat(190) });
    const r = await appeler(o.supprimerCarte, { carteId: c.id }, contexte());
    if (r.etape !== "confirmation") throw new Error("confirmation attendue");
    expect(r.evaluation.resume).toContain("…");
    const inconnue = await appeler(o.supprimerCarte, { carteId: "inconnue" }, contexte());
    expect(inconnue.etape).toBe("refus");
    if (inconnue.etape === "refus") expect(inconnue.evaluation.refus?.code).toBe("INTROUVABLE");
    await executerConfirme(o.supprimerCarte, { carteId: c.id }, contexte());
    expect(await executerConfirme(o.supprimerCarte, { carteId: c.id }, contexte())).toMatchObject({ ok: false, code: "INTROUVABLE" });
  });

  it("entrée invalide : identifiant vide", async () => {
    expect((await appeler(o.supprimerCarte, { carteId: "" }, contexte())).etape).toBe("analyse");
  });
});

/** Projet relié à un dépôt portant la clé `cle` (ou sans dépôt si `cle` est `undefined`). */
const mkProjetRelie = (name: string, cle?: string) =>
  db.prisma.project.create({ data: { name, ...(cle !== undefined ? { repos: { create: [{ fullName: `acme/${name.replace(/\W/g, "")}`, siteId: cle }] } } : {}) } });

describe("périmètre d'une conversation de site (D3)", () => {
  async function montage() {
    const site = await db.prisma.site.create({ data: { name: "Alpha", domain: "alpha.com", scopeValue: "alpha.com", umamiWebsiteId: "umami-alpha" } });
    const autre = await db.prisma.site.create({ data: { name: "Beta", domain: "beta.com", scopeValue: "beta.com" } });
    const mien = await mkProjetRelie("Mien", "umami-alpha");
    const chezAutre = await mkProjetRelie("Autre", autre.id);
    const sansDepot = await mkProjetRelie("Sans");
    return { site, mien, chezAutre, sansDepot };
  }

  it("creer_carte : projet relié à ce site OK ; relié à un autre site ou sans dépôt : NON_AUTORISE, rien créé", async () => {
    const { site, mien, chezAutre, sansDepot } = await montage();
    expect((await appeler(o.creerCarte, entreeCarte(mien.id), contexte(site.id))).etape).toBe("execute");
    for (const p of [chezAutre, sansDepot]) {
      const r = await appeler(o.creerCarte, entreeCarte(p.id), contexte(site.id));
      expect(r).toMatchObject({ etape: "execute", resultat: { ok: false, code: "NON_AUTORISE" } });
    }
    expect(await db.prisma.milestone.count()).toBe(1);
  });

  it("creer_carte : conversation générale inchangée (projet sans dépôt accepté)", async () => {
    const { sansDepot } = await montage();
    expect((await appeler(o.creerCarte, entreeCarte(sansDepot.id), contexte(null))).etape).toBe("execute");
    expect(await db.prisma.milestone.count()).toBe(1);
  });

  it("modifier_carte : carte d'un projet du site OK ; autre site ou sans dépôt : NON_AUTORISE, carte inchangée ; inconnue : INTROUVABLE", async () => {
    const { site, mien, chezAutre, sansDepot } = await montage();
    const cMienne = await mkCarte(mien.id);
    const cAutre = await mkCarte(chezAutre.id);
    const cSans = await mkCarte(sansDepot.id);
    const r = await appeler(o.modifierCarte, entreeModif(cMienne.id, { titre: "Nouveau" }), contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
    for (const c of [cAutre, cSans]) {
      const refus = await appeler(o.modifierCarte, entreeModif(c.id, { titre: "Piraté" }), contexte(site.id));
      expect(refus).toMatchObject({ etape: "execute", resultat: { ok: false, code: "NON_AUTORISE" } });
      expect((await db.prisma.milestone.findUniqueOrThrow({ where: { id: c.id } })).title).toBe("Carte");
    }
    expect(await appeler(o.modifierCarte, entreeModif("inconnue", { titre: "x" }), contexte(site.id))).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    // Conversation générale : inchangé.
    expect(await appeler(o.modifierCarte, entreeModif(cSans.id, { titre: "Libre" }), contexte(null))).toMatchObject({ resultat: { ok: true } });
  });

  it("supprimer_carte : refus AVANT la carte de confirmation (et à l'exécution), rien n'est supprimé ; carte du site : confirmation puis suppression", async () => {
    const { site, mien, chezAutre, sansDepot } = await montage();
    const cMienne = await mkCarte(mien.id);
    const cAutre = await mkCarte(chezAutre.id);
    const cSans = await mkCarte(sansDepot.id);
    for (const c of [cAutre, cSans]) {
      const r = await appeler(o.supprimerCarte, { carteId: c.id }, contexte(site.id));
      expect(r.etape).toBe("refus");
      if (r.etape === "refus") expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
      // Défense en profondeur : même une exécution confirmée directement est refusée.
      expect(await executerConfirme(o.supprimerCarte, { carteId: c.id }, contexte(site.id))).toMatchObject({ ok: false, code: "NON_AUTORISE" });
    }
    expect(await db.prisma.milestone.count()).toBe(3);
    const ok = await appeler(o.supprimerCarte, { carteId: cMienne.id }, contexte(site.id));
    expect(ok.etape).toBe("confirmation");
    expect((await executerConfirme(o.supprimerCarte, { carteId: cMienne.id }, contexte(site.id))).ok).toBe(true);
    expect(await db.prisma.milestone.count()).toBe(2);
    // Conversation générale : inchangé.
    expect((await appeler(o.supprimerCarte, { carteId: cSans.id }, contexte(null))).etape).toBe("confirmation");
  });

  it("lister_cartes_kanban : lecture non restreinte en conversation de site", async () => {
    const { site, chezAutre } = await montage();
    const r = await appeler(o.listerCartesKanban, { projetId: chezAutre.id, limite: null }, contexte(site.id));
    expect(r).toMatchObject({ etape: "execute", resultat: { ok: true } });
  });
});

describe("citation des résumés (D4)", () => {
  it("supprimer_carte : les « » du titre et du nom de projet deviennent des guillemets droits", async () => {
    const p = await mkProjet("Projet « piège »");
    const c = await mkCarte(p.id, { title: "Titre « fermé » puis suite", status: "TODO" });
    const r = await appeler(o.supprimerCarte, { carteId: c.id }, contexte());
    if (r.etape !== "confirmation") throw new Error("confirmation attendue");
    expect(r.evaluation.resume).toBe('Supprimer la carte « Titre " fermé " puis suite » (À faire) du projet « Projet " piège " »');
  });
});

describe("lister_cartes_kanban", () => {
  it("sans projet : liste les projets (id, nom, statut, avancement), limite appliquée", async () => {
    const a = await mkProjet("Projet A");
    await mkProjet("Projet B");
    await mkCarte(a.id, { status: "DONE" });
    await db.prisma.project.update({ where: { id: a.id }, data: { progress: 100 } });
    const r = await appeler(o.listerCartesKanban, { projetId: null, limite: null }, contexte());
    if (r.etape !== "execute" || !r.resultat.ok) throw new Error("attendu : réussite");
    expect(r.evaluation.confirmer).toBe(false);
    expect(r.resultat.texteModele).toContain('"nombre":2');
    expect(r.resultat.texteModele).toContain("Projet A");
    expect(r.resultat.texteModele).toContain('"avancement":100');
    const un = await appeler(o.listerCartesKanban, { projetId: null, limite: 1 }, contexte());
    if (un.etape !== "execute" || !un.resultat.ok) throw new Error("attendu : réussite");
    expect(un.resultat.texteModele).toContain('"nombre":1');
  });

  it("avec projet : cartes triées par colonne puis rang, limite et tronqué", async () => {
    const p = await mkProjet();
    const autre = await mkProjet("Autre");
    await mkCarte(p.id, { title: "Fini", status: "DONE", position: 0 });
    await mkCarte(p.id, { title: "Deuxième", status: "TODO", position: 1 });
    await mkCarte(p.id, { title: "Première", status: "TODO", position: 0 });
    await mkCarte(autre.id, { title: "Intruse" });
    const r = await appeler(o.listerCartesKanban, { projetId: p.id, limite: null }, contexte());
    if (r.etape !== "execute" || !r.resultat.ok) throw new Error("attendu : réussite");
    const t = r.resultat.texteModele;
    expect(t).toContain('"nombre":3');
    expect(t).not.toContain("Intruse");
    expect(t.indexOf("Première")).toBeLessThan(t.indexOf("Deuxième"));
    expect(t.indexOf("Deuxième")).toBeLessThan(t.indexOf("Fini"));
    const court = await appeler(o.listerCartesKanban, { projetId: p.id, limite: 2 }, contexte());
    if (court.etape !== "execute" || !court.resultat.ok) throw new Error("attendu : réussite");
    expect(court.resultat.texteModele).toContain('"nombre":2');
    expect(court.resultat.texteModele).toContain('"tronque":true');
  });

  it("projet inconnu : INTROUVABLE ; limite hors bornes refusée", async () => {
    expect(await appeler(o.listerCartesKanban, { projetId: "inconnu", limite: null }, contexte())).toMatchObject({ resultat: { ok: false, code: "INTROUVABLE" } });
    expect((await appeler(o.listerCartesKanban, { projetId: null, limite: 0 }, contexte())).etape).toBe("analyse");
    expect((await appeler(o.listerCartesKanban, { projetId: null, limite: 101 }, contexte())).etape).toBe("analyse");
  });
});
