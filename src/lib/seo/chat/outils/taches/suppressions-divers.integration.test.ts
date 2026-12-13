import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";

/** Suppressions diverses du chat contre une VRAIE base SQLite temporaire (services métier réels, aucun appel réseau). */

const NOW = new Date("2026-12-12T12:00:00.000Z");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
// Importés APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./suppressions-divers");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-suppr-divers-"));
  const url = toUrl(join(dir, "test.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./suppressions-divers");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoKeywordList.deleteMany();
  await p.seoAiVisibilityRun.deleteMany();
  await p.seoAiPrompt.deleteMany();
  await p.siteCustomCheck.deleteMany();
  await p.seoDisavow.deleteMany();
  await p.siteAudit.deleteMany();
  await p.site.deleteMany();
});

const ctx = (siteId: string | null = null, extra: Partial<ContexteOutil> = {}): ContexteOutil => ({
  prisma: db.prisma,
  maintenant: () => NOW,
  conversationId: "conv_1",
  acteur: "CHAT",
  siteId,
  plafondConfirmeUsd: null,
  ...extra,
});

const mkSite = (domain: string, archive = false) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, archivedAt: archive ? NOW : null } });

/** Évalue la confirmation (ne lève jamais) ; renvoie aussi le JSON stocké pour l'exécution. */
async function evaluer(outil: OutilChat, args: unknown, siteCtx: string | null = null) {
  const analyse = analyserArguments(outil, args);
  if (!analyse.ok) throw new Error(`analyse refusée : ${analyse.message}`);
  return { analyse, evaluation: await evaluerConfirmation(outil, analyse.entrees, ctx(siteCtx)) };
}

/** Ce que ferait le serveur après la confirmation de l'utilisateur : exécution des entrées ENREGISTRÉES. */
async function apresConfirmation(outil: OutilChat, args: unknown, siteCtx: string | null = null) {
  const analyse = analyserArguments(outil, args);
  if (!analyse.ok) throw new Error(`analyse refusée : ${analyse.message}`);
  return lancerOutil(outil, analyse.json, ctx(siteCtx, { plafondConfirmeUsd: 0 }));
}

function attendreEchec(r: { ok: boolean; code?: string }, code: string) {
  expect(r.ok).toBe(false);
  expect(r.code).toBe(code);
}

/** Vérifie les invariants communs d'une suppression, sans rien supprimer. */
async function verifierCarte(outil: OutilChat, args: unknown, motifs: string[], compter: () => Promise<number>) {
  const avant = await compter();
  const { evaluation } = await evaluer(outil, args);
  expect(evaluation).toMatchObject({ confirmer: true, refus: null, coutEstimeUsd: 0, repli: false });
  expect(evaluation.resume.length).toBeLessThanOrEqual(400);
  for (const m of motifs) expect(evaluation.resume).toContain(m);
  expect(await compter()).toBe(avant);
  return evaluation;
}

describe("intégrité du registre", () => {
  it("OUTILS_SUPPRESSIONS_DIVERS passe verifierIntegrite", () => {
    expect(verifierIntegrite(o.OUTILS_SUPPRESSIONS_DIVERS)).toEqual([]);
    expect(o.OUTILS_SUPPRESSIONS_DIVERS.map((t) => t.nom)).toEqual([
      "lister_listes_mots_cles",
      "lister_elements_liste_mots_cles",
      "supprimer_liste_mots_cles",
      "retirer_element_liste_mots_cles",
      "lister_invites_visibilite_ia",
      "supprimer_invite_visibilite_ia",
      "lister_controles_audit_personnalises",
      "supprimer_controle_audit_personnalise",
      "lister_entrees_desaveu",
      "supprimer_entree_desaveu",
    ]);
  });
});

// ── Listes de mots-clés ───────────────────────────────────────

const mkListe = (siteId: string | null, name: string, nbElements = 0) =>
  db.prisma.seoKeywordList.create({
    data: {
      siteId,
      name,
      items: { create: Array.from({ length: nbElements }, (_, i) => ({ keyword: `mot ${i + 1}`, locationCode: 2250, locationLabel: "Côte d'Ivoire", languageCode: "fr" })) },
    },
  });

describe("lister_listes_mots_cles et lister_elements_liste_mots_cles", () => {
  it("listent les listes du site (pas celles d'un autre site ni les globales) et leurs éléments", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const liste = await mkListe(site.id, "Idées", 3);
    await mkListe(autre.id, "Autre site", 1);
    await mkListe(null, "Globale", 1);

    const r = await lancerOutil(o.listerListesMotsCles, { siteId: site.id, limite: null }, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texteModele).toContain("Idées");
    expect(r.texteModele).not.toContain("Autre site");
    expect(r.texteModele).not.toContain("Globale");

    const e = await lancerOutil(o.listerElementsListeMotsCles, { siteId: site.id, listId: liste.id, limite: 2 }, ctx());
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.texteModele).toContain("mot ");
    // Liste d'un autre site : introuvable.
    const autreListe = await db.prisma.seoKeywordList.findFirstOrThrow({ where: { siteId: autre.id } });
    attendreEchec(await lancerOutil(o.listerElementsListeMotsCles, { siteId: site.id, listId: autreListe.id, limite: null }, ctx()), "INTROUVABLE");
    attendreEchec(await lancerOutil(o.listerListesMotsCles, { siteId: "inconnu", limite: null }, ctx()), "INTROUVABLE");
  });
});

describe("supprimer_liste_mots_cles", () => {
  const args = (siteId: string, listId: string) => ({ siteId, listId });
  const compter = () => db.prisma.seoKeywordList.count();

  it("exige une confirmation chiffrée, ne supprime rien avant, puis supprime la liste et ses éléments (cascade)", async () => {
    const site = await mkSite("a.test");
    const liste = await mkListe(site.id, "Idées de blog", 4);
    await mkListe(site.id, "À garder", 2);
    await verifierCarte(o.supprimerListeMotsCles, args(site.id, liste.id), ["Idées de blog", "4 mots-clés"], compter);
    expect(await db.prisma.seoKeywordListItem.count({ where: { listId: liste.id } })).toBe(4);

    const r = await apresConfirmation(o.supprimerListeMotsCles, args(site.id, liste.id));
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoKeywordList.findUnique({ where: { id: liste.id } })).toBeNull();
    expect(await db.prisma.seoKeywordListItem.count({ where: { listId: liste.id } })).toBe(0);
    expect(await db.prisma.seoKeywordList.count()).toBe(1);
    expect(await db.prisma.seoKeywordListItem.count()).toBe(2);
  });

  it("accorde au singulier pour un seul mot-clé", async () => {
    const site = await mkSite("a.test");
    const liste = await mkListe(site.id, "Seule", 1);
    const { evaluation } = await evaluer(o.supprimerListeMotsCles, args(site.id, liste.id));
    expect(evaluation.resume).toContain("1 mot-clé");
    expect(evaluation.resume).not.toContain("1 mots-clés");
  });

  it("résumé borné à 400 caractères pour un nom très long", async () => {
    const site = await mkSite("a.test");
    const liste = await mkListe(site.id, "N".repeat(200), 1);
    const { evaluation } = await evaluer(o.supprimerListeMotsCles, args(site.id, liste.id));
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(evaluation.confirmer).toBe(true);
  });

  it("refuse AVANT la carte : liste inconnue, liste d'un autre site, liste globale", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const chezAutre = await mkListe(autre.id, "Chez l'autre", 1);
    const globale = await mkListe(null, "Globale", 1);
    for (const id of ["inconnue", chezAutre.id, globale.id]) {
      const { evaluation } = await evaluer(o.supprimerListeMotsCles, args(site.id, id));
      expect(evaluation.confirmer).toBe(false);
      expect(evaluation.refus?.code).toBe("INTROUVABLE");
    }
    expect(await db.prisma.seoKeywordList.count()).toBe(2);
    // Exécution directe : même refus, rien n'est supprimé.
    attendreEchec(await apresConfirmation(o.supprimerListeMotsCles, args(site.id, chezAutre.id)), "INTROUVABLE");
    expect(await db.prisma.seoKeywordList.count()).toBe(2);
  });

  it("site hors périmètre : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const liste = await mkListe(autre.id, "Chez l'autre", 1);
    const { evaluation } = await evaluer(o.supprimerListeMotsCles, args(autre.id, liste.id), site.id);
    expect(evaluation.refus?.code).toBe("NON_AUTORISE");
    attendreEchec(await apresConfirmation(o.supprimerListeMotsCles, args(autre.id, liste.id), site.id), "NON_AUTORISE");
    expect(await db.prisma.seoKeywordList.count()).toBe(1);
  });

  it("rejeu : refus lisible INTROUVABLE ; site archivé : INDISPONIBLE", async () => {
    const site = await mkSite("a.test");
    const liste = await mkListe(site.id, "Idées", 1);
    expect((await apresConfirmation(o.supprimerListeMotsCles, args(site.id, liste.id))).ok).toBe(true);
    const rejeu = await apresConfirmation(o.supprimerListeMotsCles, args(site.id, liste.id));
    attendreEchec(rejeu, "INTROUVABLE");
    if (!rejeu.ok) expect(rejeu.message.length).toBeGreaterThan(5);

    const archive = await mkSite("z.test", true);
    const l2 = await mkListe(archive.id, "Archivée", 1);
    attendreEchec(await apresConfirmation(o.supprimerListeMotsCles, args(archive.id, l2.id)), "INDISPONIBLE");
    expect(await db.prisma.seoKeywordList.count()).toBe(1);
  });
});

describe("retirer_element_liste_mots_cles", () => {
  const args = (siteId: string, listId: string, elementId: string) => ({ siteId, listId, elementId });

  it("confirmation avec le mot-clé et le nom de la liste, puis retire seulement cet élément", async () => {
    const site = await mkSite("a.test");
    const liste = await mkListe(site.id, "Idées de blog", 3);
    const element = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: liste.id, keyword: "mot 2" } });
    const compter = () => db.prisma.seoKeywordListItem.count();
    await verifierCarte(o.retirerElementListeMotsCles, args(site.id, liste.id, element.id), ["mot 2", "Idées de blog", "Côte d'Ivoire"], compter);

    const r = await apresConfirmation(o.retirerElementListeMotsCles, args(site.id, liste.id, element.id));
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoKeywordListItem.count({ where: { listId: liste.id } })).toBe(2);
    expect(await db.prisma.seoKeywordListItem.findUnique({ where: { id: element.id } })).toBeNull();
    expect(await db.prisma.seoKeywordList.findUnique({ where: { id: liste.id } })).not.toBeNull();
  });

  it("refuse AVANT la carte : élément inconnu, élément d'une autre liste, liste d'un autre site", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const liste = await mkListe(site.id, "L1", 1);
    const listeBis = await mkListe(site.id, "L2", 1);
    const chezAutre = await mkListe(autre.id, "L3", 1);
    const elementBis = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: listeBis.id } });
    const elementAutre = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: chezAutre.id } });
    for (const [l, e] of [
      [liste.id, "inconnu"],
      [liste.id, elementBis.id],
      [chezAutre.id, elementAutre.id],
    ] as const) {
      const { evaluation } = await evaluer(o.retirerElementListeMotsCles, args(site.id, l, e));
      expect(evaluation.confirmer).toBe(false);
      expect(evaluation.refus?.code).toBe("INTROUVABLE");
      attendreEchec(await apresConfirmation(o.retirerElementListeMotsCles, args(site.id, l, e)), "INTROUVABLE");
    }
    expect(await db.prisma.seoKeywordListItem.count()).toBe(3);
  });

  it("site hors périmètre NON_AUTORISE ; rejeu INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const liste = await mkListe(site.id, "L1", 1);
    const element = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: liste.id } });
    const { evaluation } = await evaluer(o.retirerElementListeMotsCles, args(site.id, liste.id, element.id), autre.id);
    expect(evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoKeywordListItem.count()).toBe(1);

    expect((await apresConfirmation(o.retirerElementListeMotsCles, args(site.id, liste.id, element.id))).ok).toBe(true);
    attendreEchec(await apresConfirmation(o.retirerElementListeMotsCles, args(site.id, liste.id, element.id)), "INTROUVABLE");
  });
});

// ── Invites de visibilité dans les IA ─────────────────────────

describe("lister_invites_visibilite_ia et supprimer_invite_visibilite_ia", () => {
  const mkInvite = (siteId: string, text: string, active = true) => db.prisma.seoAiPrompt.create({ data: { siteId, text, active } });
  const mkReleve = async (siteId: string, promptId: string, n: number) => {
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId, state: "DONE" } });
    for (let i = 0; i < n; i++) {
      await db.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId, promptText: "Meilleur syndic à Abidjan ?", model: `modele-${i}` } });
    }
    return run;
  };
  const compter = () => db.prisma.seoAiPrompt.count();

  it("lecture : id, texte, actif", async () => {
    const site = await mkSite("a.test");
    await mkInvite(site.id, "Meilleur syndic à Abidjan ?", false);
    const r = await lancerOutil(o.listerInvitesVisibiliteIa, { siteId: site.id, limite: null }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.texteModele).toContain("Meilleur syndic");
    attendreEchec(await lancerOutil(o.listerInvitesVisibiliteIa, { siteId: "inconnu", limite: null }, ctx()), "INTROUVABLE");
  });

  it("confirmation avec le texte et le nombre de réponses conservées ; la suppression détache les réponses sans les perdre", async () => {
    const site = await mkSite("a.test");
    const invite = await mkInvite(site.id, "Meilleur syndic à Abidjan ?");
    const autre = await mkInvite(site.id, "Autre question ?");
    await mkReleve(site.id, invite.id, 3);
    await verifierCarte(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: invite.id }, ["Meilleur syndic à Abidjan ?", "3 réponses déjà relevées sont conservées", "active"], compter);
    expect(await db.prisma.seoAiVisibilityResult.count({ where: { promptId: invite.id } })).toBe(3);

    const r = await apresConfirmation(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: invite.id });
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoAiPrompt.findUnique({ where: { id: invite.id } })).toBeNull();
    expect(await db.prisma.seoAiPrompt.findUnique({ where: { id: autre.id } })).not.toBeNull();
    // Cascade réelle : les réponses restent, détachées, avec le texte de l'invite.
    const reponses = await db.prisma.seoAiVisibilityResult.findMany();
    expect(reponses).toHaveLength(3);
    expect(reponses.every((x) => x.promptId === null && x.promptText === "Meilleur syndic à Abidjan ?")).toBe(true);
  });

  it("sans réponse : le résumé le dit ; invite inactive signalée ; résumé ≤ 400", async () => {
    const site = await mkSite("a.test");
    const invite = await mkInvite(site.id, "Q".repeat(300), false);
    const { evaluation } = await evaluer(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: invite.id });
    expect(evaluation.resume).toContain("inactive");
    expect(evaluation.resume).toContain("aucune réponse relevée");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
  });

  it("refuse AVANT la carte (inconnue, autre site), NON_AUTORISE hors périmètre, rejeu INTROUVABLE, archivé INDISPONIBLE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const chezAutre = await mkInvite(autre.id, "Chez l'autre");
    for (const id of ["inconnue", chezAutre.id]) {
      const { evaluation } = await evaluer(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: id });
      expect(evaluation.refus?.code).toBe("INTROUVABLE");
      attendreEchec(await apresConfirmation(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: id }), "INTROUVABLE");
    }
    const hors = await evaluer(o.supprimerInviteVisibiliteIa, { siteId: autre.id, promptId: chezAutre.id }, site.id);
    expect(hors.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await compter()).toBe(1);

    const propre = await mkInvite(site.id, "À supprimer");
    expect((await apresConfirmation(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: propre.id })).ok).toBe(true);
    attendreEchec(await apresConfirmation(o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: propre.id }), "INTROUVABLE");

    const archive = await mkSite("z.test", true);
    const archivee = await mkInvite(archive.id, "Archivée");
    attendreEchec(await apresConfirmation(o.supprimerInviteVisibiliteIa, { siteId: archive.id, promptId: archivee.id }), "INDISPONIBLE");
    expect(await compter()).toBe(2);
  });
});

// ── Contrôles d'audit personnalisés ───────────────────────────

describe("lister_controles_audit_personnalises et supprimer_controle_audit_personnalise", () => {
  const filtre = JSON.stringify({ op: "AND", rules: [] });
  const mkControle = (siteId: string, name: string, enabled = true) =>
    db.prisma.siteCustomCheck.create({ data: { siteId, name, severity: "WARNING", filter: filtre, enabled } });
  const mkAudit = (siteId: string, extra: Record<string, unknown> = {}) =>
    db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL", startedAt: NOW, ...extra } });
  const compter = () => db.prisma.siteCustomCheck.count();

  it("lecture : id, nom, niveau", async () => {
    const site = await mkSite("a.test");
    await mkControle(site.id, "Titres trop longs");
    const r = await lancerOutil(o.listerControlesAuditPersonnalises, { siteId: site.id, limite: null }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.texteModele).toContain("Titres trop longs");
    attendreEchec(await lancerOutil(o.listerControlesAuditPersonnalises, { siteId: "inconnu", limite: null }, ctx()), "INTROUVABLE");
  });

  it("confirmation avec le nom et le nombre de problèmes liés ; supprime et demande la réévaluation du dernier audit", async () => {
    const site = await mkSite("a.test");
    const controle = await mkControle(site.id, "Titres trop longs");
    const audit = await mkAudit(site.id);
    await db.prisma.auditIssue.createMany({
      data: [
        { auditId: audit.id, checkId: `custom:${controle.id}`, severity: "WARNING" },
        { auditId: audit.id, checkId: `custom:${controle.id}`, severity: "WARNING" },
        { auditId: audit.id, checkId: "custom:autre", severity: "WARNING" },
      ],
    });
    await verifierCarte(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: controle.id }, ["Titres trop longs", "2 problèmes du dernier audit lui sont liés", "WARNING"], compter);
    expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: audit.id } })).reevaluateRequestedAt).toBeNull();

    const r = await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: controle.id });
    expect(r.ok).toBe(true);
    expect(await compter()).toBe(0);
    expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: audit.id } })).reevaluateRequestedAt).not.toBeNull();
  });

  it("sans audit lisible : aucun problème lié, pas de recalcul ; un audit purgé est ignoré", async () => {
    const site = await mkSite("a.test");
    const controle = await mkControle(site.id, "Sans audit", false);
    await mkAudit(site.id, { detailsPurgedAt: NOW });
    const { evaluation } = await evaluer(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: controle.id });
    expect(evaluation.resume).toContain("aucun problème du dernier audit");
    expect(evaluation.resume).toContain("désactivé");
    const r = await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: controle.id });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.texteModele).toContain('"recalcul":false');
  });

  it("refuse AVANT la carte, hors périmètre, rejeu, site archivé", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const chezAutre = await mkControle(autre.id, "Chez l'autre");
    for (const id of ["inconnu", chezAutre.id]) {
      const { evaluation } = await evaluer(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: id });
      expect(evaluation.refus?.code).toBe("INTROUVABLE");
      attendreEchec(await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: id }), "INTROUVABLE");
    }
    const hors = await evaluer(o.supprimerControleAuditPersonnalise, { siteId: autre.id, checkId: chezAutre.id }, site.id);
    expect(hors.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await compter()).toBe(1);

    const propre = await mkControle(site.id, "À supprimer");
    expect((await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: propre.id })).ok).toBe(true);
    attendreEchec(await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: propre.id }), "INTROUVABLE");

    const archive = await mkSite("z.test", true);
    const archive1 = await mkControle(archive.id, "Archivé");
    attendreEchec(await apresConfirmation(o.supprimerControleAuditPersonnalise, { siteId: archive.id, checkId: archive1.id }), "INDISPONIBLE");
    expect(await compter()).toBe(2);
  });
});

// ── Liste de désaveu ──────────────────────────────────────────

describe("lister_entrees_desaveu et supprimer_entree_desaveu", () => {
  const mkEntree = (siteId: string, value: string, type = "domain") => db.prisma.seoDisavow.create({ data: { siteId, type, value, note: "spam" } });
  const compter = () => db.prisma.seoDisavow.count();

  it("lecture : id, type, cible", async () => {
    const site = await mkSite("a.test");
    await mkEntree(site.id, "spam.example");
    const r = await lancerOutil(o.listerEntreesDesaveu, { siteId: site.id, limite: null }, ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.texteModele).toContain("spam.example");
    attendreEchec(await lancerOutil(o.listerEntreesDesaveu, { siteId: "inconnu", limite: null }, ctx()), "INTROUVABLE");
  });

  it("confirmation avec la cible (domaine ou page) ; retire seulement cette ligne, rien n'est envoyé", async () => {
    const site = await mkSite("a.test");
    const domaine = await mkEntree(site.id, "spam.example");
    const page = await mkEntree(site.id, "https://spam.example/page", "url");
    await verifierCarte(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: domaine.id }, ["le domaine", "spam.example", "rien n'est envoyé à Google"], compter);
    const { evaluation } = await evaluer(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: page.id });
    expect(evaluation.resume).toContain("la page");

    const r = await apresConfirmation(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: domaine.id });
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoDisavow.findUnique({ where: { id: domaine.id } })).toBeNull();
    expect(await compter()).toBe(1);
  });

  it("refuse AVANT la carte, hors périmètre, rejeu, site archivé", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const chezAutre = await mkEntree(autre.id, "autre.example");
    for (const id of ["inconnue", chezAutre.id]) {
      const { evaluation } = await evaluer(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: id });
      expect(evaluation.refus?.code).toBe("INTROUVABLE");
      attendreEchec(await apresConfirmation(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: id }), "INTROUVABLE");
    }
    const hors = await evaluer(o.supprimerEntreeDesaveu, { siteId: autre.id, entryId: chezAutre.id }, site.id);
    expect(hors.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await compter()).toBe(1);

    const propre = await mkEntree(site.id, "propre.example");
    expect((await apresConfirmation(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: propre.id })).ok).toBe(true);
    attendreEchec(await apresConfirmation(o.supprimerEntreeDesaveu, { siteId: site.id, entryId: propre.id }), "INTROUVABLE");

    const archive = await mkSite("z.test", true);
    const archivee = await mkEntree(archive.id, "archive.example");
    attendreEchec(await apresConfirmation(o.supprimerEntreeDesaveu, { siteId: archive.id, entryId: archivee.id }), "INDISPONIBLE");
    expect(await compter()).toBe(2);
  });
});

// ── Site archivé : refus AVANT la carte ; guillemets français des textes cités ──

describe("suppressions sur un site archivé : refus INDISPONIBLE avant la carte, rien supprimé", () => {
  it("les 5 suppressions refusent avant toute carte et ne suppriment rien", async () => {
    const archive = await mkSite("z.test", true);
    const liste = await mkListe(archive.id, "Liste archivée", 2);
    const element = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: liste.id } });
    const invite = await db.prisma.seoAiPrompt.create({ data: { siteId: archive.id, text: "Question ?", active: true } });
    const controle = await db.prisma.siteCustomCheck.create({
      data: { siteId: archive.id, name: "Contrôle", severity: "WARNING", filter: JSON.stringify({ op: "AND", rules: [] }), enabled: true },
    });
    const entree = await db.prisma.seoDisavow.create({ data: { siteId: archive.id, type: "domain", value: "spam.example", note: "spam" } });
    const cas: Array<[OutilChat, Record<string, string>]> = [
      [o.supprimerListeMotsCles, { siteId: archive.id, listId: liste.id }],
      [o.retirerElementListeMotsCles, { siteId: archive.id, listId: liste.id, elementId: element.id }],
      [o.supprimerInviteVisibiliteIa, { siteId: archive.id, promptId: invite.id }],
      [o.supprimerControleAuditPersonnalise, { siteId: archive.id, checkId: controle.id }],
      [o.supprimerEntreeDesaveu, { siteId: archive.id, entryId: entree.id }],
    ];
    for (const [outil, args] of cas) {
      const { evaluation } = await evaluer(outil, args);
      expect(evaluation.confirmer).toBe(false);
      expect(evaluation.refus?.code).toBe("INDISPONIBLE");
      attendreEchec(await apresConfirmation(outil, args), "INDISPONIBLE");
    }
    expect(await db.prisma.seoKeywordList.count()).toBe(1);
    expect(await db.prisma.seoKeywordListItem.count()).toBe(2);
    expect(await db.prisma.seoAiPrompt.count()).toBe(1);
    expect(await db.prisma.siteCustomCheck.count()).toBe(1);
    expect(await db.prisma.seoDisavow.count()).toBe(1);
  });

  it("site inconnu : INTROUVABLE avant la carte", async () => {
    const { evaluation } = await evaluer(o.supprimerListeMotsCles, { siteId: "inconnu", listId: "x" });
    expect(evaluation.refus?.code).toBe("INTROUVABLE");
  });
});

describe("textes lus en base cités avec les guillemets droits à l'intérieur", () => {
  it("liste, mot-clé, invite, contrôle et entrée de désaveu contenant « et »", async () => {
    const site = await mkSite("a.test");
    const liste = await db.prisma.seoKeywordList.create({
      data: { siteId: site.id, name: "Liste « piégée » fin", items: { create: [{ keyword: "mot « x » fin", locationCode: 2250, locationLabel: "CI", languageCode: "fr" }] } },
    });
    const element = await db.prisma.seoKeywordListItem.findFirstOrThrow({ where: { listId: liste.id } });
    const invite = await db.prisma.seoAiPrompt.create({ data: { siteId: site.id, text: "Texte « piégé » fin", active: true } });
    const controle = await db.prisma.siteCustomCheck.create({
      data: { siteId: site.id, name: "Contrôle « piégé » fin", severity: "WARNING", filter: JSON.stringify({ op: "AND", rules: [] }), enabled: true },
    });
    const entree = await db.prisma.seoDisavow.create({ data: { siteId: site.id, type: "domain", value: "a«b»c.example", note: "spam" } });
    const cas: Array<[OutilChat, Record<string, string>, string]> = [
      [o.supprimerListeMotsCles, { siteId: site.id, listId: liste.id }, "« Liste \" piégée \" fin »"],
      [o.retirerElementListeMotsCles, { siteId: site.id, listId: liste.id, elementId: element.id }, "« mot \" x \" fin »"],
      [o.supprimerInviteVisibiliteIa, { siteId: site.id, promptId: invite.id }, "« Texte \" piégé \" fin »"],
      [o.supprimerControleAuditPersonnalise, { siteId: site.id, checkId: controle.id }, "« Contrôle \" piégé \" fin »"],
      [o.supprimerEntreeDesaveu, { siteId: site.id, entryId: entree.id }, "« a\"b\"c.example »"],
    ];
    for (const [outil, args, attendu] of cas) {
      const { evaluation } = await evaluer(outil, args);
      expect(evaluation.confirmer).toBe(true);
      expect(evaluation.resume).toContain(attendu);
      // Aucun « ou » du texte lu en base ne subsiste à l'intérieur d'une citation.
      expect(evaluation.resume).not.toMatch(/piégé\s*»|«\s*piégé|«b»|a«/);
    }
  });
});
