/**
 * Rédaction du site riche : fiche du site (avec auteur par défaut), trois documents à des statuts différents et leurs versions.
 * Le brief suit `ContentBrief` (src/lib/seo/writing/types.ts) ; le texte est du HTML d'éditeur ; les champs de publication du
 * chantier « seo-rivaliser » (auteur, sources, slug, titre SEO, méta-description, JSON-LD) sont remplis sur le document validé.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import type { ContentBrief } from "@/lib/seo/writing/types";
import { BASE_URL, DEMO, LOCATION_CI, urlOf } from "./catalogue";
import { at } from "./outils";

const AUTHOR = { name: "Mariam Kouassi", bio: "Agente immobilière à Abidjan depuis 2014, spécialiste de la location à Cocody et à la Riviera." };

function briefLoyers(today: string): ContentBrief {
  const readAt = at(today, -20, 10).toISOString();
  return {
    keyword: "prix loyer abidjan",
    wordCount: { min: 1600, target: 2100, max: 2600 },
    terms: [
      { term: "loyer moyen", weight: 1, occurrences: 6 },
      { term: "cocody", weight: 0.9, occurrences: 5 },
      { term: "caution", weight: 0.7, occurrences: 3 },
      { term: "studio", weight: 0.6, occurrences: 3 },
      { term: "avance de loyer", weight: 0.55, occurrences: 2 },
      { term: "marcory", weight: 0.5, occurrences: 2 },
      { term: "yopougon", weight: 0.45, occurrences: 2 },
      { term: "francs cfa", weight: 0.4, occurrences: 2 },
    ],
    questions: ["Quel est le prix moyen d'un loyer à Abidjan ?", "Quel quartier est le moins cher à Abidjan ?", "Combien de mois de caution à Abidjan ?"],
    outline: [
      { level: 2, title: "Le loyer moyen à Abidjan en 2026" },
      { level: 3, title: "Studios et deux-pièces" },
      { level: 3, title: "Villas et duplex" },
      { level: 2, title: "Les prix quartier par quartier" },
      { level: 2, title: "Caution, avance et frais d'agence" },
      { level: 2, title: "Nos conseils pour négocier" },
    ],
    readability: { index: 64, level: "fairly_easy" },
    topics: [
      { id: "prix-quartier", label: "Prix par quartier", terms: ["cocody", "marcory", "yopougon"], urls: ["https://abidjan-habitat.example/guide/prix-immobilier-abidjan"], pageCount: 7 },
      { id: "garanties", label: "Caution et avance", terms: ["caution", "avance de loyer"], urls: ["https://ivoire-logement.example/conseils/caution-et-avance"], pageCount: 5 },
    ],
    tone: 3,
    sources: [
      { url: "https://abidjan-habitat.example/guide/prix-immobilier-abidjan", title: "Prix de l'immobilier à Abidjan", wordCount: 1850, readAt },
      { url: "https://ivoire-logement.example/conseils/caution-et-avance", title: "Caution et avance : ce qu'il faut savoir", wordCount: 1120, readAt },
      { url: "https://guide-abidjan.example/logement", title: "Se loger à Abidjan", wordCount: 2300, readAt },
    ],
  };
}

const CONTENT_LOYERS = `<h1>Prix des loyers à Abidjan en 2026 : le guide par quartier</h1>
<p>Combien coûte un logement à Abidjan en 2026 ? Le loyer moyen varie fortement d'un quartier à l'autre : un studio à Yopougon se loue souvent moins de 80 000 francs CFA par mois, quand un trois-pièces à Cocody dépasse facilement 350 000 francs CFA.</p>
<h2>Le loyer moyen à Abidjan en 2026</h2>
<p>Sur les annonces publiées par l'agence ces douze derniers mois, le loyer moyen d'un deux-pièces s'établit autour de 180 000 francs CFA. Les prix ont augmenté d'environ 6 % en un an, surtout dans les quartiers bien desservis.</p>
<h3>Studios et deux-pièces</h3>
<p>Les studios restent la porte d'entrée des jeunes actifs : comptez de 60 000 à 120 000 francs CFA selon le quartier et l'équipement.</p>
<h3>Villas et duplex</h3>
<p>À la Riviera ou à Angré, une villa de cinq pièces se négocie entre 600 000 et 1 200 000 francs CFA par mois.</p>
<h2>Les prix quartier par quartier</h2>
<ul><li>Cocody : 250 000 à 450 000 francs CFA pour un trois-pièces ;</li><li>Marcory et Zone 4 : 200 000 à 380 000 francs CFA ;</li><li>Yopougon : 90 000 à 180 000 francs CFA.</li></ul>
<h2>Caution, avance et frais d'agence</h2>
<p>À la signature, prévoyez en général deux mois de caution, deux mois d'avance de loyer et un mois de frais d'agence.</p>
<h2>Nos conseils pour négocier</h2>
<p>Visitez en semaine, comparez trois logements du même quartier et demandez l'état des lieux écrit avant de verser la caution.</p>`;

export async function seedWriting(prisma: PrismaClient, siteId: string, today: string): Promise<{ documents: number; versions: number }> {
  await prisma.seoWritingProfile.create({
    data: {
      siteId,
      activity: "Agence immobilière à Abidjan : location, vente, gestion locative et syndic de copropriété.",
      audience: "Familles et jeunes actifs ivoiriens, expatriés qui s'installent à Abidjan, investisseurs de la diaspora.",
      tone: 3,
      avoidWords: JSON.stringify(["pas cher", "incroyable", "n°1"]),
      instructions: "Toujours donner les prix en francs CFA, citer les quartiers par leur nom courant, ne jamais promettre de rendement.",
      authorName: AUTHOR.name,
      authorBio: AUTHOR.bio,
      createdAt: at(today, -70, 10),
    },
  });

  await prisma.seoWritingDocument.create({
    data: {
      siteId,
      siteDomain: DEMO.richDomain,
      keyword: "prix loyer abidjan",
      locationCode: LOCATION_CI,
      languageCode: "fr",
      title: "Prix des loyers à Abidjan en 2026 : le guide par quartier",
      type: "ARTICLE",
      status: "VALIDATED",
      brief: JSON.stringify(briefLoyers(today)),
      content: CONTENT_LOYERS,
      authorName: AUTHOR.name,
      authorBio: AUTHOR.bio,
      sources: JSON.stringify([
        { titre: "Observatoire des loyers d'Abidjan (fictif)", url: "https://guide-abidjan.example/logement" },
        { titre: "Loi sur le bail d'habitation", url: "https://notaires-ci.example/bail-habitation" },
      ]),
      slug: "prix-loyer-abidjan-2026",
      seoTitle: "Prix des loyers à Abidjan en 2026 : tableau par quartier",
      metaDescription: "Loyer moyen d'un studio, d'un deux-pièces ou d'une villa à Abidjan en 2026 : les prix quartier par quartier, la caution et nos conseils pour négocier.",
      structuredData: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Article",
        headline: "Prix des loyers à Abidjan en 2026 : le guide par quartier",
        author: { "@type": "Person", name: AUTHOR.name, description: AUTHOR.bio },
        datePublished: at(today, -34, 9).toISOString().slice(0, 10),
        mainEntityOfPage: urlOf("/blog/prix-loyer-abidjan-2026"),
        publisher: { "@type": "Organization", name: DEMO.richName, url: `${BASE_URL}/` },
      }),
      createdAt: at(today, -38, 9),
      versions: {
        create: [
          { kind: "AI_GENERATION", label: "Premier jet", title: "Prix des loyers à Abidjan en 2026", content: CONTENT_LOYERS.replace(/<h2>Nos conseils[\s\S]*$/, ""), createdAt: at(today, -38, 9, 12) },
          { kind: "AI_COMMAND", label: "Reformuler", title: "Prix des loyers à Abidjan en 2026", content: CONTENT_LOYERS.replace("Combien coûte", "Quel budget prévoir pour"), createdAt: at(today, -37, 15) },
          { kind: "MANUAL_SAVE", label: null, title: "Prix des loyers à Abidjan en 2026 : le guide par quartier", content: CONTENT_LOYERS, createdAt: at(today, -35, 17) },
        ],
      },
    },
  });

  await prisma.seoWritingDocument.create({
    data: {
      siteId,
      siteDomain: DEMO.richDomain,
      keyword: "louer appartement meublé abidjan",
      locationCode: LOCATION_CI,
      title: "Louer un appartement meublé à Abidjan : prix et conseils",
      type: "ARTICLE",
      status: "IN_REVIEW",
      brief: JSON.stringify({
        ...briefLoyers(today),
        keyword: "louer appartement meublé abidjan",
        wordCount: { min: 1100, target: 1400, max: 1800 },
        outline: [
          { level: 2, title: "Meublé ou vide : que choisir ?" },
          { level: 2, title: "Les prix d'un meublé à Abidjan" },
          { level: 2, title: "Le contrat de location meublée" },
        ],
        questions: ["Combien coûte un appartement meublé à Abidjan ?"],
      } satisfies ContentBrief),
      content: "<h1>Louer un appartement meublé à Abidjan</h1><h2>Meublé ou vide : que choisir ?</h2><p>Le meublé convient aux séjours de quelques mois : vous posez vos valises et vous vivez.</p><h2>Les prix d'un meublé à Abidjan</h2><p>Comptez de 250 000 à 700 000 francs CFA selon le quartier.</p>",
      authorName: AUTHOR.name,
      slug: "louer-appartement-meuble-abidjan",
      createdAt: at(today, -12, 10),
      versions: { create: [{ kind: "AI_GENERATION", label: "Premier jet", title: "Louer un appartement meublé à Abidjan", content: "<h1>Louer un appartement meublé à Abidjan</h1><p>Premier jet.</p>", createdAt: at(today, -12, 10, 6) }] },
    },
  });

  await prisma.seoWritingDocument.create({
    data: {
      siteId,
      siteDomain: DEMO.richDomain,
      keyword: "gestion locative abidjan",
      locationCode: LOCATION_CI,
      title: "Gestion locative à Abidjan",
      type: "OPTIMIZED_PAGE",
      status: "DRAFT",
      sourceUrl: urlOf("/services/gestion-locative"),
      brief: JSON.stringify({
        ...briefLoyers(today),
        keyword: "gestion locative abidjan",
        wordCount: { min: 700, target: 950, max: 1200 },
        terms: [
          { term: "gestion locative", weight: 1, occurrences: 4 },
          { term: "propriétaire", weight: 0.8, occurrences: 4 },
          { term: "loyers impayés", weight: 0.6, occurrences: 2 },
        ],
        outline: [
          { level: 2, title: "Ce que comprend notre gestion locative" },
          { level: 2, title: "Nos honoraires" },
        ],
        questions: [],
        sources: [],
      } satisfies ContentBrief),
      content: "",
      createdAt: at(today, -3, 16),
    },
  });

  const versions = await prisma.seoWritingVersion.count({ where: { document: { siteId } } });
  return { documents: 3, versions };
}
