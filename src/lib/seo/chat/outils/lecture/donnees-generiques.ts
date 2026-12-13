/**
 * Outils GÉNÉRIQUES de lecture du chat : `decrire_donnees` (quelles tables et quels champs sont lisibles) et `interroger_donnees`
 * (lecture bornée d'UNE table lisible). Lecture seule stricte : seuls `findMany`, `count`, `groupBy` et `aggregate` du client
 * Prisma du contexte sont appelés ; jamais de SQL brut.
 *
 * Sécurité (échec fermé) :
 * - le nom du modèle, chaque nom de champ (filtre, sélection, tri, agrégat, groupement) et chaque opérateur sont contrôlés contre
 *   `classement.ts` et `champs-modeles.ts` (tables FERMÉES, consultées par `Map`) AVANT toute requête : un nom hérité
 *   (`__proto__`, `constructor`…), un champ exclu ou un champ inconnu sont traités pareil (inexistants) ; un modèle exclu ou
 *   inconnu donne le même `INTROUVABLE` (l'existence d'un modèle exclu n'est jamais confirmée) ;
 * - les valeurs des filtres sont converties selon le type du champ (nombre, booléen, date ISO, valeur d'énumération) : une valeur
 *   incohérente est refusée avant la requête ;
 * - portée par site : dans une conversation rattachée à un site (ou avec `siteId`), le filtre de site est IMPOSÉ (champ direct,
 *   clé de site historique ou chemin relationnel) ; un filtre explicite sur un autre site est refusé (`NON_AUTORISE`) ; une table
 *   propre à des sites mais sans chemin vers le site est refusée ;
 * - tables volumineuses : filtre obligatoire, dont un sur un champ en tête d'index, et tri sur un champ indexé ;
 * - résultats : textes coupés à 300 caractères (marqués), dates ISO, nombre de lignes réduit pour rester sous 12 000 caractères.
 * Les messages d'échec ne recopient jamais une valeur reçue : seulement des noms de la table fermée et des positions.
 */
import { z } from "zod";
import { estCleSecrete } from "../../masquage";
import { CHAT_LIMITS } from "../../types";
import { definirOutil, echec, reussite, verifierSitesAutorises, type ContexteOutil, type ResultatEchec, type ResultatExecution } from "../contrat";
import { CHAMPS_MODELES, ENUMS, type SpecModele } from "./champs-modeles";
import { classeDe, CLASSEMENT, DOMAINES, type Domaine, type ModeleLisible, type PorteeSite } from "./classement";
import { arrondi, extrait, iso } from "./communs";

// ── Table fermée des modèles lisibles ─────────────────────────

type TypeChamp = "texte" | "entier" | "grand_entier" | "decimal" | "booleen" | "date" | "json" | "enum";

interface Champ {
  readonly nom: string;
  readonly type: TypeChamp;
  readonly nullable: boolean;
  /** Valeurs d'une énumération ; `null` pour les autres types. */
  readonly valeurs: readonly string[] | null;
  readonly long: boolean;
  readonly indexe: boolean;
}

interface Modele {
  readonly nom: string;
  readonly classe: ModeleLisible;
  readonly delegue: string;
  readonly champs: ReadonlyMap<string, Champ>;
  readonly index: readonly (readonly string[])[];
  /** Champs en tête d'au moins un index. */
  readonly tetesIndex: ReadonlySet<string>;
  readonly parDefaut: readonly string[];
}

const ENUMS_PAR_NOM = new Map<string, readonly string[]>(Object.entries(ENUMS));
const TYPES_SIMPLES = new Set<string>(["texte", "entier", "grand_entier", "decimal", "booleen", "date", "json"]);

function lireChamp(nom: string, spec: string, classe: ModeleLisible, indexes: ReadonlySet<string>): Champ | null {
  const nullable = spec.endsWith("?");
  const base = nullable ? spec.slice(0, -1) : spec;
  let type: TypeChamp;
  let valeurs: readonly string[] | null = null;
  if (base.startsWith("enum:")) {
    const v = ENUMS_PAR_NOM.get(base.slice(5));
    if (!v) return null;
    type = "enum";
    valeurs = v;
  } else if (TYPES_SIMPLES.has(base)) type = base as TypeChamp;
  else return null;
  return { nom, type, nullable, valeurs, long: classe.champsLongs.includes(nom), indexe: indexes.has(nom) };
}

/**
 * Champs réservés à la discussion générale ajoutés ICI (en plus de `champsGeneraleSeulement` de classement.ts, fichier d'un autre lot) :
 * la source d'un battement de cœur peut nommer un autre site ou l'infrastructure. Fusionnés à la construction : `vuePourSite` les retire
 * d'une conversation de site (champ, index, sélection) et `decrire_donnees` les liste comme les autres.
 */
const CHAMPS_GENERALE_SEULEMENT_SUPPLEMENTAIRES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  SystemHeartbeat: {
    source: "origine du battement de cœur : peut nommer un autre site ou l'infrastructure (lisible seulement dans une discussion générale)",
  },
};

function construireModeles(): { exacts: Map<string, Modele>; minuscules: Map<string, Modele> } {
  const exacts = new Map<string, Modele>();
  const minuscules = new Map<string, Modele>();
  const table = CHAMPS_MODELES as Readonly<Record<string, SpecModele>>;
  for (const nom of Object.keys(CLASSEMENT)) {
    const classeBrute = classeDe(nom);
    if (classeBrute?.statut !== "LISIBLE" || !Object.hasOwn(table, nom)) continue;
    const supplement = CHAMPS_GENERALE_SEULEMENT_SUPPLEMENTAIRES[nom];
    const classe: ModeleLisible = supplement ? { ...classeBrute, champsGeneraleSeulement: { ...classeBrute.champsGeneraleSeulement, ...supplement } } : classeBrute;
    const spec = table[nom];
    const indexes = new Set(spec.index.flat());
    const champs = new Map<string, Champ>();
    for (const [champ, type] of Object.entries(spec.champs)) {
      // Double garde : un champ exclu par le classement ou au nom de secret n'est jamais lisible, même si la table le citait.
      if (Object.hasOwn(classe.champsExclus, champ) || estCleSecrete(champ)) continue;
      const lu = lireChamp(champ, type, classe, indexes);
      if (lu) champs.set(champ, lu);
    }
    const index = spec.index.filter((ix) => ix.every((c) => champs.has(c)));
    const parDefaut = (classe.champsParDefaut ?? [...champs.values()].filter((c) => !c.long && c.type !== "json").map((c) => c.nom)).filter((c) => champs.has(c));
    const modele: Modele = { nom, classe, delegue: spec.delegue, champs, index, tetesIndex: new Set(index.map((ix) => ix[0])), parDefaut };
    exacts.set(nom, modele);
    minuscules.set(nom.toLowerCase(), modele);
  }
  return { exacts, minuscules };
}

const MODELES = construireModeles();

/** Modèle lisible par son nom (exact, sinon sans tenir compte de la casse) ; `null` pour un nom inconnu OU exclu. */
function trouverModele(nom: string): Modele | null {
  return MODELES.exacts.get(nom) ?? MODELES.minuscules.get(nom.toLowerCase()) ?? null;
}

/** Noms des modèles lisibles (pour les tests et la description). */
export function modelesLisibles(): string[] {
  return [...MODELES.exacts.keys()];
}

const MESSAGE_INTROUVABLE = "Aucune table lisible ne porte ce nom. Appelez decrire_donnees avec modele null pour la liste des tables lisibles.";

const INACCESSIBLES =
  "Ne sont jamais accessibles : les emails et comptes de messagerie, le CRM et la prospection (contacts, campagnes, événements, invités, " +
  "messages aux prospects), les formulaires des sites, WhatsApp, la double authentification, la connexion WordPress, le contenu brut " +
  "des runs et des sessions Claude, le contenu des messages du chat, et tous les secrets (jetons, clés, mots de passe, identifiants chiffrés).";

/** Vue d'un modèle pour une lecture rattachée à un site : sans les champs « discussion générale seulement ». */
function vuePourSite(m: Modele, rattache: boolean): Modele {
  const caches = m.classe.champsGeneraleSeulement;
  if (!rattache || !caches) return m;
  const champs = new Map([...m.champs].filter(([nom]) => !Object.hasOwn(caches, nom)));
  const index = m.index.filter((ix) => ix.every((c) => champs.has(c)));
  return { ...m, champs, index, tetesIndex: new Set(index.map((ix) => ix[0])), parDefaut: m.parDefaut.filter((c) => champs.has(c)) };
}

// ── Portée par site : textes ──────────────────────────────────

/** Marque de portée de la liste compacte (`null` = restreinte par site, le cas courant, non marqué). */
function porteeCourte(p: PorteeSite): string | null {
  switch (p.type) {
    case "SITE":
    case "CLE_SITE":
      return null;
    case "RELATION":
      return `via ${p.relation}`;
    case "GLOBALE":
      return "tous sites";
    case "NON_RESTREIGNABLE":
      return "générale seulement";
  }
}

const LEGENDE =
  "Sauf mention, une table est restreinte au site de la conversation (ou à siteId). [tous sites] = commune à tous les sites ; " +
  "[via x] = rattachée au site par la relation x ; [générale seulement] = lisible seulement sans site ; [volumineuse] = filtre " +
  "obligatoire sur un champ en tête d'index. Ensuite : decrire_donnees(modele), puis interroger_donnees ; préférez les outils dédiés.";

function porteeDetaillee(p: PorteeSite): string {
  switch (p.type) {
    case "SITE":
      return `par site : champ ${p.champ} (identifiant du site)`;
    case "CLE_SITE":
      return `par site : champ ${p.champ} (identifiant du site, ou son identifiant Umami pour les données anciennes)`;
    case "RELATION":
      return `par site, via la relation ${p.relation} (${p.cle} -> ${p.modele}.${p.champ})`;
    case "GLOBALE":
      return "aucune : table commune à tous les sites (siteId sans effet)";
    case "NON_RESTREIGNABLE":
      return "données propres à des sites, sans lien vers le site : lisible seulement dans une discussion générale, sans siteId";
  }
}

// ── decrire_donnees ───────────────────────────────────────────

const schemaDecrire = z.object({
  modele: z
    .string()
    .min(1)
    .max(64)
    .nullable()
    .describe("Nom exact d'une table (ex. GscQueryDay, AuditPage, SeoRecommendation) ; null = liste de toutes les tables lisibles, par domaine."),
});

function decrireListe() {
  const parDomaine = new Map<Domaine, string[]>();
  for (const m of MODELES.exacts.values()) {
    const marques = [porteeCourte(m.classe.portee), m.classe.volumineux ? "volumineuse" : null].filter((x): x is string => x !== null);
    const ligne = `${m.nom} : ${m.classe.role}${marques.length ? ` [${marques.join(", ")}]` : ""}`;
    const liste = parDomaine.get(m.classe.domaine) ?? [];
    liste.push(ligne);
    parDomaine.set(m.classe.domaine, liste);
  }
  const domaines = (Object.keys(DOMAINES) as Domaine[])
    .filter((d) => parDomaine.has(d))
    .map((d) => ({ domaine: DOMAINES[d], tables: parDomaine.get(d) ?? [] }));
  return { total: MODELES.exacts.size, legende: LEGENDE, domaines, inaccessibles: INACCESSIBLES };
}

function decrireModele(m: Modele) {
  const champs = [...m.champs.values()].map((c) => ({
    nom: c.nom,
    type: c.type === "grand_entier" ? "entier" : c.type,
    ...(c.nullable ? { peutEtreNul: true } : {}),
    ...(c.valeurs ? { valeurs: c.valeurs } : {}),
    ...(c.long ? { long: true } : {}),
    ...(c.indexe ? { indexe: true } : {}),
  }));
  const regles = [
    "Textes coupés à 300 caractères ; champs « long » hors de la sélection par défaut (demandez-les dans champs).",
    m.classe.volumineux
      ? `Table volumineuse : au moins un filtre, dont un (égal, dans, comparaison ou commence_par) sur l'un de : ${[...m.tetesIndex].join(", ")} ; tri sur un champ indexé.`
      : "Tri possible sur tout champ lisible (sauf json).",
  ];
  return {
    modele: m.nom,
    domaine: DOMAINES[m.classe.domaine],
    role: m.classe.role,
    portee: porteeDetaillee(m.classe.portee),
    volumineux: m.classe.volumineux,
    triParDefaut: `${m.classe.tri.champ} ${m.classe.tri.ordre}`,
    selectionParDefaut: m.parDefaut,
    champs,
    // Noms seulement, sans raison : ces champs n'existent pas pour les outils.
    champsNonLisibles: Object.keys(m.classe.champsExclus),
    ...(m.classe.champsGeneraleSeulement ? { champsDiscussionGeneraleSeulement: Object.keys(m.classe.champsGeneraleSeulement) } : {}),
    index: m.index.map((ix) => ix.join(", ")),
    regles,
  };
}

type DonneesDecrire = ReturnType<typeof decrireListe> | ReturnType<typeof decrireModele>;

export const decrireDonnees = definirOutil({
  nom: "decrire_donnees",
  groupe: "noyau",
  libelle: "Description des données lisibles",
  description:
    "Décrit les tables du tableau de bord que vous pouvez lire avec interroger_donnees. Avec modele null : la liste des tables lisibles " +
    "regroupées par domaine (nom, rôle en une ligne, portée par site, « volumineuse »), et ce qui n'est jamais accessible (emails, CRM, " +
    "formulaires, invités, prospection, WhatsApp, secrets). Avec un nom de table : ses champs lisibles (nom, type, valeurs d'énumération, " +
    "nullable, long, indexé), les champs non lisibles, le champ ou le chemin de site, les index utiles, le tri et la sélection par défaut. " +
    "À appeler AVANT interroger_donnees. Préférez toujours un outil dédié quand il existe (mêmes chiffres que les écrans).",
  genre: "LECTURE",
  schema: schemaDecrire,
  resumer: (e) => (e.modele ? "Description d'une table de données" : "Liste des tables de données lisibles"),
  executer: (e): ResultatExecution<DonneesDecrire> => {
    if (e.modele === null) {
      const liste = decrireListe();
      return reussite(liste, `${liste.total} tables lisibles`);
    }
    const m = trouverModele(e.modele);
    if (!m) return echec("INTROUVABLE", MESSAGE_INTROUVABLE);
    return reussite(decrireModele(m), `Table ${m.nom} : ${m.champs.size} champs lisibles`);
  },
});

// ── interroger_donnees : entrées ──────────────────────────────

export const OPERATEURS = [
  "egal",
  "different",
  "contient",
  "commence_par",
  "superieur",
  "superieur_ou_egal",
  "inferieur",
  "inferieur_ou_egal",
  "dans",
  "est_nul",
  "non_nul",
] as const;
type Operateur = (typeof OPERATEURS)[number];

const OPERATIONS = ["somme", "moyenne", "min", "max", "compter"] as const;
type Operation = (typeof OPERATIONS)[number];

/** Nom de champ : lettres, chiffres et « _ » seulement (aucun guillemet, point, « $ » ni espace). */
const NOM_CHAMP = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/);

export const LIMITE_MAX = 50;
const LIMITE_DEFAUT = 20;
const FILTRES_MAX = 8;
const CHAMPS_MAX = 12;
const VALEURS_MAX = 20;
const GROUPES_MAX = 50;
/** Longueur maximale d'un texte renvoyé (au-delà : coupé, et le champ est cité dans `champsTronques`). */
export const TEXTE_MAX = 300;
const TEXTE_MAX_SECOURS = 80;
/** Budget des données (le cadre du moteur et le masquage ajoutent quelques centaines de caractères). */
export const BUDGET_DONNEES = CHAT_LIMITS.toolResultMaxChars - 1_000;

const schemaInterroger = z.object({
  modele: z.string().min(1).max(64).describe("Nom exact de la table (voir decrire_donnees), ex. GscQueryDay."),
  siteId: z
    .string()
    .min(1)
    .max(64)
    .nullable()
    .describe("Site auquel restreindre la lecture (voir lister_sites) ; null = site de la conversation, ou tous les sites dans une discussion générale. Sans effet sur une table commune à tous les sites."),
  filtres: z
    .array(
      z.object({
        champ: NOM_CHAMP.describe("Champ lisible de la table."),
        operateur: z.enum(OPERATEURS).describe("Comparaison ; est_nul / non_nul seulement pour un champ qui peut être nul."),
        valeur: z
          .string()
          .max(200)
          .nullable()
          .describe("Valeur en texte, convertie selon le type du champ : nombre « 12.5 », booléen « true », date ISO « 2026-12-01 » ou « 2026-12-01T08:00:00Z », valeur d'énumération. null pour dans, est_nul et non_nul."),
        valeurs: z
          .array(z.string().max(200))
          .min(1)
          .max(VALEURS_MAX)
          .nullable()
          .describe(`Liste de valeurs (1 à ${VALEURS_MAX}) pour l'opérateur dans ; null sinon.`),
      }),
    )
    .max(FILTRES_MAX)
    .nullable()
    .describe(`Filtres combinés par ET (${FILTRES_MAX} au plus) ; null = aucun filtre (refusé sur une table volumineuse).`),
  champs: z
    .array(NOM_CHAMP)
    .min(1)
    .max(CHAMPS_MAX)
    .nullable()
    .describe(`Champs à renvoyer (${CHAMPS_MAX} au plus ; id est ajouté s'il existe) ; null = sélection par défaut (sans les textes longs).`),
  tri: z
    .object({ champ: NOM_CHAMP.describe("Champ de tri (indexé pour une table volumineuse)."), ordre: z.enum(["asc", "desc"]).describe("asc = croissant, desc = décroissant.") })
    .nullable()
    .describe("Tri des lignes ; null = tri par défaut de la table."),
  limite: z.number().int().min(1).max(LIMITE_MAX).nullable().describe(`Nombre de lignes renvoyées (1 à ${LIMITE_MAX}) ; null = ${LIMITE_DEFAUT}.`),
  mode: z
    .enum(["lignes", "compter", "agreger"])
    .nullable()
    .describe("lignes = liste de lignes ; compter = nombre de lignes ; agreger = calcul (voir agregat) ; null = lignes, ou agreger si agregat est renseigné."),
  agregat: z
    .object({
      operation: z.enum(OPERATIONS).describe("somme et moyenne : champ numérique ; min et max : nombre, date ou texte ; compter : lignes (champ null) ou valeurs non nulles d'un champ."),
      champ: NOM_CHAMP.nullable().describe("Champ calculé ; null seulement pour compter les lignes."),
      groupePar: NOM_CHAMP.nullable().describe(`Champ de regroupement (${GROUPES_MAX} groupes au plus, triés par résultat décroissant) ; null = un seul résultat.`),
    })
    .nullable()
    .describe("Calcul du mode agreger ; null pour les autres modes."),
});

type EntreesInterroger = z.infer<typeof schemaInterroger>;
type Filtre = NonNullable<EntreesInterroger["filtres"]>[number];

// ── Validation et conversion ──────────────────────────────────

type Valide<T> = { ok: true; valeur: T } | { ok: false; echec: ResultatEchec };
const ok = <T>(valeur: T): Valide<T> => ({ ok: true, valeur });
const invalide = (message: string): { ok: false; echec: ResultatEchec } => ({ ok: false, echec: echec("ENTREES_INVALIDES", message) });
const refuse = (message: string): { ok: false; echec: ResultatEchec } => ({ ok: false, echec: echec("NON_AUTORISE", message) });

/** Liste lisible et bornée des champs valides d'un modèle (noms de la table fermée seulement). */
function listeChamps(m: Modele, filtre: (c: Champ) => boolean = () => true): string {
  const noms = [...m.champs.values()].filter(filtre).map((c) => c.nom);
  const texte = noms.join(", ");
  return texte.length > 300 ? `${texte.slice(0, 300)}… (liste complète : decrire_donnees)` : texte || "aucun";
}

function champDe(m: Modele, nom: string, ou: string): Valide<Champ> {
  const c = m.champs.get(nom);
  return c ? ok(c) : invalide(`${ou} : champ inconnu ou non lisible pour ${m.nom}. Champs lisibles : ${listeChamps(m)}.`);
}

const OPERATEURS_PAR_TYPE: Record<TypeChamp, ReadonlySet<Operateur>> = {
  texte: new Set(OPERATEURS),
  entier: new Set(["egal", "different", "superieur", "superieur_ou_egal", "inferieur", "inferieur_ou_egal", "dans", "est_nul", "non_nul"]),
  grand_entier: new Set(["egal", "different", "superieur", "superieur_ou_egal", "inferieur", "inferieur_ou_egal", "dans", "est_nul", "non_nul"]),
  decimal: new Set(["egal", "different", "superieur", "superieur_ou_egal", "inferieur", "inferieur_ou_egal", "dans", "est_nul", "non_nul"]),
  date: new Set(["egal", "different", "superieur", "superieur_ou_egal", "inferieur", "inferieur_ou_egal", "dans", "est_nul", "non_nul"]),
  booleen: new Set(["egal", "different", "est_nul", "non_nul"]),
  enum: new Set(["egal", "different", "dans", "est_nul", "non_nul"]),
  json: new Set(),
};

const RE_ENTIER = /^-?\d{1,15}$/;
const RE_GRAND_ENTIER = /^-?\d{1,19}$/;
const RE_DECIMAL = /^-?\d{1,15}(\.\d{1,10})?$/;
const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Valeur d'un filtre convertie selon le type du champ ; `null` si elle est incohérente. */
function convertir(c: Champ, texte: string): string | number | bigint | boolean | Date | null {
  const t = texte.trim();
  switch (c.type) {
    case "texte":
      return texte;
    case "entier":
      return RE_ENTIER.test(t) ? Number(t) : null;
    case "grand_entier":
      return RE_GRAND_ENTIER.test(t) ? BigInt(t) : null;
    case "decimal":
      return RE_DECIMAL.test(t) ? Number(t) : null;
    case "booleen": {
      const b = t.toLowerCase();
      return b === "true" || b === "vrai" ? true : b === "false" || b === "faux" ? false : null;
    }
    case "date": {
      const m = RE_DATE.exec(t);
      if (!m) return null;
      const avecHeure = m[4] !== undefined;
      const fuseau = m[7];
      // Sans fuseau : UTC, comme les jours AAAA-MM-JJ des données (une date seule est déjà lue en UTC).
      const d = new Date(avecHeure && !fuseau ? `${t}Z` : t);
      if (Number.isNaN(d.getTime())) return null;
      // Date impossible (2026-02-31) : sans fuseau, le jour UTC obtenu doit être celui écrit.
      if (!fuseau && d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}`) return null;
      return d;
    }
    case "enum":
      return c.valeurs?.includes(t) ? t : null;
    case "json":
      return null;
  }
}

const FORMATS: Record<TypeChamp, string> = {
  texte: "un texte",
  entier: "un nombre entier (ex. 404)",
  grand_entier: "un nombre entier (ex. 1500)",
  decimal: "un nombre (ex. 12.5)",
  booleen: "true ou false",
  date: "une date ISO (ex. 2026-12-01 ou 2026-12-01T08:00:00Z)",
  enum: "une valeur de l'énumération",
  json: "aucune valeur (champ non filtrable)",
};

const PRISMA_OP: Record<Exclude<Operateur, "dans" | "est_nul" | "non_nul">, string> = {
  egal: "equals",
  different: "not",
  contient: "contains",
  commence_par: "startsWith",
  superieur: "gt",
  superieur_ou_egal: "gte",
  inferieur: "lt",
  inferieur_ou_egal: "lte",
};

/** Opérateurs qui RESTREIGNENT par un index (pour la règle des tables volumineuses). */
const OPERATEURS_RESTRICTIFS = new Set<Operateur>(["egal", "dans", "commence_par", "superieur", "superieur_ou_egal", "inferieur", "inferieur_ou_egal"]);

interface FiltreValide {
  readonly champ: Champ;
  readonly operateur: Operateur;
  /** Valeurs converties (une pour les comparaisons, plusieurs pour dans, aucune pour est_nul / non_nul). */
  readonly valeurs: readonly (string | number | bigint | boolean | Date)[];
  readonly condition: Record<string, unknown>;
}

function validerFiltre(m: Modele, f: Filtre, rang: number): Valide<FiltreValide> {
  const ou = `filtre n°${rang + 1}`;
  const lu = champDe(m, f.champ, ou);
  if (!lu.ok) return lu;
  const c = lu.valeur;
  const permis = OPERATEURS_PAR_TYPE[c.type];
  if (!permis.has(f.operateur)) {
    return invalide(`${ou} : opérateur non applicable au champ ${c.nom} (${c.type}). Opérateurs possibles : ${[...permis].join(", ") || "aucun (champ non filtrable)"}.`);
  }
  if (f.operateur === "est_nul" || f.operateur === "non_nul") {
    if (!c.nullable) return invalide(`${ou} : le champ ${c.nom} n'est jamais nul (est_nul et non_nul ne s'appliquent qu'à un champ qui peut l'être).`);
    return ok({ champ: c, operateur: f.operateur, valeurs: [], condition: { [c.nom]: f.operateur === "est_nul" ? { equals: null } : { not: null } } });
  }
  if (f.operateur === "dans") {
    if (!f.valeurs) return invalide(`${ou} : l'opérateur dans exige la liste valeurs (valeur doit être null).`);
    const valeurs: (string | number | bigint | boolean | Date)[] = [];
    for (const v of f.valeurs) {
      const x = convertir(c, v);
      if (x === null) return invalide(`${ou} : une des valeurs n'est pas ${FORMATS[c.type]}${c.valeurs ? ` (valeurs : ${c.valeurs.join(", ")})` : ""}.`);
      valeurs.push(x);
    }
    return ok({ champ: c, operateur: f.operateur, valeurs, condition: { [c.nom]: { in: valeurs } } });
  }
  if (f.valeur === null) return invalide(`${ou} : valeur manquante pour l'opérateur ${f.operateur} (valeurs ne sert qu'à dans).`);
  const x = convertir(c, f.valeur);
  if (x === null) return invalide(`${ou} : la valeur n'est pas ${FORMATS[c.type]}${c.valeurs ? ` (valeurs : ${c.valeurs.join(", ")})` : ""}.`);
  return ok({ champ: c, operateur: f.operateur, valeurs: [x], condition: { [c.nom]: { [PRISMA_OP[f.operateur]]: x } } });
}

// ── Accès Prisma (lecture seule) ──────────────────────────────

/** Les SEULES méthodes appelées sur un délégué Prisma. */
interface DelegueLecture {
  findMany(args: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  count(args: Record<string, unknown>): Promise<number>;
  groupBy(args: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  aggregate(args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

function delegueDe(prisma: ContexteOutil["prisma"], nom: string): DelegueLecture {
  const d: unknown = (prisma as unknown as Record<string, unknown>)[nom];
  if (typeof d !== "object" || d === null || typeof (d as { findMany?: unknown }).findMany !== "function") {
    throw new Error(`délégué Prisma introuvable : ${nom}`);
  }
  return d as DelegueLecture;
}

/** Clés d'un site : son identifiant et, s'il existe, son identifiant Umami (clé historique de certaines tables). */
async function clesDuSite(prisma: ContexteOutil["prisma"], siteId: string): Promise<string[]> {
  const lignes = await delegueDe(prisma, "site").findMany({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true }, take: 1 });
  const cles = new Set<string>([siteId]);
  const umami = lignes[0]?.umamiWebsiteId;
  if (typeof umami === "string" && umami !== "") cles.add(umami);
  return [...cles];
}

interface Restriction {
  /** Condition imposée (ou `null` sans restriction). */
  readonly condition: Record<string, unknown> | null;
  /** Champ local qui porte la restriction (pour la règle des index), ou `null`. */
  readonly champLocal: string | null;
  /** Valeurs permises pour un filtre explicite sur le champ de site direct, ou `null` (pas de contrôle). */
  readonly clesPermises: readonly string[] | null;
  readonly texte: string;
}

async function restrictionDeSite(m: Modele, siteVise: string | null, ctx: ContexteOutil): Promise<Valide<Restriction>> {
  const p = m.classe.portee;
  const tous = ok<Restriction>({ condition: null, champLocal: null, clesPermises: null, texte: "tous les sites" });
  switch (p.type) {
    case "GLOBALE":
      return ok({ condition: null, champLocal: null, clesPermises: null, texte: "table commune à tous les sites" });
    case "NON_RESTREIGNABLE":
      return siteVise
        ? refuse(`La table ${m.nom} n'est pas rattachée à un site : elle n'est lisible que dans une discussion générale, sans siteId.`)
        : tous;
    case "SITE":
      return siteVise ? ok({ condition: { [p.champ]: siteVise }, champLocal: p.champ, clesPermises: [siteVise], texte: `site ${siteVise}` }) : tous;
    case "CLE_SITE": {
      if (!siteVise) return tous;
      const cles = await clesDuSite(ctx.prisma, siteVise);
      return ok({ condition: { [p.champ]: { in: cles } }, champLocal: p.champ, clesPermises: cles, texte: `site ${siteVise}` });
    }
    case "RELATION":
      return siteVise
        ? ok({ condition: { [p.relation]: { is: { [p.champ]: siteVise } } }, champLocal: p.cle, clesPermises: null, texte: `site ${siteVise}` })
        : tous;
  }
}

// ── Mise en forme des résultats ───────────────────────────────

type ValeurSortie = string | number | boolean | null;

function versSortie(v: unknown, max: number, coupe: () => void): ValeurSortie {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return iso(v);
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const texte = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
  const propre = texte.replace(/\s+/g, " ").trim();
  if (propre.length <= max) return propre;
  coupe();
  return extrait(propre, max);
}

function ligneSortie(ligne: Record<string, unknown>, champs: readonly string[], max: number, coupes: Set<string>): Record<string, ValeurSortie> {
  const sortie: Record<string, ValeurSortie> = {};
  for (const c of champs) sortie[c] = versSortie(ligne[c], max, () => coupes.add(c));
  return sortie;
}

const tailleJson = (v: unknown): number => JSON.stringify(v)?.length ?? 0;

/** Garde le plus de lignes possible sous le budget (au moins une, textes réduits au besoin). */
function bornerLignes(
  entete: Record<string, unknown>,
  brutes: readonly Record<string, unknown>[],
  champs: readonly string[],
): { lignes: Record<string, ValeurSortie>[]; coupes: string[]; reduit: boolean } {
  for (const max of [TEXTE_MAX, TEXTE_MAX_SECOURS]) {
    const coupes = new Set<string>();
    let place = BUDGET_DONNEES - tailleJson({ ...entete, champsTronques: champs, lignes: [], note: "x".repeat(200) });
    const lignes: Record<string, ValeurSortie>[] = [];
    for (const brute of brutes) {
      const essai = new Set<string>();
      const l = ligneSortie(brute, champs, max, essai);
      const n = tailleJson(l) + 1;
      if (n > place) break;
      place -= n;
      lignes.push(l);
      for (const c of essai) coupes.add(c);
    }
    if (lignes.length > 0 || brutes.length === 0) return { lignes, coupes: [...coupes], reduit: lignes.length < brutes.length };
  }
  return { lignes: [], coupes: [], reduit: brutes.length > 0 };
}

// ── interroger_donnees : exécution ────────────────────────────

const NOMS_OPERATIONS_PRISMA: Record<Exclude<Operation, "compter">, "_sum" | "_avg" | "_min" | "_max"> = {
  somme: "_sum",
  moyenne: "_avg",
  min: "_min",
  max: "_max",
};
const NUMERIQUES = new Set<TypeChamp>(["entier", "grand_entier", "decimal"]);
const ORDONNABLES = new Set<TypeChamp>(["entier", "grand_entier", "decimal", "date", "texte"]);
const GROUPABLES = new Set<TypeChamp>(["texte", "enum", "booleen", "entier", "grand_entier", "decimal", "date"]);

function nombreSortie(v: unknown): ValeurSortie {
  if (typeof v === "number") return arrondi(v, 4);
  return versSortie(v, TEXTE_MAX, () => undefined);
}

/** Données renvoyées par interroger_donnees (lignes, comptage ou agrégat) : objet JSON compact. */
type DonneesInterroger = Record<string, unknown>;

async function executerInterroger(e: EntreesInterroger, ctx: ContexteOutil): Promise<ResultatExecution<DonneesInterroger>> {
  const refusSite = verifierSitesAutorises(ctx, e);
  if (refusSite) return refusSite;
  const brut = trouverModele(e.modele);
  if (!brut) return echec("INTROUVABLE", MESSAGE_INTROUVABLE);

  const mode = e.mode ?? (e.agregat ? "agreger" : "lignes");
  if (mode === "agreger" && !e.agregat) return echec("ENTREES_INVALIDES", "Le mode agreger exige agregat ({ operation, champ, groupePar }).");
  if (mode !== "agreger" && e.agregat) return echec("ENTREES_INVALIDES", "agregat ne sert qu'au mode agreger : mettez mode à agreger ou agregat à null.");

  // 1. Portée par site (avant tout : un refus ne dépend pas des autres entrées).
  const siteVise = e.siteId ?? ctx.siteId;
  // Rattachée à un site : les textes libres d'une table commune qui peuvent citer un autre site disparaissent (comme un champ exclu).
  const m = vuePourSite(brut, siteVise !== null);
  const portee = await restrictionDeSite(m, siteVise, ctx);
  if (!portee.ok) return portee.echec;
  const restriction = portee.valeur;

  // 2. Filtres.
  const filtres: FiltreValide[] = [];
  for (const [rang, f] of (e.filtres ?? []).entries()) {
    const v = validerFiltre(m, f, rang);
    if (!v.ok) return v.echec;
    filtres.push(v.valeur);
  }
  const p = m.classe.portee;
  if (restriction.clesPermises && (p.type === "SITE" || p.type === "CLE_SITE")) {
    const permises = new Set(restriction.clesPermises);
    for (const f of filtres) {
      if (f.champ.nom !== p.champ || (f.operateur !== "egal" && f.operateur !== "dans")) continue;
      if (f.valeurs.some((v) => typeof v !== "string" || !permises.has(v))) {
        return echec("NON_AUTORISE", "Un filtre vise un autre site que celui de la lecture : cette discussion ne peut lire que les données de son site.");
      }
    }
  }

  // 3. Tables volumineuses : filtre obligatoire, dont un sur une tête d'index.
  if (m.classe.volumineux) {
    const tetes = [...m.tetesIndex].join(", ");
    if (filtres.length === 0) {
      return echec("ENTREES_INVALIDES", `La table ${m.nom} est volumineuse : ajoutez au moins un filtre (idéalement site et période), dont un sur l'un de : ${tetes}.`);
    }
    const restreints = new Set(filtres.filter((f) => OPERATEURS_RESTRICTIFS.has(f.operateur)).map((f) => f.champ.nom));
    if (restriction.champLocal) restreints.add(restriction.champLocal);
    if (![...m.tetesIndex].some((c) => restreints.has(c))) {
      return echec(
        "ENTREES_INVALIDES",
        `La table ${m.nom} est volumineuse : il faut un filtre (egal, dans, comparaison ou commence_par) sur l'un de : ${tetes}${p.type === "SITE" || p.type === "CLE_SITE" || p.type === "RELATION" ? ", ou un siteId" : ""}.`,
      );
    }
  }

  const conditions = filtres.map((f) => f.condition);
  if (restriction.condition) conditions.push(restriction.condition);
  const where = conditions.length ? { AND: conditions } : {};
  const delegue = delegueDe(ctx.prisma, m.delegue);
  const entete = { modele: m.nom, portee: restriction.texte };

  if (mode === "compter") {
    const total = await delegue.count({ where });
    return reussite({ ...entete, total }, `${m.nom} : ${total} ligne${total > 1 ? "s" : ""}`);
  }
  if (mode === "agreger" && e.agregat) return agreger(m, e.agregat, where, delegue, entete);

  // 4. Sélection et tri.
  const selection: string[] = [];
  for (const [rang, nom] of (e.champs ?? m.parDefaut).entries()) {
    const c = champDe(m, nom, `champ sélectionné n°${rang + 1}`);
    if (!c.ok) return c.echec;
    if (!selection.includes(c.valeur.nom)) selection.push(c.valeur.nom);
  }
  if (m.champs.has("id") && !selection.includes("id")) selection.unshift("id");

  // Tri par défaut retiré de la vue (champ général seulement) : repli sur l'identifiant.
  const triDefaut = m.champs.has(m.classe.tri.champ) ? m.classe.tri : { champ: "id", ordre: m.classe.tri.ordre };
  const tri = e.tri ?? triDefaut;
  const champTri = champDe(m, tri.champ, "tri");
  if (!champTri.ok) return champTri.echec;
  if (champTri.valeur.type === "json") return echec("ENTREES_INVALIDES", `tri : le champ ${champTri.valeur.nom} n'est pas triable.`);
  if (m.classe.volumineux && !champTri.valeur.indexe && champTri.valeur.nom !== triDefaut.champ) {
    return echec("ENTREES_INVALIDES", `tri : sur la table volumineuse ${m.nom}, triez sur un champ indexé : ${listeChamps(m, (c) => c.indexe)}.`);
  }
  const orderBy: Record<string, "asc" | "desc">[] = [{ [champTri.valeur.nom]: tri.ordre }];
  // Ordre stable (départage par id), sauf sur une table volumineuse où il empêcherait l'usage de l'index.
  if (!m.classe.volumineux && m.champs.has("id") && champTri.valeur.nom !== "id") orderBy.push({ id: tri.ordre });

  const limite = e.limite ?? LIMITE_DEFAUT;
  const select = Object.fromEntries(selection.map((c) => [c, true]));
  const brutes = await delegue.findMany({ where, select, orderBy, take: limite });
  const total = await delegue.count({ where });
  const borne = bornerLignes({ ...entete, total, affiches: 0, tronque: true }, brutes, selection);
  const affiches = borne.lignes.length;
  const donnees = {
    ...entete,
    total,
    affiches,
    tronque: total > affiches,
    champsTronques: borne.coupes,
    lignes: borne.lignes,
    ...(borne.reduit
      ? { note: `Résultat réduit à ${affiches} ligne(s) pour tenir dans la limite de taille : demandez moins de champs (champs), ou affinez les filtres.` }
      : total > affiches
        ? { note: "D'autres lignes correspondent : affinez les filtres, changez le tri ou utilisez le mode compter / agreger." }
        : {}),
  };
  return reussite(donnees, `${m.nom} : ${affiches} ligne${affiches > 1 ? "s" : ""} sur ${total}`);
}

async function agreger(
  m: Modele,
  a: NonNullable<EntreesInterroger["agregat"]>,
  where: Record<string, unknown>,
  delegue: DelegueLecture,
  entete: { modele: string; portee: string },
): Promise<ResultatExecution<DonneesInterroger>> {
  let champ: Champ | null = null;
  if (a.champ !== null) {
    const c = champDe(m, a.champ, "agregat.champ");
    if (!c.ok) return c.echec;
    champ = c.valeur;
  }
  if (a.operation !== "compter" && !champ) return echec("ENTREES_INVALIDES", `agregat.champ : obligatoire pour ${a.operation}.`);
  if ((a.operation === "somme" || a.operation === "moyenne") && champ && !NUMERIQUES.has(champ.type)) {
    return echec("ENTREES_INVALIDES", `agregat.champ : ${a.operation} exige un champ numérique : ${listeChamps(m, (c) => NUMERIQUES.has(c.type))}.`);
  }
  if ((a.operation === "min" || a.operation === "max") && champ && !ORDONNABLES.has(champ.type)) {
    return echec("ENTREES_INVALIDES", `agregat.champ : ${a.operation} exige un nombre, une date ou un texte.`);
  }
  if (champ?.type === "json") return echec("ENTREES_INVALIDES", `agregat.champ : le champ ${champ.nom} n'est pas calculable.`);
  let groupe: Champ | null = null;
  if (a.groupePar !== null) {
    const g = champDe(m, a.groupePar, "agregat.groupePar");
    if (!g.ok) return g.echec;
    if (!GROUPABLES.has(g.valeur.type) || g.valeur.long) {
      return echec("ENTREES_INVALIDES", `agregat.groupePar : regroupez sur un champ court (texte, énumération, booléen, nombre ou date) : ${listeChamps(m, (c) => GROUPABLES.has(c.type) && !c.long)}.`);
    }
    groupe = g.valeur;
  }

  const op = a.operation === "compter" ? null : NOMS_OPERATIONS_PRISMA[a.operation];
  const calcul: Record<string, unknown> = { _count: champ && a.operation === "compter" ? { _all: true, [champ.nom]: true } : { _all: true } };
  if (op && champ) calcul[op] = { [champ.nom]: true };
  const valeurDe = (r: Record<string, unknown>): unknown => {
    if (op && champ) return (r[op] as Record<string, unknown> | null | undefined)?.[champ.nom] ?? null;
    return (r._count as Record<string, unknown> | undefined)?.[champ ? champ.nom : "_all"] ?? null;
  };
  const lignesDe = (r: Record<string, unknown>): number => {
    const n = (r._count as Record<string, unknown> | undefined)?._all;
    return typeof n === "number" ? n : 0;
  };
  const description = { ...entete, operation: a.operation, champ: champ?.nom ?? null, groupePar: groupe?.nom ?? null };

  if (!groupe) {
    const r = await delegue.aggregate({ where, ...calcul });
    const resultat = nombreSortie(valeurDe(r));
    const lignes = lignesDe(r);
    return reussite({ ...description, resultat, lignesConcernees: lignes }, `${m.nom} : ${a.operation} sur ${lignes} ligne${lignes > 1 ? "s" : ""}`);
  }

  const ordre = op && champ ? { [op]: { [champ.nom]: "desc" } } : { _count: { [champ?.nom ?? groupe.nom]: "desc" } };
  const brutes = await delegue.groupBy({ by: [groupe.nom], where, ...calcul, orderBy: [ordre], take: GROUPES_MAX + 1 });
  const nomGroupe = groupe.nom;
  const groupes: { groupe: ValeurSortie; resultat: ValeurSortie; lignes: number }[] = [];
  let place = BUDGET_DONNEES - tailleJson({ ...description, affiches: GROUPES_MAX, tronque: true, groupes: [], note: "x".repeat(200) });
  let reduit = false;
  for (const r of brutes.slice(0, GROUPES_MAX)) {
    const g = { groupe: versSortie(r[nomGroupe], TEXTE_MAX, () => undefined), resultat: nombreSortie(valeurDe(r)), lignes: lignesDe(r) };
    const n = tailleJson(g) + 1;
    if (n > place) {
      reduit = true;
      break;
    }
    place -= n;
    groupes.push(g);
  }
  const tronque = brutes.length > groupes.length;
  return reussite(
    {
      ...description,
      affiches: groupes.length,
      tronque,
      groupes,
      ...(tronque ? { note: reduit ? "Groupes réduits pour tenir dans la limite de taille : affinez les filtres." : `Plus de ${GROUPES_MAX} groupes : seuls les ${GROUPES_MAX} premiers (résultat décroissant) sont affichés.` } : {}),
    },
    `${m.nom} : ${groupes.length} groupe${groupes.length > 1 ? "s" : ""}${tronque ? " (liste tronquée)" : ""}`,
  );
}

export const interrogerDonnees = definirOutil({
  nom: "interroger_donnees",
  groupe: "noyau",
  libelle: "Lecture d'une table de données",
  description:
    "Lecture générique, bornée et en lecture seule d'UNE table du tableau de bord, en dernier recours : préférez les outils dédiés " +
    "(synthèses, mêmes chiffres que les écrans). Appelez d'abord decrire_donnees(modele) pour connaître les champs lisibles, leurs types, " +
    "les index et la portée par site. Entrées : modele (nom exact) ; siteId (null = site de la conversation, ou tous les sites) ; " +
    `filtres (${FILTRES_MAX} au plus, combinés par ET ; valeur en texte convertie selon le type : nombre « 12.5 », booléen « true », date ISO ` +
    "« 2026-12-01 », valeur d'énumération ; dans utilise la liste valeurs ; est_nul et non_nul sans valeur) ; " +
    `champs (${CHAMPS_MAX} au plus, null = sélection par défaut sans les textes longs) ; tri ({ champ, ordre }, null = tri par défaut) ; ` +
    `limite (1 à ${LIMITE_MAX}, défaut ${LIMITE_DEFAUT}) ; mode lignes | compter | agreger ; agregat { operation somme | moyenne | min | max | compter, champ, groupePar } ` +
    `(${GROUPES_MAX} groupes au plus, triés par résultat décroissant). Tables volumineuses (Search Console, relevés, pages et liens d'audit…) : ` +
    "au moins un filtre, dont un sur un champ en tête d'index (souvent siteId, auditId ou une date), et tri sur un champ indexé. " +
    "Résultat : { modele, portee, total, affiches, tronque, champsTronques, lignes } ; textes coupés à 300 caractères, dates ISO, lignes " +
    "réduites si le résultat est trop long (tronque: true). Exemples : clics par requête d'un site depuis le 1er décembre = modele GscQueryDay, " +
    "filtres [{ champ: date, operateur: superieur_ou_egal, valeur: 2026-12-01 }], mode agreger, agregat { operation: somme, champ: clicks, " +
    "groupePar: query } ; pages en 404 d'un audit = modele AuditPage, filtres [{ auditId egal <id> }, { statusCode egal 404 }] ; nombre de " +
    "recommandations ouvertes = modele SeoRecommendation, filtres [{ status egal OPEN }], mode compter. Les emails, le CRM, les " +
    "formulaires, WhatsApp, le contenu des runs et des sessions et les secrets ne sont jamais lisibles.",
  genre: "LECTURE",
  schema: schemaInterroger,
  resumer: (e) => `Lecture de la table ${e.modele.replace(/[^A-Za-z0-9_]/g, "").slice(0, 64) || "inconnue"}`,
  executer: executerInterroger,
});
