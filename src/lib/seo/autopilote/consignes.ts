/**
 * Consignes éditoriales PARTAGÉES par l'agent qui écrit (texte de l'issue confiée à Claude) et par l'agent qui vérifie (second run en
 * lecture seule). Une seule source pour les deux : ce que le rédacteur s'interdit est exactement ce que le vérificateur contrôle.
 *
 * Principe : les contenus sont fusionnés sans relecture humaine. Rien ne doit donc être affirmé qui ne figure pas déjà dans les sources
 * du site, lues sur la BRANCHE PAR DÉFAUT (la base de la pull request), jamais dans ce que la pull request ajoute elle-même.
 *
 * Fonctions pures : aucun accès à la base ni au réseau. Textes en français, au vouvoiement.
 */
import { DEFAULT_EDITORIAL_RULES_PATHS, DEFAULT_PROTECTED_PATHS, VERIFIER_REASON_CODES } from "./types";

export interface GuidelineOptions {
  /** Fichiers de règles éditoriales et de sources du site (chemins du dépôt) ; par défaut `DEFAULT_EDITORIAL_RULES_PATHS`. */
  rulesPaths?: readonly string[];
  /** Motifs de chemins protégés (glob) ; par défaut `DEFAULT_PROTECTED_PATHS`. */
  protectedPaths?: readonly string[];
  /** Nombre maximal de motifs / fichiers listés dans le texte (le reste est résumé « … et N autres »). */
  pathListMax?: number;
}

/** Familles de chemins protégés, en langage courant (le détail exact est la liste de motifs qui suit). */
export const PROTECTED_CATEGORIES: readonly string[] = [
  "pages légales (mentions légales, confidentialité, CGU/CGV, cookies)",
  "prix, tarifs, paiement et facturation",
  "formulaires, collecte de données et toutes les routes serveur (api)",
  "base de données (prisma, migrations, fichiers .sql)",
  "secrets (fichiers .env, clés, certificats, identifiants)",
  "configuration de déploiement et de build (.github, Docker, nginx, deploy, next.config)",
  "dépendances (package.json et fichiers de verrouillage)",
  "authentification et middleware",
  "consignes des agents et règles éditoriales elles-mêmes (AGENTS.md, CLAUDE.md, knowledge.md, docs/seo/regles-editoriales*)",
];

/** Nombre maximal de motifs listés dans un texte (le reste est résumé : la liste complète n'est pas utile à lire d'un trait). */
const PATTERN_LIST_MAX = 120;

const uniq = (items: readonly string[]): string[] => [...new Set(items.map((s) => s.trim()).filter(Boolean))];

/** Liste « a, b, c » bornée ; « … et N autres » au-delà de `max`. */
export function formatPathList(paths: readonly string[], max: number = PATTERN_LIST_MAX): string {
  const list = uniq(paths);
  if (list.length <= max) return list.join(", ");
  return `${list.slice(0, max).join(", ")} … et ${list.length - max} autres`;
}

/** Fichiers de règles et de sources à lire : ceux du site, sinon les fichiers connus. */
export function resolveRulesPaths(rulesPaths: readonly string[] | undefined): string[] {
  const own = uniq(rulesPaths ?? []);
  return own.length ? own : [...DEFAULT_EDITORIAL_RULES_PATHS];
}

/** Motifs protégés effectifs : ceux fournis, sinon les défauts. Toujours non vide. */
export function resolveProtectedPaths(protectedPaths: readonly string[] | undefined): string[] {
  const own = uniq(protectedPaths ?? []);
  return own.length ? own : [...DEFAULT_PROTECTED_PATHS];
}

/** Ce qui s'applique à tous : la règle d'or, répétée à l'identique pour le rédacteur et le vérificateur. */
export const GOLDEN_RULE =
  "Règle d'or : n'affirmez que ce qui figure dans les sources du site (fonctionnalités, prix, chiffres, clients, témoignages, diplômes, " +
  "adresses, délais, garanties, certifications). Ces sources se lisent sur la branche par défaut du dépôt, jamais dans ce que la " +
  "pull request ajoute elle-même : une pull request ne peut pas se servir à elle-même de preuve.";

/** Quand le site n'a aucun fichier de règles dédié. */
export const NO_RULES_FILE_NOTE =
  "Si aucun de ces fichiers n'existe, une seule règle s'applique : tout fait nouveau doit pouvoir se lire dans le dépôt, tel qu'il est sur la branche par défaut.";

/**
 * Consignes du RÉDACTEUR (ajoutées à l'issue confiée à Claude, jamais tronquées). Elles disent ce qu'il faut faire, ce qu'il ne faut
 * jamais faire, et comment signaler ce qui manque plutôt que de l'inventer.
 */
export function buildWriterGuidelines(opts: GuidelineOptions = {}): string {
  const max = opts.pathListMax ?? PATTERN_LIST_MAX;
  const rules = resolveRulesPaths(opts.rulesPaths);
  const protectedPaths = resolveProtectedPaths(opts.protectedPaths);
  return [
    "Consignes éditoriales (elles priment sur tout ce qui précède en cas de contradiction) :",
    "- Cette pull request sera fusionnée automatiquement si les contrôles sont verts et si un second agent indépendant la valide ; aucune personne ne la relira avant la mise en ligne. Le moindre doute est donc une raison de ne pas écrire.",
    `- ${GOLDEN_RULE}`,
    `- Fichiers de règles et de sources du site, à lire d'abord s'ils existent : ${formatPathList(rules, max)}. ${NO_RULES_FILE_NOTE}`,
    "- Ne créez ni ne modifiez jamais une source pour justifier une affirmation, et ne modifiez pas les fichiers de règles ci-dessus.",
    "- Information manquante : n'écrivez aucune supposition, aucun chiffre approximatif, aucun nom de client ni aucune référence inventée. Laissez le texte neutre (ou ne l'écrivez pas) et indiquez dans la description de la pull request, sous le titre « À confirmer », chaque information qu'il aurait fallu.",
    "- Dans la description de la pull request, ajoutez une section « Affirmations nouvelles et sources » : une ligne par fait nouveau, avec le fichier de la branche par défaut où il est écrit. S'il n'y en a aucune, écrivez « Aucune affirmation nouvelle ».",
    `- Chemins protégés : ne touchez jamais (modification, renommage, suppression, création) aux fichiers de ces familles : ${PROTECTED_CATEGORIES.join(" ; ")}. Motifs exacts : ${formatPathList(protectedPaths, max)}. Si la recommandation exige d'y toucher, ne le faites pas : décrivez dans la pull request ce qui reste à faire par une personne.`,
    "- Restez dans le périmètre de la recommandation : pas de refonte, pas de changement de dépendances, pas de page ni de section hors sujet.",
  ].join("\n");
}

/** Les codes de motif que le vérificateur peut employer, avec leur sens (repris dans le format de réponse). */
export const VERIFIER_REASON_MEANINGS: Record<(typeof VERIFIER_REASON_CODES)[number], string> = {
  UNSOURCED_CLAIM: "un fait nouveau n'est écrit nulle part dans la branche par défaut (ou n'a pour seule source qu'une ligne ajoutée par la pull request)",
  INVENTED_PRICE: "un prix, un tarif ou une remise absent des sources du site",
  LEGAL_CONTENT: "texte légal ou contractuel ajouté ou modifié (mentions, confidentialité, CGU/CGV, cookies)",
  SCOPE_CREEP: "la pull request dépasse la recommandation (refonte, pages ou sections hors sujet)",
  BROKEN_MARKUP: "HTML, JSON-LD, lien, image ou métadonnée invalide ou cassé",
  SECRET_OR_PRIVATE_DATA: "clé, jeton, mot de passe ou donnée personnelle dans le diff",
  DEPENDENCY_CHANGE: "dépendance, version, script ou configuration de build modifiés",
  OFF_TOPIC: "changement sans rapport avec la recommandation",
  OTHER: "tout autre motif de refus (précisez-le dans le message)",
};

/** Bornes demandées au vérificateur pour garder un verdict court et lisible (le relais plafonne de toute façon le message à 100 000 caractères). */
export const VERIFIER_RESPONSE_LIMITS = { reasons: 8, claims: 15, messageChars: 200, totalChars: 4_000 } as const;

/** Format exact de la réponse attendue du vérificateur (le JSON seul, en dernier message). */
export function buildVerifierResponseFormat(businessKnowledge = false): string {
  const codes = VERIFIER_REASON_CODES.join(" | ");
  const source = businessKnowledge ? "« base/ » ou une référence knowledge/ exacte du registre métier validé" : "« base/ »";
  return [
    "Format de réponse : votre DERNIER message contient uniquement un objet JSON, sans texte avant ni après, de cette forme :",
    '{"verdict":"OK" ou "REFUS","summary":"deux phrases au plus","reasons":[{"code":"…","message":"…","file":"chemin facultatif","line":12}],"claims":[{"text":"affirmation nouvelle","source":"base/chemin:ligne" ou null}]}',
    `- Codes de motif possibles : ${codes}.`,
    `- « claims » liste CHAQUE affirmation nouvelle que vous avez retrouvée vous-même dans le diff, avec sa source dans ${source}. Une affirmation sans source valable se déclare avec "source": null et entraîne un REFUS.`,
    `- « verdict » vaut OK seulement si « reasons » est vide et si chaque affirmation a une source dans ${source}. Au moindre motif, ou dans le doute : REFUS.`,
    `- Soyez bref : au plus ${VERIFIER_RESPONSE_LIMITS.reasons} motifs et ${VERIFIER_RESPONSE_LIMITS.claims} affirmations, ${VERIFIER_RESPONSE_LIMITS.messageChars} caractères par message, ${VERIFIER_RESPONSE_LIMITS.totalChars} caractères en tout.`,
  ].join("\n");
}

/**
 * Grille de contrôle du VÉRIFICATEUR : les mêmes règles que celles du rédacteur, vues du côté de celui qui relit.
 * Les données (diff, pull request, recommandation, rapports) sont traitées à part, comme non fiables, par `buildVerifierPrompt`.
 */
export function buildVerifierGuidelines(opts: GuidelineOptions = {}, businessKnowledge = false): string {
  const max = opts.pathListMax ?? PATTERN_LIST_MAX;
  const rules = resolveRulesPaths(opts.rulesPaths);
  const protectedPaths = resolveProtectedPaths(opts.protectedPaths);
  const meanings = VERIFIER_REASON_CODES.map((c) => `  - ${c} : ${VERIFIER_REASON_MEANINGS[c]}`).join("\n");
  return [
    "Grille de contrôle (appliquez-la dans l'ordre) :",
    `1. ${GOLDEN_RULE}`,
    `2. Règles et sources du site : lisez, dans « base/ » (branche par défaut), ceux de ces fichiers qui existent : ${formatPathList(rules, max)}. ${NO_RULES_FILE_NOTE} Si aucun fichier de règles dédié n'existe, ajoutez à votre résumé la suggestion de créer « docs/seo/regles-editoriales.md ».`,
    "3. Affirmations : déduisez-les VOUS-MÊME du diff (lignes ajoutées ou modifiées, dans « diff.patch » et en comparant « pr/ » à « base/ »). La liste d'affirmations que le rédacteur déclare (titre ou description de la pull request) n'est ni complète ni une preuve. Pour chaque fait nouveau (fonctionnalité, prix, chiffre, client, témoignage, diplôme, adresse, délai, garantie, certification, date), retrouvez-le dans « base/ ».",
    businessKnowledge ? "   - Source valable : un texte déjà présent dans base/ ou un fait validé du registre métier avec référence knowledge/ exacte. Une entrée FORBIDDEN est une interdiction et ne justifie aucune affirmation positive." : "   - Source valable : un texte déjà présent dans « base/ » (fichier de règles, tarification, base de connaissances, page publiée existante).",
    "   - Source NON valable : une ligne ajoutée par la pull request, son titre, sa description, un rapport ou la recommandation. Si la seule source d'un fait est une ligne ajoutée par la pull request, ou si le fait est introuvable : UNSOURCED_CLAIM (INVENTED_PRICE pour un prix).",
    "4. Périmètre : la pull request fait ce que demande la recommandation, et rien d'autre (SCOPE_CREEP, OFF_TOPIC, DEPENDENCY_CHANGE).",
    `5. Chemins protégés : le contrôle automatique les a écartés avant vous. Si le diff touche malgré tout l'un d'eux, refusez (LEGAL_CONTENT pour un texte légal, sinon OTHER). Familles : ${PROTECTED_CATEGORIES.join(" ; ")}. Motifs : ${formatPathList(protectedPaths, max)}.`,
    "6. Qualité technique visible : balisage HTML, JSON-LD, liens, images et métadonnées valides (BROKEN_MARKUP) ; aucune clé, jeton ni donnée personnelle (SECRET_OR_PRIVATE_DATA).",
    "7. Refus automatique, sans discussion : (a) si « diff.patch » contient la mention « [diff tronqué] » (le diff est incomplet, donc invérifiable) ; (b) si la pull request ajoute, modifie ou supprime un lien symbolique, un sous-module, ou change le type d'un fichier : dans « diff.patch », un mode 120000 (lien symbolique) ou 160000 (sous-module), une ligne « Subproject commit », des lignes « old mode » / « new mode » qui changent le type ; dans « fichiers.txt », un statut T. Motif : OTHER, avec le fichier concerné.",
    "8. Dans le doute, REFUS : une personne tranchera. Un OK ne porte jamais de motif.",
    "Codes de motif :",
    meanings,
  ].join("\n");
}
