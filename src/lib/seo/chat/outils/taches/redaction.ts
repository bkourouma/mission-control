/**
 * Outils du chat pour la rédaction (lot 4) : création d'un document VIDE (la liste des documents se lit avec lire_documents_redaction).
 *
 * Écritures par `createDocument` (`src/lib/seo/writing/documents.ts`), comme la route `/api/seo/[siteId]/redaction/documents` :
 * la création reste permise sur un site archivé. Aucun appel payant ni génération de texte (hors chat). Suppression d'un document : voir `suppressions-contenus.ts`.
 */
import { z } from "zod";
import { MAX_KEYWORD_LENGTH, MAX_TITLE_LENGTH, createDocumentSchema } from "@/lib/seo/writing/types";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilChat } from "../contrat";
import { chemins, echecDepuisErreur } from "./commun";

// Service de rédaction chargé à la demande : importer ce module n'ouvre aucune base.
const chargerDocuments = () => import("@/lib/seo/writing/documents");

const TYPES = ["ARTICLE", "OPTIMIZED_PAGE", "OTHER"] as const;
const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation).");

/** Fenêtre de l'anti-doublon doux : un même document vide créé il y a moins de 10 minutes est renvoyé tel quel. */
const FENETRE_DOUBLON_MS = 10 * 60_000;

// ── 1. Créer ──────────────────────────────────────────────────

export const creerDocumentRedaction = definirOutil({
  nom: "creer_document_redaction",
  groupe: "redaction-contenu",
  libelle: "Création d'un document de rédaction",
  description:
    "(Pour un document AVEC contenu, utilise plutôt creer_document (groupe documents, via charger_outils).) Crée un document de rédaction VIDE (brouillon) pour un mot-clé cible : article, page à optimiser ou autre. Cet outil NE génère PAS de texte : " +
    "la génération est payante et se fait depuis l'écran de rédaction. Titre (null = le mot-clé), URL de la page à optimiser (null si sans objet), langue (ex. « fr », null = fr). " +
    "Écriture gratuite et réversible, sans confirmation, permise même sur un site archivé. Si le même document vide (même mot-clé, même titre) vient d'être créé " +
    "il y a moins de 10 minutes, il est renvoyé avec dejaExistant: true. Renvoie l'identifiant et le chemin de l'écran.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    motCle: z.string().min(1).max(MAX_KEYWORD_LENGTH).describe("Mot-clé cible du document."),
    titre: z.string().max(MAX_TITLE_LENGTH).nullable().describe("Titre du document. null = le mot-clé sert de titre."),
    type: z.enum(TYPES).describe("ARTICLE, OPTIMIZED_PAGE (page existante à optimiser) ou OTHER."),
    urlPage: z.string().max(2048).nullable().describe("Adresse http(s) de la page à optimiser. null = aucune."),
    langue: z.string().max(10).nullable().describe("Code de langue (ex. fr, en). null = fr."),
  }),
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Créer un document de rédaction vide pour le site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await ctx.prisma.site.findUnique({ where: { id: e.siteId }, select: { id: true, domain: true } });
    if (!site) return echec("INTROUVABLE", "Ce site n'existe pas.");
    try {
      const langue = e.langue?.trim();
      const saisie = createDocumentSchema.parse({
        keyword: e.motCle,
        title: e.titre ?? undefined,
        type: e.type,
        sourceUrl: e.urlPage ?? undefined,
        languageCode: langue ? langue : undefined,
      });
      const titre = saisie.title?.trim() || saisie.keyword;
      const depuis = new Date(ctx.maintenant().getTime() - FENETRE_DOUBLON_MS);
      const existant = await ctx.prisma.seoWritingDocument.findFirst({
        where: { siteId: site.id, keyword: saisie.keyword, title: titre, status: "DRAFT", content: "", createdAt: { gte: depuis } },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (existant) {
        return reussite({ id: existant.id, dejaExistant: true, chemin: chemins.documentRedaction(site.id, existant.id) }, "Ce document vide existe déjà : aucune création.");
      }
      const document = await (await chargerDocuments()).createDocument(site, saisie);
      return reussite(
        { id: document.id, titre: document.title, motCle: document.keyword, type: document.type, statut: document.status, dejaExistant: false, chemin: chemins.documentRedaction(site.id, document.id) },
        "Document de rédaction vide créé (brouillon).",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_REDACTION: readonly OutilChat[] = [creerDocumentRedaction];
