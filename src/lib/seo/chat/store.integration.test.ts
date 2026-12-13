import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CHAT_LIMITS, DEFAULT_CHAT_MONTHLY_CAP_USD, DEFAULT_CHAT_TITLE, MAX_CHAT_MONTHLY_CAP_USD } from "./types";

/** Magasin de la discussion contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");
const ilYa = (min: number) => new Date(NOW.getTime() - min * 60_000);
const maintenant = () => NOW;
const JETON = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8".slice(0, 36);

let dir: string;
let db: typeof import("@/lib/db");
let s: typeof import("./store");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-store-"));
  const url = toUrl(join(dir, "chat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  s = await import("./store");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChatConversation.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

const deps = { maintenant };
const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ligneAppel = (id: string) => db.prisma.seoChatToolCall.findUniqueOrThrow({ where: { id } });

async function nouveauMessage() {
  const c = await s.creerConversation({}, deps);
  const m = await s.ouvrirMessageAssistant(c.id, {}, deps);
  return { c, m };
}

async function appel(messageId: string, callId = "call_1", extra: Partial<Parameters<typeof s.enregistrerAppelOutil>[0]> = {}) {
  return s.enregistrerAppelOutil(
    { messageId, callId, toolName: "lancer_audit", kind: "ECRITURE", entrees: { a: 1 }, resume: "Lancer un audit", statutInitial: "A_CONFIRMER", coutEstimeUsd: 0.5, ...extra },
    deps,
  );
}

describe("conversations", () => {
  it("crée avec ou sans site, refuse un site inconnu, borne le titre", async () => {
    const site = await mkSite("a.test");
    const sans = await s.creerConversation({}, deps);
    expect(sans).toMatchObject({ title: DEFAULT_CHAT_TITLE, siteId: null, archivedAt: null, lastMessageAt: null });
    const avec = await s.creerConversation({ titre: "  Mon   audit  ", siteId: site.id }, deps);
    expect(avec).toMatchObject({ title: "Mon audit", siteId: site.id });
    await expect(s.creerConversation({ siteId: "inconnu" }, deps)).rejects.toMatchObject({ code: "SITE_INTROUVABLE" });
    const long = await s.creerConversation({ titre: "x".repeat(500) }, deps);
    expect(long.title.length).toBeLessThanOrEqual(CHAT_LIMITS.titleMaxChars);
    expect(await s.lireConversation("inconnu", deps)).toBeNull();
    expect((await s.lireConversation(avec.id, deps))?.id).toBe(avec.id);
  });

  it("liste actives / archivées / par site, dans l'ordre (lastMessageAt décroissant, NULL en dernier)", async () => {
    const site = await mkSite("a.test");
    const vieille = await s.creerConversation({ titre: "vieille" }, { maintenant: () => ilYa(100) });
    const recente = await s.creerConversation({ titre: "récente", siteId: site.id }, { maintenant: () => ilYa(90) });
    const sansMessage = await s.creerConversation({ titre: "vide" }, { maintenant: () => ilYa(80) });
    const archivee = await s.creerConversation({ titre: "archivée" }, deps);
    await s.ajouterMessageUtilisateur(vieille.id, "bonjour", { maintenant: () => ilYa(50) });
    await s.ajouterMessageUtilisateur(recente.id, "salut", { maintenant: () => ilYa(10) });
    await s.archiverConversation(archivee.id, true, deps);

    const actives = await s.listerConversations({}, deps);
    expect(actives.map((c) => c.title)).toEqual(["récente", "vieille", "vide"]);
    expect((await s.listerConversations({ archivees: true }, deps)).map((c) => c.id)).toEqual([archivee.id]);
    expect((await s.listerConversations({ siteId: site.id }, deps)).map((c) => c.id)).toEqual([recente.id]);
    expect(await s.listerConversations({ limite: 1 }, deps)).toHaveLength(1);
    expect(sansMessage.lastMessageAt).toBeNull();
  });

  it("renomme (compacte, borne, refuse le vide), archive et désarchive", async () => {
    const c = await s.creerConversation({}, deps);
    expect((await s.renommerConversation(c.id, "  Nouveau \n titre ", deps))?.title).toBe("Nouveau titre");
    await expect(s.renommerConversation(c.id, "   ", deps)).rejects.toMatchObject({ code: "TITRE_VIDE" });
    expect(await s.renommerConversation("inconnu", "x", deps)).toBeNull();
    expect((await s.renommerConversation(c.id, "y".repeat(400), deps))?.title.length).toBeLessThanOrEqual(CHAT_LIMITS.titleMaxChars);

    expect((await s.archiverConversation(c.id, true, deps))?.archivedAt).toEqual(NOW);
    expect((await s.archiverConversation(c.id, false, deps))?.archivedAt).toBeNull();
    expect(await s.archiverConversation("inconnu", true, deps)).toBeNull();
  });

  it("supprime en cascade messages et appels d'outils ; false si inconnue", async () => {
    const { c, m } = await nouveauMessage();
    const a = await appel(m.id);
    await s.ajouterMessageUtilisateur(c.id, "hello", deps);
    expect(await s.supprimerConversation(c.id, deps)).toBe(true);
    expect(await db.prisma.seoChatMessage.count()).toBe(0);
    expect(await db.prisma.seoChatToolCall.findUnique({ where: { id: a.id } })).toBeNull();
    expect(await s.supprimerConversation(c.id, deps)).toBe(false);
  });

  it("garde un site supprimé sans supprimer la conversation (siteId remis à null)", async () => {
    const site = await mkSite("b.test");
    const c = await s.creerConversation({ siteId: site.id }, deps);
    await db.prisma.site.delete({ where: { id: site.id } });
    expect((await s.lireConversation(c.id, deps))?.siteId).toBeNull();
  });
});

describe("messages de l'utilisateur", () => {
  it("refuse le vide et le trop long (sans troncature), trime", async () => {
    const c = await s.creerConversation({}, deps);
    await expect(s.ajouterMessageUtilisateur(c.id, "  \n ", deps)).rejects.toMatchObject({ code: "MESSAGE_VIDE" });
    await expect(s.ajouterMessageUtilisateur(c.id, "x".repeat(CHAT_LIMITS.userMessageMaxChars + 1), deps)).rejects.toMatchObject({ code: "MESSAGE_TROP_LONG" });
    await expect(s.ajouterMessageUtilisateur("inconnue", "ok", deps)).rejects.toMatchObject({ code: "CONVERSATION_INTROUVABLE" });
    const m = await s.ajouterMessageUtilisateur(c.id, "  bonjour  ", deps);
    expect(m).toMatchObject({ role: "UTILISATEUR", content: "bonjour", status: "TERMINE" });
    expect(await db.prisma.seoChatMessage.count()).toBe(1);
    const pile = await s.ajouterMessageUtilisateur(c.id, "y".repeat(CHAT_LIMITS.userMessageMaxChars), deps);
    expect(pile.content).toHaveLength(CHAT_LIMITS.userMessageMaxChars);
  });

  it("donne un titre provisoire au 1er message seulement, et met lastMessageAt", async () => {
    const c = await s.creerConversation({}, deps);
    await s.ajouterMessageUtilisateur(c.id, "\nComment améliorer mes positions ?\nDeuxième ligne", deps);
    let lue = await s.lireConversation(c.id, deps);
    expect(lue?.title).toBe("Comment améliorer mes positions ?");
    expect(lue?.lastMessageAt?.getTime()).toBeGreaterThanOrEqual(NOW.getTime());
    await s.ajouterMessageUtilisateur(c.id, "Autre question", deps);
    lue = await s.lireConversation(c.id, deps);
    expect(lue?.title).toBe("Comment améliorer mes positions ?");

    const longue = await s.creerConversation({}, deps);
    await s.ajouterMessageUtilisateur(longue.id, "z".repeat(200), deps);
    expect((await s.lireConversation(longue.id, deps))?.title).toHaveLength(60);

    const nommee = await s.creerConversation({ titre: "Mon titre" }, deps);
    await s.ajouterMessageUtilisateur(nommee.id, "premier", deps);
    expect((await s.lireConversation(nommee.id, deps))?.title).toBe("Mon titre");
  });
});

describe("messages de l'assistant", () => {
  it("ouvre, met à jour le texte, clôt (idempotent) et met lastMessageAt", async () => {
    const c = await s.creerConversation({}, deps);
    const m = await s.ouvrirMessageAssistant(c.id, { model: "modele/x" }, deps);
    expect(m).toMatchObject({ role: "ASSISTANT", status: "EN_COURS", content: "", model: "modele/x", finishedAt: null });
    expect(await s.majTexteMessageAssistant(m.id, "Bon", deps)).toBe(true);
    expect(await s.majTexteMessageAssistant(m.id, "Bonjour", deps)).toBe(true);
    expect(await s.majTexteMessageAssistant("inconnu", "x", deps)).toBe(false);

    const clos = await s.cloreMessageAssistant(
      m.id,
      { statut: "TERMINE", inputTokens: 10, outputTokens: 20, costUsd: 0.01, errorMessage: `échec ${JETON}` },
      deps,
    );
    expect(clos).toMatchObject({ status: "TERMINE", content: "Bonjour", inputTokens: 10, outputTokens: 20, costUsd: 0.01 });
    expect(clos?.finishedAt).toEqual(NOW);
    expect(clos?.errorMessage).not.toContain(JETON);
    expect((await s.lireConversation(c.id, deps))?.lastMessageAt).toEqual(NOW);

    expect(await s.cloreMessageAssistant(m.id, { statut: "ERREUR" }, deps)).toBeNull();
    expect(await s.majTexteMessageAssistant(m.id, "tardif", deps)).toBe(false);
    expect((await s.listerMessages(c.id, deps))[0]).toMatchObject({ status: "TERMINE", content: "Bonjour" });
  });

  it("borne le texte de la réponse", async () => {
    const { m } = await nouveauMessage();
    await s.majTexteMessageAssistant(m.id, "a".repeat(CHAT_LIMITS.assistantMessageMaxChars + 50), deps);
    const clos = await s.cloreMessageAssistant(m.id, { statut: "INTERROMPU", contenu: "b".repeat(CHAT_LIMITS.assistantMessageMaxChars + 50) }, deps);
    expect(clos?.content).toHaveLength(CHAT_LIMITS.assistantMessageMaxChars);
    expect(clos?.status).toBe("INTERROMPU");
  });

  it("garde l'ordre strict du fil même si l'horloge est figée", async () => {
    const c = await s.creerConversation({}, deps);
    const u1 = await s.ajouterMessageUtilisateur(c.id, "q1", deps);
    const a1 = await s.ouvrirMessageAssistant(c.id, {}, deps);
    await s.cloreMessageAssistant(a1.id, { statut: "TERMINE", contenu: "r1" }, deps);
    const u2 = await s.ajouterMessageUtilisateur(c.id, "q2", deps);
    const a2 = await s.ouvrirMessageAssistant(c.id, {}, deps);
    expect(a1.createdAt.getTime()).toBeGreaterThan(u1.createdAt.getTime());
    expect(u2.createdAt.getTime()).toBeGreaterThan(a1.createdAt.getTime());
    expect(a2.createdAt.getTime()).toBeGreaterThan(u2.createdAt.getTime());
    expect((await s.listerMessages(c.id, deps)).map((m) => m.id)).toEqual([u1.id, a1.id, u2.id, a2.id]);
    await expect(s.ouvrirMessageAssistant("inconnue", {}, deps)).rejects.toMatchObject({ code: "CONVERSATION_INTROUVABLE" });
  });

  it("interrompt les messages orphelins trop anciens seulement", async () => {
    const c = await s.creerConversation({}, deps);
    const vieux = await s.ouvrirMessageAssistant(c.id, {}, { maintenant: () => ilYa(30) });
    const frais = await s.ouvrirMessageAssistant(c.id, {}, { maintenant: () => ilYa(2) });
    const clos = await s.ouvrirMessageAssistant(c.id, {}, { maintenant: () => ilYa(40) });
    await s.cloreMessageAssistant(clos.id, { statut: "TERMINE" }, deps);
    expect(await s.interrompreMessagesOrphelins({}, deps)).toBe(1);
    const lignes = await db.prisma.seoChatMessage.findMany();
    const par = (id: string) => lignes.find((l) => l.id === id);
    expect(par(vieux.id)).toMatchObject({ status: "INTERROMPU", errorMessage: "Réponse interrompue : le serveur s'est arrêté." });
    expect(par(vieux.id)?.finishedAt).toEqual(NOW);
    expect(par(frais.id)?.status).toBe("EN_COURS");
    expect(par(clos.id)?.status).toBe("TERMINE");
    expect(await s.interrompreMessagesOrphelins({ plusVieuxQueMs: 60_000 }, deps)).toBe(1);
  });
});

describe("historique pour le modèle", () => {
  it("exclut les EN_COURS et les réponses vides, ne commence pas par l'assistant, joint les appels d'outils", async () => {
    const c = await s.creerConversation({}, deps);
    await s.ajouterMessageUtilisateur(c.id, "q1", deps);
    const a1 = await s.ouvrirMessageAssistant(c.id, {}, deps);
    await s.cloreMessageAssistant(a1.id, { statut: "TERMINE", contenu: "r1" }, deps);
    await s.ajouterMessageUtilisateur(c.id, "q2", deps);
    const a2 = await s.ouvrirMessageAssistant(c.id, {}, deps); // vide, sans appel
    await s.cloreMessageAssistant(a2.id, { statut: "ERREUR", errorMessage: "boum" }, deps);
    await s.ajouterMessageUtilisateur(c.id, "q3", deps);
    const a3 = await s.ouvrirMessageAssistant(c.id, {}, deps); // vide mais avec un appel
    const outil = await appel(a3.id, "c1", { kind: "LECTURE", statutInitial: "EN_COURS" });
    await s.cloreAppelOutil(outil.id, { statut: "REUSSI", resultat: { ok: true } }, deps);
    await s.cloreMessageAssistant(a3.id, { statut: "TERMINE" }, deps);
    await s.ouvrirMessageAssistant(c.id, {}, deps); // EN_COURS : exclu

    const h = await s.chargerHistoriquePourModele(c.id, {}, deps);
    expect(h.map((x) => [x.role, x.content])).toEqual([
      ["UTILISATEUR", "q1"],
      ["ASSISTANT", "r1"],
      ["UTILISATEUR", "q2"],
      ["UTILISATEUR", "q3"],
      ["ASSISTANT", ""],
    ]);
    expect(h[1].toolCalls).toEqual([]);
    expect(h[4].toolCalls).toHaveLength(1);
    expect(h[4].toolCalls[0]).toMatchObject({ callId: "c1", status: "REUSSI", result: '{"ok":true}' });
    expect(h[0].toolCalls).toEqual([]);
  });

  it("borne aux max derniers messages et retire les assistants de tête", async () => {
    const c = await s.creerConversation({}, deps);
    for (let i = 1; i <= 3; i++) {
      await s.ajouterMessageUtilisateur(c.id, `q${i}`, deps);
      const a = await s.ouvrirMessageAssistant(c.id, {}, deps);
      await s.cloreMessageAssistant(a.id, { statut: "TERMINE", contenu: `r${i}` }, deps);
    }
    // 6 messages ; les 3 derniers = r2, q3, r3 -> on retire r2 de tête.
    const h = await s.chargerHistoriquePourModele(c.id, { max: 3 }, deps);
    expect(h.map((x) => x.content)).toEqual(["q3", "r3"]);
    expect((await s.chargerHistoriquePourModele(c.id, { max: 4 }, deps)).map((x) => x.content)).toEqual(["q2", "r2", "q3", "r3"]);
    expect(await s.chargerHistoriquePourModele(c.id, { max: 0 }, deps)).toEqual([]);
    expect(await s.chargerHistoriquePourModele(c.id, {}, deps)).toHaveLength(6);
  });
});

describe("appels d'outils : enregistrement", () => {
  it("enregistre un appel normal, avec rang par défaut, résumé borné et conversation déduite", async () => {
    const { c, m } = await nouveauMessage();
    const a = await appel(m.id, "c1", { entrees: { site: "a.test" }, resume: "r".repeat(1000), siteId: "s1" });
    expect(a).toMatchObject({
      conversationId: c.id,
      messageId: m.id,
      callId: "c1",
      rank: 0,
      toolName: "lancer_audit",
      kind: "ECRITURE",
      status: "A_CONFIRMER",
      inputs: { site: "a.test" },
      estimatedCostUsd: 0.5,
      siteId: "s1",
      result: null,
      finishedAt: null,
    });
    expect(a.summary.length).toBeLessThanOrEqual(CHAT_LIMITS.toolSummaryMaxChars);
    const b = await appel(m.id, "c2", { statutInitial: "EN_COURS", kind: "LECTURE", rank: undefined });
    expect(b).toMatchObject({ rank: 1, status: "EN_COURS" });
    const imposé = await appel(m.id, "c3", { rank: 7 });
    expect(imposé.rank).toBe(7);
    expect((await s.listerAppelsOutil(m.id, deps)).map((x) => x.callId)).toEqual(["c1", "c2", "c3"]);
    expect((await s.lireAppelOutil(a.id, undefined, deps))?.id).toBe(a.id);
    expect(await s.lireAppelOutil("inconnu", undefined, deps)).toBeNull();
    await expect(appel("inconnu")).rejects.toMatchObject({ code: "MESSAGE_INTROUVABLE" });
  });

  it("est idempotent sur (messageId, callId), aussi en parallèle, sans modifier la ligne existante", async () => {
    const { m } = await nouveauMessage();
    const premier = await appel(m.id, "meme", { resume: "premier" });
    const second = await appel(m.id, "meme", { resume: "second", entrees: { autre: 1 }, statutInitial: "EN_COURS" });
    expect(second.id).toBe(premier.id);
    expect(second).toMatchObject({ summary: "premier", status: "A_CONFIRMER", inputs: { a: 1 } });

    const en = await Promise.all([appel(m.id, "course"), appel(m.id, "course"), appel(m.id, "course"), appel(m.id, "course")]);
    expect(new Set(en.map((x) => x.id)).size).toBe(1);
    expect(await db.prisma.seoChatToolCall.count({ where: { messageId: m.id, callId: "course" } })).toBe(1);
  });

  it("refuse les entrées secrètes : ligne ECHOUE/ENTREE_SECRETE, secret nulle part dans la ligne", async () => {
    const { m } = await nouveauMessage();
    const cas: Array<[string, unknown]> = [
      ["jeton", { note: `voici ${JETON} pour toi` }],
      ["mot de passe", { motDePasse: "hunter2-secret" }],
      ["cle api", { apiKey: "abc" }],
    ];
    for (const [nom, entrees] of cas) {
      const a = await appel(m.id, `secret-${nom}`, { entrees, resume: `avec ${JETON}`, statutInitial: "A_CONFIRMER" });
      expect(a).toMatchObject({ status: "ECHOUE", errorCode: "ENTREE_SECRETE" });
      expect(a.finishedAt).toEqual(NOW);
      const brut = await ligneAppel(a.id);
      const tout = JSON.stringify(brut);
      expect(tout).not.toContain(JETON);
      expect(tout).not.toContain("hunter2");
      expect(brut.inputsJson).not.toContain('"abc"');
      expect(brut.summary).not.toContain(JETON);
      expect(brut.errorMessage).toBeTruthy();
      expect(brut.resultJson).toBeNull();
      // Jamais confirmable ni démarrable.
      expect(await s.confirmerAppelOutil(a.id, a.conversationId, deps)).toBeNull();
      expect(await s.demarrerAppelOutil(a.id, deps)).toBeNull();
    }
    expect(await s.listerAppelsEnAttente((await db.prisma.seoChatMessage.findUniqueOrThrow({ where: { id: m.id } })).conversationId, deps)).toEqual([]);
  });

  it("refuse les entrées trop grandes ou non sérialisables (ECHOUE)", async () => {
    const { m } = await nouveauMessage();
    const grande = await appel(m.id, "gros", { entrees: { texte: "x".repeat(CHAT_LIMITS.toolInputMaxChars + 10) } });
    expect(grande).toMatchObject({ status: "ECHOUE", errorCode: "ENTREE_TROP_GRANDE" });
    const circulaire: Record<string, unknown> = {};
    circulaire.moi = circulaire;
    const invalide = await appel(m.id, "circ", { entrees: circulaire, statutInitial: "EN_COURS" });
    expect(invalide).toMatchObject({ status: "ECHOUE", errorCode: "ENTREES_INVALIDES" });
    expect((await ligneAppel(invalide.id)).finishedAt).toEqual(NOW);
  });

  it("refus d'emblée (outil non chargé) : ligne créée directement ECHOUE, entrées non conservées, jamais confirmable ni exécutable", async () => {
    const { c, m } = await nouveauMessage();
    const refus = { code: "OUTIL_NON_CHARGE" as const, message: `Outil non chargé ${JETON}`, resultat: `Résultat rendu au modèle ${JETON}` };
    const ligne = await appel(m.id, "nc", { entrees: { secret: JETON, a: 1 }, statutInitial: undefined, refus, coutEstimeUsd: 3 });
    expect(ligne).toMatchObject({ status: "ECHOUE", errorCode: "OUTIL_NON_CHARGE", inputs: {}, estimatedCostUsd: null });
    const brute = await ligneAppel(ligne.id);
    expect(brute).toMatchObject({ status: "ECHOUE", errorCode: "OUTIL_NON_CHARGE", inputsJson: "{}", finishedAt: NOW });
    expect(brute.errorMessage).toContain("Outil non chargé");
    expect(brute.resultJson).toContain("Résultat rendu au modèle");
    expect(JSON.stringify(brute)).not.toContain(JETON); // message et résultat masqués
    // Aucune transition possible depuis ECHOUE (statut final).
    expect(await s.confirmerAppelOutil(ligne.id, c.id, deps)).toBeNull();
    expect(await s.demarrerAppelOutil(ligne.id, deps)).toBeNull();
    expect(await s.listerAppelsEnAttente(c.id, deps)).toEqual([]);
    expect((await ligneAppel(ligne.id)).status).toBe("ECHOUE");
    // Le refus prime sur un statut initial fourni par erreur.
    expect(await appel(m.id, "nc2", { refus, statutInitial: "EN_COURS" })).toMatchObject({ status: "ECHOUE", errorCode: "OUTIL_NON_CHARGE" });
    // Idempotence inchangée : la ligne existante est renvoyée telle quelle.
    const encore = await appel(m.id, "nc", { refus: { ...refus, code: "ERREUR" } });
    expect(encore).toMatchObject({ id: ligne.id, errorCode: "OUTIL_NON_CHARGE" });
    expect(await db.prisma.seoChatToolCall.count({ where: { messageId: m.id } })).toBe(2);
    const existante = await appel(m.id, "a1");
    expect(await appel(m.id, "a1", { refus, statutInitial: undefined })).toMatchObject({ id: existante.id, status: "A_CONFIRMER" });
  });

  it("ni statut initial ni refus : erreur de programmation, aucune ligne", async () => {
    const { m } = await nouveauMessage();
    await expect(appel(m.id, "x", { statutInitial: undefined })).rejects.toThrow(/statut initial ou refus obligatoire/);
    expect(await db.prisma.seoChatToolCall.count({ where: { messageId: m.id } })).toBe(0);
  });
});

describe("appels d'outils : transitions gardées", () => {
  it("cycle complet confirmé : A_CONFIRMER -> CONFIRME -> EN_COURS -> REUSSI", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id);
    expect(a.status).toBe("A_CONFIRMER");
    const conf = await s.confirmerAppelOutil(a.id, a.conversationId, deps);
    expect(conf).toMatchObject({ status: "CONFIRME", confirmedCostCapUsd: 0.5 });
    expect(conf?.confirmedAt).toEqual(NOW);
    // Clore REUSSI depuis CONFIRME est refusé.
    expect(await s.cloreAppelOutil(a.id, { statut: "REUSSI" }, deps)).toBeNull();
    expect((await ligneAppel(a.id)).status).toBe("CONFIRME");
    expect(await s.demarrerAppelOutil(a.id, deps)).toMatchObject({ status: "EN_COURS" });
    expect(await s.demarrerAppelOutil(a.id, deps)).toBeNull();
    const fin = await s.cloreAppelOutil(a.id, { statut: "REUSSI", resultat: { n: 1 }, resume: "Fait", coutReelUsd: 0.4 }, deps);
    expect(fin).toMatchObject({ status: "REUSSI", result: '{"n":1}', summary: "Fait", actualCostUsd: 0.4, errorCode: null });
    expect(fin?.finishedAt).toEqual(NOW);
    // Final : plus rien ne bouge.
    expect(await s.cloreAppelOutil(a.id, { statut: "ECHOUE" }, deps)).toBeNull();
    expect(await s.refuserAppelOutil(a.id, a.conversationId, deps)).toBeNull();
    expect(await s.confirmerAppelOutil(a.id, a.conversationId, deps)).toBeNull();
  });

  it("refus : A_CONFIRMER -> REFUSE ; ni confirmer, ni démarrer, ni clore ensuite", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id);
    const refuse = await s.refuserAppelOutil(a.id, a.conversationId, deps);
    expect(refuse).toMatchObject({ status: "REFUSE", errorCode: "REFUSE_PAR_UTILISATEUR", errorMessage: "Vous avez refusé cette action." });
    expect(refuse?.finishedAt).toEqual(NOW);
    expect(await s.confirmerAppelOutil(a.id, a.conversationId, deps)).toBeNull();
    expect(await s.demarrerAppelOutil(a.id, deps)).toBeNull();
    expect(await s.cloreAppelOutil(a.id, { statut: "ECHOUE" }, deps)).toBeNull();
    expect(await s.cloreAppelOutil(a.id, { statut: "REUSSI" }, deps)).toBeNull();
    expect(await s.refuserAppelOutil(a.id, a.conversationId, deps)).toBeNull();
  });

  it("refuser un appel déjà confirmé est impossible", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id);
    await s.confirmerAppelOutil(a.id, a.conversationId, deps);
    expect(await s.refuserAppelOutil(a.id, a.conversationId, deps)).toBeNull();
    expect((await ligneAppel(a.id)).status).toBe("CONFIRME");
  });

  it("démarrer ou clore REUSSI sans confirmation est impossible ; ECHOUE possible depuis A_CONFIRMER", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id, "x1");
    expect(await s.demarrerAppelOutil(a.id, deps)).toBeNull();
    expect(await s.cloreAppelOutil(a.id, { statut: "REUSSI" }, deps)).toBeNull();
    const echec = await s.cloreAppelOutil(a.id, { statut: "ECHOUE", errorCode: "PLAFOND", errorMessage: `refus ${JETON}` }, deps);
    expect(echec).toMatchObject({ status: "ECHOUE", errorCode: "PLAFOND" });
    expect(echec?.errorMessage).not.toContain(JETON);
    expect(await s.confirmerAppelOutil("inconnu", "conv", deps)).toBeNull();
    expect(await s.refuserAppelOutil("inconnu", "conv", deps)).toBeNull();
    expect(await s.demarrerAppelOutil("inconnu", deps)).toBeNull();
    expect(await s.cloreAppelOutil("inconnu", { statut: "ECHOUE" }, deps)).toBeNull();
  });

  it("une lecture EN_COURS se clôt directement (REUSSI ou ECHOUE) ; ECHOUE sans code reçoit ERREUR", async () => {
    const { m } = await nouveauMessage();
    const l1 = await appel(m.id, "l1", { kind: "LECTURE", statutInitial: "EN_COURS", coutEstimeUsd: null });
    expect(await s.cloreAppelOutil(l1.id, { statut: "REUSSI", resultat: "ok" }, deps)).toMatchObject({ status: "REUSSI", result: "ok" });
    const l2 = await appel(m.id, "l2", { kind: "LECTURE", statutInitial: "EN_COURS" });
    expect(await s.cloreAppelOutil(l2.id, { statut: "ECHOUE", errorMessage: "panne" }, deps)).toMatchObject({ status: "ECHOUE", errorCode: "ERREUR", errorMessage: "panne" });
    // Un appel sans coût estimé : le plafond confirmé reste vide.
    const sansCout = await appel(m.id, "l3", { coutEstimeUsd: null });
    expect((await s.confirmerAppelOutil(sansCout.id, sansCout.conversationId, deps))?.confirmedCostCapUsd).toBeNull();
  });

  it("COURSE : 8 confirmations simultanées => exactement une seule obtient la ligne", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id);
    const resultats = await Promise.all(Array.from({ length: 8 }, () => s.confirmerAppelOutil(a.id, a.conversationId, deps)));
    expect(resultats.filter((r) => r !== null)).toHaveLength(1);
    expect((await ligneAppel(a.id)).status).toBe("CONFIRME");
  });

  it("COURSE : confirmer et refuser en même temps => une seule issue", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id);
    const [c, r] = await Promise.all([s.confirmerAppelOutil(a.id, a.conversationId, deps), s.refuserAppelOutil(a.id, a.conversationId, deps)]);
    expect([c, r].filter((x) => x !== null)).toHaveLength(1);
  });

  it("masque et borne le résultat à la clôture", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id, "res", { kind: "LECTURE", statutInitial: "EN_COURS" });
    const fin = await s.cloreAppelOutil(a.id, { statut: "REUSSI", resultat: { jeton: JETON, texte: "y".repeat(CHAT_LIMITS.toolResultMaxChars * 2) }, resume: `jeton ${JETON}` }, deps);
    expect(fin?.result?.length).toBeLessThanOrEqual(CHAT_LIMITS.toolResultMaxChars);
    const brut = await ligneAppel(a.id);
    expect(JSON.stringify(brut)).not.toContain(JETON);
    expect(brut.resultJson).toContain("[résultat tronqué]");
  });

  it("liste les appels en attente du plus ancien au plus récent", async () => {
    const { c, m } = await nouveauMessage();
    const a1 = await appel(m.id, "p1");
    const a2 = await appel(m.id, "p2");
    await db.prisma.seoChatToolCall.update({ where: { id: a1.id }, data: { createdAt: ilYa(5) } });
    await db.prisma.seoChatToolCall.update({ where: { id: a2.id }, data: { createdAt: ilYa(10) } });
    const p3 = await appel(m.id, "p3");
    await s.refuserAppelOutil(p3.id, p3.conversationId, deps);
    expect((await s.listerAppelsEnAttente(c.id, deps)).map((x) => x.callId)).toEqual(["p2", "p1"]);
  });
});

describe("expiration des confirmations", () => {
  it("expire les A_CONFIRMER trop anciens, jamais les autres, puis plus rien ne les ranime", async () => {
    const { m } = await nouveauMessage();
    const vieux = await appel(m.id, "v");
    const frais = await appel(m.id, "f");
    const confirme = await appel(m.id, "c");
    await s.confirmerAppelOutil(confirme.id, confirme.conversationId, deps);
    const ancien = new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs - 60_000);
    await db.prisma.seoChatToolCall.updateMany({ where: { id: { in: [vieux.id, confirme.id] } }, data: { createdAt: ancien } });

    expect(await s.expirerConfirmations({}, deps)).toBe(1);
    expect(await ligneAppel(vieux.id)).toMatchObject({
      status: "EXPIRE",
      errorCode: "EXPIRE",
      errorMessage: "Cette demande n'a pas été confirmée à temps.",
    });
    expect((await ligneAppel(vieux.id)).finishedAt).toEqual(NOW);
    expect((await ligneAppel(frais.id)).status).toBe("A_CONFIRMER");
    expect((await ligneAppel(confirme.id)).status).toBe("CONFIRME");
    expect(await s.expirerConfirmations({}, deps)).toBe(0);
    // Confirmer un expiré est refusé.
    expect(await s.confirmerAppelOutil(vieux.id, vieux.conversationId, deps)).toBeNull();
    expect(await s.demarrerAppelOutil(vieux.id, deps)).toBeNull();
    // Délai personnalisé.
    expect(await s.expirerConfirmations({ plusVieuxQueMs: 0 }, { maintenant: () => new Date(NOW.getTime() + 1000) })).toBe(1);
    expect((await ligneAppel(frais.id)).status).toBe("EXPIRE");
  });
});

describe("plafond mensuel du chat", () => {
  it("renvoie le défaut sans créer de ligne", async () => {
    expect(await s.lirePlafondChatUsd(deps)).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
    expect(await db.prisma.seoAiSettings.count()).toBe(0);
    expect(await s.ecrirePlafondChatUsd(null, deps)).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
    expect(await db.prisma.seoAiSettings.count()).toBe(0);
  });

  it("écrit, relit, revient au défaut avec null, ne touche pas monthlyCapUsd", async () => {
    await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 77 } });
    expect(await s.ecrirePlafondChatUsd(25, deps)).toBe(25);
    expect(await s.lirePlafondChatUsd(deps)).toBe(25);
    expect((await db.prisma.seoAiSettings.findUniqueOrThrow({ where: { id: 1 } })).monthlyCapUsd).toBe(77);
    expect(await s.ecrirePlafondChatUsd(null, deps)).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
    expect(await s.lirePlafondChatUsd(deps)).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
    expect((await db.prisma.seoAiSettings.findUniqueOrThrow({ where: { id: 1 } })).chatMonthlyCapUsd).toBeNull();
    expect((await db.prisma.seoAiSettings.findUniqueOrThrow({ where: { id: 1 } })).monthlyCapUsd).toBe(77);
  });

  it("crée la ligne à l'écriture et refuse les valeurs invalides", async () => {
    expect(await s.ecrirePlafondChatUsd(12.5, deps)).toBe(12.5);
    expect(await db.prisma.seoAiSettings.count()).toBe(1);
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, MAX_CHAT_MONTHLY_CAP_USD + 1]) {
      await expect(s.ecrirePlafondChatUsd(v, deps)).rejects.toMatchObject({ code: "PLAFOND_INVALIDE" });
    }
    expect(await s.lirePlafondChatUsd(deps)).toBe(12.5);
    expect(await s.ecrirePlafondChatUsd(MAX_CHAT_MONTHLY_CAP_USD, deps)).toBe(MAX_CHAT_MONTHLY_CAP_USD);
  });
});

describe("appels d'outils : gardes de conversation et de délai", () => {
  it("confirmer ou refuser un appel d'une AUTRE conversation est refusé, lire avec garde aussi", async () => {
    const { m } = await nouveauMessage();
    const autre = await nouveauMessage();
    const a = await appel(m.id, "garde");
    expect(await s.confirmerAppelOutil(a.id, autre.m.conversationId, deps)).toBeNull();
    expect(await s.refuserAppelOutil(a.id, autre.m.conversationId, deps)).toBeNull();
    expect((await ligneAppel(a.id)).status).toBe("A_CONFIRMER");
    expect(await s.lireAppelOutil(a.id, autre.m.conversationId, deps)).toBeNull();
    expect((await s.lireAppelOutil(a.id, a.conversationId, deps))?.id).toBe(a.id);
    expect((await s.confirmerAppelOutil(a.id, a.conversationId, deps))?.status).toBe("CONFIRME");
  });

  it("confirmer un appel périmé non balayé est refusé et le marque expiré", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id, "perime");
    const ancien = new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs - 1000);
    await db.prisma.seoChatToolCall.update({ where: { id: a.id }, data: { createdAt: ancien } });
    expect(await s.confirmerAppelOutil(a.id, a.conversationId, deps)).toBeNull();
    expect(await ligneAppel(a.id)).toMatchObject({ status: "EXPIRE", errorCode: "EXPIRE", confirmedAt: null });
    // Un appel juste dans le délai passe encore.
    const b = await appel(m.id, "limite");
    await db.prisma.seoChatToolCall.update({ where: { id: b.id }, data: { createdAt: new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs + 1000) } });
    expect((await s.confirmerAppelOutil(b.id, b.conversationId, deps))?.status).toBe("CONFIRME");
  });
  it("refuser un appel périmé non balayé est refusé (null) et le marque expiré, comme confirmer", async () => {
    const { m } = await nouveauMessage();
    const a = await appel(m.id, "perime-refus");
    await db.prisma.seoChatToolCall.update({ where: { id: a.id }, data: { createdAt: new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs - 1000) } });
    expect(await s.refuserAppelOutil(a.id, a.conversationId, deps)).toBeNull();
    expect(await ligneAppel(a.id)).toMatchObject({ status: "EXPIRE", errorCode: "EXPIRE" });
    // Un appel juste dans le délai peut encore être refusé.
    const b = await appel(m.id, "limite-refus");
    await db.prisma.seoChatToolCall.update({ where: { id: b.id }, data: { createdAt: new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs + 1000) } });
    expect((await s.refuserAppelOutil(b.id, b.conversationId, deps))?.status).toBe("REFUSE");
  });
});

describe("conversations en attente de confirmation (requête groupée)", () => {
  it("ne renvoie que les conversations avec un A_CONFIRMER non périmé", async () => {
    const a = await nouveauMessage();
    const b = await nouveauMessage();
    const c = await nouveauMessage();
    const d = await nouveauMessage();
    await appel(a.m.id, "a1");
    const bPerime = await appel(b.m.id, "b1");
    await db.prisma.seoChatToolCall.update({ where: { id: bPerime.id }, data: { createdAt: new Date(NOW.getTime() - CHAT_LIMITS.confirmationTtlMs - 60_000) } });
    const cRefuse = await appel(c.m.id, "c1");
    await s.refuserAppelOutil(cRefuse.id, cRefuse.conversationId, deps);
    const ids = [a.c.id, b.c.id, c.c.id, d.c.id];
    expect([...(await s.conversationsAvecConfirmationEnAttente(ids, deps))]).toEqual([a.c.id]);
    expect((await s.conversationsAvecConfirmationEnAttente([], deps)).size).toBe(0);
    expect((await s.conversationsAvecConfirmationEnAttente([b.c.id, c.c.id], deps)).size).toBe(0);
  });
});
