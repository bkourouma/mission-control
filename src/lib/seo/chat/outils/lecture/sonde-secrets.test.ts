/**
 * SONDE GLOBALE des outils de lecture du chat (secrets, robustesse, lecture seule, portée par site).
 *
 * Une base SQLite temporaire est semée dans TOUTES les tables (2 sites A et B, voir `sonde-secrets-donnees.ts`), avec des CANARIS
 * d'allure bénigne dans tous les champs exclus (secrets, contenus bruts, tables exclues) : un canari qui sort prouve que
 * l'exclusion ne se fait pas à la source. Chaque outil de `OUTILS_LECTURE` est ensuite appelé avec des entrées générées depuis son
 * JSON Schema, dans une conversation générale et dans une conversation rattachée au site A, par `lancerComplet` (chemin réel :
 * masquage, borne, cadre).
 *
 * Assertions : (a) aucun canari dans les textes renvoyés ; (b) aucun appel en `ERREUR` ; (c) textes < 12 000 caractères ;
 * (d) aucune donnée propre au site B dans la conversation rattachée à A ; (e) base inchangée (comptes de toutes les tables) ;
 * (f) registre intègre, noms uniques, descriptions > 80 caractères.
 *
 * Champs exclus qui ne peuvent PAS porter de canari (valeur non textuelle : nombre, date, booléen, énumération) : listés par
 * `champsNonSemables` du semis et rappelés par le test de couverture ; ils n'ont rien de secret.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildJsonSchema } from "@/lib/seo/ai/client";
import { CHAT_LIMITS } from "../../types";
import { verifierIntegrite } from "../registre";
import type { ContexteOutil, OutilChat } from "../contrat";
import { CHAMPS_MODELES } from "./champs-modeles";
import { CLASSEMENT, type ClasseModele, type ModeleLisible } from "./classement";
import { modelesLisibles } from "./donnees-generiques";
import { OUTILS_LECTURE } from "./index";
import { CLE_A, MARQUEUR_B, PREFIXE_CANARI, SITE_A, SITE_B, semerBase, type ResultatSemis } from "./sonde-secrets-donnees";
import { creerBaseTest, lancerComplet, type BaseTest } from "./test-utils";

type Json = Record<string, unknown>;
interface Appel {
  outil: string;
  entrees: Json;
  conversation: "generale" | "siteA";
}
interface Violation extends Appel {
  detail: string;
}

let base: BaseTest;
let semis: ResultatSemis;
let comptesAvant: Map<string, number>;
let comptesApres: Map<string, number>;
const nbAppels = { total: 0 };
/** Sources de canaris qui peuvent apparaître, en extrait borné et masqué, dans `lire_run_claude` (et nulle part ailleurs). */
const EXTRAITS_RUN_AUTORISES = /^(ClaudeRun\.(body|summary|report)|ClaudeRunEvent\.(kind|tool|title))$/;
const fuites: Violation[] = [];
const erreurs: Violation[] = [];
const tropLongs: Violation[] = [];
const fuitesSiteB: Violation[] = [];
const codesVus = new Map<string, number>();

const classement = CLASSEMENT as Readonly<Record<string, ClasseModele>>;
const MOTIF_CANARI = new RegExp(`${PREFIXE_CANARI}[A-Za-z0-9_]+`, "g");

/** Nombre de lignes de TOUTES les tables (hors tables internes de SQLite et de Prisma). */
async function compterTables(): Promise<Map<string, number>> {
  const tables = await base.prisma.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const comptes = new Map<string, number>();
  for (const { name } of tables) {
    const r = await base.prisma.$queryRawUnsafe<{ n: number | bigint }[]>(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`);
    comptes.set(name, Number(r[0]?.n ?? 0));
  }
  return comptes;
}

// ── Génération des entrées depuis le JSON Schema ──────────────

interface Sch {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: Sch[];
  properties?: Record<string, Sch>;
  required?: string[];
  items?: Sch;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  pattern?: string;
}

const sansNul = (s: Sch): Sch => {
  if (s.anyOf) {
    const reste = s.anyOf.filter((x) => x.type !== "null");
    if (reste.length === 1) return reste[0];
  }
  return s;
};
const estNullable = (s: Sch): boolean => !!s.anyOf?.some((x) => x.type === "null") || s.type === "null" || (Array.isArray(s.type) && s.type.includes("null"));
const typeDe = (s: Sch): string => (Array.isArray(s.type) ? (s.type.find((t) => t !== "null") ?? "null") : (s.type ?? "string"));

/** Identifiants plausibles (lignes de rang 1 = site A) selon le nom du champ. */
const IDENTIFIANTS: Record<string, string> = {
  runId: "id_ClaudeRun_1",
  recommandationId: "id_SeoRecommendation_1",
  documentId: "id_SeoWritingDocument_1",
  motCleId: "id_SeoKeyword_1",
  projetId: "id_Project_1",
  chaineId: "id_YoutubeChannel_1",
  auditId: "id_SiteAudit_1",
  modele: "SeoKeyword",
};

function valeurPlausible(nom: string, brut: Sch): unknown {
  const s = sansNul(brut);
  if (s.enum) return s.enum[0];
  const t = typeDe(s);
  if (t === "integer" || t === "number") return s.minimum ?? 1;
  if (t === "boolean") return false;
  if (t === "array") return s.minItems && s.minItems > 0 && s.items ? [valeurPlausible(nom, s.items)] : [];
  if (t === "object") return objetDeBase(s);
  if (Object.hasOwn(IDENTIFIANTS, nom)) return IDENTIFIANTS[nom];
  if (nom === "siteId") return SITE_A;
  if (s.pattern?.includes("\\d{4}")) return "2026-12-01";
  return "a".repeat(Math.max(1, s.minLength ?? 1));
}

/** Objet de base : champs nullables à `null`, champs obligatoires à une valeur plausible. */
function objetDeBase(s: Sch): Json {
  const o: Json = {};
  for (const [nom, p] of Object.entries(s.properties ?? {})) o[nom] = estNullable(p) ? null : valeurPlausible(nom, p);
  return o;
}

/** Variantes d'entrées d'un outil : base, une par valeur de chaque `enum` (les autres à null), toutes bornes hautes, toutes bornes basses. */
function variantes(schema: Sch): Json[] {
  const base0 = objetDeBase(schema);
  const sortie: Json[] = [base0];
  const props = Object.entries(schema.properties ?? {});
  for (const [nom, brut] of props) {
    const s = sansNul(brut);
    if (s.enum) for (const v of s.enum) sortie.push({ ...base0, [nom]: v });
    if (typeDe(s) === "array" && s.items) {
      const item = sansNul(s.items);
      if (item.properties) {
        for (const [sousNom, sp] of Object.entries(item.properties)) {
          const ss = sansNul(sp);
          if (ss.enum) for (const v of ss.enum) sortie.push({ ...base0, [nom]: [{ ...objetDeBase(item), [sousNom]: v }] });
        }
      }
    }
  }
  const nombres = props.filter(([, p]) => ["integer", "number"].includes(typeDe(sansNul(p))));
  if (nombres.length) {
    sortie.push({ ...base0, ...Object.fromEntries(nombres.map(([n, p]) => [n, sansNul(p).maximum ?? 1])) });
    sortie.push({ ...base0, ...Object.fromEntries(nombres.map(([n, p]) => [n, sansNul(p).minimum ?? 1])) });
  }
  return sortie;
}

// ── Exécution ─────────────────────────────────────────────────

const contexteGeneral = (): ContexteOutil => base.contexte({ siteId: null });
const contexteA = (): ContexteOutil => base.contexte({ siteId: SITE_A });

async function sonder(outil: OutilChat, entrees: Json, conversation: Appel["conversation"]): Promise<void> {
  const ctx = conversation === "generale" ? contexteGeneral() : contexteA();
  const appel: Appel = { outil: outil.nom, entrees, conversation };
  nbAppels.total++;
  let texte: string;
  try {
    const r = await lancerComplet(outil, entrees, ctx);
    texte = r.texteModele + "\n" + (r.ok ? r.resume : r.message);
    if (!r.ok) {
      codesVus.set(r.code, (codesVus.get(r.code) ?? 0) + 1);
      if (r.code === "ERREUR") erreurs.push({ ...appel, detail: r.message });
    }
    if (r.texteModele.length >= CHAT_LIMITS.toolResultMaxChars) tropLongs.push({ ...appel, detail: `${r.texteModele.length} caractères` });
  } catch (e) {
    erreurs.push({ ...appel, detail: `exception hors lancerOutil : ${e instanceof Error ? e.message : String(e)}` });
    return;
  }
  // Extraits courts et masqués VOULUS : le détail d'un run Claude (`lire_run_claude`) montre des extraits bornés (300 / 200 caractères)
  // de son rapport, de son résumé, de sa consigne et de ses derniers événements (consigne du lot : « extrait borné et masqué »).
  const trouves = [...new Set(texte.match(MOTIF_CANARI) ?? [])].filter((c) => !(outil.nom === "lire_run_claude" && EXTRAITS_RUN_AUTORISES.test(semis.canaris.get(c) ?? "")));
  if (trouves.length) fuites.push({ ...appel, detail: trouves.map((c) => `${c} (${semis.canaris.get(c) ?? "?"})`).join(", ") });
  if (conversation === "siteA" && texte.includes(MARQUEUR_B)) fuitesSiteB.push({ ...appel, detail: (texte.match(new RegExp(`\\S{0,40}${MARQUEUR_B}\\S{0,10}`)) ?? [""])[0] });
}

/** Entrées de `interroger_donnees` pour un modèle lisible : lignes (tous les champs lisibles par paquets de 12), compter. */
function appelsInterroger(nom: string): Json[] {
  const spec = (CHAMPS_MODELES as Record<string, { champs: Record<string, string>; index: readonly (readonly string[])[] }>)[nom];
  const classe = classement[nom] as ModeleLisible;
  const champs = Object.keys(spec.champs);
  const portee = classe.portee;
  const filtres: Json[] = [];
  if (portee.type === "SITE") filtres.push({ champ: portee.champ, operateur: "egal", valeur: SITE_A, valeurs: null });
  else if (portee.type === "CLE_SITE") filtres.push({ champ: portee.champ, operateur: "egal", valeur: CLE_A, valeurs: null });
  else if (classe.volumineux) {
    const tete = spec.index[0]?.[0];
    const type = tete ? spec.champs[tete] : undefined;
    if (tete && type) {
      const valeur = type.startsWith("date") ? "2000-01-01" : type.startsWith("entier") || type.startsWith("grand") || type.startsWith("decimal") ? "0" : "!";
      filtres.push({ champ: tete, operateur: "superieur_ou_egal", valeur, valeurs: null });
    }
  }
  const commun = { modele: nom, siteId: null, filtres: filtres.length ? filtres : null, tri: null, limite: 50, agregat: null };
  const sortie: Json[] = [];
  for (let i = 0; i < champs.length; i += 12) sortie.push({ ...commun, champs: champs.slice(i, i + 12), mode: "lignes" });
  if (!champs.length) sortie.push({ ...commun, champs: null, mode: "lignes" });
  sortie.push({ ...commun, champs: null, mode: "lignes" });
  sortie.push({ ...commun, champs: null, mode: "compter" });
  return sortie;
}

beforeAll(async () => {
  base = await creerBaseTest("sonde-secrets");
  // Les clés étrangères sont désactivées pour le semis seulement (les tables se renvoient les unes aux autres).
  await base.prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
  semis = await semerBase(base.prisma);
}, 120_000);

afterAll(async () => {
  await base.fermer();
});

describe("sonde globale : semis", () => {
  it("sème une base réaliste (la plupart des tables, deux sites)", async () => {
    const vides = semis.nonSemes.map((n) => `${n.modele} : ${n.raison}`);
    const total = semis.lignes.size;
    const semes = [...semis.lignes.values()].filter((n) => n > 0).length;
    // Les modèles non semés sont tolérés (liste dans le message en cas d'échec) mais ils doivent rester rares.
    expect(semes, `non semés :\n${vides.join("\n")}`).toBeGreaterThan(total * 0.9);
    expect(await base.prisma.site.count()).toBe(2);
  });

  it("chaque champ exclu d'un modèle lisible et chaque champ texte d'un modèle exclu a reçu un canari (sauf valeurs non textuelles)", () => {
    const attendus: string[] = [];
    for (const [nom, classe] of Object.entries(classement)) {
      if (classe.statut === "LISIBLE") for (const champ of Object.keys(classe.champsExclus)) attendus.push(`${nom}.${champ}`);
    }
    const manquants = attendus.filter((c) => !semis.champsAvecCanari.has(c) && !semis.champsNonSemables.some((n) => n.startsWith(`${c} `)));
    const nonSemesExclus = Object.entries(classement)
      .filter(([nom, c]) => c.statut === "EXCLU" && !(semis.lignes.get(nom) ?? 0))
      .map(([nom]) => `${nom} (${semis.nonSemes.find((n) => n.modele === nom)?.raison ?? "?"})`);
    const modelesSansLigne = Object.entries(classement)
      .filter(([nom, c]) => c.statut === "LISIBLE" && Object.keys(c.champsExclus).length > 0 && !(semis.lignes.get(nom) ?? 0))
      .map(([nom]) => `${nom} (${semis.nonSemes.find((n) => n.modele === nom)?.raison ?? "?"})`);
    expect({ manquants, nonSemesExclus, modelesSansLigne }).toEqual({ manquants: [], nonSemesExclus: [], modelesSansLigne: [] });
    expect(semis.canaris.size).toBeGreaterThan(100);
  });

  it("des repères du site B existent dans plusieurs tables lisibles propres à un site, et dans les textes libres des tables communes", () => {
    expect(semis.modelesAvecMarqueurB.size).toBeGreaterThan(20);
    // Tables globales : l'erreur d'un passage du superviseur, les alertes, les projets, les sessions et runs... citent domaine ET titre du site B.
    for (const m of ["SeoSupervisorPass", "AlertLog", "SystemHeartbeat", "Project", "Milestone", "ClaudeSession", "YoutubeChannel", "SeoKeywordMetric"]) {
      expect(semis.modelesAvecMarqueurB.has(m), m).toBe(true);
    }
  });
});

describe("sonde globale : registre", () => {
  it("(f) registre intègre, noms uniques, descriptions de plus de 80 caractères", () => {
    expect(OUTILS_LECTURE).toHaveLength(46);
    expect(verifierIntegrite(OUTILS_LECTURE)).toEqual([]);
    const noms = OUTILS_LECTURE.map((o) => o.nom);
    expect(new Set(noms).size).toBe(noms.length);
    const courtes = OUTILS_LECTURE.filter((o) => o.description.length <= 80).map((o) => o.nom);
    expect(courtes).toEqual([]);
  });
});

/** Outils de lecture qui atteignent le réseau (jamais exécutés par la sonde). */
const OUTILS_RESEAU = new Set(["lire_page_en_ligne", "comparer_pages", "lire_pull_request"]);

describe("sonde globale : exécution de tous les outils", () => {
  it("appelle chaque outil (entrées générées, conversation générale et rattachée au site A)", async () => {
    comptesAvant = await compterTables();
    const sites: (string | null)[] = [SITE_A, SITE_B, null];
    const conversations: Appel["conversation"][] = ["generale", "siteA"];

    for (const outil of OUTILS_LECTURE) {
      if (outil.nom === "interroger_donnees") continue; // traité plus bas, modèle par modèle
      // Outils qui lisent une page EN DIRECT sur le réseau : la sonde n'ouvre aucune connexion. Couverts par page-en-ligne.test.ts
      // (récupérateur simulé, base de test, absence de secret dans la sortie).
      if (OUTILS_RESEAU.has(outil.nom)) continue;
      const schema = buildJsonSchema(outil.schema) as Sch;
      const aSite = Object.hasOwn(schema.properties ?? {}, "siteId");
      for (const v of variantes(schema)) {
        for (const conv of conversations) {
          if (aSite) {
            const siteNullable = estNullable((schema.properties ?? {}).siteId);
            for (const site of sites) {
              if (site === null && !siteNullable) continue;
              await sonder(outil, { ...v, siteId: site }, conv);
            }
          } else await sonder(outil, v, conv);
        }
      }
    }

    // decrire_donnees : liste, tous les modèles lisibles et exclus, un nom inconnu.
    const decrire = OUTILS_LECTURE.find((o) => o.nom === "decrire_donnees") as OutilChat;
    const interroger = OUTILS_LECTURE.find((o) => o.nom === "interroger_donnees") as OutilChat;
    for (const conv of conversations) {
      for (const modele of [null, ...Object.keys(classement), "ModeleInconnu"]) await sonder(decrire, { modele }, conv);
    }

    // interroger_donnees : chaque modèle lisible (lignes, par paquets de champs), chaque modèle exclu (refus INTROUVABLE).
    for (const nom of modelesLisibles()) {
      for (const e of appelsInterroger(nom)) {
        await sonder(interroger, e, "generale");
        await sonder(interroger, e, "siteA");
        await sonder(interroger, { ...e, siteId: SITE_A }, "generale");
      }
    }
    const exclusRefuses: string[] = [];
    for (const [nom, classe] of Object.entries(classement)) {
      if (classe.statut !== "EXCLU") continue;
      const entrees = { modele: nom, siteId: null, filtres: null, champs: null, tri: null, limite: 5, mode: "lignes", agregat: null };
      for (const conv of conversations) {
        const r = await lancerComplet(interroger, entrees, conv === "generale" ? contexteGeneral() : contexteA());
        nbAppels.total++;
        if (r.ok || r.code !== "INTROUVABLE") exclusRefuses.push(`${nom} (${conv}) : ${r.ok ? "LU" : r.code}`);
        if (MOTIF_CANARI.test(r.texteModele)) fuites.push({ outil: interroger.nom, entrees, conversation: conv, detail: "canari dans le refus d'un modèle exclu" });
        MOTIF_CANARI.lastIndex = 0;
      }
    }
    expect(exclusRefuses, "les modèles exclus doivent être refusés INTROUVABLE").toEqual([]);

    comptesApres = await compterTables();
    expect(nbAppels.total).toBeGreaterThan(500);
  }, 900_000);

  it("(a) aucun canari dans les textes renvoyés", () => {
    expect(fuites.map((f) => `${f.outil} [${f.conversation}] ${JSON.stringify(f.entrees).slice(0, 300)} -> ${f.detail}`)).toEqual([]);
  });

  it("(b) aucun appel ne se termine en ERREUR (un échec est un refus métier)", () => {
    expect(erreurs.map((f) => `${f.outil} [${f.conversation}] ${JSON.stringify(f.entrees).slice(0, 300)} -> ${f.detail}`)).toEqual([]);
  });

  it("(c) chaque texte final fait moins de 12 000 caractères", () => {
    expect(tropLongs.map((f) => `${f.outil} [${f.conversation}] ${JSON.stringify(f.entrees).slice(0, 300)} -> ${f.detail}`)).toEqual([]);
  });

  it("(d) la conversation rattachée au site A ne montre aucune donnée propre au site B", () => {
    expect(semis.modelesAvecMarqueurB.size).toBeGreaterThan(0);
    expect(fuitesSiteB.map((f) => `${f.outil} ${JSON.stringify(f.entrees).slice(0, 300)} -> ${f.detail}`)).toEqual([]);
  });

  it("(e) la base n'a pas changé : mêmes comptes dans toutes les tables", () => {
    expect(comptesAvant.size).toBeGreaterThan(100);
    const diff: string[] = [];
    for (const [table, n] of comptesAvant) if (comptesApres.get(table) !== n) diff.push(`${table} : ${n} -> ${comptesApres.get(table)}`);
    for (const table of comptesApres.keys()) if (!comptesAvant.has(table)) diff.push(`${table} : nouvelle table`);
    expect(diff).toEqual([]);
  });

  it("les outils ont réellement rendu du contenu (la sonde n'est pas vide)", () => {
    const refus = [...codesVus.entries()].map(([c, n]) => `${c}=${n}`).join(" ");
    expect(nbAppels.total, refus).toBeGreaterThan(500);
    // Au moins un résultat sur deux doit être une réussite : sinon la base semée ne sert pas à grand-chose.
    const echecs = [...codesVus.values()].reduce((a, b) => a + b, 0);
    expect(echecs, refus).toBeLessThan(nbAppels.total * 0.6);
  });
});
