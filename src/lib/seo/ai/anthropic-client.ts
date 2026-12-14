/**
 * Port IA du chat avec le superviseur SEO sur l'API Anthropic DIRECTE (`POST https://api.anthropic.com/v1/messages`, flux SSE, outils
 * `tool_use` / `tool_result`). Même contrat que `creerPortIaOpenRouter` (`PortIa`) : le moteur du chat ne voit aucune différence.
 *
 * Mécanique commune avec le client OpenRouter (`client.ts`), réécrite ici pour le format Anthropic :
 * - clé `ANTHROPIC_API_KEY` lue à l'appel, jamais figée, jamais dans un message d'erreur, un journal ou une URL ; elle ne part que
 *   vers `https://api.anthropic.com` (ou, hors production, vers `ANTHROPIC_BASE_URL` : RÉSERVÉE AUX ESSAIS, ignorée en production sauf
 *   hôte local) ;
 * - plafond mensuel (IA global, puis chat par le moteur) vérifié AVANT l'envoi avec un coût maximal estimé ;
 * - reprises (429, 5xx dont 529 « surchargé », réseau) : au plus 2, jamais après le premier octet du flux ; en plus, UN nouvel essai sans
 *   aucun bloc de pensée si l'API refuse leur signature (400 « bound to a different conversation », rien n'est facturé avant le flux) ;
 * - `redirect: "error"` : la clé ne suit jamais une redirection ;
 * - délai de 300 s, annulation par `AbortSignal` ;
 * - dépense enregistrée au compteur sous l'usage `chat` UNE SEULE FOIS par appel, flux coupé, refusé ou arrêté compris : les jetons
 *   viennent de l'API (`message_start` donne l'entrée dès le premier paquet, `message_delta` la sortie cumulée), à défaut ils sont
 *   estimés par excès (entrée d'après la taille envoyée ; sortie d'après le texte reçu, plus une marge de 1 000 jetons pour la pensée
 *   invisible si un bloc de pensée a été reçu, bornée par `max_tokens`) ; le coût est calculé d'après les tarifs Anthropic (cache lu et écrit compris, `anthropic-modeles.ts`) ;
 * - le texte reçu du modèle est une donnée, jamais une instruction ; les arguments d'outil sont du JSON brut, validé par le moteur.
 *
 * Non vérifié sans vraie clé : tout ce qui dépend du comportement réel de l'API (acceptation de `output_config.effort` et du
 * `cache_control` de niveau supérieur avec la version d'API choisie, taux de réussite du cache, jetons de pensée).
 */
import { chatModel } from "@/lib/seo/chat/types";
import type { FluxModele, PortIa, RequeteModele, ResultatModele } from "@/lib/seo/chat/moteur-types";
import { coutAnthropicUsd, estimerCoutMaxAnthropicUsd, jetonsInvite, resoudreModeleAnthropic, type JetonsAnthropic, type ModeleAnthropic } from "./anthropic-modeles";
import { erreurAnthropic, estErreurPensee, lireCorpsErreurAnthropic } from "./anthropic-erreurs";
import {
  construireRequeteAnthropic,
  EFFORT_PAR_DEFAUT,
  NIVEAUX_EFFORT,
  TYPE_BLOC_ANTHROPIC,
  type BlocPensee,
  type NiveauEffort,
} from "./anthropic-requete";
import { readBoundedText, type AiClientDeps } from "./client";
import { AiError } from "./errors";
import { estimateInputTokens } from "./pricing";
import { AssembleurAppelsOutils } from "./outils-client";
import { parseSse } from "./sse";
import { createPrismaAiSpendLedger } from "./spend";
import type { AiSpendEntry, AiSpendLedger } from "./types";

export const ANTHROPIC_API_KEY_ENV = "ANTHROPIC_API_KEY";
export const ANTHROPIC_BASE_URL_ENV = "ANTHROPIC_BASE_URL";
export const ANTHROPIC_VERSION_ENV = "ANTHROPIC_API_VERSION";
export const CHAT_EFFORT_ENV = "CHAT_EFFORT";
export const ANTHROPIC_URL_PAR_DEFAUT = "https://api.anthropic.com";
/** Version d'API envoyée (en-tête `anthropic-version`) : celle de la documentation pour les appels sans SDK ; `ANTHROPIC_API_VERSION` la remplace. */
export const ANTHROPIC_VERSION_PAR_DEFAUT = "2026-10-21";

export const MESSAGE_ANTHROPIC_NON_CONFIGURE = `L'IA n'est pas configurée : ajoutez la clé ${ANTHROPIC_API_KEY_ENV} (console.anthropic.com) dans le fichier .env du serveur, puis redémarrez l'application.`;

const DELAI_FLUX_MS = 300_000;
const ERREUR_CORPS_MAX_OCTETS = 64 * 1024;
const DELAIS_REPRISE_MS = [1000, 3000];
const ATTENTE_CONSEILLEE_MAX_MS = 10_000;
/** Caractères par jeton retenus pour estimer la sortie d'un flux interrompu (prudent). */
const CARACTERES_PAR_JETON = 3;
/**
 * Marge ajoutée (par excès) à la sortie estimée d'un flux interrompu avant `message_delta` quand un bloc de pensée a été reçu : la pensée
 * est facturée mais invisible (texte « omitted »), l'estimation d'après les caractères reçus la sous-évaluerait. Bornée par `max_tokens`.
 */
const MARGE_PENSEE_JETONS = 1000;

type EnvLike = Record<string, string | undefined>;

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nombre = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const moisUtc = (d: Date): string => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Motif d'arrêt Anthropic -> `finishReason` du moteur (vocabulaire OpenAI : `stop`, `tool_calls`, `length`). */
export function finishReasonDepuis(arret: string | null): string | null {
  switch (arret) {
    case null:
      return null;
    case "end_turn":
    case "stop_sequence":
    case "pause_turn":
      return "stop";
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    default:
      return arret;
  }
}

/** Niveau d'effort demandé par `CHAT_EFFORT` ; une valeur absente ou inconnue donne le défaut. */
export function effortDepuisEnv(env: EnvLike): NiveauEffort {
  const v = env[CHAT_EFFORT_ENV]?.trim().toLowerCase();
  return (NIVEAUX_EFFORT as readonly string[]).includes(v ?? "") ? (v as NiveauEffort) : EFFORT_PAR_DEFAUT;
}

interface Signaux {
  signal: AbortSignal;
  timeout: AbortSignal;
  appelant?: AbortSignal;
  controleur: AbortController;
}

interface Prepare {
  cle: string;
  modele: ModeleAnthropic;
  body: Record<string, unknown>;
  caracteresEntree: number;
  maxJetons: number;
  /** Empreinte de la liste d'outils envoyée, rangée avec chaque bloc de pensée reçu. */
  empreinteOutils: string;
  /** Nombre de blocs de pensée renvoyés dans cette requête. */
  blocsPenseeRenvoyes: number;
}

interface EtatBloc {
  type: string;
  /** Bloc de pensée en cours d'assemblage (`thinking` ou `redacted_thinking`). */
  pensee?: Record<string, unknown>;
  apres: number;
  tailleArguments: number;
}

export function creerPortIaAnthropic(deps: AiClientDeps = {}): PortIa {
  const fetchImpl = deps.fetch ?? ((entree: string, init?: RequestInit) => fetch(entree, init));
  const lireEnv = (): EnvLike => deps.env ?? process.env;
  const maintenant = deps.now ?? (() => new Date());
  const dormir = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const delaiFluxMs = deps.requestTimeoutMs?.stream ?? DELAI_FLUX_MS;
  let compteurParesseux: AiSpendLedger | undefined;
  const compteur = (): AiSpendLedger => deps.ledger ?? (compteurParesseux ??= createPrismaAiSpendLedger());

  const lireCle = (): string => (lireEnv()[ANTHROPIC_API_KEY_ENV] ?? "").trim();

  /**
   * Adresse réellement appelée, lue À L'APPEL. En production (`NODE_ENV`), `ANTHROPIC_BASE_URL` est ignorée sauf pour un hôte local :
   * la clé ne part qu'à api.anthropic.com. Une valeur qui n'est pas une adresse http(s) est refusée sans être reprise dans le message.
   */
  function adresse(): string {
    const brut = lireEnv()[ANTHROPIC_BASE_URL_ENV]?.trim();
    const parDefaut = `${ANTHROPIC_URL_PAR_DEFAUT}/v1/messages`;
    if (!brut) return parDefaut;
    let valide = false;
    let local = false;
    try {
      const url = new URL(brut);
      valide = url.protocol === "http:" || url.protocol === "https:";
      local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    } catch {
      valide = false;
    }
    if (lireEnv().NODE_ENV === "production" && !local) return parDefaut;
    if (!valide) {
      throw new AiError("not_configured", `La variable ${ANTHROPIC_BASE_URL_ENV} du fichier .env du serveur n'est pas une adresse http(s) valide : corrigez-la ou retirez-la.`);
    }
    return `${brut.replace(/\/+$/, "")}/v1/messages`;
  }

  function signaux(appelant: AbortSignal | undefined): Signaux {
    const controleur = new AbortController();
    const timeout = AbortSignal.timeout(delaiFluxMs);
    return { signal: AbortSignal.any([controleur.signal, timeout, ...(appelant ? [appelant] : [])]), timeout, appelant, controleur };
  }

  /** Traduit une exception de `fetch` ou de lecture du flux, sans reprendre son message ni sa cause. */
  function erreurTransport(s: Signaux): AiError {
    if (s.appelant?.aborted || s.controleur.signal.aborted) return new AiError("aborted", "La requête à l'IA a été annulée.");
    if (s.timeout.aborted) return new AiError("timeout", "Le fournisseur d'IA n'a pas répondu à temps : réessayez dans un instant.");
    return new AiError("network", "Le fournisseur d'IA est injoignable depuis le serveur (réseau coupé ou service indisponible).");
  }

  async function erreurHttp(res: Response, cle: string): Promise<AiError> {
    let corps: { type: string | null; message: string | null } = { type: null, message: null };
    try {
      corps = lireCorpsErreurAnthropic(await readBoundedText(res, ERREUR_CORPS_MAX_OCTETS));
    } catch {
      // corps illisible : le statut suffit
    }
    return erreurAnthropic({ status: res.status, type: corps.type, message: corps.message, retryAfter: res.headers.get("retry-after"), key: cle });
  }

  /** Envoie la requête ; au plus 2 nouveaux essais (429, 5xx, réseau), jamais après réception d'un octet de flux. */
  async function envoyer(p: Prepare, s: Signaux): Promise<Response> {
    const version = lireEnv()[ANTHROPIC_VERSION_ENV]?.trim() || ANTHROPIC_VERSION_PAR_DEFAUT;
    const entetes: Record<string, string> = {
      "x-api-key": p.cle,
      "anthropic-version": version,
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    const charge = JSON.stringify(p.body);
    const url = adresse();
    for (let essai = 0; ; essai += 1) {
      if (s.signal.aborted) throw erreurTransport(s);
      let erreur: AiError;
      try {
        // `redirect: "error"` : la clé (en-tête) ne suit jamais une redirection vers un autre hôte.
        const res = await fetchImpl(url, { method: "POST", headers: entetes, body: charge, signal: s.signal, redirect: "error" });
        if (res.ok) return res;
        erreur = await erreurHttp(res, p.cle);
      } catch (e) {
        if (e instanceof AiError) throw e;
        erreur = erreurTransport(s);
      }
      const reessayable = erreur.code === "rate_limited" || erreur.code === "server" || erreur.code === "network";
      if (!reessayable || essai >= DELAIS_REPRISE_MS.length) throw erreur;
      const conseille = erreur.retryAfterSeconds !== undefined ? Math.min(erreur.retryAfterSeconds * 1000, ATTENTE_CONSEILLEE_MAX_MS) : undefined;
      await dormir(conseille ?? DELAIS_REPRISE_MS[essai]!);
    }
  }

  async function enregistrer(entree: AiSpendEntry): Promise<void> {
    try {
      await compteur().record(entree);
    } catch {
      console.error("[IA] La dépense de cet appel n'a pas pu être enregistrée dans le compteur.");
    }
  }

  /** Clé présente, modèle connu, requête construite, puis plafond mensuel : aucune requête n'est envoyée en cas d'échec. */
  async function preparer(requete: RequeteModele): Promise<Prepare> {
    const cle = lireCle();
    if (!cle) throw new AiError("not_configured", MESSAGE_ANTHROPIC_NON_CONFIGURE);
    const modele = resoudreModeleAnthropic(requete.modele);
    const { body, maxJetons, caracteresEntree, empreinteOutils, blocsPenseeRenvoyes } = construireRequeteAnthropic(requete, modele.id, effortDepuisEnv(lireEnv()));
    const estime = estimerCoutMaxAnthropicUsd(modele, { caracteres: caracteresEntree, maxJetonsSortie: maxJetons });
    const mois = moisUtc(maintenant());
    const [depense, plafond] = await Promise.all([compteur().monthTotal(mois), compteur().getCap()]);
    if (depense + estime > plafond) {
      throw new AiError(
        "cap_reached",
        `Le plafond mensuel d'IA ne permet pas cet appel : ${depense.toFixed(2)} $ dépensés en ${mois} sur un plafond de ${plafond.toFixed(2)} $ (coût maximal estimé de l'appel : ${estime.toFixed(2)} $). Relevez le plafond dans Paramètres › IA ou attendez le mois suivant.`,
      );
    }
    return { cle, modele, body, caracteresEntree, maxJetons, empreinteOutils, blocsPenseeRenvoyes };
  }

  /** Corps de la même requête sans aucun bloc de pensée renvoyé (nouvel essai après un refus de signature). */
  function sansPensee(requete: RequeteModele, p: Prepare): Pick<Prepare, "body" | "caracteresEntree" | "blocsPenseeRenvoyes" | "empreinteOutils"> {
    const r = construireRequeteAnthropic(requete, p.modele.id, effortDepuisEnv(lireEnv()), { sansPensee: true });
    return { body: r.body, caracteresEntree: r.caracteresEntree, blocsPenseeRenvoyes: r.blocsPenseeRenvoyes, empreinteOutils: r.empreinteOutils };
  }

  return {
    etat() {
      return { configure: lireCle().length > 0, modele: chatModel(lireEnv()) };
    },

    flux(requete: RequeteModele): FluxModele {
      let demarre = false;
      let regler!: { resolve: (r: ResultatModele) => void; reject: (e: unknown) => void };
      const promesse = new Promise<ResultatModele>((resolve, reject) => {
        regler = { resolve, reject };
      });
      promesse.catch(() => undefined); // l'erreur est aussi levée à l'itération

      async function* produire(): AsyncGenerator<string> {
        let texte = "";
        let termine = false;
        let envoye = false;
        let enregistre = false;
        let s: Signaux | undefined;
        let p: Prepare | undefined;
        let idMessage: string | null = null;
        let modeleRendu = "";
        let arret: string | null = null;
        let debutVu = false;
        let sortieExacte = false;
        let caracteresPensee = 0;
        let penseeVue = false;
        let visibles = 0;
        let texteCompte = false;
        const jetons: JetonsAnthropic = { input: 0, cacheLu: 0, cacheEcrit: 0, output: 0 };
        const appels = new AssembleurAppelsOutils();
        const details: BlocPensee[] = [];
        const blocs = new Map<number, EtatBloc>();

        const lireUsage = (usage: unknown, depuisDebut: boolean): void => {
          if (!estObjet(usage)) return;
          const entree = nombre(usage.input_tokens);
          if (entree !== undefined) jetons.input = entree;
          const lu = nombre(usage.cache_read_input_tokens);
          if (lu !== undefined) jetons.cacheLu = lu;
          const ecrit = nombre(usage.cache_creation_input_tokens);
          if (ecrit !== undefined) jetons.cacheEcrit = ecrit;
          const sortie = nombre(usage.output_tokens);
          if (sortie !== undefined) {
            jetons.output = sortie;
            // `message_start` ne donne que les premiers jetons de sortie : seul `message_delta` porte le total cumulé.
            if (!depuisDebut) sortieExacte = true;
          }
          if (depuisDebut) debutVu = true;
        };

        /** Jetons de l'appel : rapportés par l'API, à défaut estimés par excès (entrée d'après la taille envoyée, sortie d'après le reçu). */
        const bilan = (): { jetons: JetonsAnthropic; coutUsd: number } => {
          if (!p) throw new Error("appel non préparé");
          const j: JetonsAnthropic = { ...jetons };
          if (!debutVu) j.input = estimateInputTokens(p.caracteresEntree);
          if (!sortieExacte) {
            const visible = Math.ceil((texte.length + appels.caracteres + caracteresPensee) / CARACTERES_PAR_JETON);
            // Pensée reçue mais invisible : marge par excès, bornée par le plafond de sortie de la requête.
            const avecMarge = penseeVue ? Math.min(p.maxJetons, visible + MARGE_PENSEE_JETONS) : visible;
            j.output = Math.max(j.output, avecMarge);
          }
          return { jetons: j, coutUsd: coutAnthropicUsd(p.modele, j) };
        };

        const entreeCompteur = (b: { jetons: JetonsAnthropic; coutUsd: number }): AiSpendEntry => ({
          month: moisUtc(maintenant()),
          usage: "chat",
          model: p!.modele.id,
          inputTokens: jetonsInvite(b.jetons),
          outputTokens: b.jetons.output,
          cachedTokens: b.jetons.cacheLu,
          costUsd: b.coutUsd,
          costSource: "computed",
          generationId: idMessage,
          documentId: null,
          siteId: requete.siteId ?? null,
        });

        const echecFacture = async (err: unknown): Promise<unknown> => {
          if (!envoye || !p || enregistre) return err;
          enregistre = true;
          const b = bilan();
          await enregistrer(entreeCompteur(b));
          if (err instanceof AiError) {
            return new AiError(err.code, err.message, {
              status: err.status,
              retryAfterSeconds: err.retryAfterSeconds,
              costUsd: b.coutUsd,
              inputTokens: jetonsInvite(b.jetons),
              outputTokens: b.jetons.output,
            });
          }
          return err;
        };

        try {
          const initial = await preparer(requete);
          p = initial;
          modeleRendu = initial.modele.id;
          s = signaux(requete.signal);
          let res: Response;
          try {
            res = await envoyer(initial, s);
          } catch (e) {
            // Filet : Anthropic refuse un bloc de pensée renvoyé (signature liée à une autre conversation). Rien n'a été facturé (400 avant
            // tout flux) : UN SEUL nouvel essai sans aucun bloc de pensée ; la dépense n'est enregistrée qu'une fois, à la fin.
            if (!(estErreurPensee(e) && initial.blocsPenseeRenvoyes > 0)) throw e;
            p = { ...initial, ...sansPensee(requete, initial) };
            res = await envoyer(p, s);
          }
          envoye = true;
          if (!res.body) throw new AiError("network", "Le fournisseur d'IA n'a envoyé aucune réponse.");
          try {
            for await (const donnee of parseSse(res.body)) {
              let evt: unknown;
              try {
                evt = JSON.parse(donnee);
              } catch {
                continue;
              }
              if (!estObjet(evt)) continue;
              switch (evt.type) {
                case "message_start": {
                  const message = estObjet(evt.message) ? evt.message : {};
                  if (typeof message.id === "string") idMessage = message.id;
                  if (typeof message.model === "string" && message.model) modeleRendu = message.model;
                  lireUsage(message.usage, true);
                  break;
                }
                case "content_block_start": {
                  const index = typeof evt.index === "number" ? evt.index : -1;
                  const bloc = estObjet(evt.content_block) ? evt.content_block : {};
                  const type = typeof bloc.type === "string" ? bloc.type : "";
                  const etat: EtatBloc = { type, apres: visibles, tailleArguments: 0 };
                  if (type === "text") {
                    if (!texteCompte) {
                      texteCompte = true;
                      visibles += 1;
                    }
                    if (typeof bloc.text === "string" && bloc.text) {
                      texte += bloc.text;
                      yield bloc.text;
                    }
                  } else if (type === "tool_use") {
                    visibles += 1;
                    appels.ajouter({ index, id: typeof bloc.id === "string" ? bloc.id : "", function: { name: typeof bloc.name === "string" ? bloc.name : "", arguments: "" } });
                  } else if (type === "thinking") {
                    penseeVue = true;
                    etat.pensee = { type: "thinking", thinking: typeof bloc.thinking === "string" ? bloc.thinking : "", signature: typeof bloc.signature === "string" ? bloc.signature : "" };
                  } else if (type === "redacted_thinking") {
                    penseeVue = true;
                    etat.pensee = { type: "redacted_thinking", data: typeof bloc.data === "string" ? bloc.data : "" };
                  }
                  blocs.set(index, etat);
                  break;
                }
                case "content_block_delta": {
                  const index = typeof evt.index === "number" ? evt.index : -1;
                  const etat = blocs.get(index);
                  const delta = estObjet(evt.delta) ? evt.delta : {};
                  if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
                    texte += delta.text;
                    yield delta.text;
                  } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && etat?.type === "tool_use") {
                    etat.tailleArguments += delta.partial_json.length;
                    appels.ajouter({ index, function: { arguments: delta.partial_json } });
                  } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string" && etat?.pensee) {
                    etat.pensee.thinking = `${typeof etat.pensee.thinking === "string" ? etat.pensee.thinking : ""}${delta.thinking}`;
                    caracteresPensee += delta.thinking.length;
                  } else if (delta.type === "signature_delta" && typeof delta.signature === "string" && etat?.pensee) {
                    etat.pensee.signature = `${typeof etat.pensee.signature === "string" ? etat.pensee.signature : ""}${delta.signature}`;
                  }
                  break;
                }
                case "content_block_stop": {
                  const index = typeof evt.index === "number" ? evt.index : -1;
                  const etat = blocs.get(index);
                  if (!etat) break;
                  if (etat.pensee) details.push({ type: TYPE_BLOC_ANTHROPIC, apres: etat.apres, empreinte: p.empreinteOutils, bloc: etat.pensee });
                  // Un outil sans paramètre n'envoie aucun fragment JSON : ses arguments sont alors `{}`.
                  if (etat.type === "tool_use" && etat.tailleArguments === 0) appels.ajouter({ index, function: { arguments: "{}" } });
                  break;
                }
                case "message_delta": {
                  const delta = estObjet(evt.delta) ? evt.delta : {};
                  if (typeof delta.stop_reason === "string") arret = delta.stop_reason;
                  lireUsage(evt.usage, false);
                  break;
                }
                case "error": {
                  const err = estObjet(evt.error) ? evt.error : {};
                  throw erreurAnthropic({
                    type: typeof err.type === "string" ? err.type : null,
                    message: typeof err.message === "string" ? err.message : null,
                    key: p.cle,
                  });
                }
                default:
                  break; // ping, message_stop, événements inconnus
              }
            }
          } catch (e) {
            if (e instanceof AiError) throw e;
            throw erreurTransport(s);
          }
          if (s.signal.aborted) throw erreurTransport(s);
          if (arret === null) throw new AiError("network", "Le flux de réponse d'Anthropic s'est interrompu avant sa fin : réessayez.");
          if (arret === "refusal") {
            throw new AiError("refused", "Le modèle a refusé de répondre à cette demande (filtre de sécurité d'Anthropic) : reformulez-la ou modifiez le texte fourni.");
          }
          const b = bilan();
          enregistre = true;
          await enregistrer(entreeCompteur(b));
          termine = true;
          regler.resolve({
            texte,
            appelsOutils: appels.resultat(),
            finishReason: finishReasonDepuis(arret),
            tronque: finishReasonDepuis(arret) === "length",
            usage: { inputTokens: jetonsInvite(b.jetons), outputTokens: b.jetons.output, cachedTokens: b.jetons.cacheLu, costUsd: b.coutUsd },
            model: modeleRendu,
            raisonnementDetails: details.length > 0 ? [...details] : null,
          });
        } catch (err) {
          // Échec APRÈS l'envoi (arrêt, coupure, événement d'erreur, refus) : l'appel est facturé ; sa dépense est enregistrée ici, une
          // seule fois, et l'erreur remise au moteur porte exactement le même coût que le compteur. Avant l'envoi : rien n'est facturé.
          const echec = await echecFacture(err);
          regler.reject(echec);
          throw echec;
        } finally {
          if (!termine) {
            s?.controleur.abort();
            if (envoye && p && !enregistre) {
              enregistre = true;
              await enregistrer(entreeCompteur(bilan()));
            }
            // Arrêt anticipé du consommateur : personne n'a encore réglé le bilan.
            regler.reject(new AiError("aborted", "La requête à l'IA a été annulée."));
          }
        }
      }

      const iterateur = produire();
      return {
        [Symbol.asyncIterator]() {
          demarre = true;
          return iterateur;
        },
        async result(): Promise<ResultatModele> {
          if (!demarre) {
            demarre = true;
            try {
              for await (const fragment of iterateur) void fragment;
            } catch {
              // l'erreur est portée par la promesse
            }
          }
          return promesse;
        },
      };
    },
  };
}
