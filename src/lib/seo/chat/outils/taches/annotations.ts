/**
 * Outils du chat pour les annotations des courbes d'un site (lot 4) : ajout et suppression de notes datées.
 *
 * Écritures par `src/lib/seo/annotations` (service qu'appellent les routes `/api/seo/[siteId]/annotations`). Comme ces routes, toute
 * écriture est refusée sur un site archivé. Décision prudente : le chat n'écrit QUE des annotations « ce site » (une annotation
 * « tous les sites » apparaîtrait sur les courbes des autres sites) et ne supprime que des annotations manuelles de CE site.
 */
import { z } from "zod";
import type { PrismaClient, SeoChartAnnotation } from "@/generated/prisma/client";
import { annotationCreateSchema, cleanLabel } from "@/lib/seo/annotations/schema";
import { ANNOTATION_LABEL_MAX, ANNOTATION_TYPES, ANNOTATION_URL_MAX, AUTO_ID_PREFIX } from "@/lib/seo/annotations/types";
import { definirOutil, echec, reussite, CONFIRMATION_JAMAIS, type OutilChat, type ResultatEchec } from "../contrat";
import { chargerSiteEcriture, cite, chemins, echecDepuisErreur, estEchec } from "./commun";

// Magasin d'annotations (base) chargé à la demande : importer ce module n'ouvre aucune base.
const chargerStore = () => import("@/lib/seo/annotations/store");

const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation).");

const cheminCourbes = (siteId: string) => chemins.motsCles(siteId);

// ── 1. Ajouter ────────────────────────────────────────────────

export const ajouterAnnotation = definirOutil({
  nom: "ajouter_annotation",
  groupe: "trafic-audit",
  libelle: "Ajout d'une annotation sur les courbes",
  description:
    "Ajoute une note datée sur les courbes d'un site (ex. « mise en ligne du nouveau titre », « mise à jour Google »). Elle ne concerne QUE ce site. " +
    "Types : deploy (mise en ligne), google_update (mise à jour Google), content (contenu), manual (autre). Date au format AAAA-MM-JJ, libellé court, lien http(s) facultatif (null sinon). " +
    "Écriture gratuite et réversible, sans confirmation ; refusée sur un site archivé. Si la même note (même date, même libellé) existe déjà, elle est renvoyée avec dejaExistante: true, sans doublon. " +
    "Renvoie l'annotation.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date de l'événement, au format AAAA-MM-JJ."),
    type: z.enum(ANNOTATION_TYPES).describe("Type : deploy, google_update, content ou manual."),
    libelle: z.string().min(1).max(ANNOTATION_LABEL_MAX).describe(`Libellé court de la note (${ANNOTATION_LABEL_MAX} caractères au plus).`),
    lien: z.string().max(ANNOTATION_URL_MAX).nullable().describe("Lien http(s) utile (annonce, page publiée). null = aucun."),
  }),
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Annoter les courbes du site ${e.siteId} le ${e.date}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const saisie = annotationCreateSchema.parse({ date: e.date, type: e.type, label: e.libelle, url: e.lien, scope: "site" });
      const memeJour = await ctx.prisma.seoChartAnnotation.findMany({ where: { siteId: site.id, date: saisie.date, source: "manual" } });
      const cle = saisie.label.toLowerCase();
      const existante = memeJour.find((r) => cleanLabel(r.label).toLowerCase() === cle);
      if (existante) {
        return reussite({ annotation: (await chargerStore()).toDto(existante), dejaExistante: true, chemin: cheminCourbes(site.id) }, "Cette annotation existe déjà : aucune création.");
      }
      const annotation = await (await chargerStore()).createAnnotation(site.id, saisie);
      return reussite({ annotation, dejaExistante: false, chemin: cheminCourbes(site.id) }, `Annotation ajoutée au ${annotation.date}.`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. Supprimer ──────────────────────────────────────────────

/** Contrôles communs à la décision et à l'exécution : l'annotation doit exister, être de CE site et manuelle. */
async function controlerSuppression(
  prisma: PrismaClient,
  siteId: string,
  annotationId: string,
): Promise<SeoChartAnnotation | ResultatEchec> {
  if (annotationId.startsWith(AUTO_ID_PREFIX)) return echec("NON_AUTORISE", "Cet événement est ajouté automatiquement : il ne peut pas être supprimé.");
  const ligne = await prisma.seoChartAnnotation.findUnique({ where: { id: annotationId } });
  if (!ligne) return echec("INTROUVABLE", "Cette annotation n'existe pas.");
  if (ligne.siteId === null) return echec("NON_AUTORISE", "Cette annotation vaut pour tous les sites : elle ne peut pas être supprimée depuis le chat.");
  if (ligne.siteId !== siteId) return echec("INTROUVABLE", "Cette annotation n'existe pas pour ce site.");
  if (ligne.source !== "manual") return echec("NON_AUTORISE", "Cette annotation a été ajoutée automatiquement : elle ne peut pas être supprimée.");
  return ligne;
}

export const supprimerAnnotation = definirOutil({
  nom: "supprimer_annotation",
  groupe: "suppressions",
  libelle: "Suppression d'une annotation",
  description:
    "Supprime une annotation manuelle des courbes d'un site. Suppression définitive : l'utilisateur doit confirmer à l'écran avant toute exécution (le résumé de la carte est écrit par le serveur). " +
    "Ne supprime ni une annotation « tous les sites », ni une annotation automatique. Écriture gratuite ; refusée sur un site archivé. Identifiant : champ `id` des lignes de interroger_donnees sur le modèle SeoChartAnnotation (filtrer par siteId). Renvoie l'identifiant supprimé.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    annotationId: z.string().min(1).max(64).describe("Identifiant de l'annotation à supprimer."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Ne fait que LIRE : site (refus avant la carte s'il est archivé ou inconnu) et ligne, pour écrire le résumé de la carte.
    decider: async (e, ctx) => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const ligne = await controlerSuppression(ctx.prisma, site.id, e.annotationId);
      if (estEchec(ligne)) return ligne;
      return { confirmer: true, resume: `Supprimer l'annotation ${cite(ligne.label, 80)} du ${ligne.date}`, coutEstimeUsd: 0, siteId: e.siteId };
    },
  },
  resumer: (e) => `Supprimer l'annotation ${e.annotationId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const ligne = await controlerSuppression(ctx.prisma, site.id, e.annotationId);
    if (estEchec(ligne)) return ligne;
    try {
      const { id } = await (await chargerStore()).deleteAnnotation(site.id, ligne.id);
      return reussite({ id, chemin: cheminCourbes(site.id) }, `Annotation du ${ligne.date} supprimée.`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_ANNOTATIONS: readonly OutilChat[] = [ajouterAnnotation, supprimerAnnotation];
