/**
 * Outils du chat pour le KANBAN des projets (cartes d'un projet). Écritures par `@/lib/projects` (le service qu'appellent
 * `POST /api/projects/[id]/cards`, `PATCH|DELETE /api/cards/[id]` et `POST /api/cards/[id]/move`), validées avec les schémas de
 * `@/lib/schemas`. Le service est chargé À LA DEMANDE (il importe `@/lib/db`) : l'import de ce module n'ouvre aucune base.
 *
 * Périmètre : une carte n'a pas de site elle-même, mais son PROJET peut être relié à des dépôts d'un site. Dans une conversation
 * rattachée à un site, les écritures (créer, modifier, supprimer) refusent (`NON_AUTORISE`) un projet sans dépôt relié à ce site ou
 * relié à un autre site (`controlerProjetDuSite`). En conversation générale rien ne change. La lecture n'est pas restreinte.
 *
 * Titres, descriptions et noms de projet sont du texte saisi : ils vont dans `donnees`, jamais dans un `message` d'échec.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { cardCreateSchema, cardPatchSchema } from "@/lib/schemas";
import type { CardDto } from "@/lib/types";
import { isIsoDate } from "@/lib/seo/period";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilChat, type ResultatEchec, type ResultatExecution } from "../contrat";
import { borner, chemins, cite, controlerProjetDuSite, echecDepuisErreur } from "./commun";

/** Service des cartes, chargé à la demande (il ouvre la base). */
const chargerProjets = () => import("@/lib/projects");

/** Projet d'une carte (lecture seule), ou `null` si la carte n'existe pas. */
async function projetDeLaCarte(prisma: PrismaClient, carteId: string): Promise<string | null> {
  const carte = await prisma.milestone.findUnique({ where: { id: carteId }, select: { projectId: true } });
  return carte ? carte.projectId : null;
}

/**
 * Périmètre d'une écriture sur une carte : en conversation de site, le projet de la carte doit être relié à ce site. Carte inconnue :
 * `INTROUVABLE`. En conversation générale : aucune lecture, `null`.
 */
async function controlerCarteDuSite(prisma: PrismaClient, carteId: string, siteConversation: string | null): Promise<ResultatEchec | null> {
  if (siteConversation === null) return null;
  const projetCarte = await projetDeLaCarte(prisma, carteId);
  if (projetCarte === null) return echec("INTROUVABLE", "Cette carte n'existe pas.");
  return controlerProjetDuSite(prisma, projetCarte, siteConversation);
}

/** Fenêtre de l'anti-doublon doux d'une création de carte. */
export const FENETRE_ANTI_DOUBLON_CARTE_MS = 10 * 60_000;

const COLONNES = ["TODO", "DOING", "BLOCKED", "DONE"] as const;
const PRIORITES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const LIBELLES_COLONNES: Record<(typeof COLONNES)[number], string> = { TODO: "À faire", DOING: "En cours", BLOCKED: "Bloqué", DONE: "Fait" };

const projetId = z.string().min(1).max(100).describe("Identifiant du projet (obtenu par lister_cartes_kanban sans projetId).");
const carteId = z.string().min(1).max(100).describe("Identifiant de la carte (obtenu par lister_cartes_kanban avec projetId).");
const jour = z
  .string()
  .max(10)
  .refine(isIsoDate, "Date invalide (AAAA-MM-JJ attendu).");

function normaliser(t: string): string {
  return t.replace(/\s+/g, " ").trim().toLowerCase();
}

function vueCarte(c: CardDto) {
  return {
    id: c.id,
    projetId: c.projectId,
    titre: c.title,
    colonne: c.status,
    priorite: c.priority,
    motifBlocage: c.blocker,
    echeance: c.dueDate ? c.dueDate.slice(0, 10) : null,
    rang: c.position,
  };
}

function libelleColonne(c: string): string {
  return LIBELLES_COLONNES[c as keyof typeof LIBELLES_COLONNES] ?? c;
}

// ── 1. creer_carte ────────────────────────────────────────────

export const creerCarte = definirOutil({
  nom: "creer_carte",
  libelle: "Création d'une carte du kanban",
  description:
    "Crée une carte dans le kanban d'un projet (écran « Projets »), en bas de la colonne choisie. À utiliser quand l'utilisateur veut suivre un travail dans un projet. " +
    "Retrouvez l'identifiant du projet avec lister_cartes_kanban (projetId à null). Colonnes : TODO (à faire), DOING (en cours), BLOCKED (bloqué), DONE (fait) ; null = TODO. " +
    "Le motif de blocage n'est conservé que dans la colonne BLOCKED. Aucune confirmation n'est demandée (gratuit, réversible). " +
    "Dans une conversation rattachée à un site, refusé (NON_AUTORISE) si le projet n'est pas relié à ce site (aucun dépôt relié à ce site, ou un dépôt relié à un autre site). " +
    "Si une carte non terminée de même titre vient d'être créée dans ce projet (moins de 10 minutes), elle est renvoyée avec dejaExistante: true au lieu d'un doublon.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    projetId,
    titre: z.string().min(1).max(200).describe("Titre court de la carte (200 caractères au plus)."),
    description: z.string().max(4000).nullable().describe("Détail de la carte, ou null."),
    colonne: z.enum(COLONNES).nullable().describe("Colonne d'arrivée ; null = TODO."),
    priorite: z.enum(PRIORITES).nullable().describe("LOW, NORMAL, HIGH ou URGENT ; null = NORMAL."),
    motifBlocage: z.string().max(500).nullable().describe("Pourquoi la carte est bloquée (colonne BLOCKED seulement), ou null."),
    echeance: jour.nullable().describe("Échéance au format AAAA-MM-JJ, ou null."),
  }),
  resumer: (e) => `Créer la carte « ${borner(e.titre, 120)} » dans le projet ${e.projetId}`,
  executer: async (e, ctx) => {
    try {
      const entree = cardCreateSchema.parse({
        title: e.titre,
        ...(e.description !== null ? { description: e.description } : {}),
        ...(e.colonne !== null ? { status: e.colonne } : {}),
        ...(e.priorite !== null ? { priority: e.priorite } : {}),
        ...(e.motifBlocage !== null ? { blocker: e.motifBlocage } : {}),
        ...(e.echeance !== null ? { dueDate: e.echeance } : {}),
      });
      const projet = await ctx.prisma.project.findUnique({ where: { id: e.projetId }, select: { id: true } });
      if (!projet) return echec("INTROUVABLE", "Ce projet n'existe pas.");
      const horsSite = await controlerProjetDuSite(ctx.prisma, e.projetId, ctx.siteId);
      if (horsSite) return horsSite;
      // Anti-doublon doux : même projet, même titre (casse et espaces ignorés), carte non terminée, créée il y a moins de 10 minutes.
      const maintenant = ctx.maintenant();
      const recentes = await ctx.prisma.milestone.findMany({
        where: { projectId: e.projetId, status: { not: "DONE" }, createdAt: { gt: new Date(maintenant.getTime() - FENETRE_ANTI_DOUBLON_CARTE_MS) } },
        orderBy: { createdAt: "asc" },
        take: 200,
        select: { id: true, projectId: true, title: true, status: true, priority: true, blocker: true, dueDate: true, position: true },
      });
      const cible = normaliser(entree.title);
      const existante = recentes.find((c) => normaliser(c.title) === cible);
      if (existante) {
        const vue = {
          id: existante.id,
          projetId: existante.projectId,
          titre: existante.title,
          colonne: existante.status,
          priorite: existante.priority,
          motifBlocage: existante.blocker,
          echeance: existante.dueDate ? existante.dueDate.toISOString().slice(0, 10) : null,
          rang: existante.position,
        };
        return reussite({ carte: vue, dejaExistante: true, chemin: chemins.projet(e.projetId) }, `Carte déjà créée à l'instant : ${borner(existante.title, 120)}`);
      }
      const { createCard } = await chargerProjets();
      const carte = await createCard(e.projetId, entree);
      return reussite({ carte: vueCarte(carte), dejaExistante: false, chemin: chemins.projet(e.projetId) }, `Carte créée : ${borner(carte.title, 120)}`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. modifier_carte ─────────────────────────────────────────

export const modifierCarte = definirOutil({
  nom: "modifier_carte",
  libelle: "Modification ou déplacement d'une carte du kanban",
  description:
    "Modifie une carte du kanban et/ou la déplace. Retrouvez son identifiant avec lister_cartes_kanban. Chaque champ à null signifie « ne pas modifier » ; au moins un champ doit être renseigné. " +
    "colonne change la carte de colonne (TODO, DOING, BLOCKED, DONE) : elle arrive en bas de la colonne, sauf si position (rang à partir de 0 dans la colonne d'arrivée) est donné. " +
    "Quitter la colonne BLOCKED efface le motif de blocage. Une description vide (\"\") efface la description ; l'effacement de l'échéance n'est pas offert. " +
    "Aucune confirmation (réversible). Dans une conversation rattachée à un site, refusé (NON_AUTORISE) si le projet de la carte n'est pas relié à ce site. " +
    "Renvoie la carte après modification.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    carteId,
    titre: z.string().min(1).max(200).nullable().describe("Nouveau titre, ou null."),
    description: z.string().max(4000).nullable().describe("Nouvelle description (\"\" pour l'effacer), ou null (inchangée)."),
    priorite: z.enum(PRIORITES).nullable().describe("Nouvelle priorité, ou null."),
    motifBlocage: z.string().max(500).nullable().describe("Motif de blocage (utile en colonne BLOCKED), ou null."),
    echeance: jour.nullable().describe("Nouvelle échéance AAAA-MM-JJ, ou null (inchangée)."),
    colonne: z.enum(COLONNES).nullable().describe("Colonne d'arrivée, ou null (inchangée)."),
    position: z.number().int().min(0).max(10000).nullable().describe("Rang dans la colonne d'arrivée à partir de 0, ou null (en bas si la colonne change)."),
  }),
  resumer: (e) => `Modifier la carte ${e.carteId}`,
  executer: async (e, ctx) => {
    try {
      const champs = [e.titre, e.description, e.priorite, e.motifBlocage, e.echeance, e.colonne, e.position];
      if (champs.every((v) => v === null)) return echec("ENTREES_INVALIDES", "Aucune modification demandée : renseignez au moins un champ.");
      const actuelle = await ctx.prisma.milestone.findUnique({ where: { id: e.carteId }, select: { id: true, projectId: true, status: true } });
      if (!actuelle) return echec("INTROUVABLE", "Cette carte n'existe pas.");
      const horsSite = await controlerProjetDuSite(ctx.prisma, actuelle.projectId, ctx.siteId);
      if (horsSite) return horsSite;

      const patch = cardPatchSchema.parse({
        ...(e.titre !== null ? { title: e.titre } : {}),
        ...(e.description !== null ? { description: e.description } : {}),
        ...(e.priorite !== null ? { priority: e.priorite } : {}),
        ...(e.motifBlocage !== null ? { blocker: e.motifBlocage } : {}),
        ...(e.echeance !== null ? { dueDate: e.echeance } : {}),
        ...(e.colonne !== null ? { status: e.colonne } : {}),
      });
      // Deux appels de service (pas de transaction commune) : d'abord les champs (et le changement de colonne, qui place la carte en
      // bas de la nouvelle colonne et règle le motif de blocage), puis le rang exact dans la colonne d'arrivée.
      const { moveCard, updateCard } = await chargerProjets();
      let carte: CardDto | null = null;
      if (Object.keys(patch).length > 0) carte = await updateCard(e.carteId, patch);
      if (e.position !== null) carte = await moveCard(e.carteId, e.colonne ?? actuelle.status, e.position);
      if (!carte) return echec("ERREUR", "Aucune modification n'a été appliquée.");
      return reussite({ carte: vueCarte(carte), chemin: chemins.projet(carte.projectId) }, `Carte modifiée : ${borner(carte.title, 120)}`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. supprimer_carte ────────────────────────────────────────

export const supprimerCarte = definirOutil({
  nom: "supprimer_carte",
  libelle: "Suppression d'une carte du kanban",
  description:
    "Supprime définitivement une carte du kanban. IRRÉVERSIBLE : l'utilisateur doit confirmer sur une carte avant que quoi que ce soit soit supprimé ; " +
    "après votre appel, dites-lui qu'une confirmation l'attend. L'avancement du projet est recalculé. Renvoie l'identifiant supprimé une fois confirmé. " +
    "Dans une conversation rattachée à un site, refusé (NON_AUTORISE) avant toute confirmation si le projet de la carte n'est pas relié à ce site.",
  genre: "ECRITURE",
  schema: z.object({ carteId }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const carte = await ctx.prisma.milestone.findUnique({
        where: { id: e.carteId },
        select: { title: true, status: true, projectId: true, project: { select: { name: true } } },
      });
      if (!carte) return echec("INTROUVABLE", "Cette carte n'existe pas.");
      const horsSite = await controlerProjetDuSite(ctx.prisma, carte.projectId, ctx.siteId);
      if (horsSite) return horsSite;
      return {
        confirmer: true,
        resume: `Supprimer la carte ${cite(carte.title, 100)} (${libelleColonne(carte.status)}) du projet ${cite(carte.project.name, 60)}`,
        coutEstimeUsd: 0,
        siteId: null,
      };
    },
  },
  executer: async (e, ctx) => {
    try {
      const horsSite = await controlerCarteDuSite(ctx.prisma, e.carteId, ctx.siteId);
      if (horsSite) return horsSite;
      const carte = await ctx.prisma.milestone.findUnique({ where: { id: e.carteId }, select: { projectId: true } });
      const { deleteCard } = await chargerProjets();
      await deleteCard(e.carteId);
      return reussite({ carteId: e.carteId, supprimee: true, ...(carte ? { chemin: chemins.projet(carte.projectId) } : {}) }, "Carte supprimée");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. lister_cartes_kanban ───────────────────────────────────

export const listerCartesKanban = definirOutil({
  nom: "lister_cartes_kanban",
  libelle: "Lecture du kanban des projets",
  description:
    "Sans projetId (null) : liste les projets (id, nom, statut, avancement en %). Avec projetId : liste les cartes de ce projet (id, titre, colonne, priorité, échéance, rang dans la colonne), " +
    "colonne par colonne. Sert à retrouver les identifiants avant de créer, modifier ou supprimer une carte. Ne modifie rien. limite : 1 à 100 (null = 50).",
  genre: "LECTURE",
  schema: z.object({
    projetId: z.string().min(1).max(100).nullable().describe("Identifiant du projet dont on veut les cartes ; null = lister les projets."),
    limite: z.number().int().min(1).max(100).nullable().describe("Nombre maximal d'éléments (1 à 100 ; null = 50)."),
  }),
  resumer: (e) => (e.projetId === null ? "Lister les projets" : `Lister les cartes du projet ${e.projetId}`),
  executer: async (e, ctx): Promise<ResultatExecution<unknown>> => {
    try {
      const limite = e.limite ?? 50;
      if (e.projetId === null) {
        const projets = await ctx.prisma.project.findMany({
          orderBy: { updatedAt: "desc" },
          take: limite,
          select: { id: true, name: true, status: true, progress: true },
        });
        return reussite(
          { projets: projets.map((p) => ({ id: p.id, nom: p.name, statut: p.status, avancement: p.progress })), nombre: projets.length },
          `${projets.length} projet${projets.length > 1 ? "s" : ""} lu${projets.length > 1 ? "s" : ""}`,
        );
      }
      const projet = await ctx.prisma.project.findUnique({ where: { id: e.projetId }, select: { id: true, name: true, status: true, progress: true } });
      if (!projet) return echec("INTROUVABLE", "Ce projet n'existe pas.");
      const lignes = await ctx.prisma.milestone.findMany({
        where: { projectId: e.projetId },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        take: 1000,
        select: { id: true, title: true, status: true, priority: true, dueDate: true, position: true },
      });
      const ordre = (c: string) => COLONNES.indexOf(c as (typeof COLONNES)[number]);
      const cartes = lignes
        .sort((a, b) => ordre(a.status) - ordre(b.status) || a.position - b.position)
        .slice(0, limite)
        .map((c) => ({
          id: c.id,
          titre: c.title,
          colonne: c.status,
          priorite: c.priority,
          echeance: c.dueDate ? c.dueDate.toISOString().slice(0, 10) : null,
          rang: c.position,
        }));
      return reussite(
        {
          projet: { id: projet.id, nom: projet.name, statut: projet.status, avancement: projet.progress },
          cartes,
          nombre: cartes.length,
          tronque: lignes.length > cartes.length,
          chemin: chemins.projet(projet.id),
        },
        `${cartes.length} carte${cartes.length > 1 ? "s" : ""} lue${cartes.length > 1 ? "s" : ""}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

/** Tous les outils du kanban, à ajouter à `index.ts`. */
export const OUTILS_KANBAN: readonly OutilChat[] = [creerCarte, modifierCarte, supprimerCarte, listerCartesKanban];
