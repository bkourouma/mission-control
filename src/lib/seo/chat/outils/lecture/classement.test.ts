/**
 * Garde-fous du classement fermé des modèles (lecture du VRAI `prisma/schema.prisma`, en texte) :
 * - chaque modèle du schéma est classé, et le classement ne cite aucun modèle disparu ;
 * - tout champ au nom de secret d'un modèle lisible est exclu (liste blanche courte et justifiée) ;
 * - les modèles exclus d'office le restent, et les champs sensibles nommés par le périmètre sont exclus ;
 * - `champs-modeles.ts` correspond exactement au schéma (mêmes modèles lisibles, mêmes champs scalaires moins les exclus, mêmes
 *   types, mêmes index) : une évolution du schéma fait échouer ce test au lieu d'exposer un champ.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estCleSecrete } from "../../masquage";
import { CHAMPS_MODELES, ENUMS } from "./champs-modeles";
import { CLASSEMENT, DOMAINES, classeDe, type ClasseModele, type ModeleLisible } from "./classement";

// ── Lecture du schéma (texte) ─────────────────────────────────

interface ChampSchema {
  nom: string;
  /** Type de base (sans « ? » ni « [] »). */
  base: string;
  nullable: boolean;
  liste: boolean;
  attrs: string;
}
interface ModeleSchema {
  champs: ChampSchema[];
  blocs: string[];
}

function lireSchema(): { modeles: Map<string, ModeleSchema>; enums: Map<string, string[]> } {
  const texte = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
  const modeles = new Map<string, ModeleSchema>();
  const enums = new Map<string, string[]>();
  let courant: { genre: string; nom: string; lignes: string[] } | null = null;
  for (const brute of texte.split(/\r?\n/)) {
    const ligne = brute.replace(/\/\/.*$/, "").trim();
    const debut = /^(model|enum)\s+(\w+)\s*\{/.exec(ligne);
    if (debut) {
      courant = { genre: debut[1], nom: debut[2], lignes: [] };
      continue;
    }
    if (!courant) continue;
    if (ligne === "}") {
      if (courant.genre === "enum") enums.set(courant.nom, courant.lignes.map((l) => l.split(/\s+/)[0]));
      else {
        const champs: ChampSchema[] = [];
        const blocs: string[] = [];
        for (const l of courant.lignes) {
          if (l.startsWith("@@")) blocs.push(l);
          else {
            const [nom, type, ...attrs] = l.split(/\s+/);
            champs.push({ nom, base: type.replace(/[?[\]]/g, ""), nullable: type.endsWith("?"), liste: type.endsWith("[]"), attrs: attrs.join(" ") });
          }
        }
        modeles.set(courant.nom, { champs, blocs });
      }
      courant = null;
      continue;
    }
    if (ligne) courant.lignes.push(ligne);
  }
  return { modeles, enums };
}

const { modeles: SCHEMA, enums: ENUMS_SCHEMA } = lireSchema();
const SCALAIRES: Record<string, string> = {
  String: "texte",
  Int: "entier",
  BigInt: "grand_entier",
  Float: "decimal",
  Decimal: "decimal",
  Boolean: "booleen",
  DateTime: "date",
  Json: "json",
};
const estScalaire = (c: ChampSchema) => Object.hasOwn(SCALAIRES, c.base) || ENUMS_SCHEMA.has(c.base) || c.base === "Bytes";
const champsScalaires = (nom: string) => (SCHEMA.get(nom)?.champs ?? []).filter(estScalaire);
const classes = Object.entries(CLASSEMENT as Readonly<Record<string, ClasseModele>>);
const lisibles = classes.filter((e): e is [string, ModeleLisible] => e[1].statut === "LISIBLE");

// ── Détection des noms de secrets ─────────────────────────────

/** Mots (découpe camelCase / snake_case / kebab-case) qui désignent un secret. */
const MOTS_SECRETS = new Set([
  "token", "tokens", "key", "keys", "apikey", "credential", "credentials", "encrypted", "encryption", "enc", "refresh", "cookie", "cookies",
  "hash", "hashes", "salt", "passphrase", "auth", "secret", "secrets", "password", "passwd", "pwd", "otp", "totp", "bearer", "jwt", "private",
]);
/** Fragments cherchés n'importe où dans le nom (en minuscules). */
const FRAGMENTS_SECRETS = ["secret", "password", "passwd", "passphrase", "credential", "cookie", "apikey", "encrypt", "bearer", "motdepasse"];

function motsDuNom(nom: string): string[] {
  return nom
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
}
function ressembleASecret(nom: string): boolean {
  const bas = nom.toLowerCase();
  return motsDuNom(nom).some((m) => MOTS_SECRETS.has(m)) || FRAGMENTS_SECRETS.some((f) => bas.includes(f));
}

/** Liste blanche JUSTIFIÉE : noms qui ressemblent à un secret sans en être un. Toute entrée doit exister dans le schéma. */
const NOMS_TOLERES: Readonly<Record<string, string>> = {
  "ClaudeRun.authMode": "mode d'authentification choisi pour le run (API | SUBSCRIPTION) : valeur énumérée, aucun identifiant",
  "AutopilotPolicy.authMode": "mode d'authentification de l'autopilote (API | SUBSCRIPTION | API_THEN_SUBSCRIPTION) : valeur énumérée",
  "AutopilotPolicy.currentAuthMode": "dernier mode d'authentification résolu (API | SUBSCRIPTION) : valeur énumérée",
  "AutopilotPolicy.authSwitchedAt": "date de bascule du mode d'authentification : une date",
  "AuditPage.contentHash": "empreinte du contenu d'une page publique (repère de doublons), pas un secret",
  "SeoOriginalityRun.contentHash": "empreinte du texte analysé (cache d'originalité), pas un secret",
  "SeoPageOriginality.contentHash": "empreinte du contenu d'une page publique, pas un secret",
  "SeoPublication.contentHash": "empreinte du contenu publié, pas un secret",
  "AutopilotSitePolicy.keyPages": "« pages clés » au sens de pages importantes : liste de chemins d'URL",
  "AutopilotStatusReport.weekKey": "identifiant de semaine du rapport hebdomadaire",
  "SeoAiSpend.inputTokens": "compteur de jetons d'entrée du modèle (nombre)",
  "SeoAiSpend.outputTokens": "compteur de jetons de sortie du modèle (nombre)",
  "SeoAiSpend.cachedTokens": "compteur de jetons lus en cache (nombre)",
  "SeoChatMessage.inputTokens": "compteur de jetons d'entrée du modèle (nombre)",
  "SeoChatMessage.outputTokens": "compteur de jetons de sortie du modèle (nombre)",
};

/** Modèles exclus d'office par le périmètre validé : ils ne doivent JAMAIS devenir lisibles. */
const EXCLUS_D_OFFICE = [
  "Email", "Account", "Contact", "ContactProduct", "ContactActivity", "EventGuest", "OutreachMessage", "SiteFormRequest", "SiteFormSource",
  "WhatsAppMessage", "AuthConfig", "SeoWordPressConnection", "ClaudeRunEvent", "ClaudeSessionEvent",
];

/** Champs sensibles nommés par le périmètre : exclus de leur modèle lisible. */
const CHAMPS_EXCLUS_D_OFFICE: Readonly<Record<string, readonly string[]>> = {
  Site: ["indexNowKey", "webVitalsKey"],
  YoutubeChannel: ["credentialsEnc", "scopes"],
  SiteAuditSettings: ["httpCredentials"],
  ClaudeRun: ["dossier", "report", "body", "summary", "fixFailures"],
  ClaudeSession: ["lastText"],
  OpenClawTask: ["message", "logTail"],
  AlertSettings: ["recipient"],
  AlertLog: ["text"],
  SeoReport: ["recipients"],
  SeoSiteAlertSettings: ["emailTo"],
  SeoBranding: ["logoData"],
  SeoChatMessage: ["content"],
  SeoChatToolCall: ["inputsJson", "resultJson"],
  SeoBusinessSource: ["tokenHash", "config"],
};

// ── Tests ─────────────────────────────────────────────────────

describe("classement : complétude", () => {
  it("lit bien le schéma (128 modèles à ce jour, dont des enums)", () => {
    expect(SCHEMA.size).toBeGreaterThanOrEqual(128);
    expect(ENUMS_SCHEMA.size).toBeGreaterThan(10);
  });

  it("classe CHAQUE modèle du schéma (aucun modèle absent, aucun défaut)", () => {
    const absents = [...SCHEMA.keys()].filter((m) => !Object.hasOwn(CLASSEMENT, m));
    expect(absents, `modèles à classer dans classement.ts : ${absents.join(", ")}`).toEqual([]);
  });

  it("ne classe aucun modèle disparu du schéma", () => {
    const disparus = classes.map(([m]) => m).filter((m) => !SCHEMA.has(m));
    expect(disparus).toEqual([]);
  });

  it("donne une raison à chaque exclusion et un rôle court à chaque modèle lisible", () => {
    for (const [nom, c] of classes) {
      if (c.statut === "EXCLU") expect(c.raison.trim().length, nom).toBeGreaterThan(10);
      else {
        expect(c.role.trim().length, nom).toBeGreaterThan(10);
        expect(c.role.length, `${nom} : rôle trop long pour la liste compacte`).toBeLessThanOrEqual(60);
        expect(Object.hasOwn(DOMAINES, c.domaine), nom).toBe(true);
        for (const [champ, raison] of Object.entries(c.champsExclus)) expect(raison.trim().length, `${nom}.${champ}`).toBeGreaterThan(10);
      }
    }
  });

  it("classeDe ne résout que les noms exacts du classement (pas les noms hérités)", () => {
    expect(classeDe("GscRow")?.statut).toBe("LISIBLE");
    expect(classeDe("Email")?.statut).toBe("EXCLU");
    for (const nom of ["__proto__", "constructor", "toString", "hasOwnProperty", "gscrow", ""]) expect(classeDe(nom)).toBeNull();
  });
});

describe("classement : secrets et périmètre", () => {
  it("la détection découpe les noms en mots (keyword n'est pas une clé, tokenHash en est une)", () => {
    expect(ressembleASecret("keyword")).toBe(false);
    expect(ressembleASecret("keywordId")).toBe(false);
    expect(ressembleASecret("authorName")).toBe(false);
    expect(ressembleASecret("tokenHash")).toBe(true);
    expect(ressembleASecret("refresh_token")).toBe(true);
    expect(ressembleASecret("credentialsEnc")).toBe(true);
    expect(ressembleASecret("indexNowKey")).toBe(true);
    expect(ressembleASecret("x-api-key")).toBe(true);
    expect(ressembleASecret("totpSecretEnc")).toBe(true);
  });

  it("exclut tout champ au nom de secret d'un modèle lisible (hors liste blanche justifiée)", () => {
    const fautifs: string[] = [];
    for (const [nom, c] of lisibles) {
      for (const champ of champsScalaires(nom)) {
        if (Object.hasOwn(c.champsExclus, champ.nom)) continue;
        if (ressembleASecret(champ.nom) && !Object.hasOwn(NOMS_TOLERES, `${nom}.${champ.nom}`)) fautifs.push(`${nom}.${champ.nom}`);
        // Un nom que le masquage du chat masquerait est forcément exclu (sinon le résultat serait illisible) : pas de liste blanche.
        if (estCleSecrete(champ.nom)) fautifs.push(`${nom}.${champ.nom} (masqué par le chat)`);
      }
    }
    expect(fautifs, `champs à exclure dans classement.ts : ${fautifs.join(", ")}`).toEqual([]);
  });

  it("la liste blanche ne cite que des champs existants, lisibles et ressemblant vraiment à un secret", () => {
    for (const [cle, raison] of Object.entries(NOMS_TOLERES)) {
      const [modele, champ] = cle.split(".");
      const c = classeDe(modele);
      expect(c?.statut, cle).toBe("LISIBLE");
      expect(champsScalaires(modele).some((x) => x.nom === champ), cle).toBe(true);
      expect(ressembleASecret(champ), cle).toBe(true);
      expect(raison.length, cle).toBeGreaterThan(10);
    }
  });

  it("les modèles exclus d'office restent exclus", () => {
    for (const nom of EXCLUS_D_OFFICE) {
      expect(SCHEMA.has(nom), `${nom} n'existe plus : mettez la liste à jour`).toBe(true);
      expect(classeDe(nom)?.statut, nom).toBe("EXCLU");
    }
  });

  it("exclut les champs sensibles nommés par le périmètre", () => {
    for (const [modele, champs] of Object.entries(CHAMPS_EXCLUS_D_OFFICE)) {
      const c = classeDe(modele);
      expect(c?.statut, modele).toBe("LISIBLE");
      for (const champ of champs) expect(c?.statut === "LISIBLE" && Object.hasOwn(c.champsExclus, champ), `${modele}.${champ}`).toBe(true);
    }
  });

  it("aucun champ Bytes ni liste scalaire n'est lisible", () => {
    for (const [nom, c] of lisibles) {
      for (const champ of champsScalaires(nom)) {
        if (champ.base === "Bytes" || champ.liste) expect(Object.hasOwn(c.champsExclus, champ.nom), `${nom}.${champ.nom}`).toBe(true);
      }
    }
  });
});

describe("classement : cohérence avec le schéma", () => {
  const lisiblesDe = (nom: string, c: ModeleLisible) => new Set(champsScalaires(nom).map((x) => x.nom).filter((x) => !Object.hasOwn(c.champsExclus, x)));

  it("champs exclus, longs, par défaut et tri désignent des champs existants", () => {
    for (const [nom, c] of lisibles) {
      const tous = new Set(champsScalaires(nom).map((x) => x.nom));
      const lus = lisiblesDe(nom, c);
      for (const champ of Object.keys(c.champsExclus)) expect(tous.has(champ), `${nom}.${champ} (exclu) n'existe pas`).toBe(true);
      for (const champ of c.champsLongs) expect(lus.has(champ), `${nom}.${champ} (long)`).toBe(true);
      for (const champ of c.champsParDefaut ?? []) expect(lus.has(champ), `${nom}.${champ} (par défaut)`).toBe(true);
      expect(lus.has(c.tri.champ), `${nom} : tri sur ${c.tri.champ}`).toBe(true);
    }
  });

  it("la portée par site désigne un vrai champ ou une vraie relation vers le site", () => {
    for (const [nom, c] of lisibles) {
      const p = c.portee;
      const lus = lisiblesDe(nom, c);
      if (p.type === "SITE" || p.type === "CLE_SITE") {
        expect(lus.has(p.champ), `${nom}.${p.champ}`).toBe(true);
        expect(champsScalaires(nom).find((x) => x.nom === p.champ)?.base, `${nom}.${p.champ}`).toBe("String");
      } else if (p.type === "RELATION") {
        const rel = SCHEMA.get(nom)?.champs.find((x) => x.nom === p.relation);
        expect(rel?.base, `${nom}.${p.relation}`).toBe(p.modele);
        expect(rel?.liste, `${nom}.${p.relation} doit être une relation un-à-un`).toBe(false);
        expect(rel?.attrs ?? "", `${nom}.${p.relation}`).toMatch(new RegExp(`fields:\\s*\\[\\s*${p.cle}\\s*\\]`));
        expect(lus.has(p.cle), `${nom}.${p.cle}`).toBe(true);
        const cible = classeDe(p.modele);
        expect(cible?.statut, p.modele).toBe("LISIBLE");
        expect(champsScalaires(p.modele).some((x) => x.nom === p.champ && x.base === "String"), `${p.modele}.${p.champ}`).toBe(true);
      }
    }
  });

  it("un modèle qui porte un champ de site n'est jamais GLOBALE", () => {
    for (const [nom, c] of lisibles) {
      const aUnSite = champsScalaires(nom).some((x) => x.nom === "siteId" || x.nom === "seoSiteId");
      if (aUnSite) expect(c.portee.type, nom).not.toBe("GLOBALE");
    }
  });

  it("un modèle volumineux trie par défaut sur un champ indexé", () => {
    for (const [nom, c] of lisibles) {
      if (!c.volumineux) continue;
      const def = (CHAMPS_MODELES as Readonly<Record<string, { index: readonly (readonly string[])[] }>>)[nom];
      expect(def.index.some((ix) => ix.includes(c.tri.champ)), `${nom} : tri ${c.tri.champ} non indexé`).toBe(true);
    }
  });
});

describe("champs-modeles.ts : fraîcheur par rapport au schéma", () => {
  type SpecModeleLu = { delegue: string; champs: Readonly<Record<string, string>>; index: readonly (readonly string[])[] };
  const table = CHAMPS_MODELES as Readonly<Record<string, SpecModeleLu>>;

  function attendu(nom: string, c: ModeleLisible): SpecModeleLu {
    const modele = SCHEMA.get(nom);
    if (!modele) throw new Error(nom);
    const champs: Record<string, string> = {};
    const index: string[][] = [];
    for (const champ of modele.champs) {
      if (!estScalaire(champ) || champ.base === "Bytes" || Object.hasOwn(c.champsExclus, champ.nom)) continue;
      const base = Object.hasOwn(SCALAIRES, champ.base) ? SCALAIRES[champ.base] : `enum:${champ.base}`;
      champs[champ.nom] = `${base}${champ.nullable ? "?" : ""}`;
      if (/@id\b/.test(champ.attrs) || /@unique\b/.test(champ.attrs)) index.push([champ.nom]);
    }
    for (const bloc of modele.blocs) {
      const m = /^@@(id|unique|index)\(\s*\[([^\]]*)\]/.exec(bloc);
      if (m) index.push(m[2].split(",").map((s) => s.trim().split(/[\s(]/)[0]).filter(Boolean));
    }
    const vus = new Set<string>();
    const indexLisibles: string[][] = [];
    for (const ix of index) {
      const prefixe: string[] = [];
      for (const champ of ix) {
        if (!Object.hasOwn(champs, champ)) break;
        prefixe.push(champ);
      }
      if (!prefixe.length || vus.has(prefixe.join(","))) continue;
      vus.add(prefixe.join(","));
      indexLisibles.push(prefixe);
    }
    return { delegue: nom[0].toLowerCase() + nom.slice(1), champs, index: indexLisibles };
  }

  it("contient exactement les modèles lisibles", () => {
    expect(Object.keys(table).sort()).toEqual(lisibles.map(([n]) => n).sort());
  });

  it("chaque modèle a les mêmes champs scalaires (moins les exclus), dans le même ordre, avec les mêmes types et index", () => {
    for (const [nom, c] of lisibles) {
      const lu = table[nom];
      const att = attendu(nom, c);
      expect(lu.delegue, nom).toBe(att.delegue);
      expect(Object.entries(lu.champs), `${nom} : champs`).toEqual(Object.entries(att.champs));
      expect(lu.index, `${nom} : index`).toEqual(att.index);
    }
  });

  it("aucun champ exclu ne figure dans la table", () => {
    for (const [nom, c] of lisibles) for (const champ of Object.keys(c.champsExclus)) expect(Object.hasOwn(table[nom].champs, champ), `${nom}.${champ}`).toBe(false);
  });

  it("les énumérations correspondent au schéma", () => {
    for (const [nom, valeurs] of Object.entries(ENUMS)) expect([...valeurs], nom).toEqual(ENUMS_SCHEMA.get(nom));
    const utilisees = new Set(Object.values(table).flatMap((m) => Object.values(m.champs).filter((s) => s.startsWith("enum:")).map((s) => s.slice(5).replace(/\?$/, ""))));
    expect([...utilisees].sort()).toEqual(Object.keys(ENUMS).sort());
  });
});
