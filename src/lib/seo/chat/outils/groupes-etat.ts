/**
 * ÉTAT DES GROUPES D'OUTILS CHARGÉS DANS UNE CONVERSATION (lot 7). Fonction DÉTERMINISTE de la base, sans colonne dédiée :
 *
 * - groupes nommés dans les appels `charger_outils` au statut `REUSSI` de la conversation (entrées STOCKÉES `inputsJson` relues ;
 *   seuls les noms valides et chargeables sont retenus). Un appel `charger_outils` refusé (`ECHOUE`) ne charge rien ;
 * - plus le groupe de tout outil déjà appelé dans la conversation (le modèle l'avait donc dans sa liste), SAUF les lignes de code
 *   `OUTIL_NON_CHARGE` ou `OUTIL_INCONNU` (un appel refusé ne charge jamais un groupe) et SAUF les lignes encore `A_CONFIRMER`
 *   (jamais confirmées ni lancées : une ligne bloquée sous un nom d'outil réel ne doit rien charger). Sans effet sur le cas
 *   normal : un outil d'un groupe chargeable n'a pu être appelé que si ce groupe l'était déjà par un `charger_outils` réussi ;
 * - plus le noyau, toujours.
 *
 * Rien d'autre ne charge un groupe : ni un texte lu dans un résultat d'outil, ni un message, ni une ligne écrite par le modèle hors
 * d'un appel réel. Charger un groupe n'accorde AUCUN droit (voir `groupes.ts`) : cet état ne sert qu'à choisir les définitions
 * envoyées au modèle et à refuser l'appel d'un outil que le modèle n'avait pas vu.
 *
 * Requêtes bornées : `select` minimal et `distinct` (au plus une ligne par jeu d'entrées distinct, une ligne par nom d'outil).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { estGroupeOutil, estGroupeToujoursCharge, GROUPE_NOYAU, NOM_CHARGER_OUTILS, type GroupeOutil } from "./groupes";

/** Codes d'erreur des lignes qui ne chargent jamais un groupe (appel refusé avant toute analyse). */
export const CODES_SANS_CHARGEMENT = ["OUTIL_NON_CHARGE", "OUTIL_INCONNU"] as const;

/** Bornes de lecture (échec fermé : au-delà, un groupe peut sembler non chargé et le modèle le recharge). */
const ENTREES_CHARGEMENT_MAX = 500;
const NOMS_OUTILS_MAX = 500;

/** Groupes chargeables nommés dans des entrées stockées de `charger_outils` (`{"groupes":[...]}`) ; liste vide si illisible. */
export function groupesDemandesDans(inputsJson: string | null | undefined): GroupeOutil[] {
  if (typeof inputsJson !== "string" || inputsJson === "") return [];
  let valeur: unknown;
  try {
    valeur = JSON.parse(inputsJson) as unknown;
  } catch {
    return [];
  }
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) return [];
  const groupes = (valeur as { groupes?: unknown }).groupes;
  if (!Array.isArray(groupes)) return [];
  const retenus: GroupeOutil[] = [];
  for (const nom of groupes) if (estGroupeOutil(nom) && !estGroupeToujoursCharge(nom) && !retenus.includes(nom)) retenus.push(nom);
  return retenus;
}

/**
 * Ensemble des groupes chargés dans cette conversation (noyau compris), recalculé depuis la base. `groupeDe` : groupe d'un outil
 * du registre (complet), ou `undefined` pour un nom inconnu. Deux requêtes, jamais une par ligne.
 */
export async function groupesChargesDeConversation(
  prisma: PrismaClient,
  conversationId: string,
  groupeDe: (nom: string) => string | undefined,
): Promise<ReadonlySet<GroupeOutil>> {
  const charges = new Set<GroupeOutil>([GROUPE_NOYAU]);
  const [chargements, appeles] = await Promise.all([
    prisma.seoChatToolCall.findMany({
      where: { conversationId, toolName: NOM_CHARGER_OUTILS, status: "REUSSI" },
      select: { inputsJson: true },
      distinct: ["inputsJson"],
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], // les appels les plus RÉCENTS d'abord : la borne ne coupe que les plus anciens
      take: ENTREES_CHARGEMENT_MAX,
    }),
    prisma.seoChatToolCall.findMany({
      // `errorCode` nul : un `notIn` seul exclurait aussi les lignes sans code (NULL en SQL).
      // Une ligne `A_CONFIRMER` (jamais confirmée ni lancée) ne charge rien : seul un appel réellement accepté puis traité compte.
      where: { conversationId, status: { not: "A_CONFIRMER" }, OR: [{ errorCode: null }, { errorCode: { notIn: [...CODES_SANS_CHARGEMENT] } }] },
      select: { toolName: true },
      distinct: ["toolName"],
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: NOMS_OUTILS_MAX,
    }),
  ]);
  for (const ligne of chargements) for (const nom of groupesDemandesDans(ligne.inputsJson)) charges.add(nom);
  for (const ligne of appeles) {
    const groupe = groupeDe(ligne.toolName);
    if (estGroupeOutil(groupe)) charges.add(groupe);
  }
  return charges;
}
