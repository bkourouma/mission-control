/**
 * Protocole des événements du flux de la discussion avec le superviseur SEO (serveur vers navigateur).
 *
 * Transport : celui des routes de rédaction (`sseResponse`, `src/lib/seo/writing/sse-response.ts`). Chaque événement est une
 * ligne `data: {JSON}` suivie d'une ligne vide ; le champ `type` désigne l'événement. Des lignes de commentaire `: ping` sont
 * envoyées régulièrement pour garder la connexion ouverte : elles sont ignorées par le lecteur.
 *
 * Erreurs AVANT l'ouverture du flux : validation du corps, conversation introuvable, plafond atteint (402), IA non configurée
 * (503)… sont renvoyées comme réponses JSON ordinaires (`{ error }` avec le code HTTP), sans flux. Dès que le flux est ouvert,
 * toute défaillance devient un événement `error`.
 *
 * Ordre des événements d'une réponse :
 *
 *   start                     (émis par le transport, sans charge)
 *   message_start             (émis par le moteur : id du message assistant créé)
 *   [ delta* | tool_start, tool_end ]*    (texte et appels d'outils, dans l'ordre où ils surviennent)
 *   [ confirmation* ]         (une par écriture qui attend l'accord de l'utilisateur ; l'outil a eu son tool_start,
 *                              mais pas de tool_end : il se termine par les routes de confirmation)
 *   done                      (fin normale ou interrompue ; `awaitingConfirmation` vrai si des appels attendent un accord)
 *
 * Un flux se termine par `done` OU par `error`, jamais les deux. `error` reste décodable comme tout autre événement
 * (même forme que `errorEvent` du transport : `{ error, status }`, `code` facultatif) ; l'ÉCRAN DOIT LE TRAITER COMME UNE FIN
 * DE FLUX : plus aucun événement n'est attendu, le texte déjà reçu est conservé. Un flux fermé sans `done` ni `error` est une
 * coupure de connexion.
 *
 * Compatibilité ascendante : les schémas ne sont PAS stricts (les champs inconnus sont ignorés) et un événement de type inconnu
 * est ignoré par `decoderEvenement` (résultat nul, jamais d'exception) : un client plus ancien ignore un événement plus récent.
 *
 * Module pur : aucune lecture d'environnement, aucune entrée-sortie. Partagé par le moteur (émetteur) et l'écran (lecteur).
 */
import { z } from "zod";
import { normalizeNewlines, parseSseBlock, splitSseBlocks } from "@/components/seo/writing/stream-parse";

// ── Schémas ───────────────────────────────────────────────────

/** Ouverture du flux (émis par le transport, sans charge). */
export const startEventSchema = z.object({ type: z.literal("start") });

/** Début de la réponse : id du message assistant créé, de la conversation et du message de l'utilisateur (nul s'il n'y en a pas). */
export const messageStartEventSchema = z.object({
  type: z.literal("message_start"),
  messageId: z.string().min(1),
  conversationId: z.string().min(1),
  userMessageId: z.string().min(1).nullable(),
});

/** Fragment de texte à ajouter à la réponse (jamais vide). */
export const deltaEventSchema = z.object({ type: z.literal("delta"), text: z.string().min(1) });

/**
 * Début d'un appel d'outil. `id` est l'identifiant de la ligne `SeoChatToolCall` (celui des routes de confirmation) ; `callId`
 * celui donné par le modèle ; `label` un libellé lisible en français (« Lecture des positions »).
 */
export const toolStartEventSchema = z.object({
  type: z.literal("tool_start"),
  id: z.string().min(1),
  callId: z.string().min(1),
  name: z.string().min(1),
  label: z.string(),
  kind: z.enum(["LECTURE", "ECRITURE"]),
});

/** Fin d'un appel d'outil, avec un résumé lisible court. */
export const toolEndEventSchema = z.object({
  type: z.literal("tool_end"),
  id: z.string().min(1),
  ok: z.boolean(),
  summary: z.string(),
  errorCode: z.string().nullable(),
});

/** Demande de confirmation d'une écriture ; le flux de la réponse se termine ensuite par `done`. */
export const confirmationEventSchema = z.object({
  type: z.literal("confirmation"),
  id: z.string().min(1),
  name: z.string().min(1),
  label: z.string(),
  summary: z.string(),
  estimatedCostUsd: z.number().nullable(),
  siteId: z.string().nullable(),
});

/** Fin de la réponse. `title` est non nul si le titre de la conversation a été mis à jour. */
export const doneEventSchema = z.object({
  type: z.literal("done"),
  messageId: z.string().min(1),
  status: z.enum(["TERMINE", "INTERROMPU"]),
  costUsd: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  title: z.string().nullable(),
  awaitingConfirmation: z.boolean(),
});

/** Échec en cours de flux : même forme que `errorEvent` du transport (`code` facultatif). Vaut fin de flux. */
export const errorEventSchema = z.object({
  type: z.literal("error"),
  error: z.string(),
  status: z.number(),
  code: z.string().optional(),
});

export const chatEventSchema = z.discriminatedUnion("type", [
  startEventSchema,
  messageStartEventSchema,
  deltaEventSchema,
  toolStartEventSchema,
  toolEndEventSchema,
  confirmationEventSchema,
  doneEventSchema,
  errorEventSchema,
]);

// ── Types ─────────────────────────────────────────────────────

export type StartEvent = z.infer<typeof startEventSchema>;
export type MessageStartEvent = z.infer<typeof messageStartEventSchema>;
export type DeltaEvent = z.infer<typeof deltaEventSchema>;
export type ToolStartEvent = z.infer<typeof toolStartEventSchema>;
export type ToolEndEvent = z.infer<typeof toolEndEventSchema>;
export type ConfirmationEvent = z.infer<typeof confirmationEventSchema>;
export type DoneEvent = z.infer<typeof doneEventSchema>;
export type ErrorEvent = z.infer<typeof errorEventSchema>;
export type ChatEvent = z.infer<typeof chatEventSchema>;

/** Valeurs exactes du champ `type`. */
export const CHAT_EVENT_TYPES = ["start", "message_start", "delta", "tool_start", "tool_end", "confirmation", "done", "error"] as const;
export type ChatEventType = (typeof CHAT_EVENT_TYPES)[number];

// ── Encodage ──────────────────────────────────────────────────

/** Encode un événement en bloc SSE (`data: {JSON}` + ligne vide). Valide avant d'encoder ; lève une erreur claire si invalide. */
export function encoderEvenement(event: ChatEvent): string {
  const result = chatEventSchema.safeParse(event);
  if (!result.success) {
    const type = typeof (event as { type?: unknown } | null)?.type === "string" ? (event as { type: string }).type : "inconnu";
    throw new Error(`Événement de discussion invalide (type « ${type} ») : ${result.error.issues.map((i) => `${i.path.join(".") || "(racine)"} ${i.message}`).join(" ; ")}`);
  }
  return `data: ${JSON.stringify(result.data)}\n\n`;
}

/**
 * Valide puis envoie un événement par `ctx.emit` (compatible avec `SseContext` de `sse-response`). Lève une erreur claire si
 * l'événement est invalide : c'est une faute de programmation côté serveur, pas une entrée utilisateur.
 */
export function emettreEvenement(ctx: { emit(event: { type: string } & Record<string, unknown>): void }, event: ChatEvent): void {
  const result = chatEventSchema.safeParse(event);
  if (!result.success) {
    throw new Error(`Événement de discussion invalide (type « ${String((event as { type?: unknown } | null)?.type)} ») : ${result.error.issues.map((i) => `${i.path.join(".") || "(racine)"} ${i.message}`).join(" ; ")}`);
  }
  ctx.emit(result.data);
}

// ── Décodage ──────────────────────────────────────────────────

/** Décode la charge JSON d'un événement. JSON invalide, type inconnu ou charge invalide : null, jamais d'exception. */
export function decoderEvenement(data: string): ChatEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data.trim());
  } catch {
    return null;
  }
  const result = chatEventSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** Décode un bloc SSE complet (les commentaires `:` sont ignorés). Nul si le bloc ne porte pas d'événement connu et valide. */
export function decoderBloc(block: string): ChatEvent | null {
  const { data } = parseSseBlock(block);
  return data === null ? null : decoderEvenement(data);
}

/**
 * Lecteur incrémental : reçoit des morceaux de texte quelconques et rend les événements désormais complets (les blocs ignorés
 * ou invalides sont écartés). Un `\r` en fin de morceau est gardé en attente (un `\r\n` peut être coupé en deux).
 */
export class ChatEventParser {
  private buffer = "";

  push(chunk: string): ChatEvent[] {
    this.buffer += chunk;
    let pending = "";
    if (this.buffer.endsWith("\r")) {
      pending = "\r";
      this.buffer = this.buffer.slice(0, -1);
    }
    const { blocks, rest } = splitSseBlocks(normalizeNewlines(this.buffer));
    this.buffer = rest + pending;
    return blocks.map(decoderBloc).filter((e): e is ChatEvent => e !== null);
  }

  /** Fin du flux : l'éventuel dernier bloc non terminé par une ligne vide est décodé. */
  flush(): ChatEvent[] {
    const last = normalizeNewlines(this.buffer);
    this.buffer = "";
    if (last.trim() === "") return [];
    const event = decoderBloc(last);
    return event ? [event] : [];
  }
}
