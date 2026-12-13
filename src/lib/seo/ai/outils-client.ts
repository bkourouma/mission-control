/**
 * Port IA du chat avec le superviseur SEO : appel d'un modèle OpenRouter AVEC outils, en flux (format chat completions OpenAI).
 *
 * Toute la mécanique réseau est celle de `client.ts` (`aiToolStream`) : clé lue à l'appel, plafond IA global vérifié avant l'envoi,
 * reprises 429/5xx/réseau jamais après le premier octet, délai de 300 s, erreurs `AiError`, coût rapporté (sinon calculé), dépense
 * enregistrée sous l'usage `chat` une seule fois par appel, même flux coupé. Ce fichier ne contient que le pur : construction du
 * corps, assemblage des fragments du flux, conversion du bilan.
 *
 * Règles :
 * - mise en cache Anthropic : blocs `stable` du `system` marqués `cache_control`, et `cache_control` automatique de niveau
 *   supérieur (il avance avec la conversation) ; les autres modèles reçoivent un `system` en chaîne simple ;
 * - ordre du préfixe Anthropic : outils -> système -> messages. Le cache couvre TOUT le préfixe jusqu'au dernier bloc marqué : pour qu'il
 *   serve, la liste d'outils et les blocs `stable` doivent être identiques octet pour octet d'un appel à l'autre (les blocs
 *   dynamiques sont placés après les stables, jamais marqués). Le gain réel dépend du fournisseur que OpenRouter choisit et n'est
 *   PAS vérifiable sans vraie clé ; les jetons lus dans le cache sont rapportés dans `usage.cachedTokens` et déjà tarifés au prix
 *   de lecture de cache ;
 * - le texte du raisonnement est ignoré, mais `reasoning_details` est conservé tel quel : à renvoyer avec le tour de l'assistant ;
 * - les arguments d'outil sont du JSON brut, éventuellement invalide : c'est le moteur qui les valide (zod) ;
 * - le texte reçu du modèle est une donnée, jamais une instruction.
 */
import { chatModel } from "@/lib/seo/chat/types";
import {
  CHAT_MAX_JETONS_SORTIE,
  type AppelOutilModele,
  type BlocSysteme,
  type FluxModele,
  type PortIa,
  type RequeteModele,
  type ResultatModele,
} from "@/lib/seo/chat/moteur-types";
import { createAiClient, type AiClientDeps } from "./client";
import { resolveReasoning } from "./reasoning";

export { OPENROUTER_URL } from "./client";

/** Mettre à `false` pour couper le champ `cache_control` de niveau supérieur (cache automatique d'Anthropic). */
export const CACHE_AUTOMATIQUE_ANTHROPIC = true;

/** Nombre maximal de points d'arrêt de cache qu'Anthropic accepte par requête (le champ de niveau supérieur en prend un). */
const POINTS_ARRET_CACHE_MAX = 4;

const estModeleAnthropic = (modele: string): boolean => modele.trim().startsWith("anthropic/");

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ── Construction du corps ─────────────────────────────────────

/** Blocs stables en tête (sans valeur variable : préfixe identique d'un appel à l'autre), puis blocs dynamiques. */
function blocsOrdonnes(systeme: readonly BlocSysteme[]): BlocSysteme[] {
  return [...systeme.filter((b) => b.stable), ...systeme.filter((b) => !b.stable)];
}

/** Message `system` : blocs avec `cache_control` pour Anthropic, chaîne simple (blocs joints par une ligne vide) pour les autres. */
export function messageSysteme(systeme: readonly BlocSysteme[], modele: string): Record<string, unknown> | null {
  const blocs = blocsOrdonnes(systeme).filter((b) => b.texte.length > 0);
  if (blocs.length === 0) return null;
  if (!estModeleAnthropic(modele)) return { role: "system", content: blocs.map((b) => b.texte).join("\n\n") };
  // Les derniers blocs stables portent le point d'arrêt (le cache couvre tout le préfixe) ; une place reste pour le champ de niveau supérieur.
  let restants = POINTS_ARRET_CACHE_MAX - (CACHE_AUTOMATIQUE_ANTHROPIC ? 1 : 0);
  const marques = new Set<number>();
  for (let i = blocs.length - 1; i >= 0 && restants > 0; i -= 1) {
    if (blocs[i]!.stable) {
      marques.add(i);
      restants -= 1;
    }
  }
  return {
    role: "system",
    content: blocs.map((b, i) => ({ type: "text", text: b.texte, ...(marques.has(i) ? { cache_control: { type: "ephemeral" } } : {}) })),
  };
}

/** Corps de la requête (hors clé) ; `max_tokens` = plafond de sortie, raisonnement compris. */
export function construireCorps(requete: RequeteModele): { body: Record<string, unknown>; maxJetons: number; caracteresEntree: number } {
  const maxJetons =
    requete.maxJetonsSortie !== undefined && Number.isFinite(requete.maxJetonsSortie) && requete.maxJetonsSortie > 0
      ? Math.floor(requete.maxJetonsSortie)
      : CHAT_MAX_JETONS_SORTIE;
  const systeme = messageSysteme(requete.systeme, requete.modele);
  const messages = [...(systeme ? [systeme] : []), ...requete.messages];
  const avecOutils = requete.outils.length > 0;
  const body: Record<string, unknown> = {
    model: requete.modele,
    messages,
    // Les outils restent envoyés avec `tool_choice: "none"` : l'historique peut contenir des appels d'outils.
    ...(avecOutils ? { tools: requete.outils, tool_choice: requete.sansOutil ? "none" : "auto" } : {}),
    stream: true,
    usage: { include: true },
    max_tokens: maxJetons,
    reasoning: resolveReasoning(requete.modele, "lowest").param,
    ...(CACHE_AUTOMATIQUE_ANTHROPIC && estModeleAnthropic(requete.modele) ? { cache_control: { type: "ephemeral" } } : {}),
  };
  const caracteresEntree = JSON.stringify(messages).length + (avecOutils ? JSON.stringify(requete.outils).length : 0);
  return { body, maxJetons, caracteresEntree };
}

// ── Assemblage des fragments du flux ──────────────────────────

interface Emplacement {
  id: string;
  nom: string;
  arguments: string;
}

/** Assemble les appels d'outils d'un flux, fragment par fragment (`delta.tool_calls`). */
export class AssembleurAppelsOutils {
  private readonly emplacements: Emplacement[] = [];
  private readonly parIndex = new Map<number, Emplacement>();
  private dernier: Emplacement | null = null;
  private tailleArguments = 0;

  /** Caractères d'appels reçus (estimation de la sortie quand le fournisseur n'envoie pas l'usage). */
  get caracteres(): number {
    return this.tailleArguments + this.emplacements.reduce((somme, e) => somme + e.nom.length, 0);
  }

  ajouter(fragment: unknown): void {
    if (!estObjet(fragment)) return;
    const id = typeof fragment.id === "string" ? fragment.id : "";
    const fonction = estObjet(fragment.function) ? fragment.function : {};
    const nom = typeof fonction.name === "string" ? fonction.name : "";
    const args =
      typeof fonction.arguments === "string" ? fonction.arguments : fonction.arguments === undefined || fonction.arguments === null ? "" : JSON.stringify(fonction.arguments);

    let cible: Emplacement | undefined;
    if (typeof fragment.index === "number" && Number.isInteger(fragment.index)) {
      cible = this.parIndex.get(fragment.index);
      // Certains fournisseurs réutilisent le même index pour des appels successifs : un nouvel `id` ouvre alors un nouvel appel.
      if (cible && id && cible.id && cible.id !== id) cible = undefined;
      if (!cible) {
        cible = this.creer(id);
        this.parIndex.set(fragment.index, cible);
      }
    } else if (this.dernier && !this.ouvreNouvelAppel(this.dernier, id, nom)) {
      // Sans index : suite du dernier appel, sauf si un nouvel `id` ou un nouveau nom apparaît.
      cible = this.dernier;
    } else {
      cible = this.creer(id);
    }
    if (id && !cible.id) cible.id = id;
    cible.nom += nom;
    cible.arguments += args;
    this.tailleArguments += args.length;
    this.dernier = cible;
  }

  /** Sans index, un fragment ouvre un nouvel appel s'il porte un autre `id`, ou un nom alors que l'appel en cours en a déjà un. */
  private ouvreNouvelAppel(courant: Emplacement, id: string, nom: string): boolean {
    if (id && courant.id) return id !== courant.id;
    return nom !== "" && courant.nom !== "";
  }

  private creer(id: string): Emplacement {
    const e: Emplacement = { id, nom: "", arguments: "" };
    this.emplacements.push(e);
    return e;
  }

  /** Appels complets, dans l'ordre d'arrivée ; identifiants manquants générés, doublons rendus uniques. */
  resultat(): AppelOutilModele[] {
    const utilises = new Set<string>();
    const appels: AppelOutilModele[] = [];
    for (const e of this.emplacements) {
      if (!e.id && !e.nom && !e.arguments) continue;
      const base = e.id || `call_${appels.length + 1}`;
      let id = base;
      for (let n = 2; utilises.has(id); n += 1) id = `${base}_${n}`;
      utilises.add(id);
      appels.push({ id, nom: e.nom, arguments: e.arguments });
    }
    return appels;
  }
}

// ── Port IA ───────────────────────────────────────────────────

/** Port IA réel : OpenRouter, appels d'outils en flux. `deps` : `fetch`, `env`, `ledger`, `now`, `sleep`, délais (comme `AiClientDeps`). */
export function creerPortIaOpenRouter(deps: AiClientDeps = {}): PortIa {
  const client = createAiClient(deps);
  const lireEnv = (): Record<string, string | undefined> => deps.env ?? process.env;

  return {
    etat() {
      return { configure: client.getAiState().configured, modele: chatModel(lireEnv()) };
    },

    flux(requete: RequeteModele): FluxModele {
      const { body, maxJetons, caracteresEntree } = construireCorps(requete);
      const appels = new AssembleurAppelsOutils();
      const details: unknown[] = [];

      const flux = client.aiToolStream({
        model: requete.modele,
        body,
        inputChars: caracteresEntree,
        maxTokens: maxJetons,
        usage: "chat",
        siteId: requete.siteId,
        signal: requete.signal,
        onDelta(delta) {
          if (Array.isArray(delta.tool_calls)) for (const fragment of delta.tool_calls) appels.ajouter(fragment);
          if (Array.isArray(delta.reasoning_details)) details.push(...delta.reasoning_details);
        },
        extraOutputChars: () => appels.caracteres,
      });

      return {
        [Symbol.asyncIterator]: () => flux[Symbol.asyncIterator](),
        async result(): Promise<ResultatModele> {
          const fin = await flux.result();
          return {
            texte: fin.text,
            appelsOutils: appels.resultat(),
            finishReason: fin.finishReason ?? null,
            tronque: fin.finishReason === "length",
            usage: {
              inputTokens: fin.usage.inputTokens,
              outputTokens: fin.usage.outputTokens,
              cachedTokens: fin.usage.cachedTokens,
              costUsd: fin.usage.costUsd,
            },
            model: fin.model,
            raisonnementDetails: details.length > 0 ? [...details] : null,
          };
        },
      };
    },
  };
}
