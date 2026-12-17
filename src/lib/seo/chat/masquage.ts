/**
 * Masquage et bornage de tout ce que la discussion stocke ou renvoie au modèle. Fonctions PURES, sans accès à la base.
 *
 * Règle de conception (sécurité) : AUCUN secret ne peut être écrit en clair dans `SeoChatToolCall`. Les entrées d'un appel d'outil
 * passent par `serialiserEntrees` avant tout stockage ; si le masquage change quoi que ce soit (secret reconnu dans un texte, ou
 * valeur sous une clé de type « mot de passe »), l'appel est REFUSÉ (`ENTREE_SECRETE`) au lieu d'être stocké « presque pareil » :
 * ce qui est stocké est ainsi, octet pour octet, ce qui s'affiche ET ce que le serveur exécute après confirmation.
 *
 * Les résultats d'outils (`bornerResultat`) sont masqués puis bornés AVANT d'être rendus au modèle ou stockés ; une coupe ne laisse
 * jamais un secret à moitié visible (le masquage précède le bornage, voir `maskAndClip`).
 */
import { maskSecrets } from "@/lib/seo/superviseur/masque";
import { CHAT_LIMITS, type ChatToolErrorCode } from "./types";

// ── Motifs de VALEUR (secret dans un champ au nom anodin) ─────
// Propres à la couche du chat : les modules partagés (`masque.ts`, `claude-run-events.ts`) ne sont pas modifiés.

const MOTIFS_VALEUR: RegExp[] = [
  // Clés « sk- » : préfixes connus (OpenRouter sk-or-v1-, Anthropic sk-ant-, OpenAI sk-proj- / sk-svcacct- / sk-admin- / sk-None-) OU clé OpenAI
  // classique = 20 caractères alphanumériques et plus SANS tiret. Un slug de page ou de dossier (`sk-chaussures-de-sport-enfant-ivoire`) a
  // des tirets de mots et ne correspond à aucun des deux : il n'est plus masqué à tort.
  /\bsk-(?:or-v1|ant|proj|svcacct|admin|None)-[A-Za-z0-9_-]{16,}/g,
  /\bsk-[A-Za-z0-9]{20,}(?![A-Za-z0-9-])/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // jetons GitHub (ghp_, gho_, ghu_, ghs_, ghr_)
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, // JWT
  /\bAIza[0-9A-Za-z_-]{30,}/g, // clés Google
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\b[spr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS
];
// « NOM_KEY=valeur », « NOM_TOKEN: valeur » (nom en majuscules : le nom reste visible, la valeur disparaît).
const AFFECTATION_MAJUSCULE = /\b([A-Z][A-Z0-9]*_(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD))(\s*[=:]\s*)(["']?)[^\s"']{6,}\3/g;

/**
 * Paramètres INOFFENSIFS dont le nom contient « token » : `token_type=Bearer` (type du jeton, pas le jeton). Le module partagé
 * (`redactSecrets`, motif ASSIGNED_SECRET : nom contenant TOKEN + valeur de 6 caractères et plus) les masquerait, et `serialiserEntrees`
 * refuserait alors l'appel (ENTREE_SECRETE) pour une simple URL `https://exemple.ci/oauth?token_type=Bearer&x=1`.
 * Ne pouvant pas modifier ce module partagé, on remplace le NOM par un repère neutre avant `maskSecrets`, puis on le restaure :
 * la valeur n'est alors plus prise pour l'affectation d'un secret. Une vraie affectation (`access_token=…`, `token=…`) n'est pas concernée.
 */
const PARAMETRE_INOFFENSIF = /\btoken_type(?=\s*[=:])/gi;
const REPERE_PARAMETRE = /\u0001(\d+)\u0001/g;

/** Masque un texte : secrets courants du projet (`maskSecrets`) puis motifs propres au chat. */
export function masquerTexte(texte: string): string {
  const gardes: string[] = [];
  const protege = texte.replace(PARAMETRE_INOFFENSIF, (m) => `\u0001${gardes.push(m) - 1}\u0001`);
  let sortie = maskSecrets(protege);
  for (const motif of MOTIFS_VALEUR) sortie = sortie.replace(motif, "[masqué]");
  sortie = sortie.replace(AFFECTATION_MAJUSCULE, (_m, nom: string, sep: string, guillemet: string) => `${nom}${sep}${guillemet}[masqué]${guillemet}`);
  return gardes.length === 0 ? sortie : sortie.replace(REPERE_PARAMETRE, (m, i: string) => gardes[Number(i)] ?? m);
}

// ── Noms de clés secrets ──────────────────────────────────────

/** Nom de clé normalisé : minuscules, accents retirés, séparateurs (tiret, souligné, espace, point) retirés. */
export function normaliserCle(cle: string): string {
  return cle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s_.-]+/g, "");
}

/** Fragments (clé normalisée) qui font d'une clé un nom de secret, où qu'ils figurent. */
const FRAGMENTS_SECRETS = [
  "secret", "password", "passwd", "passphrase", "motdepasse", "apikey", "privatekey", "accesskey", "credential", "authorization",
  "bearer", "cookie", "cleapi", "sessionid",
];
/** Noms trop courts pour être cherchés en fragment : la clé entière doit les égaler. */
const NOMS_SECRETS_EXACTS = new Set(["pwd", "mdp", "auth", "cle", "session"]);
/** « token » / « jeton » au pluriel ou en compteur (maxTokens, tokenCount, token_limit, tokens_used) ne désigne pas un secret. */
const COMPTEUR_JETONS = /(tokens|jetons|tokencount|tokenlimit|tokenbudget|tokenusage|tokenused|tokentype)/;
/**
 * Propriétés dont le NOM exact est secret quand la valeur est un texte, un tableau ou un objet (`key: "…"`, `tokens: ["…"]`), mais pas
 * quand c'est un nombre (`tokens: 123` est un compteur). Ils ne comptent pas comme NOM de champ d'une paire nom/valeur (voir `estNomDeChampSecret`).
 */
const NOMS_SECRETS_NON_NUMERIQUES = new Set(["key", "tokens"]);

/** Vrai si le nom de clé désigne un secret (mot de passe, clé d'API, jeton…). */
export function estCleSecrete(cle: string): boolean {
  const n = normaliserCle(cle);
  if (n === "") return false;
  if (NOMS_SECRETS_NON_NUMERIQUES.has(n)) return true;
  return estNomDeChampSecret(cle);
}

/** Comme `estCleSecrete`, sans les noms ambigus `key` / `tokens` (étiquette « key » ou « tokens » d'une paire nom/valeur, statistique). */
function estNomDeChampSecret(cle: string): boolean {
  const n = normaliserCle(cle);
  if (n === "") return false;
  if (NOMS_SECRETS_EXACTS.has(n)) return true;
  if (FRAGMENTS_SECRETS.some((f) => n.includes(f))) return true;
  return (n.includes("token") || n.includes("jeton")) && !COMPTEUR_JETONS.test(n);
}

/** Propriétés dont la valeur est le NOM d'un champ dans une paire `{ name: "password", value: "…" }`. */
const CLES_NOM = new Set(["name", "nom", "key", "cle", "field", "champ", "label", "param", "parametre", "header"]);
const CLES_VALEUR = new Set(["value", "valeur", "val", "data", "contenu"]);

/** Profondeur maximale parcourue (garde-fou contre une structure pathologique). */
const PROFONDEUR_MAX = 12;

export interface ValeurMasquee {
  valeur: unknown;
  /** Vrai si le masquage a modifié au moins une valeur ou un nom de clé (un secret a été reconnu). */
  modifie: boolean;
  /** Vrai si la structure dépasse la profondeur maximale (la partie trop profonde est remplacée, ce n'est PAS un secret). */
  tropProfond?: boolean;
}

const masquable = (v: unknown): boolean => v !== null && v !== undefined && typeof v !== "boolean" && v !== "";

/**
 * Masque récursivement une valeur JSON :
 * - chaînes : secrets courants et motifs de valeur (`masquerTexte`), même sous un nom de champ anodin ;
 * - valeur sous un NOM de clé secret (normalisé : `x-api-key`, `Mot de passe`, `clé`, `accessKey`…) : `[masqué]` ;
 * - paire nom/valeur (`{ name: "password", value: "…" }`) dont le nom est secret : la valeur est masquée ;
 * - nom de clé qui est lui-même un secret (`{ "ghp_…": 1 }`) : la clé est remplacée par `[clé masquée]`.
 */
export function masquerValeur(valeur: unknown, profondeur = 0): ValeurMasquee {
  if (typeof valeur === "string") {
    const masque = masquerTexte(valeur);
    return { valeur: masque, modifie: masque !== valeur };
  }
  if (valeur === null || typeof valeur !== "object") return { valeur, modifie: false };
  if (profondeur >= PROFONDEUR_MAX) return { valeur: "[trop profond]", modifie: false, tropProfond: true };
  if (Array.isArray(valeur)) {
    let modifie = false;
    let tropProfond = false;
    const liste = valeur.map((v) => {
      const r = masquerValeur(v, profondeur + 1);
      modifie ||= r.modifie;
      tropProfond ||= r.tropProfond === true;
      return r.valeur;
    });
    return { valeur: liste, modifie, tropProfond };
  }
  const entrees = Object.entries(valeur as Record<string, unknown>);
  // Paire nom/valeur : le nom (texte) est un nom de secret => la propriété « valeur » est masquée.
  const nomSecret = entrees.some(([c, v]) => CLES_NOM.has(normaliserCle(c)) && typeof v === "string" && estNomDeChampSecret(v));
  let modifie = false;
  let tropProfond = false;
  const objet: Record<string, unknown> = {};
  const clesPrises = new Set<string>();
  for (const [cle, v] of entrees) {
    // `key` / `tokens` : masqués par leur nom sauf si la valeur est un nombre (compteur de jetons).
    const compteur = typeof v === "number" && NOMS_SECRETS_NON_NUMERIQUES.has(normaliserCle(cle));
    const secrete = ((estCleSecrete(cle) && !compteur) || (nomSecret && CLES_VALEUR.has(normaliserCle(cle)))) && masquable(v);
    const r = secrete ? { valeur: "[masqué]", modifie: true, tropProfond: false } : masquerValeur(v, profondeur + 1);
    modifie ||= r.modifie;
    tropProfond ||= r.tropProfond === true;
    // Un nom de clé qui est lui-même un jeton est remplacé (jamais conservé, ni dans le stockage ni dans le journal d'audit).
    let nom = cle;
    if (masquerTexte(cle) !== cle) {
      modifie = true;
      nom = "[clé masquée]";
      for (let i = 2; clesPrises.has(nom); i += 1) nom = `[clé masquée] ${i}`;
    }
    clesPrises.add(nom);
    // defineProperty : une clé « __proto__ » issue de JSON.parse reste une propriété ordinaire au lieu de changer le prototype.
    Object.defineProperty(objet, nom, { value: r.valeur, enumerable: true, writable: true, configurable: true });
  }
  return { valeur: objet, modifie, tropProfond };
}

export type EntreesSerialisees =
  | { ok: true; json: string }
  | { ok: false; code: Extract<ChatToolErrorCode, "ENTREE_SECRETE" | "ENTREE_TROP_GRANDE" | "ENTREES_INVALIDES">; message: string; json: string };

/**
 * Entrées d'un appel d'outil prêtes à être stockées : JSON, masqué, borné à `max` (par défaut `CHAT_LIMITS.toolInputMaxChars` ; table `outils/limites-entrees.ts`).
 * En cas de refus, `json` contient quand même une version MASQUÉE et bornée (utilisable pour le journal d'audit, jamais exécutable).
 */
export function serialiserEntrees(entrees: unknown, max: number = CHAT_LIMITS.toolInputMaxChars): EntreesSerialisees {
  let brut: string | undefined;
  try {
    brut = JSON.stringify(entrees === undefined ? {} : entrees);
  } catch {
    return { ok: false, code: "ENTREES_INVALIDES", message: "Les entrées de l'outil ne sont pas sérialisables en JSON.", json: "{}" };
  }
  if (brut === undefined) return { ok: false, code: "ENTREES_INVALIDES", message: "Les entrées de l'outil sont invalides.", json: "{}" };
  const { valeur, modifie, tropProfond } = masquerValeur(JSON.parse(brut) as unknown);
  if (tropProfond) {
    return { ok: false, code: "ENTREES_INVALIDES", message: "Les entrées de l'outil sont trop profondément imbriquées.", json: "{}" };
  }
  const masque = JSON.stringify(valeur);
  if (modifie) {
    return {
      ok: false,
      code: "ENTREE_SECRETE",
      message: "Les entrées contiennent ce qui ressemble à un secret (mot de passe, clé, jeton) : l'appel est refusé et rien n'est enregistré en clair.",
      json: masque.length > max ? "{}" : masque,
    };
  }
  if (masque.length > max) {
    return { ok: false, code: "ENTREE_TROP_GRANDE", message: `Les entrées dépassent ${max} caractères.`, json: "{}" };
  }
  return { ok: true, json: masque };
}

/** Relit des entrées stockées (`inputsJson`). Valeur illisible : objet vide. */
export function lireEntreesStockees(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return {};
  }
}

/** Texte d'un résultat d'outil : chaîne telle quelle, sinon JSON compact (valeur non sérialisable : message neutre). */
export function texteDuResultat(donnees: unknown): string {
  if (typeof donnees === "string") return donnees;
  try {
    return JSON.stringify(donnees) ?? "";
  } catch {
    return "[résultat non sérialisable]";
  }
}

/** Marque ajoutée à un résultat coupé : le modèle sait qu'il manque la suite. */
export const MARQUE_TRONQUE = "… [résultat tronqué]";

/**
 * Résultat d'outil prêt à être renvoyé au modèle et stocké : texte (ou JSON compact), MASQUÉ puis BORNÉ à `max` caractères
 * (`CHAT_LIMITS.toolResultMaxChars` par défaut), avec une marque explicite quand il est coupé.
 */
export function bornerResultat(donnees: unknown, max: number = CHAT_LIMITS.toolResultMaxChars): string {
  // Le masquage par NOM DE CLÉ (« apiKey », « password »…) s'applique aussi aux données structurées et aux textes JSON.
  const masque = masquerTexte(texteDuResultat(masquerParCle(donnees)));
  if (masque.length <= max) return masque;
  if (max <= MARQUE_TRONQUE.length) return masque.slice(0, Math.max(0, max));
  return masque.slice(0, max - MARQUE_TRONQUE.length) + MARQUE_TRONQUE;
}

/** Masque par nom de clé une donnée structurée, ou un texte qui est lui-même un objet / tableau JSON ; autre texte : inchangé. */
function masquerParCle(donnees: unknown): unknown {
  if (typeof donnees === "string") {
    const debut = donnees.trimStart()[0];
    if (debut !== "{" && debut !== "[") return donnees;
    try {
      return JSON.stringify(masquerValeur(JSON.parse(donnees) as unknown).valeur);
    } catch {
      return donnees;
    }
  }
  try {
    const brut = JSON.stringify(donnees);
    return brut === undefined ? donnees : masquerValeur(JSON.parse(brut) as unknown).valeur;
  } catch {
    return donnees;
  }
}

/** Texte d'erreur sûr à stocker ou à afficher : masqué, sur une ligne, borné. */
export function messageSur(texte: string, max: number = CHAT_LIMITS.errorMessageMaxChars): string {
  const ligne = masquerTexte(texte).replace(/\s+/g, " ").trim();
  return ligne.length > max ? ligne.slice(0, max - 1) + "…" : ligne;
}
