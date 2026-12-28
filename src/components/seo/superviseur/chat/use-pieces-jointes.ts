"use client";

/**
 * Fichiers en cours de jonction au prochain message : dépôt, relecture de l'état d'extraction, retrait avant envoi.
 * Les pièces appartiennent à la conversation affichée : un changement de conversation vide la liste (les fichiers déjà
 * déposés restent « en attente » côté serveur et sont purgés par l'entretien du worker s'ils ne sont jamais envoyés).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { deposerPiecesJointes, fetchPieceJointe, fetchPiecesJointes, retirerPieceJointe } from "./pieces-jointes-api";
import {
  controlerFichiers,
  extractionEnCours,
  LIBELLES_PIECES,
  LIMITES_PAR_DEFAUT,
  type LimitesPiecesJointes,
  type PieceJointeApi,
} from "./pieces-jointes-logic";
import { messageLisible } from "../messages-lisibles";

export interface PieceEnPreparation {
  /** Clé locale stable (le serveur n'a pas encore donné d'identifiant pendant l'envoi). */
  cle: string;
  nom: string;
  taille: number;
  /** `null` pendant le dépôt. */
  piece: PieceJointeApi | null;
}

const INTERVALLE_RELECTURE_MS = 1500;
let compteur = 0;

export function usePiecesJointes(conversationId: string | null) {
  // Les pièces portent l'identifiant de leur conversation : une autre conversation affichée les masque (liste vide) sans effet.
  const [etat, setEtat] = useState<{ pour: string | null; liste: PieceEnPreparation[] }>({ pour: null, liste: [] });
  const pieces = etat.pour === conversationId ? etat.liste : [];
  const setPieces = (fn: (l: PieceEnPreparation[]) => PieceEnPreparation[], pour: string | null = conversationId) =>
    setEtat((e) => ({ pour, liste: fn(e.pour === pour ? e.liste : []) }));
  const [limites, setLimites] = useState<LimitesPiecesJointes>(LIMITES_PAR_DEFAUT);
  const idCourant = useRef<string | null>(conversationId);

  // Changement de conversation : liste vide ; les limites sont relues une fois pour la conversation.
  useEffect(() => {
    idCourant.current = conversationId;
    if (!conversationId) return;
    let actif = true;
    fetchPiecesJointes(conversationId)
      .then((r) => {
        if (actif) setLimites(r.limites);
      })
      .catch(() => undefined);
    return () => {
      actif = false;
    };
  }, [conversationId]);

  // Relecture de l'état d'extraction tant qu'une pièce n'est pas prête.
  const aRelire = pieces.some((p) => p.piece && extractionEnCours(p.piece));
  useEffect(() => {
    if (!aRelire || !conversationId) return;
    const minuteur = window.setInterval(() => {
      for (const p of pieces) {
        if (!p.piece || !extractionEnCours(p.piece)) continue;
        const id = p.piece.id;
        fetchPieceJointe(conversationId, id)
          .then((maj) => setPieces((l) => l.map((x) => (x.piece?.id === id ? { ...x, piece: maj } : x)), conversationId))
          .catch(() => undefined);
      }
    }, INTERVALLE_RELECTURE_MS);
    return () => window.clearInterval(minuteur);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pieces` est relu à chaque tour du minuteur via la fermeture ci-dessous
  }, [aRelire, conversationId, etat]);

  const ajouter = async (fichiers: readonly File[]) => {
    const id = conversationId;
    if (!id || fichiers.length === 0) return;
    const { acceptes, messages } = controlerFichiers(fichiers, pieces.length, limites);
    for (const m of messages) toast.error(m);
    if (acceptes.length === 0) return;
    const provisoires = acceptes.map((f) => ({ cle: `pj-${++compteur}`, nom: f.name, taille: f.size, piece: null as PieceJointeApi | null }));
    setPieces((l) => [...l, ...provisoires], id);
    const cles = new Set(provisoires.map((p) => p.cle));
    try {
      const reponse = await deposerPiecesJointes(id, acceptes);
      for (const r of reponse.refus) toast.error(messageLisible(r.message));
      setPieces((l) => {
        const sans = l.filter((p) => !cles.has(p.cle));
        return [...sans, ...reponse.piecesJointes.map((piece) => ({ cle: piece.id, nom: piece.nom, taille: piece.taille, piece }))];
      }, id);
    } catch (erreur) {
      toast.error(erreur instanceof Error && erreur.message ? messageLisible(erreur.message) : LIBELLES_PIECES.echecEnvoi);
      setPieces((l) => l.filter((p) => !cles.has(p.cle)), id);
    }
  };

  const retirer = (cle: string) => {
    const cible = pieces.find((p) => p.cle === cle);
    if (!cible) return;
    setPieces((l) => l.filter((p) => p.cle !== cle));
    if (cible.piece && conversationId) void retirerPieceJointe(conversationId, cible.piece.id).catch(() => undefined);
  };

  /** Identifiants à envoyer avec le message ; vide si un dépôt est encore en cours (l'envoi est alors retenu). */
  const ids = pieces.flatMap((p) => (p.piece ? [p.piece.id] : []));
  const depotEnCours = pieces.some((p) => p.piece === null);

  return {
    pieces,
    ids,
    depotEnCours,
    limites,
    ajouter,
    retirer,
    /** Après l'envoi du message : les pièces sont désormais rattachées au message (rien à supprimer). */
    vider: () => setPieces(() => []),
    /** Pièces de l'envoi en cours, pour les afficher dans le message utilisateur. */
    instantane: () => pieces.flatMap((p) => (p.piece ? [p.piece] : [])),
  };
}

export type PiecesJointes = ReturnType<typeof usePiecesJointes>;
