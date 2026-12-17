/**
 * Couche HTTP du chat avec le superviseur SEO : sérialisation des dates (ISO), garde des erreurs, lecture des paramètres et des
 * corps (schémas zod). Utilisée par les routes de `src/app/api/seo/superviseur/chat/` ; aucune lecture d'environnement à l'import.
 *
 * Toute erreur renvoyée AVANT l'ouverture d'un flux est un JSON `{ error, code }` :
 * - `ErreurMoteur` : son `status` et son `code` (400 / 402 / 404 / 409 / 410 / 503) ;
 * - `ErreurStoreChat` : 404 `INTROUVABLE` (objet absent) ou 400 `VALIDATION` ;
 * - `HttpError` et zod : 400 `VALIDATION`, 404 `INTROUVABLE`, sinon `ERREUR` ;
 * - tout le reste : 500 `ERREUR`, message générique (le détail reste dans les journaux).
 */
import { ZodError, z } from "zod";
import { HttpError } from "@/lib/http";
import { creerPortIaChat } from "@/lib/seo/ai/fournisseur-chat";
import { lireEtatBudgetChat } from "./budget";
import { detailErreur } from "./moteur-logique";
import { ErreurMoteur } from "./moteur-types";
import { sseResponse, type SseContext } from "@/lib/seo/writing/sse-response";
import { ErreurStoreChat, ecrirePlafondChatUsd } from "./store";
import { CHAT_LIMITS, type ChatConversation, type ChatMessage, type ChatToolCall } from "./types";

// ── Sérialisation (dates en chaînes ISO) ──────────────────────

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function conversationEnJson(c: ChatConversation) {
  return {
    ...c,
    archivedAt: iso(c.archivedAt),
    lastMessageAt: iso(c.lastMessageAt),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** Conversation de la liste : `awaitingConfirmation` = au moins un appel `A_CONFIRMER` non périmé. */
export function conversationListeEnJson(c: ChatConversation, awaitingConfirmation: boolean) {
  return { ...conversationEnJson(c), awaitingConfirmation };
}

export function messageEnJson(m: ChatMessage) {
  return { ...m, createdAt: m.createdAt.toISOString(), finishedAt: iso(m.finishedAt) };
}

export function appelEnJson(a: ChatToolCall, label: string = a.toolName) {
  return { ...a, label, createdAt: a.createdAt.toISOString(), confirmedAt: iso(a.confirmedAt), finishedAt: iso(a.finishedAt) };
}

/** `libelle(nom)` : libellé français de l'outil (repli sur le nom technique si l'outil n'existe plus). */
export function messageAvecAppelsEnJson(m: ChatMessage, appels: ChatToolCall[], libelle: (nomOutil: string) => string = (n) => n) {
  return { ...messageEnJson(m), appels: [...appels].sort((a, b) => a.rank - b.rank).map((a) => appelEnJson(a, libelle(a.toolName))) };
}

// ── Garde des erreurs ─────────────────────────────────────────

export interface CorpsErreurChat {
  error: string;
  code: string;
}

export function reponseErreur(status: number, error: string, code: string): Response {
  return Response.json({ error, code } satisfies CorpsErreurChat, { status, headers: { "Cache-Control": "no-store" } });
}

const CODES_STORE_INTROUVABLE = new Set(["CONVERSATION_INTROUVABLE", "MESSAGE_INTROUVABLE", "APPEL_INTROUVABLE", "SITE_INTROUVABLE"]);

/** Traduit n'importe quelle exception en réponse JSON `{ error, code }`. */
export function erreurEnReponse(err: unknown): Response {
  if (err instanceof ErreurMoteur) return reponseErreur(err.status, err.message, err.code);
  if (err instanceof ErreurStoreChat) {
    return CODES_STORE_INTROUVABLE.has(err.code) ? reponseErreur(404, err.message, "INTROUVABLE") : reponseErreur(400, err.message, "VALIDATION");
  }
  if (err instanceof ZodError) return reponseErreur(400, err.issues[0]?.message ?? "Données invalides.", "VALIDATION");
  if (err instanceof HttpError) {
    return reponseErreur(
      err.status,
      err.message,
      err.status === 400 ? "VALIDATION" : err.status === 404 ? "INTROUVABLE" : err.status === 413 ? "CORPS_TROP_GRAND" : "ERREUR",
    );
  }
  // Détail masqué, sur une ligne et borné (comme le moteur) : jamais l'exception brute ni sa pile.
  console.error(`[chat] ${detailErreur(err)}`);
  return reponseErreur(500, "Erreur interne du serveur.", "ERREUR");
}

/** Enveloppe d'un route handler du chat : toute exception devient un JSON `{ error, code }`. */
export function chatHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return erreurEnReponse(err);
    }
  };
}

/**
 * Flux SSE d'une route du chat. Le moteur ne lève jamais ; si une exception échappait quand même, l'événement `error` porte TOUJOURS
 * un `code` (comme les erreurs HTTP d'avant le flux) : l'écran affiche alors son message dédié.
 */
export function fluxChat(req: Request, run: (sse: SseContext) => Promise<void>): Response {
  return sseResponse({
    signal: req.signal,
    run: async (sse) => {
      try {
        await run(sse);
      } catch (err) {
        console.error("[chat] flux", err);
        sse.emit({ type: "error", error: "Erreur interne du serveur.", status: 500, code: "ERREUR_INTERNE" });
      }
    },
  });
}

/** Réponse JSON ordinaire des routes du chat (jamais mise en cache). */
export const json = (data: unknown, status = 200): Response => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

// ── Corps et paramètres ───────────────────────────────────────

const MESSAGE_TITRE = `Le titre doit être un texte de ${CHAT_LIMITS.titleMaxChars} caractères au plus.`;

export const corpsMessageSchema = z.object({
  contenu: z
    .string({ error: "Le message est obligatoire." })
    .refine((v) => v.trim() !== "", "Le message ne peut pas être vide.")
    .refine((v) => v.length <= CHAT_LIMITS.userMessageMaxChars, `Le message est trop long (${CHAT_LIMITS.userMessageMaxChars} caractères au plus).`),
  /** Identifiants des pièces jointes en attente à envoyer avec ce message (vérifiés par la route). */
  piecesJointes: z.array(z.string().min(1).max(64), { error: "« piecesJointes » est une liste d'identifiants." }).max(20).optional(),
});

export const corpsCreationConversationSchema = z.object({
  titre: z.string({ error: MESSAGE_TITRE }).nullish(),
  siteId: z.string({ error: "Le site doit être un identifiant." }).nullish(),
});

export const corpsModificationConversationSchema = z
  .object({
    titre: z
      .string({ error: MESSAGE_TITRE })
      .refine((v) => v.trim() !== "", "Le titre ne peut pas être vide.")
      .optional(),
    archivee: z.boolean({ error: "« archivee » doit être vrai ou faux." }).optional(),
  })
  .refine((v) => v.titre !== undefined || v.archivee !== undefined, "Indiquez le titre ou l'archivage à modifier.");

export const corpsPlafondSchema = z.object({
  plafondUsd: z.number({ error: "Le plafond doit être un nombre ou null." }).nullable(),
});

export const parametresListeSchema = z.object({
  archivees: z.enum(["0", "1"], { error: "« archivees » vaut 0 ou 1." }).optional(),
  siteId: z.string().optional(),
});

/** Taille maximale d'un corps de requête du chat (64 Ko). */
export const CORPS_MAX_OCTETS = 64 * 1024;

const MESSAGE_CORPS_TROP_GRAND = "Corps de requête trop volumineux (64 Ko au maximum).";

/** Lit le corps en s'arrêtant dès que `maxOctets` est dépassé : 413 sans rien analyser. */
export async function lireTexteBorne(req: Request, maxOctets: number = CORPS_MAX_OCTETS): Promise<string> {
  const declare = Number(req.headers.get("content-length"));
  if (Number.isFinite(declare) && declare > maxOctets) {
    await req.body?.cancel().catch(() => undefined);
    throw new HttpError(413, MESSAGE_CORPS_TROP_GRAND);
  }
  if (!req.body) return "";
  const lecteur = req.body.getReader();
  const morceaux: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxOctets) {
        await lecteur.cancel().catch(() => undefined);
        throw new HttpError(413, MESSAGE_CORPS_TROP_GRAND);
      }
      morceaux.push(value);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  const tout = new Uint8Array(total);
  let decalage = 0;
  for (const m of morceaux) {
    tout.set(m, decalage);
    decalage += m.byteLength;
  }
  return new TextDecoder().decode(tout);
}

/** Lit et valide le corps JSON d'une requête (64 Ko au plus). `facultatif` : un corps vide vaut `{}`. */
export async function lireCorps<S extends z.ZodType>(req: Request, schema: S, options: { facultatif?: boolean } = {}): Promise<z.infer<S>> {
  const texte = await lireTexteBorne(req);
  if (texte.trim() === "") {
    if (options.facultatif) return schema.parse({});
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  let valeur: unknown;
  try {
    valeur = JSON.parse(texte);
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  return schema.parse(valeur);
}

/** Paramètres de `GET …/conversations` : `archivees` (0|1, défaut 0) et `siteId` (absent ou vide : tous les sites). */
export function lireParametresListe(url: URL): { archivees: boolean; siteId?: string } {
  const p = parametresListeSchema.parse({
    archivees: url.searchParams.get("archivees") ?? undefined,
    siteId: url.searchParams.get("siteId") ?? undefined,
  });
  return { archivees: p.archivees === "1", ...(p.siteId && p.siteId.trim() !== "" ? { siteId: p.siteId } : {}) };
}

// ── État du chat ──────────────────────────────────────────────

export interface EtatChatJson {
  configure: boolean;
  modele: string;
  depenseMoisUsd: number;
  plafondUsd: number;
  plafondAtteint: boolean;
}

/** État de l'IA et du budget du chat (contrat de `GET` et `PUT …/chat/etat`). */
export async function lireEtatChat(): Promise<EtatChatJson> {
  const ia = creerPortIaChat().etat();
  const budget = await lireEtatBudgetChat();
  return {
    configure: ia.configure,
    modele: ia.modele,
    depenseMoisUsd: budget.depenseMoisUsd,
    plafondUsd: budget.plafondUsd,
    plafondAtteint: budget.plafondAtteint,
  };
}

/** Enregistre le plafond (null = valeur par défaut), puis renvoie l'état. Un plafond invalide lève `ErreurStoreChat` (400). */
export async function changerPlafondChat(plafondUsd: number | null): Promise<EtatChatJson> {
  await ecrirePlafondChatUsd(plafondUsd);
  return lireEtatChat();
}
