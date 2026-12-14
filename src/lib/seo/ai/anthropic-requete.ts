/**
 * Construction de la requête `POST /v1/messages` (API native d'Anthropic) à partir d'une `RequeteModele` du chat, qui est au format
 * OpenAI (messages `user` / `assistant` + `tool_calls` / `tool`, outils `{ type: "function", function }`). Fichier PUR.
 *
 * Règles :
 * - ordre du préfixe en cache : outils -> système -> messages. Le dernier outil et le dernier bloc `stable` du système portent un
 *   point d'arrêt `cache_control` (cache de 5 minutes), plus un `cache_control` de niveau supérieur qui avance avec la conversation :
 *   3 points d'arrêt sur les 4 permis. Pour que le cache serve, outils et blocs stables doivent être identiques octet pour octet
 *   d'un appel à l'autre (les blocs dynamiques viennent après les stables, jamais marqués) ;
 * - pensée : le champ `thinking` est OMIS (adaptatif par défaut sur les modèles Claude 5.x ; `disabled` est refusé par Sonnet 5.5) et le
 *   niveau est réglé par `output_config.effort` (« low » par défaut dans le chat : peu de pensée, réponses rapides et peu coûteuses) ;
 * - les blocs de pensée (`thinking`, `redacted_thinking`) d'un tour avec outils sont renvoyés tels quels, avec leur signature, au
 *   tour suivant : le port les range dans `raisonnementDetails` (entrées `{ type: "bloc_anthropic", apres, empreinte, bloc }`, `apres` =
 *   nombre d'éléments visibles - texte, appels d'outils - qui les précèdent, `empreinte` = empreinte de la liste d'outils de la requête
 *   qui les a produits) et `convertirMessages` les remet à leur place. Une signature est liée à la conversation telle qu'elle était :
 *   si la liste d'outils change en cours de réponse (`charger_outils` ajoute un groupe), les blocs produits avec l'ancienne liste sont
 *   OMIS (risque de 400 « bound to a different conversation »). Filet : `sansPensee` retire tous les blocs (nouvel essai du port) ;
 * - outils : `strict` n'est pas envoyé (le sous-ensemble de schémas JSON accepté en mode strict par Anthropic est plus étroit que celui
 *   d'OpenRouter, non vérifiable sans clé) ; les entrées sont de toute façon revalidées par zod côté serveur ;
 * - tous les `tool_use` d'un tour reçoivent leur `tool_result` dans UN SEUL message `user`, `tool_result` en tête.
 */
import { createHash } from "node:crypto";
import {
  CHAT_MAX_JETONS_SORTIE,
  type BlocSysteme,
  type MessageApi,
  type RequeteModele,
} from "@/lib/seo/chat/moteur-types";
import type { OutilApi } from "@/lib/seo/chat/outils/contrat";

/** Mettre à `false` pour couper le `cache_control` de niveau supérieur (cache automatique). */
export const CACHE_AUTOMATIQUE = true;

/** Niveau d'effort du chat (sortie `output_config.effort`) : `CHAT_EFFORT` pour le changer. */
export const NIVEAUX_EFFORT = ["low", "medium", "high", "xhigh", "max"] as const;
export type NiveauEffort = (typeof NIVEAUX_EFFORT)[number];
export const EFFORT_PAR_DEFAUT: NiveauEffort = "low";

/** Marqueur des blocs de pensée rangés dans `raisonnementDetails` (les détails d'un autre fournisseur sont ignorés). */
export const TYPE_BLOC_ANTHROPIC = "bloc_anthropic";

export interface BlocPensee {
  type: typeof TYPE_BLOC_ANTHROPIC;
  /** Nombre d'éléments visibles (texte, appels d'outils) qui précèdent ce bloc dans la réponse. */
  apres: number;
  /** Empreinte (`empreinteOutils`) de la liste d'outils de la requête qui a produit ce bloc. */
  empreinte: string;
  bloc: Record<string, unknown>;
}

type Bloc = Record<string, unknown>;
interface MessageAnthropic {
  role: "user" | "assistant";
  content: Bloc[];
}

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Identifiant d'appel d'outil accepté par Anthropic (`^[a-zA-Z0-9_-]+$`) ; le même calcul sert au `tool_use` et à son `tool_result`. */
export const idOutilSur = (id: string): string => {
  const propre = id.replace(/[^a-zA-Z0-9_-]/g, "_");
  return propre === "" ? "outil" : propre;
};

const MESSAGE_RESULTAT_VIDE = "(aucun résultat)";

function entrees(brut: string): Record<string, unknown> {
  if (brut.trim() === "") return {};
  try {
    const v: unknown = JSON.parse(brut);
    return estObjet(v) ? v : {};
  } catch {
    return {};
  }
}

/** Empreinte stable d'une liste d'outils (noms, descriptions, schémas, dans l'ordre envoyé). */
export function empreinteOutils(outils: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(outils)).digest("hex").slice(0, 24);
}

/** Blocs de pensée à renvoyer : ceux produits avec EXACTEMENT la liste d'outils courante (`empreinte`) ; aucun si elle est inconnue. */
function blocsPensee(details: unknown[] | undefined, empreinte: string | undefined): BlocPensee[] {
  if (!details || empreinte === undefined) return [];
  const blocs: BlocPensee[] = [];
  for (const d of details) {
    if (estObjet(d) && d.type === TYPE_BLOC_ANTHROPIC && estObjet(d.bloc) && typeof d.apres === "number" && d.empreinte === empreinte) {
      blocs.push({ type: TYPE_BLOC_ANTHROPIC, apres: d.apres, empreinte, bloc: d.bloc });
    }
  }
  return blocs;
}

export interface OptionsConversion {
  /** Empreinte de la liste d'outils de la requête courante : seuls les blocs de pensée produits avec elle sont renvoyés. */
  empreinteOutils?: string;
}

/** Contenu d'un message `assistant` : éléments visibles (texte, `tool_use`) avec les blocs de pensée remis à leur rang. */
function contenuAssistant(m: Extract<MessageApi, { role: "assistant" }>, empreinte: string | undefined): Bloc[] {
  const visibles: Bloc[] = [];
  if (typeof m.content === "string" && m.content !== "") visibles.push({ type: "text", text: m.content });
  for (const appel of m.tool_calls ?? []) {
    visibles.push({ type: "tool_use", id: idOutilSur(appel.id), name: appel.function.name, input: entrees(appel.function.arguments) });
  }
  const pensees = blocsPensee(m.reasoning_details, empreinte);
  const contenu: Bloc[] = [];
  const posees = new Set<BlocPensee>();
  const poser = (rang: number): void => {
    for (const p of pensees) {
      if (posees.has(p) || p.apres > rang) continue;
      posees.add(p);
      contenu.push(p.bloc);
    }
  };
  visibles.forEach((v, i) => {
    poser(i);
    contenu.push(v);
  });
  poser(Number.POSITIVE_INFINITY);
  return contenu;
}

const estResultat = (b: Bloc): boolean => b.type === "tool_result";

/** Historique au format Anthropic : messages consécutifs de même rôle fusionnés, `tool_result` en tête d'un message `user`. */
export function convertirMessages(messages: readonly MessageApi[], options: OptionsConversion = {}): MessageAnthropic[] {
  const sortie: MessageAnthropic[] = [];
  const pousser = (role: "user" | "assistant", blocs: Bloc[]): void => {
    if (blocs.length === 0) return;
    const dernier = sortie[sortie.length - 1];
    if (!dernier || dernier.role !== role) {
      sortie.push({ role, content: blocs });
      return;
    }
    const tous = [...dernier.content, ...blocs];
    dernier.content = role === "user" ? [...tous.filter(estResultat), ...tous.filter((b) => !estResultat(b))] : tous;
  };
  for (const m of messages) {
    if (m.role === "user") pousser("user", m.content === "" ? [] : [{ type: "text", text: m.content }]);
    else if (m.role === "tool") pousser("user", [{ type: "tool_result", tool_use_id: idOutilSur(m.tool_call_id), content: m.content === "" ? MESSAGE_RESULTAT_VIDE : m.content }]);
    else pousser("assistant", contenuAssistant(m, options.empreinteOutils));
  }
  return sortie;
}

const POINT_ARRET = { type: "ephemeral" } as const;

/** Blocs `system` : stables en tête (le dernier stable porte le point d'arrêt), puis dynamiques ; `undefined` s'il n'y a rien. */
export function blocsSysteme(systeme: readonly BlocSysteme[]): Bloc[] | undefined {
  const blocs = [...systeme.filter((b) => b.stable), ...systeme.filter((b) => !b.stable)].filter((b) => b.texte.length > 0);
  if (blocs.length === 0) return undefined;
  const dernierStable = blocs.reduce((rang, b, i) => (b.stable ? i : rang), -1);
  return blocs.map((b, i) => ({ type: "text", text: b.texte, ...(i === dernierStable ? { cache_control: POINT_ARRET } : {}) }));
}

/** Outils au format Anthropic (`name`, `description`, `input_schema`) ; le dernier porte un point d'arrêt de cache. */
export function outilsAnthropic(outils: readonly OutilApi[]): Bloc[] {
  return outils.map((o, i) => ({
    name: o.function.name,
    description: o.function.description,
    input_schema: o.function.parameters,
    ...(i === outils.length - 1 ? { cache_control: POINT_ARRET } : {}),
  }));
}

export interface RequeteAnthropic {
  body: Record<string, unknown>;
  maxJetons: number;
  /** Taille d'entrée estimée (caractères) : outils, système et messages. */
  caracteresEntree: number;
  /** Empreinte de la liste d'outils envoyée : à ranger avec les blocs de pensée que cette requête produira. */
  empreinteOutils: string;
  /** Nombre de blocs de pensée renvoyés dans cette requête (0 : un nouvel essai « sans pensée » serait identique). */
  blocsPenseeRenvoyes: number;
}

export interface OptionsRequete {
  /** Vrai : aucun bloc de pensée n'est renvoyé (nouvel essai après un refus de signature). */
  sansPensee?: boolean;
}

/** Corps de la requête (hors clé) ; `max_tokens` = plafond de sortie, pensée comprise. */
export function construireRequeteAnthropic(requete: RequeteModele, modeleId: string, effort: NiveauEffort = EFFORT_PAR_DEFAUT, options: OptionsRequete = {}): RequeteAnthropic {
  const maxJetons =
    requete.maxJetonsSortie !== undefined && Number.isFinite(requete.maxJetonsSortie) && requete.maxJetonsSortie > 0
      ? Math.floor(requete.maxJetonsSortie)
      : CHAT_MAX_JETONS_SORTIE;
  const systeme = blocsSysteme(requete.systeme);
  const outils = requete.outils.length > 0 ? outilsAnthropic(requete.outils) : undefined;
  const empreinte = empreinteOutils(outils ?? []);
  const messages = convertirMessages(requete.messages, { empreinteOutils: options.sansPensee ? undefined : empreinte });
  const blocsPenseeRenvoyes = messages.reduce((n, m) => n + m.content.filter((b) => b.type === "thinking" || b.type === "redacted_thinking").length, 0);
  const body: Record<string, unknown> = {
    model: modeleId,
    max_tokens: maxJetons,
    stream: true,
    ...(systeme ? { system: systeme } : {}),
    // Les outils restent envoyés avec `tool_choice: none` : l'historique peut contenir des appels d'outils.
    ...(outils ? { tools: outils, tool_choice: { type: requete.sansOutil ? "none" : "auto" } } : {}),
    messages,
    output_config: { effort },
    ...(CACHE_AUTOMATIQUE ? { cache_control: POINT_ARRET } : {}),
  };
  const caracteresEntree = JSON.stringify(messages).length + (systeme ? JSON.stringify(systeme).length : 0) + (outils ? JSON.stringify(outils).length : 0);
  return { body, maxJetons, caracteresEntree, empreinteOutils: empreinte, blocsPenseeRenvoyes };
}
