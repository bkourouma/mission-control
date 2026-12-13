/**
 * Logique pure de la liste des conversations : tri, portée, validation du titre, corps de création, adresse.
 * Aucun React ni accès au navigateur : testé dans `conversations-logic.test.ts`.
 */
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { CentreSiteRef } from "../centre/centre-sites";
import type { ChatConversationDto } from "./chat-types";
import { libelleSite } from "./chat-formats";
import { NBSP } from "./chat-libelles";

/** Textes propres à la liste des conversations qui ne figurent pas dans `LIBELLES`. */
export const LIBELLES_CONVERSATIONS = {
  titreVide: "Saisissez un titre.",
  titreTropLong: `Le titre est trop long (${CHAT_LIMITS.titleMaxChars} caractères au maximum).`,
  siteRequis: "Choisissez un site.",
  sitesIndisponibles: "Aucun site disponible pour le moment.",
  sitesChargement: "Chargement des sites…",
  envoiEnCours: "Envoi en cours…",
  actionEchouee: "L'action a échoué. Réessayez dans un instant.",
  chargementListe: "Chargement des conversations…",
  listeAriaArchivees: "Liste des conversations archivées",
  portee: `Portée${NBSP}: `,
  pastilleAttente: "Confirmation en attente",
} as const;

export type PorteeCreation = "tous" | "site";

/** Instant de référence d'une conversation pour le tri et la date affichée. */
export function dateReference(c: Pick<ChatConversationDto, "lastMessageAt" | "createdAt">): string {
  return c.lastMessageAt ?? c.createdAt;
}

function horodatage(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** Conversations triées de la plus récente à la plus ancienne (`lastMessageAt ?? createdAt`). Ne modifie pas l'entrée. */
export function trierConversations(conversations: readonly ChatConversationDto[]): ChatConversationDto[] {
  return [...conversations].sort((a, b) => horodatage(dateReference(b)) - horodatage(dateReference(a)));
}

/** Conversations à afficher : archivées ou non, triées. */
export function conversationsVisibles(conversations: readonly ChatConversationDto[], archivees: boolean): ChatConversationDto[] {
  return trierConversations(conversations.filter((c) => (c.archivedAt !== null) === archivees));
}

/** « Tous les sites » ou nom du site (identifiant s'il n'est plus dans la liste). */
export function libellePortee(conversation: Pick<ChatConversationDto, "siteId">, sites: readonly CentreSiteRef[] | undefined): string {
  return libelleSite(conversation.siteId, sites);
}

export type ValidationTitre = { ok: true; titre: string } | { ok: false; message: string };

/** Titre nettoyé (espaces multiples réduits, bords retirés) ; refusé s'il est vide ou trop long. */
export function validerTitre(saisie: string): ValidationTitre {
  const titre = saisie.replace(/\s+/g, " ").trim();
  if (titre === "") return { ok: false, message: LIBELLES_CONVERSATIONS.titreVide };
  if ([...titre].length > CHAT_LIMITS.titleMaxChars) return { ok: false, message: LIBELLES_CONVERSATIONS.titreTropLong };
  return { ok: true, titre };
}

/** Sites proposés à la création : non archivés, triés par nom (ordre français). */
export function sitesSelectionnables(sites: readonly CentreSiteRef[] | undefined): CentreSiteRef[] {
  return (sites ?? []).filter((s) => !s.archived).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/** La portée « site » exige un site choisi ; « tous » est toujours valide. */
export function creationValide(portee: PorteeCreation, siteId: string): boolean {
  return portee === "tous" || siteId.trim() !== "";
}

/** Corps de création : `siteId` nul pour « tous les sites ». */
export function corpsCreation(portee: PorteeCreation, siteId: string): { siteId: string | null } {
  return { siteId: portee === "site" && siteId.trim() !== "" ? siteId.trim() : null };
}

export function estSelectionnee(conversationId: string, selectionId: string | null): boolean {
  return selectionId !== null && conversationId === selectionId;
}

/** Adresse de la discussion `id` : conserve les autres paramètres, remplace `c`, impose `vue=discussion`. */
export function hrefConversation(id: string, paramsActuels?: string | URLSearchParams | null): string {
  const params = new URLSearchParams(paramsActuels ?? "");
  params.delete("c");
  params.set("vue", "discussion");
  params.set("c", id);
  return `?${params.toString()}`;
}

/** Message d'une erreur d'action (rejet de `onSubmit`) : son message s'il est lisible, sinon un texte générique. */
export function messageErreurAction(err: unknown): string {
  if (err instanceof Error && err.message.trim() !== "") return err.message;
  return LIBELLES_CONVERSATIONS.actionEchouee;
}
