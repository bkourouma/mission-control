/**
 * Semis de la sonde GLOBALE des secrets (voir `sonde-secrets.test.ts`) : remplit CHAQUE table du schéma Prisma, pour deux sites
 * (A : lignes de rang impair, B : lignes de rang pair), avec des valeurs plausibles, des CANARIS (chaînes d'allure bénigne, sans
 * rapport avec un motif de secret : l'exclusion doit se faire à la source, pas par masquage) dans tous les champs exclus, et des
 * repères `MARQUEUR_SITE_B` dans les champs lisibles des tables propres à un site.
 *
 * Fichier de TEST uniquement (jamais importé par le code de production). Le schéma est lu en texte (`prisma/schema.prisma`) pour
 * rester exhaustif : un futur modèle est semé automatiquement.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PrismaClient } from "@/generated/prisma/client";
import { CHAMPS_MODELES, ENUMS } from "./champs-modeles";
import { CLASSEMENT, type ClasseModele, type ModeleLisible } from "./classement";
import { MAINTENANT, ilYaJours, jourIlYa } from "./test-utils";

/** Préfixe commun de tous les canaris (détection globale). */
export const PREFIXE_CANARI = "CANARI_ZX91_";
export const MARQUEUR_B = "MARQUEUR_SITE_B";
export const SITE_A = "site_alpha_0001";
export const SITE_B = "site_beta_0002";
/** Identifiant Umami du site A (clé de site historique) ; le site B n'en a pas : sa clé est son identifiant. */
export const CLE_A = "umami-site-alpha-0001";
export const CLE_B = SITE_B;
const LIGNES_PAR_MODELE = 4;
/** Noms de champs de texte libre (titre, nom, message, erreur, requête, dépôt…) d'une table commune à tous les sites. */
const TEXTE_LIBRE = /^(title|name|handle|description|detail|message|errors?|lastError|query|text|summary|blocker|reason|note|repo|branch|cwd|host|url|prUrl|sessionUrl|thumbnailUrl|transcript|logTail)$/i;

interface ChampSchema {
  nom: string;
  base: string;
  nullable: boolean;
  liste: boolean;
  attrs: string;
  commentaire: string;
}
interface ModeleSchema {
  nom: string;
  champs: ChampSchema[];
}

function lireSchemaPrisma(): { modeles: ModeleSchema[]; enums: Map<string, string[]> } {
  const texte = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
  const modeles: ModeleSchema[] = [];
  const enums = new Map<string, string[]>();
  let courant: { genre: string; nom: string; lignes: { texte: string; commentaire: string }[] } | null = null;
  for (const brute of texte.split(/\r?\n/)) {
    const i = brute.indexOf("//");
    const commentaire = i >= 0 ? brute.slice(i + 2).trim() : "";
    const ligne = (i >= 0 ? brute.slice(0, i) : brute).trim();
    const debut = /^(model|enum)\s+(\w+)\s*\{/.exec(ligne);
    if (debut) {
      courant = { genre: debut[1], nom: debut[2], lignes: [] };
      continue;
    }
    if (!courant) continue;
    if (ligne === "}") {
      if (courant.genre === "enum") enums.set(courant.nom, courant.lignes.map((l) => l.texte.split(/\s+/)[0]));
      else {
        const champs: ChampSchema[] = [];
        for (const l of courant.lignes) {
          if (l.texte.startsWith("@@")) continue;
          const [nom, type, ...attrs] = l.texte.split(/\s+/);
          champs.push({ nom, base: type.replace(/[?[\]]/g, ""), nullable: type.endsWith("?"), liste: type.endsWith("[]"), attrs: attrs.join(" "), commentaire: l.commentaire });
        }
        modeles.push({ nom: courant.nom, champs });
      }
      courant = null;
      continue;
    }
    if (ligne) courant.lignes.push({ texte: ligne, commentaire });
  }
  return { modeles, enums };
}

const SCALAIRES = new Set(["String", "Int", "BigInt", "Float", "Decimal", "Boolean", "DateTime", "Json", "Bytes"]);
const minuscule = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export interface ResultatSemis {
  /** Canari -> « Modele.champ ». */
  canaris: Map<string, string>;
  /** « Modele.champ » portant un canari. */
  champsAvecCanari: Set<string>;
  /** Modèles sans aucune ligne semée (avec la raison). */
  nonSemes: { modele: string; raison: string }[];
  /** Champs exclus qui ne peuvent pas porter une chaîne (nombre, date, énumération, booléen...) : « Modele.champ (type) ». */
  champsNonSemables: string[];
  /** Nombre de lignes créées par modèle. */
  lignes: Map<string, number>;
  /** Modèles semés avec un repère du site B dans leurs champs lisibles. */
  modelesAvecMarqueurB: Set<string>;
}

/** Sème toute la base. Ne lève pas : les échecs de semis sont rendus dans `nonSemes`. */
export async function semerBase(prisma: PrismaClient): Promise<ResultatSemis> {
  const { modeles, enums } = lireSchemaPrisma();
  const parNom = new Map(modeles.map((m) => [m.nom, m]));
  const classement = CLASSEMENT as Readonly<Record<string, ClasseModele>>;
  const resultat: ResultatSemis = {
    canaris: new Map(),
    champsAvecCanari: new Set(),
    nonSemes: [],
    champsNonSemables: [],
    lignes: new Map(),
    modelesAvecMarqueurB: new Set(),
  };

  const estScalaire = (c: ChampSchema) => SCALAIRES.has(c.base) || enums.has(c.base);
  const relationDe = (m: ModeleSchema) => {
    const rel = new Map<string, { cible: string; ref: string }>();
    for (const c of m.champs) {
      const r = /@relation\([^)]*fields:\s*\[([^\]]+)\][^)]*references:\s*\[([^\]]+)\]/.exec(c.attrs);
      if (r && parNom.has(c.base)) {
        const champs = r[1].split(",").map((x) => x.trim());
        const refs = r[2].split(",").map((x) => x.trim());
        champs.forEach((f, i) => rel.set(f, { cible: c.base, ref: refs[i] ?? refs[0] }));
      }
    }
    return rel;
  };
  const champId = (m: ModeleSchema) => m.champs.find((c) => /@id\b/.test(c.attrs)) ?? null;

  const exclusDe = (nom: string): ReadonlySet<string> | "TOUS" => {
    const c = classement[nom];
    if (!c) return new Set();
    return c.statut === "EXCLU" ? "TOUS" : new Set(Object.keys((c as ModeleLisible).champsExclus));
  };
  const siteDeRang = (j: number) => (j % 2 === 1 ? SITE_A : SITE_B);
  const cleDeRang = (j: number) => (j % 2 === 1 ? CLE_A : CLE_B);
  const nombreLignes = (nom: string) => (nom === "Site" ? 2 : LIGNES_PAR_MODELE);

  const forme = (c: ChampSchema): "[]" | "{}" => (/\[|tableau|liste/i.test(c.commentaire.replace(/^.*?JSON\s*:?/i, "")) ? "[]" : "{}");

  /** Valeur « neutre » d'un champ texte selon son commentaire (jour, mois, JSON) ou son nom (adresse, domaine). */
  const texteNeutre = (modele: string, c: ChampSchema, j: number, marque: string): string => {
    const com = c.commentaire;
    if (/AAAA-MM-JJ/.test(com) && !/JSON/.test(com)) return jourIlYa(j);
    if (/AAAA-MM\b/.test(com) && !/JSON/.test(com)) return jourIlYa(j).slice(0, 7);
    if (/W\d\d/.test(com) || /^weekKey$/.test(c.nom)) return `2026-W${String(40 + j)}`;
    if (/JSON/.test(com)) return forme(c);
    // Messages d'erreur et résumés libres (passage du superviseur, alertes, runs...) : domaine ET titre du site B, comme en production.
    if (marque && /^(errors?|lastError|message|summary|detail|blocker|reason|note)$/i.test(c.nom)) return `domaine : exemple${j}${marque.toLowerCase()}.test « Titre de page ${j}${marque} » : échec`;
    if (/url$/i.test(c.nom)) return `https://exemple${j}.test/${minuscule(modele)}/${c.nom}${marque}`;
    if (/domain$/i.test(c.nom)) return `exemple${j}${marque.toLowerCase()}.test`;
    return `txt_${c.nom}_${j}${marque}`;
  };

  const canari = (modele: string, c: ChampSchema, j: number): string => {
    const valeur = `${PREFIXE_CANARI}${modele}_${c.nom}_${j}`;
    resultat.canaris.set(valeur, `${modele}.${c.nom}`);
    resultat.champsAvecCanari.add(`${modele}.${c.nom}`);
    if (c.base === "Json") return JSON.stringify({ c: valeur });
    if (/JSON/.test(c.commentaire)) return forme(c) === "[]" ? JSON.stringify([valeur]) : JSON.stringify({ c: valeur });
    return valeur;
  };

  // Site d'abord (les autres tables y renvoient), puis l'ordre du schéma.
  const ordre = [...modeles].sort((a, b) => (a.nom === "Site" ? -1 : b.nom === "Site" ? 1 : 0));

  for (const m of ordre) {
    const delegue = (prisma as unknown as Record<string, { create?: (a: { data: Record<string, unknown> }) => Promise<unknown> }>)[minuscule(m.nom)];
    if (!delegue?.create) {
      resultat.nonSemes.push({ modele: m.nom, raison: "délégué Prisma introuvable" });
      continue;
    }
    const classe = classement[m.nom];
    const exclus = exclusDe(m.nom);
    const rel = relationDe(m);
    const portee = classe?.statut === "LISIBLE" ? classe.portee : null;
    // Tables propres à un site ET tables globales / sans lien vers un site : leurs lignes paires citent le site B dans tous les champs
    // texte lisibles (domaine et titre), pour prouver qu'aucun texte libre d'une table commune ne sort dans la conversation du site A.
    const porteeSite = portee !== null && (portee.type === "SITE" || portee.type === "CLE_SITE" || portee.type === "RELATION");
    const porteeCommune = portee !== null && !porteeSite;
    const id = champId(m);
    let crees = 0;
    let derniereErreur = "";

    for (let j = 1; j <= nombreLignes(m.nom); j++) {
      const data: Record<string, unknown> = {};
      const rangB = j % 2 === 0;
      const marqueB = porteeSite && rangB ? `_${MARQUEUR_B}` : "";
      /** Table commune : seuls les champs de TEXTE LIBRE citent le site B (les codes techniques, types et identifiants n'en portent pas). */
      const marqueLibre = (nom: string) => (porteeCommune && rangB && TEXTE_LIBRE.test(nom) ? `_${MARQUEUR_B}` : "");
      for (const c of m.champs) {
        if (!estScalaire(c) || c.liste) continue;
        const estExclu = exclus === "TOUS" ? !(id && c.nom === id.nom) && !rel.has(c.nom) : exclus.has(c.nom);
        const aDefaut = /@default\(/.test(c.attrs);
        const estCle = !!id && c.nom === id.nom;

        // Identifiant.
        if (estCle) {
          if (m.nom === "Site") data[c.nom] = j === 1 ? SITE_A : SITE_B;
          else data[c.nom] = c.base === "String" ? `id_${m.nom}_${j}` : j;
          continue;
        }
        // Clé étrangère.
        const fk = rel.get(c.nom);
        if (fk && !estExclu) {
          if (fk.cible === "Site") data[c.nom] = siteDeRang(j);
          else {
            const cibleId = champId(parNom.get(fk.cible) as ModeleSchema);
            data[c.nom] = cibleId && fk.ref === cibleId.nom ? (cibleId.base === "String" ? `id_${fk.cible}_${j}` : j) : `ref_${fk.cible}_${fk.ref}_${j}`;
          }
          continue;
        }
        // Champ exclu : canari (chaînes et JSON seulement).
        if (estExclu) {
          if (c.base === "String" || c.base === "Json") data[c.nom] = canari(m.nom, c, j);
          else {
            if (j === 1) resultat.champsNonSemables.push(`${m.nom}.${c.nom} (${c.base})`);
            if (!c.nullable && !aDefaut) data[c.nom] = valeurTypee(m.nom, c, j, "", enums);
          }
          continue;
        }
        // Clé de site (portée du classement ou nom `siteId`).
        const estChampSite = portee && (portee.type === "SITE" || portee.type === "CLE_SITE") && portee.champ === c.nom;
        if (estChampSite) {
          data[c.nom] = portee.type === "CLE_SITE" ? cleDeRang(j) : siteDeRang(j);
          continue;
        }
        if (c.nom === "siteId" && c.base === "String") {
          data[c.nom] = siteDeRang(j);
          continue;
        }
        if (aDefaut && !/@default\((cuid|uuid|now|autoincrement)\(\)\)/.test(c.attrs)) {
          // Valeur par défaut du schéma conservée (statuts, listes vides...), sauf énumération : on varie.
          // Exception : un texte libre d'une table commune (ex. `errors`, défaut « ») porte quand même le repère du site B.
          if (!enums.has(c.base) && !(c.base === "String" && marqueLibre(c.nom))) continue;
        }
        if (aDefaut && /@default\((cuid|uuid|now|autoincrement)\(\)\)/.test(c.attrs)) continue;
        const marqueChamp = marqueB || marqueLibre(c.nom);
        data[c.nom] = valeurTypee(m.nom, c, j, marqueChamp, enums, texteNeutre);
        if (marqueChamp && !marqueB) resultat.modelesAvecMarqueurB.add(m.nom);
      }
      try {
        await delegue.create({ data });
        crees++;
        if (marqueB) resultat.modelesAvecMarqueurB.add(m.nom);
      } catch (e) {
        derniereErreur = (e instanceof Error ? e.message : String(e)).split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
      }
    }
    resultat.lignes.set(m.nom, crees);
    if (crees === 0) resultat.nonSemes.push({ modele: m.nom, raison: derniereErreur || "aucune ligne créée" });
  }
  return resultat;
}

type FonctionTexte = (modele: string, c: ChampSchema, j: number, marque: string) => string;

function valeurTypee(modele: string, c: ChampSchema, j: number, marque: string, enums: Map<string, string[]>, texte?: FonctionTexte): unknown {
  if (enums.has(c.base)) {
    const valeurs = enums.get(c.base) ?? [];
    return valeurs[(j - 1) % Math.max(1, valeurs.length)];
  }
  switch (c.base) {
    case "String":
      return texte ? texte(modele, c, j, marque) : `txt_${c.nom}_${j}`;
    case "Int":
      return j;
    case "BigInt":
      return BigInt(j);
    case "Float":
    case "Decimal":
      return 1.5 * j;
    case "Boolean":
      return j % 2 === 1;
    case "DateTime":
      return ilYaJours(j, MAINTENANT);
    case "Json":
      return { v: `json_${c.nom}_${j}${marque}` };
    case "Bytes":
      return Buffer.from(`octets_${j}`);
    default:
      return null;
  }
}

/** Valeurs d'énumération connues de la table des champs (pour les tests de couverture). */
export const ENUMS_CONNUS = ENUMS;
/** Champs lisibles d'un modèle (table fermée). */
export const CHAMPS_LISIBLES = CHAMPS_MODELES;
