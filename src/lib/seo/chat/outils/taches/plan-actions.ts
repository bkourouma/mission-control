/**
 * Outils du chat pour le PLAN D'ACTIONS SEO d'un site (tâches et idées). Chaque écriture passe par les services
 * qu'appellent les routes `/api/seo/[siteId]/actions/**` (`@/lib/seo/actions/tasks`, `@/lib/seo/actions/ideas`) : jamais
 * d'écriture Prisma directe. Les services n'appliquent pas la règle « site archivé => écriture refusée » (c'est la route qui
 * la porte) : elle est appliquée ici avec `chargerSiteEcriture`.
 *
 * Titres, descriptions, pages et mots-clés sont du texte du site ou saisi par le modèle : ils vont dans `donnees`, jamais dans
 * un `message` d'échec.
 */
import { z } from "zod";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  TASK_TYPES,
  ideaToTaskSchema,
  taskCreateSchema,
  taskUpdateSchema,
  type SeoTaskDto,
} from "@/lib/seo/actions/types";
import { isIsoDate } from "@/lib/seo/period";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilChat } from "../contrat";
import { borner, chargerSiteEcriture, cite, chemins, echecDepuisErreur, estEchec } from "./commun";

/** Fenêtre de l'anti-doublon doux d'une création de tâche. */
export const FENETRE_ANTI_DOUBLON_MS = 10 * 60_000;

// Services du plan d'actions chargés à la demande : importer ce module n'ouvre aucune base.
const chargerTaches = () => import("@/lib/seo/actions/tasks");
const chargerIdees = () => import("@/lib/seo/actions/ideas");

// ── Champs de schéma partagés ─────────────────────────────────

const siteId = z.string().min(1).max(100).describe("Identifiant du site (celui de la conversation).");
const tacheId = z.string().min(1).max(100).describe("Identifiant de la tâche (obtenu par lire_taches_seo (groupe taches-plan, via charger_outils)).");
const ideeId = z.string().min(1).max(100).describe("Identifiant de l'idée (obtenu par lire_idees_seo).");
const jour = z
  .string()
  .max(10)
  .refine(isIsoDate, "Date invalide (AAAA-MM-JJ attendu).");

// ── Aides ─────────────────────────────────────────────────────

/** Titre comparable : espaces ramenés à un seul, sans casse. */
function normaliser(t: string): string {
  return t.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Vue compacte d'une tâche pour le modèle (JSON pur). */
function vueTache(t: SeoTaskDto) {
  return {
    id: t.id,
    titre: t.title,
    statut: t.status,
    priorite: t.priority,
    type: t.type,
    echeance: t.dueDate,
    responsable: t.assignee,
    page: t.page,
    motCle: t.keyword,
    origine: t.sourceKind,
  };
}

/** Les champs `null` du modèle (« ne rien changer ») deviennent des champs absents. */
function sansNull<T extends Record<string, unknown>>(o: T): Partial<{ [K in keyof T]: Exclude<T[K], null> }> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as Partial<{ [K in keyof T]: Exclude<T[K], null> }>;
}

// ── 1. creer_tache ────────────────────────────────────────────

export const creerTache = definirOutil({
  nom: "creer_tache",
  groupe: "taches-plan",
  libelle: "Création d'une tâche du plan d'actions",
  description:
    "Crée une tâche dans le plan d'actions SEO d'un site (écran « Actions »). À utiliser quand l'utilisateur demande de noter, planifier ou suivre un travail SEO. " +
    "Effet : écrit une ligne de tâche ; aucune confirmation n'est demandée (gratuit, réversible : la tâche se supprime ou se modifie ensuite). " +
    "Si une tâche non terminée de même titre vient d'être créée (moins de 10 minutes), elle est renvoyée avec dejaExistante: true au lieu d'en créer une seconde. " +
    "Renvoie l'identifiant de la tâche, ses champs et le chemin de l'écran. Les champs facultatifs valent null quand l'utilisateur n'a rien précisé.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    siteId,
    titre: z.string().min(1).max(200).describe("Titre court de la tâche (200 caractères au plus)."),
    description: z.string().max(5000).nullable().describe("Détail de la tâche, ou null."),
    type: z.enum(TASK_TYPES).describe("Nature du travail : strategy, content, semantic, technical, ux, serp_features, links ou other."),
    priorite: z.enum(TASK_PRIORITIES).describe("LOW, NORMAL, HIGH ou URGENT."),
    statut: z.enum(TASK_STATUSES).describe("TODO (à faire), DOING (en cours) ou DONE (fait)."),
    echeance: jour.nullable().describe("Échéance au format AAAA-MM-JJ, ou null."),
    responsable: z.string().max(80).nullable().describe("Nom du responsable, ou null."),
    page: z.string().max(2000).nullable().describe("Page concernée (adresse ou chemin), ou null."),
    motCle: z.string().max(300).nullable().describe("Mot-clé concerné, ou null."),
  }),
  resumer: (e) => `Créer la tâche ${cite(e.titre, 120)} sur le site ${e.siteId}`,
  executer: async (e, ctx) => {
    try {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      // Les bornes et la normalisation du service (schéma d'entrée de la route) font foi.
      const entree = taskCreateSchema.parse({
        title: e.titre,
        description: e.description,
        type: e.type,
        priority: e.priorite,
        status: e.statut,
        dueDate: e.echeance,
        assignee: e.responsable,
        page: e.page,
        keyword: e.motCle,
      });
      // Anti-doublon doux : même titre (casse et espaces ignorés), tâche non terminée, créée il y a moins de 10 minutes.
      const maintenant = ctx.maintenant();
      const recentes = await ctx.prisma.seoTask.findMany({
        where: { siteId: e.siteId, status: { not: "DONE" }, createdAt: { gt: new Date(maintenant.getTime() - FENETRE_ANTI_DOUBLON_MS) } },
        orderBy: { createdAt: "asc" },
        take: 200,
      });
      const cible = normaliser(entree.title);
      const existante = recentes.find((t) => normaliser(t.title) === cible);
      if (existante) {
        const dto = await (await chargerTaches()).getTask(e.siteId, existante.id);
        return reussite(
          { tache: vueTache(dto), dejaExistante: true, chemin: chemins.actionsSeo(e.siteId) },
          `Tâche déjà créée à l'instant : ${borner(dto.title, 120)}`,
        );
      }
      const tache = await (await chargerTaches()).createTask(e.siteId, entree, maintenant);
      return reussite({ tache: vueTache(tache), dejaExistante: false, chemin: chemins.actionsSeo(e.siteId) }, `Tâche créée : ${borner(tache.title, 120)}`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. modifier_tache ─────────────────────────────────────────

export const modifierTache = definirOutil({
  nom: "modifier_tache",
  groupe: "taches-plan",
  libelle: "Modification d'une tâche du plan d'actions",
  description:
    "Modifie une tâche existante du plan d'actions SEO (changer son statut, son titre, sa priorité, son échéance…). Retrouvez d'abord son identifiant avec lire_taches_seo. " +
    "Chaque champ à null signifie « ne pas modifier » ; au moins un champ doit être renseigné. " +
    "Pour retirer l'échéance ou la description, passez effacerEcheance ou effacerDescription à true (laissez le champ correspondant à null) ; " +
    "l'effacement du responsable, de la page et du mot-clé n'est pas offert. Passer le statut à DONE enregistre la date de fin. " +
    "Aucune confirmation n'est demandée (réversible). Renvoie la tâche après modification.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    siteId,
    tacheId,
    statut: z.enum(TASK_STATUSES).nullable().describe("TODO, DOING ou DONE ; null = inchangé."),
    titre: z.string().min(1).max(200).nullable().describe("Nouveau titre, ou null."),
    description: z.string().max(5000).nullable().describe("Nouvelle description, ou null (inchangée)."),
    type: z.enum(TASK_TYPES).nullable().describe("Nouveau type, ou null."),
    priorite: z.enum(TASK_PRIORITIES).nullable().describe("Nouvelle priorité, ou null."),
    echeance: jour.nullable().describe("Nouvelle échéance AAAA-MM-JJ, ou null (inchangée)."),
    responsable: z.string().max(80).nullable().describe("Nouveau responsable, ou null."),
    page: z.string().max(2000).nullable().describe("Nouvelle page concernée, ou null."),
    motCle: z.string().max(300).nullable().describe("Nouveau mot-clé, ou null."),
    effacerEcheance: z.boolean().nullable().describe("true pour retirer l'échéance ; null ou false = ne pas toucher."),
    effacerDescription: z.boolean().nullable().describe("true pour retirer la description ; null ou false = ne pas toucher."),
  }),
  resumer: (e) => `Modifier la tâche ${e.tacheId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    try {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const conflit =
        (e.effacerEcheance === true && e.echeance !== null) || (e.effacerDescription === true && e.description !== null);
      if (conflit) return echec("ENTREES_INVALIDES", "Renseignez soit la nouvelle valeur, soit l'effacement du même champ, pas les deux.");
      const patch: Record<string, unknown> = sansNull({
        status: e.statut,
        title: e.titre,
        description: e.description,
        type: e.type,
        priority: e.priorite,
        dueDate: e.echeance,
        assignee: e.responsable,
        page: e.page,
        keyword: e.motCle,
      });
      if (e.effacerEcheance === true) patch.dueDate = null;
      if (e.effacerDescription === true) patch.description = null;
      if (Object.keys(patch).length === 0) return echec("ENTREES_INVALIDES", "Aucune modification demandée : renseignez au moins un champ.");
      const tache = await (await chargerTaches()).updateTask(e.siteId, e.tacheId, taskUpdateSchema.parse(patch), ctx.maintenant());
      return reussite({ tache: vueTache(tache), chemin: chemins.actionsSeo(e.siteId) }, `Tâche modifiée : ${borner(tache.title, 120)}`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. supprimer_tache ────────────────────────────────────────

export const supprimerTache = definirOutil({
  nom: "supprimer_tache",
  groupe: "suppressions",
  libelle: "Suppression d'une tâche du plan d'actions",
  description:
    "Supprime définitivement une tâche du plan d'actions SEO. IRRÉVERSIBLE : l'utilisateur doit confirmer sur une carte avant que quoi que ce soit soit supprimé ; " +
    "après votre appel, dites-lui qu'une confirmation l'attend. Si la tâche venait d'une idée ou d'un problème d'audit, l'idée redevient disponible. " +
    "Identifiant : champ `id` de lire_taches_seo (groupe taches-plan, via charger_outils). Renvoie l'identifiant supprimé une fois confirmé.",
  genre: "ECRITURE",
  schema: z.object({ siteId, tacheId }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const nomSite = site.name;
      const tache = await ctx.prisma.seoTask.findFirst({ where: { id: e.tacheId, siteId: e.siteId } });
      if (!tache) return echec("INTROUVABLE", "Cette tâche n'existe pas sur ce site.");
      const echeance = tache.dueDate ? `échéance ${tache.dueDate}` : "sans échéance";
      const statut = TASK_STATUS_LABELS[tache.status as keyof typeof TASK_STATUS_LABELS] ?? tache.status;
      const idee = tache.sourceKind === "idea" || tache.sourceKind === "audit_issue" ? " L'idée d'origine redeviendra disponible." : "";
      return {
        confirmer: true,
        resume: `Supprimer la tâche ${cite(tache.title, 100)} (${statut}, ${echeance}) du site ${borner(nomSite, 60)}.${idee}`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  executer: async (e, ctx) => {
    try {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      await (await chargerTaches()).deleteTask(e.siteId, e.tacheId);
      return reussite({ tacheId: e.tacheId, supprimee: true, chemin: chemins.actionsSeo(e.siteId) }, "Tâche supprimée");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. creer_tache_depuis_idee ────────────────────────────────

export const creerTacheDepuisIdee = definirOutil({
  nom: "creer_tache_depuis_idee",
  groupe: "taches-plan",
  libelle: "Création d'une tâche depuis une idée",
  description:
    "Transforme une idée du plan d'actions SEO en tâche (l'idée passe à « Transformée en tâche »). Retrouvez l'identifiant de l'idée avec lire_idees_seo. " +
    "La tâche reprend le titre, le type, la page et le mot-clé de l'idée ; priorité, échéance et responsable sont facultatifs (null = valeurs par défaut de l'idée). " +
    "Refusé si l'idée est déjà transformée en tâche. Aucune confirmation (réversible : la tâche peut être supprimée). Renvoie la tâche créée.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    siteId,
    ideeId,
    priorite: z.enum(TASK_PRIORITIES).nullable().describe("Priorité de la tâche, ou null (déduite de celle de l'idée)."),
    echeance: jour.nullable().describe("Échéance AAAA-MM-JJ, ou null."),
    responsable: z.string().max(80).nullable().describe("Responsable, ou null."),
  }),
  resumer: (e) => `Créer une tâche depuis l'idée ${e.ideeId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    try {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const options = ideaToTaskSchema.parse({
        assignee: e.responsable,
        dueDate: e.echeance,
        ...(e.priorite !== null ? { priority: e.priorite } : {}),
      });
      const { task, idea } = await (await chargerTaches()).createTaskFromIdea(e.siteId, e.ideeId, options, ctx.maintenant());
      return reussite(
        { tache: vueTache(task), idee: { id: idea.id, statut: idea.status }, chemin: chemins.actionsSeo(e.siteId) },
        `Tâche créée depuis l'idée : ${borner(task.title, 120)}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 5. ecarter_idee_seo ───────────────────────────────────────

export const ecarterIdeeSeo = definirOutil({
  nom: "ecarter_idee_seo",
  groupe: "taches-plan",
  libelle: "Écarter ou rétablir une idée SEO",
  description:
    "Écarte une idée du plan d'actions SEO (statut DISMISSED : elle n'est plus reproposée) ou la rétablit (statut NEW). Réversible, donc aucune confirmation. " +
    "Refusé si l'idée est déjà transformée en tâche (supprimez d'abord la tâche). Demander le statut déjà en place est sans effet. Identifiant : champ `id` de lire_idees_seo. Renvoie l'idée avec son nouveau statut.",
  genre: "ECRITURE",
  confirmation: CONFIRMATION_JAMAIS,
  schema: z.object({
    siteId,
    ideeId,
    statut: z.enum(["NEW", "DISMISSED"]).describe("DISMISSED pour écarter l'idée, NEW pour la rétablir."),
  }),
  resumer: (e) => `${e.statut === "DISMISSED" ? "Écarter" : "Rétablir"} l'idée ${e.ideeId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    try {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const idee = await (await chargerIdees()).setIdeaStatus(e.siteId, e.ideeId, e.statut);
      return reussite(
        { idee: { id: idee.id, titre: idee.title, statut: idee.status }, chemin: chemins.actionsSeo(e.siteId) },
        e.statut === "DISMISSED" ? "Idée écartée" : "Idée rétablie",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

/** Tous les outils du plan d'actions, à ajouter à `index.ts`. */
export const OUTILS_PLAN_ACTIONS: readonly OutilChat[] = [
  creerTache,
  modifierTache,
  supprimerTache,
  creerTacheDepuisIdee,
  ecarterIdeeSeo,
];
