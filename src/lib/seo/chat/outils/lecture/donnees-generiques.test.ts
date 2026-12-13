import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { MARQUE_TRONQUE } from "../../masquage";
import { schemaOutilApi } from "../contrat";
import { verifierIntegrite } from "../registre";
import { CHAMPS_MODELES, ENUMS } from "./champs-modeles";
import { CLASSEMENT, type ClasseModele } from "./classement";
import { BUDGET_DONNEES, decrireDonnees, interrogerDonnees, modelesLisibles, TEXTE_MAX } from "./donnees-generiques";
import { appeler, creerBaseTest, donneesDe, echecDe, jourIlYa, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

/** Entrées complètes d'interroger_donnees (tous les champs sont requis par le schéma). */
function q(partiel: Record<string, unknown>) {
  return { modele: "Site", siteId: null, filtres: null, champs: null, tri: null, limite: null, mode: null, agregat: null, ...partiel };
}
const f = (champ: string, operateur: string, valeur: string | null = null, valeurs: string[] | null = null) => ({ champ, operateur, valeur, valeurs });

interface Lignes {
  modele: string;
  portee: string;
  total: number;
  affiches: number;
  tronque: boolean;
  champsTronques: string[];
  lignes: Record<string, unknown>[];
  note?: string;
}

const FAUX = "FAUXSECRET";
const EXCLUS = Object.entries(CLASSEMENT as Readonly<Record<string, ClasseModele>>)
  .filter(([, c]) => c.statut === "EXCLU")
  .map(([n]) => n);

let base: BaseTest;
let A: string;
let B: string;
let C: string;
let auditA: string;
let auditB: string;

async function semer(prisma: PrismaClient) {
  const a = await prisma.site.create({
    data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test", umamiWebsiteId: "umami-alpha", indexNowKey: `${FAUX}-INDEXNOW`, webVitalsKey: `${FAUX}-VITALS` },
  });
  const b = await prisma.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test", indexNowKey: `${FAUX}-INDEXNOW-B` } });
  const c = await prisma.site.create({ data: { name: "Gamma", domain: "gamma.test", scopeValue: "gamma.test" } });
  A = a.id;
  B = b.id;
  C = c.id;

  // Search Console : 10 requêtes × 30 jours pour A, 5 lignes pour B, 120 lignes très longues pour C.
  const lignesA = [];
  for (let r = 0; r < 10; r += 1) for (let j = 0; j < 30; j += 1) lignesA.push({ siteId: A, date: jourIlYa(j), query: `requete ${r}`, clicks: r + j, impressions: 100, positionSum: 500 });
  await prisma.gscQueryDay.createMany({ data: lignesA });
  await prisma.gscQueryDay.createMany({ data: [0, 1, 2, 3, 4].map((j) => ({ siteId: B, date: jourIlYa(j), query: "requete beta", clicks: 1000, impressions: 1, positionSum: 1 })) });
  await prisma.gscQueryDay.createMany({
    data: Array.from({ length: 120 }, (_, i) => ({ siteId: C, date: jourIlYa(i % 60), query: `longue ${i} ${"mot ".repeat(150)}`, clicks: i, impressions: 1, positionSum: 1 })),
  });

  // Audits et pages (chemin relationnel page -> audit -> site).
  auditA = (await prisma.siteAudit.create({ data: { siteId: A, trigger: "MANUAL", status: "SUCCESS", queuedAt: MAINTENANT } })).id;
  auditB = (await prisma.siteAudit.create({ data: { siteId: B, trigger: "MANUAL", status: "SUCCESS", queuedAt: MAINTENANT } })).id;
  await prisma.auditPage.createMany({
    data: Array.from({ length: 30 }, (_, i) => ({ auditId: auditA, url: `https://alpha.test/p${i}`, statusCode: i % 3 === 0 ? 404 : 200, title: `Titre ${i} ${"long ".repeat(200)}`, crawledAt: MAINTENANT })),
  });
  await prisma.auditPage.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ auditId: auditB, url: `https://beta.test/p${i}`, statusCode: 404, crawledAt: MAINTENANT })) });

  // Recommandations (comptage par site).
  await prisma.seoRecommendation.create({ data: { siteId: A, source: "AUDIT", fingerprint: "fa", title: "Reco A", status: "OPEN" } });
  await prisma.seoRecommendation.create({ data: { siteId: B, source: "AUDIT", fingerprint: "fb", title: "Reco B", status: "OPEN" } });

  // Runs Claude : clé de site historique (UUID Umami) pour A, identifiant du site pour B ; contenus à ne jamais lire.
  await prisma.claudeRun.create({ data: { title: "Run A", siteId: "umami-alpha", body: `${FAUX}-BODY`, summary: `${FAUX}-SUMMARY`, dossier: `${FAUX}-DOSSIER`, report: `${FAUX}-REPORT` } });
  await prisma.claudeRun.create({ data: { title: "Run B", siteId: B, fixFailures: `${FAUX}-FIX` } });
  await prisma.claudeSession.create({ data: { source: "LOCAL", externalId: "s1", title: "Session", lastText: `${FAUX}-TRANSCRIPT` } });

  // Tables à champs sensibles.
  await prisma.youtubeChannel.create({ data: { kind: "OWNED", channelId: "UC1", title: "Ma chaîne", credentialsEnc: `${FAUX}-OAUTH`, scopes: `${FAUX}-SCOPES` } });
  await prisma.alertSettings.create({ data: { id: "default", recipient: "+22500000000" } });
  await prisma.alertLog.create({ data: { dedupKey: "email:1", kind: "email", text: `${FAUX}-OBJET-EMAIL`, status: "SENT" } });
  await prisma.siteAuditSettings.create({ data: { siteId: A, httpCredentials: `${FAUX}-HTTP` } });
  await prisma.openClawTask.create({ data: { name: "tâche", message: `${FAUX}-MESSAGE`, logTail: `${FAUX}-LOG` } });
  const conv = await prisma.seoChatConversation.create({ data: { title: "Discussion A", siteId: A } });
  await prisma.seoChatMessage.create({ data: { conversationId: conv.id, role: "UTILISATEUR", content: `${FAUX}-CHAT`, status: "TERMINE" } });

  // Cache sans lien vers un site (portée non restreignable).
  await prisma.seoLabsCache.create({ data: { kind: "domain_overview", target: "alpha.test", locationCode: 2384, languageCode: "fr", payload: "{}" } });
}

beforeAll(async () => {
  base = await creerBaseTest("donnees-generiques");
  await semer(base.prisma);
}, 120_000);
afterAll(async () => {
  await base?.fermer();
});

// ── decrire_donnees ───────────────────────────────────────────

describe("decrire_donnees", () => {
  it("liste les tables lisibles par domaine, compacte, et dit ce qui n'est pas accessible", async () => {
    const d = await donneesDe<{ total: number; domaines: { domaine: string; tables: string[] }[]; inaccessibles: string }>(decrireDonnees, { modele: null }, base.contexte());
    expect(d.total).toBe(modelesLisibles().length);
    expect(d.domaines.flatMap((x) => x.tables)).toHaveLength(d.total);
    expect(d.inaccessibles).toMatch(/emails/);
    expect(d.inaccessibles).toMatch(/CRM/);
    expect(d.inaccessibles).toMatch(/formulaires/);
    expect(d.inaccessibles).toMatch(/WhatsApp/);
    expect(d.inaccessibles).toMatch(/secrets/);
    const texte = JSON.stringify(d);
    for (const exclu of EXCLUS) expect(texte).not.toMatch(new RegExp(`\\b${exclu} :`));
    const complet = await lancerComplet(decrireDonnees, { modele: null }, base.contexte());
    expect(complet.ok).toBe(true);
    expect(complet.texteModele.length).toBeLessThan(12_000);
    expect(complet.texteModele).not.toContain(MARQUE_TRONQUE);
  });

  it("décrit une table : champs typés, énumérations, champs non lisibles sans raison, portée et index", async () => {
    const d = await donneesDe<{ champs: { nom: string; type: string; valeurs?: string[] }[]; champsNonLisibles: string[]; portee: string; index: string[] }>(
      decrireDonnees,
      { modele: "Site" },
      base.contexte(),
    );
    const noms = d.champs.map((c) => c.nom);
    expect(noms).toContain("domain");
    expect(noms).not.toContain("indexNowKey");
    expect(d.champsNonLisibles).toEqual(["indexNowKey", "webVitalsKey"]);
    expect(JSON.stringify(d)).not.toMatch(/prudence/); // pas de raison détaillée
    expect(d.champs.find((c) => c.nom === "scope")?.valeurs).toEqual([...ENUMS.SiteScope]);
    expect(d.portee).toMatch(/champ id/);
    const page = await donneesDe<{ portee: string; index: string[]; regles: string[] }>(decrireDonnees, { modele: "auditpage" }, base.contexte());
    expect(page.portee).toMatch(/relation audit/);
    expect(page.index).toContain("auditId, statusCode");
    expect(page.regles.join(" ")).toMatch(/volumineuse/);
  });

  it("répond INTROUVABLE, à l'identique, pour un modèle inconnu, exclu ou hérité", async () => {
    const reference = await echecDe(decrireDonnees, { modele: "ModeleInexistant" }, base.contexte());
    expect(reference.code).toBe("INTROUVABLE");
    for (const nom of [...EXCLUS, ...EXCLUS.map((n) => n.toLowerCase()), "__proto__", "constructor", "toString", "hasOwnProperty", "prototype"]) {
      const r = await echecDe(decrireDonnees, { modele: nom }, base.contexte());
      expect(r, nom).toEqual(reference);
    }
  });

  it("reste sous 12 000 caractères pour chaque table lisible", async () => {
    for (const nom of modelesLisibles()) {
      const r = await lancerComplet(decrireDonnees, { modele: nom }, base.contexte());
      expect(r.ok, nom).toBe(true);
      expect(r.texteModele.length, nom).toBeLessThan(12_000);
      expect(r.texteModele, nom).not.toContain(MARQUE_TRONQUE);
    }
  });
});

// ── interroger_donnees : nominal ──────────────────────────────

describe("interroger_donnees : lectures nominales", () => {
  it("filtre, sélectionne et trie (Search Console d'un site)", async () => {
    const d = await donneesDe<Lignes>(
      interrogerDonnees,
      q({ modele: "GscQueryDay", siteId: A, filtres: [f("date", "superieur_ou_egal", jourIlYa(6)), f("query", "egal", "requete 9")], champs: ["date", "query", "clicks"], tri: { champ: "clicks", ordre: "desc" }, limite: 5 }),
      base.contexte(),
    );
    expect(d.total).toBe(7);
    expect(d.affiches).toBe(5);
    expect(d.tronque).toBe(true);
    expect(d.lignes.map((l) => l.clicks)).toEqual([15, 14, 13, 12, 11]);
    expect(Object.keys(d.lignes[0]).sort()).toEqual(["clicks", "date", "id", "query"]);
    expect(d.portee).toBe(`site ${A}`);
  });

  it("compte, avec la portée de la conversation", async () => {
    const tous = await donneesDe<{ total: number }>(interrogerDonnees, q({ modele: "SeoRecommendation", filtres: [f("status", "egal", "OPEN")], mode: "compter" }), base.contexte());
    expect(tous.total).toBe(2);
    const seulA = await donneesDe<{ total: number }>(interrogerDonnees, q({ modele: "SeoRecommendation", filtres: [f("status", "egal", "OPEN")], mode: "compter" }), base.contexte({ siteId: A }));
    expect(seulA.total).toBe(1);
  });

  it("agrège avec et sans regroupement", async () => {
    const somme = await donneesDe<{ resultat: number; lignesConcernees: number }>(
      interrogerDonnees,
      q({ modele: "GscQueryDay", siteId: A, filtres: [f("query", "dans", null, ["requete 0", "requete 1"])], mode: "agreger", agregat: { operation: "somme", champ: "clicks", groupePar: null } }),
      base.contexte(),
    );
    // requete 0 : 0+1+…+29 = 435 ; requete 1 : 1+…+30 = 465.
    expect(somme).toMatchObject({ resultat: 900, lignesConcernees: 60 });

    const groupes = await donneesDe<{ groupes: { groupe: string; resultat: number; lignes: number }[]; affiches: number; tronque: boolean }>(
      interrogerDonnees,
      q({ modele: "GscQueryDay", siteId: A, filtres: [f("date", "superieur_ou_egal", jourIlYa(29))], agregat: { operation: "somme", champ: "clicks", groupePar: "query" } }),
      base.contexte(),
    );
    expect(groupes.affiches).toBe(10);
    expect(groupes.tronque).toBe(false);
    expect(groupes.groupes[0]).toEqual({ groupe: "requete 9", resultat: 9 * 30 + 435, lignes: 30 });

    const parStatut = await donneesDe<{ groupes: { groupe: number; resultat: number }[] }>(
      interrogerDonnees,
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA)], mode: "agreger", agregat: { operation: "compter", champ: null, groupePar: "statusCode" } }),
      base.contexte(),
    );
    expect(parStatut.groupes).toEqual([
      { groupe: 200, resultat: 20, lignes: 20 },
      { groupe: 404, resultat: 10, lignes: 10 },
    ]);

    const moyenne = await donneesDe<{ resultat: number }>(
      interrogerDonnees,
      q({ modele: "GscQueryDay", siteId: A, filtres: [f("query", "egal", "requete 0")], mode: "agreger", agregat: { operation: "moyenne", champ: "clicks", groupePar: null } }),
      base.contexte(),
    );
    expect(moyenne.resultat).toBe(14.5);

    const derniere = await donneesDe<{ resultat: string }>(interrogerDonnees, q({ modele: "SiteAudit", mode: "agreger", agregat: { operation: "max", champ: "queuedAt", groupePar: null } }), base.contexte());
    expect(derniere.resultat).toBe(MAINTENANT.toISOString());
  });

  it("sélection par défaut : sans les textes longs, et dates en ISO", async () => {
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "SiteAudit", siteId: A }), base.contexte());
    expect(d.lignes[0].queuedAt).toBe(MAINTENANT.toISOString());
    expect(d.lignes[0]).not.toHaveProperty("settingsSnapshot");
  });

  it("chaque table lisible se lit sur la vraie base (délégué, champs, tri par défaut)", async () => {
    const factice = (type: string): string => {
      if (type.startsWith("enum:")) return (ENUMS as Readonly<Record<string, readonly string[]>>)[type.slice(5).replace(/\?$/, "")][0];
      const base = type.replace(/\?$/, "");
      return ({ texte: "x", entier: "0", grand_entier: "0", decimal: "0", booleen: "true", date: "2026-01-01" } as Record<string, string>)[base] ?? "x";
    };
    const table = CHAMPS_MODELES as Readonly<Record<string, { champs: Readonly<Record<string, string>>; index: readonly (readonly string[])[] }>>;
    for (const nom of modelesLisibles()) {
      const classe = (CLASSEMENT as Readonly<Record<string, ClasseModele>>)[nom];
      const volumineux = classe.statut === "LISIBLE" && classe.volumineux;
      const tete = table[nom].index[0][0];
      const filtres = volumineux ? [f(tete, "egal", factice(table[nom].champs[tete]))] : null;
      const r = await appeler(interrogerDonnees, q({ modele: nom, filtres, limite: 1 }), base.contexte());
      expect(r.ok, `${nom} : ${r.ok ? "" : r.message}`).toBe(true);
    }
  });
});

// ── interroger_donnees : refus ────────────────────────────────

describe("interroger_donnees : validation stricte", () => {
  it("modèle inconnu, exclu ou hérité : INTROUVABLE identique", async () => {
    const reference = await echecDe(interrogerDonnees, q({ modele: "ModeleInexistant" }), base.contexte());
    expect(reference.code).toBe("INTROUVABLE");
    for (const nom of [...EXCLUS, "__proto__", "constructor", "toString", "valueOf", "$queryRaw", "site.findMany"]) {
      const r = await echecDe(interrogerDonnees, q({ modele: nom, mode: "compter" }), base.contexte());
      expect(r, nom).toEqual(reference);
    }
  });

  it("champ exclu ou secret : refusé en sélection, en filtre, en tri, en agrégat et en groupement", async () => {
    const cas = [
      q({ modele: "Site", champs: ["indexNowKey"] }),
      q({ modele: "Site", filtres: [f("webVitalsKey", "non_nul")] }),
      q({ modele: "Site", tri: { champ: "indexNowKey", ordre: "asc" } }),
      q({ modele: "YoutubeChannel", champs: ["title", "credentialsEnc"] }),
      q({ modele: "YoutubeChannel", tri: { champ: "scopes", ordre: "desc" } }),
      q({ modele: "SeoChatMessage", filtres: [f("conversationId", "egal", "x"), f("content", "contient", "a")] }),
      q({ modele: "ClaudeRun", champs: ["body"] }),
      q({ modele: "ClaudeRun", mode: "agreger", agregat: { operation: "compter", champ: "summary", groupePar: null } }),
      q({ modele: "AlertLog", filtres: [f("createdAt", "superieur", "2026-01-01")], mode: "agreger", agregat: { operation: "compter", champ: null, groupePar: "text" } }),
      q({ modele: "SiteAuditSettings", champs: ["httpCredentials"] }),
      q({ modele: "AlertSettings", champs: ["recipient"] }),
    ];
    for (const entrees of cas) {
      const r = await echecDe(interrogerDonnees, entrees, base.contexte());
      expect(r.code, JSON.stringify(entrees)).toBe("ENTREES_INVALIDES");
      expect(r.message).toMatch(/champ inconnu ou non lisible/);
    }
  });

  it("tentatives d'injection : noms hérités refusés par la table, noms exotiques refusés par le schéma", async () => {
    for (const nom of ["__proto__", "constructor", "toString", "hasOwnProperty", "prototype"]) {
      for (const entrees of [q({ champs: [nom] }), q({ filtres: [f(nom, "egal", "x")] }), q({ tri: { champ: nom, ordre: "asc" } })]) {
        const r = await echecDe(interrogerDonnees, entrees, base.contexte());
        expect(r.code).toBe("ENTREES_INVALIDES");
      }
    }
    for (const nom of ['name" OR 1=1 --', "$where", "name.length", "a b", "audit.siteId", "'", ""]) {
      expect(interrogerDonnees.schema.safeParse(q({ champs: [nom] })).success, nom).toBe(false);
      expect(interrogerDonnees.schema.safeParse(q({ filtres: [f(nom, "egal", "x")] })).success, nom).toBe(false);
    }
  });

  it("opérateur inconnu, limite et listes trop grandes : refusés par le schéma", () => {
    const s = interrogerDonnees.schema;
    expect(s.safeParse(q({ filtres: [f("name", "like", "x")] })).success).toBe(false);
    expect(s.safeParse(q({ filtres: [f("name", "$ne", "x")] })).success).toBe(false);
    expect(s.safeParse(q({ limite: 100 })).success).toBe(false);
    expect(s.safeParse(q({ limite: 50 })).success).toBe(true);
    expect(s.safeParse(q({ filtres: Array.from({ length: 9 }, () => f("name", "egal", "x")) })).success).toBe(false);
    expect(s.safeParse(q({ champs: Array.from({ length: 13 }, (_, i) => `c${i}`) })).success).toBe(false);
    expect(s.safeParse(q({ mode: "supprimer" })).success).toBe(false);
  });

  it("valeur mal typée : refusée avant la requête, sans recopier la valeur", async () => {
    const cas = [
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA), f("statusCode", "egal", "quatre-cent-quatre")] }),
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA), f("statusCode", "dans", null, ["404", "abc"])] }),
      q({ modele: "SiteAudit", filtres: [f("queuedAt", "superieur", "2026-13-45")] }),
      q({ modele: "SiteAudit", filtres: [f("queuedAt", "superieur", "2026-02-31")] }),
      q({ modele: "SiteAudit", filtres: [f("status", "egal", "INCONNU_ZZZ")] }),
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA), f("indexable", "egal", "peut-etre")] }),
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA), f("indexable", "contient", "t")] }),
      q({ modele: "SiteAudit", filtres: [f("status", "egal", null)] }),
      q({ modele: "SiteAudit", filtres: [f("status", "dans")] }),
      q({ modele: "SiteAudit", filtres: [f("siteId", "est_nul")] }),
      q({ modele: "SiteAudit", mode: "agreger", agregat: { operation: "somme", champ: "status", groupePar: null } }),
      q({ modele: "SiteAudit", mode: "agreger", agregat: null }),
      q({ modele: "SiteAudit", mode: "compter", agregat: { operation: "compter", champ: null, groupePar: null } }),
    ];
    for (const entrees of cas) {
      const r = await echecDe(interrogerDonnees, entrees, base.contexte());
      expect(r.code, JSON.stringify(entrees)).toBe("ENTREES_INVALIDES");
      for (const valeur of ["quatre-cent-quatre", "abc", "2026-13-45", "2026-02-31", "INCONNU_ZZZ", "peut-etre"]) expect(r.message).not.toContain(valeur);
    }
  });

  it("table volumineuse : filtre indexé obligatoire, agrégat sans filtre refusé, tri indexé", async () => {
    const sansFiltre = await echecDe(interrogerDonnees, q({ modele: "GscQueryDay" }), base.contexte({ siteId: A }));
    expect(sansFiltre.message).toMatch(/volumineuse/);
    const agregatSansFiltre = await echecDe(interrogerDonnees, q({ modele: "GscQueryDay", siteId: A, agregat: { operation: "somme", champ: "clicks", groupePar: "query" } }), base.contexte());
    expect(agregatSansFiltre.code).toBe("ENTREES_INVALIDES");
    // Filtre hors tête d'index, sans site, dans une discussion générale : refusé (balayage complet).
    const horsIndex = await echecDe(interrogerDonnees, q({ modele: "GscQueryDay", filtres: [f("clicks", "superieur", "3")] }), base.contexte());
    expect(horsIndex.message).toMatch(/siteId/);
    const triNonIndexe = await echecDe(interrogerDonnees, q({ modele: "GscRow", siteId: A, filtres: [f("date", "egal", jourIlYa(1))], tri: { champ: "ctr", ordre: "desc" } }), base.contexte());
    expect(triNonIndexe.message).toMatch(/indexé/);
    // Avec le site et une période : accepté, y compris en comptage.
    const compte = await donneesDe<{ total: number }>(interrogerDonnees, q({ modele: "GscQueryDay", siteId: A, filtres: [f("date", "egal", jourIlYa(0))], mode: "compter" }), base.contexte());
    expect(compte.total).toBe(10);
  });
});

// ── Portée par site ───────────────────────────────────────────

describe("interroger_donnees : une conversation du site A ne lit pas le site B", () => {
  it("restreint une table à champ de site, refuse un autre site (entrée ou filtre)", async () => {
    const ctxA = base.contexte({ siteId: A });
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "GscQueryDay", filtres: [f("date", "egal", jourIlYa(0))], limite: 50 }), ctxA);
    expect(d.lignes.every((l) => l.siteId === A)).toBe(true);
    expect(d.total).toBe(10);
    const autreSite = await echecDe(interrogerDonnees, q({ modele: "GscQueryDay", siteId: B, filtres: [f("date", "egal", jourIlYa(0))] }), ctxA);
    expect(autreSite.code).toBe("NON_AUTORISE");
    const filtreAutreSite = await echecDe(interrogerDonnees, q({ modele: "GscQueryDay", filtres: [f("siteId", "egal", B)] }), ctxA);
    expect(filtreAutreSite.code).toBe("NON_AUTORISE");
    const dansAutreSite = await echecDe(interrogerDonnees, q({ modele: "SeoRecommendation", filtres: [f("siteId", "dans", null, [A, B])] }), ctxA);
    expect(dansAutreSite.code).toBe("NON_AUTORISE");
    const sites = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "Site" }), ctxA);
    expect(sites.lignes.map((l) => l.id)).toEqual([A]);
    const siteB = await echecDe(interrogerDonnees, q({ modele: "Site", filtres: [f("id", "egal", B)] }), ctxA);
    expect(siteB.code).toBe("NON_AUTORISE");
  });

  it("restreint par chemin relationnel (pages d'audit) : l'audit du site B reste invisible", async () => {
    const ctxA = base.contexte({ siteId: A });
    const pagesB = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditB)] }), ctxA);
    expect(pagesB.total).toBe(0);
    const pagesA = await donneesDe<{ total: number }>(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("statusCode", "egal", "404")], mode: "compter" }), ctxA);
    expect(pagesA.total).toBe(10);
    // Discussion générale : sans site ni audit, le même comptage balaierait toutes les pages (table volumineuse) : refusé.
    const general = await echecDe(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("statusCode", "egal", "404")], mode: "compter" }), base.contexte());
    expect(general.code).toBe("ENTREES_INVALIDES");
    const generalParAudit = await donneesDe<{ total: number }>(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("auditId", "dans", null, [auditA, auditB]), f("statusCode", "egal", "404")], mode: "compter" }), base.contexte());
    expect(generalParAudit.total).toBe(15);
  });

  it("restreint par clé de site historique (runs Claude reliés par l'identifiant Umami)", async () => {
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "ClaudeRun" }), base.contexte({ siteId: A }));
    expect(d.lignes.map((l) => l.title)).toEqual(["Run A"]);
    const runB = await echecDe(interrogerDonnees, q({ modele: "ClaudeRun", filtres: [f("siteId", "egal", B)] }), base.contexte({ siteId: A }));
    expect(runB.code).toBe("NON_AUTORISE");
    const parUmami = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "ClaudeRun", filtres: [f("siteId", "egal", "umami-alpha")] }), base.contexte({ siteId: A }));
    expect(parUmami.total).toBe(1);
  });

  it("table sans lien vers le site : refusée dans une conversation de site, lisible en discussion générale", async () => {
    const r = await echecDe(interrogerDonnees, q({ modele: "SeoLabsCache" }), base.contexte({ siteId: A }));
    expect(r.code).toBe("NON_AUTORISE");
    const avecSite = await echecDe(interrogerDonnees, q({ modele: "SeoLabsCache", siteId: A }), base.contexte());
    expect(avecSite.code).toBe("NON_AUTORISE");
    const general = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "SeoLabsCache" }), base.contexte());
    expect(general.total).toBe(1);
    expect(general.lignes[0]).not.toHaveProperty("payload");
  });

  it("table commune à tous les sites : lisible dans une conversation de site", async () => {
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "YoutubeChannel" }), base.contexte({ siteId: A }));
    expect(d.total).toBe(1);
    expect(d.portee).toMatch(/commune/);
  });
});

describe("interroger_donnees : textes libres des tables communes (autre site)", () => {
  const ERREUR = "échec sur beta.test « Titre de Beta »";
  const passage = async () => {
    await base.prisma.seoSupervisorPass.create({ data: { sitesChecked: 2, errors: ERREUR, trigger: "AUTO" } });
  };

  it("en discussion générale, l'erreur d'un passage est lisible", async () => {
    await passage();
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "SeoSupervisorPass", champs: ["errors", "sitesChecked"] }), base.contexte({ siteId: null }));
    expect(JSON.stringify(d.lignes)).toContain("beta.test");
  });

  it("rattachée à un site : le champ est refusé comme un champ inconnu, par défaut, en filtre, en tri et en agrégat", async () => {
    const ctx = base.contexte({ siteId: A });
    const ok = await lancerComplet(interrogerDonnees, q({ modele: "SeoSupervisorPass" }), ctx);
    expect(ok.ok).toBe(true);
    expect(ok.texteModele).not.toContain("beta.test");
    expect(ok.texteModele).not.toContain("Titre de Beta");
    for (const e of [
      q({ modele: "SeoSupervisorPass", champs: ["errors"] }),
      q({ modele: "SeoSupervisorPass", filtres: [f("errors", "contient", "beta")] }),
      q({ modele: "SeoSupervisorPass", tri: { champ: "errors", ordre: "asc" } }),
      q({ modele: "SeoSupervisorPass", mode: "agreger", agregat: { operation: "compter", champ: null, groupePar: "errors" } }),
    ]) {
      expect((await echecDe(interrogerDonnees, e, ctx)).code).toBe("ENTREES_INVALIDES");
    }
    // Même avec siteId explicite dans une discussion générale.
    expect((await echecDe(interrogerDonnees, q({ modele: "SeoSupervisorPass", siteId: A, champs: ["errors"] }), base.contexte({ siteId: null }))).code).toBe("ENTREES_INVALIDES");
  });

  it("le tri par défaut retiré de la vue retombe sur l'identifiant (YoutubeChannel trié par titre)", async () => {
    const r = await lancerComplet(interrogerDonnees, q({ modele: "YoutubeChannel" }), base.contexte({ siteId: A }));
    expect(r.ok).toBe(true);
    expect(r.texteModele).not.toMatch(/"title"/);
  });

  it("decrire_donnees nomme les champs réservés à la discussion générale", async () => {
    const d = await donneesDe<Record<string, unknown>>(decrireDonnees, { modele: "SeoSupervisorPass" }, base.contexte({ siteId: A }));
    expect(d.champsDiscussionGeneraleSeulement).toEqual(["errors"]);
  });
});

describe("SystemHeartbeat.source : réservée à la discussion générale", () => {
  const SOURCE = "vps-site-beta-infra";
  let idBattement: string;

  beforeAll(async () => {
    const l = await base.prisma.systemHeartbeat.create({ data: { source: SOURCE, status: "ONLINE", message: "ok", receivedAt: MAINTENANT } });
    idBattement = l.id;
  });

  it("discussion générale : la source est un champ lisible, filtrable et décrit comme tel", async () => {
    const ctx = base.contexte({ siteId: null });
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "SystemHeartbeat", filtres: [f("source", "egal", SOURCE)], champs: ["source", "status"] }), ctx);
    expect(JSON.stringify(d.lignes)).toContain(SOURCE);
    const desc = await donneesDe<Record<string, unknown>>(decrireDonnees, { modele: "SystemHeartbeat" }, ctx);
    expect(JSON.stringify(desc.champs)).toContain('"source"');
    expect(desc.champsDiscussionGeneraleSeulement).toEqual(expect.arrayContaining(["source", "message"]));
  });

  it("conversation de site : la source est absente de la description et refusée en sélection, filtre, tri et agrégat", async () => {
    const ctx = base.contexte({ siteId: A });
    const desc = await donneesDe<Record<string, unknown>>(decrireDonnees, { modele: "SystemHeartbeat" }, ctx);
    // Comme les autres champs réservés (ex. SeoSupervisorPass.errors) : le nom est décrit comme « discussion générale seulement », la valeur n'est jamais lisible.
    expect(desc.champsDiscussionGeneraleSeulement).toEqual(expect.arrayContaining(["source"]));
    for (const e of [
      q({ modele: "SystemHeartbeat", filtres: [f("id", "egal", idBattement)], champs: ["source"] }),
      q({ modele: "SystemHeartbeat", filtres: [f("source", "egal", SOURCE)] }),
      q({ modele: "SystemHeartbeat", filtres: [f("id", "egal", idBattement)], tri: { champ: "source", ordre: "asc" } }),
      q({ modele: "SystemHeartbeat", filtres: [f("id", "egal", idBattement)], mode: "agreger", agregat: { operation: "compter", champ: null, groupePar: "source" } }),
    ]) {
      expect((await echecDe(interrogerDonnees, e, ctx)).code).toBe("ENTREES_INVALIDES");
    }
  });

  it("conversation de site : une lecture par identifiant réussit sans jamais renvoyer la source (ni siteId explicite d'une conversation générale)", async () => {
    const r = await lancerComplet(interrogerDonnees, q({ modele: "SystemHeartbeat", filtres: [f("id", "egal", idBattement)] }), base.contexte({ siteId: A }));
    expect(r.ok).toBe(true);
    expect(r.texteModele).not.toContain(SOURCE);
    const explicite = await echecDe(interrogerDonnees, q({ modele: "SystemHeartbeat", siteId: A, filtres: [f("source", "egal", SOURCE)] }), base.contexte({ siteId: null }));
    expect(explicite.code).toBe("ENTREES_INVALIDES");
  });
});

// ── Taille, textes, secrets ───────────────────────────────────

describe("interroger_donnees : taille, textes et secrets", () => {
  it("coupe les textes à 300 caractères et le signale", async () => {
    const d = await donneesDe<Lignes>(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA)], champs: ["url", "title"], limite: 3 }), base.contexte());
    expect(d.champsTronques).toEqual(["title"]);
    for (const l of d.lignes) expect(String(l.title).length).toBeLessThanOrEqual(TEXTE_MAX);
  });

  it("reste sous 12 000 caractères dans le pire cas volumineux et dit qu'il a réduit", async () => {
    const entrees = q({ modele: "GscQueryDay", siteId: C, filtres: [f("date", "superieur_ou_egal", jourIlYa(59))], champs: ["date", "query", "clicks", "impressions", "positionSum", "siteId"], limite: 50 });
    const d = await donneesDe<Lignes>(interrogerDonnees, entrees, base.contexte());
    expect(JSON.stringify(d).length).toBeLessThanOrEqual(BUDGET_DONNEES);
    expect(d.total).toBe(120);
    expect(d.affiches).toBeLessThan(50);
    expect(d.tronque).toBe(true);
    expect(d.note).toMatch(/réduit/);
    const complet = await lancerComplet(interrogerDonnees, entrees, base.contexte());
    expect(complet.ok).toBe(true);
    expect(complet.texteModele.length).toBeLessThan(12_000);
    expect(complet.texteModele).not.toContain(MARQUE_TRONQUE);

    const pages = await lancerComplet(interrogerDonnees, q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA)], champs: ["url", "title", "h1", "canonical"], limite: 50 }), base.contexte());
    expect(pages.texteModele.length).toBeLessThan(12_000);
  });

  it("aucun faux secret ni contenu exclu n'apparaît, quelle que soit la table lue", async () => {
    const lectures = [
      q({ modele: "Site" }),
      q({ modele: "Site", siteId: A }),
      q({ modele: "YoutubeChannel" }),
      q({ modele: "ClaudeRun" }),
      q({ modele: "ClaudeSession" }),
      q({ modele: "AlertSettings" }),
      q({ modele: "AlertLog", filtres: [f("createdAt", "superieur", "2000-01-01")] }),
      q({ modele: "SiteAuditSettings" }),
      q({ modele: "OpenClawTask", filtres: [f("status", "egal", "QUEUED")] }),
      q({ modele: "SeoChatMessage", filtres: [f("role", "egal", "UTILISATEUR"), f("conversationId", "commence_par", "c")] }),
      q({ modele: "SeoChatMessage", filtres: [f("conversationId", "commence_par", "c")], mode: "agreger", agregat: { operation: "compter", champ: null, groupePar: "role" } }),
      q({ modele: "AlertLog", filtres: [f("kind", "egal", "email"), f("createdAt", "superieur", "2000-01-01")], mode: "agreger", agregat: { operation: "max", champ: "status", groupePar: "kind" } }),
    ];
    for (const entrees of lectures) {
      const r = await appeler(interrogerDonnees, entrees, base.contexte());
      expect(r.ok, `${JSON.stringify(entrees)} : ${r.ok ? "" : r.message}`).toBe(true);
      const texte = JSON.stringify(r);
      expect(texte).not.toContain(FAUX);
      expect(texte).not.toContain("+22500000000");
      expect(texte).not.toContain("email:1");
    }
    const description = JSON.stringify(await appeler(decrireDonnees, { modele: "YoutubeChannel" }, base.contexte()));
    expect(description).not.toContain(FAUX);
  });
});

// ── Lecture seule et intégrité ────────────────────────────────

describe("interroger_donnees : lecture seule", () => {
  it("n'appelle que findMany, count, groupBy et aggregate, jamais de SQL brut", async () => {
    const appels: string[] = [];
    const reel = base.prisma as unknown as Record<string | symbol, unknown>;
    const espion = new Proxy(reel, {
      get(cible, prop) {
        const valeur = Reflect.get(cible, prop);
        if (typeof prop !== "string") return valeur;
        if (prop.startsWith("$")) {
          appels.push(prop);
          return typeof valeur === "function" ? (valeur as (...a: unknown[]) => unknown).bind(cible) : valeur;
        }
        if (valeur && typeof valeur === "object" && typeof (valeur as { findMany?: unknown }).findMany === "function") {
          return new Proxy(valeur as Record<string | symbol, unknown>, {
            get(delegue, methode) {
              const fn = Reflect.get(delegue, methode);
              if (typeof methode === "string") appels.push(`${prop}.${methode}`);
              return typeof fn === "function" ? (fn as (...a: unknown[]) => unknown).bind(delegue) : fn;
            },
          });
        }
        return valeur;
      },
    }) as unknown as PrismaClient;
    const ctx = { ...base.contexte({ siteId: A }), prisma: espion };
    const scenarios = [
      q({ modele: "GscQueryDay", filtres: [f("date", "egal", jourIlYa(0))] }),
      q({ modele: "GscQueryDay", filtres: [f("date", "egal", jourIlYa(0))], mode: "compter" }),
      q({ modele: "GscQueryDay", filtres: [f("date", "egal", jourIlYa(0))], agregat: { operation: "somme", champ: "clicks", groupePar: null } }),
      q({ modele: "GscQueryDay", filtres: [f("date", "egal", jourIlYa(0))], agregat: { operation: "max", champ: "clicks", groupePar: "query" } }),
      q({ modele: "ClaudeRun" }),
      q({ modele: "AuditPage", filtres: [f("auditId", "egal", auditA)] }),
    ];
    for (const entrees of scenarios) expect((await appeler(interrogerDonnees, entrees, ctx)).ok).toBe(true);
    expect(appels.length).toBeGreaterThan(0);
    const methodes = new Set(appels.map((a) => a.split(".")[1] ?? a));
    for (const m of methodes) expect(["findMany", "count", "groupBy", "aggregate"], `appel interdit : ${m}`).toContain(m);
    expect(appels.some((a) => a.startsWith("$"))).toBe(false);
  });

  it("les deux outils passent le contrôle d'intégrité du registre (schéma strict)", () => {
    expect(verifierIntegrite([decrireDonnees, interrogerDonnees])).toEqual([]);
    expect(() => schemaOutilApi(interrogerDonnees)).not.toThrow();
    expect(() => schemaOutilApi(decrireDonnees)).not.toThrow();
    expect(decrireDonnees.genre).toBe("LECTURE");
    expect(interrogerDonnees.genre).toBe("LECTURE");
  });
});
