/**
 * Outil de lecture des BACKLINKS d'un site : `lire_backlinks` (vues `resume`, `domaines`, `liens`, `desaveux`).
 *
 * LECTURE SEULE : instantanés déjà enregistrés (`SeoBacklinkSnapshot`), aucun appel DataForSEO, aucun relevé payant. Les règles de
 * calcul sont celles de l'écran (autorité = rang / 10, part de dofollow : `backlinks/authority.ts`, relecture des répartitions :
 * `snapshot-codec.ts`, fonctions pures). Les URL et ancres sont du texte tiers, coupées.
 */
import { z } from "zod";
import { authorityFromRank, dofollowPercent } from "@/lib/seo/backlinks/authority";
import { parseDistributions } from "@/lib/seo/backlinks/snapshot-codec";
import { definirOutil, reussite, type ContexteOutil, type ResultatExecution } from "../contrat";

/** Données d'un résultat : objet JSON compact (les formes varient selon la vue demandée). */
type Donnees = Record<string, unknown>;
import { extrait, jourIso, listeBornee, resoudreSite, schemaLimite, schemaSiteIdFacultatif, valeurBornee, variationPct } from "./communs";

type Prisma = ContexteOutil["prisma"];

const VUES = ["resume", "domaines", "liens", "desaveux"] as const;
const LIMITE_DEFAUT = 10;
const LIMITE_MAX = 20;
/** Taille des listes « nouveaux » et « perdus » (le résultat reste sous la limite de taille). */
const LIMITE_SECONDAIRE = 6;
/** Domaines ou liens lus par instantané pour comparer deux instantanés (au-delà : comparaison approximative). */
const LECTURE_COMPARAISON_MAX = 4000;
const JOURS_RECENTS = 30;

const domaineCle = (d: string): string => d.trim().toLowerCase().replace(/^www\./, "");

function cheminLien(url: string, max = 70): string | null {
  return extrait(url.replace(/^https?:\/\/(www\.)?/i, ""), max);
}

interface Instantane {
  id: string;
  date: string;
  totalBacklinks: number;
  referringDomains: number;
  dofollow: number;
  nofollow: number;
  domainRank: number | null;
  breakdown: string;
}

const resumeInstantane = (s: Instantane) => ({
  id: s.id,
  date: s.date,
  liensTotal: s.totalBacklinks,
  domainesReferents: s.referringDomains,
  dofollow: s.dofollow,
  nofollow: s.nofollow,
  partDofollowPct: dofollowPercent(s.dofollow, s.nofollow),
  autorite: authorityFromRank(s.domainRank),
});

async function instantanes(prisma: Prisma, siteId: string, nombre: number): Promise<Instantane[]> {
  return prisma.seoBacklinkSnapshot.findMany({
    where: { siteId },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: nombre,
    select: { id: true, date: true, totalBacklinks: true, referringDomains: true, dofollow: true, nofollow: true, domainRank: true, breakdown: true },
  });
}

async function domainesDe(prisma: Prisma, snapshotId: string): Promise<{ domaines: Map<string, { domain: string; rank: number | null; backlinks: number; firstSeen: string | null; country: string | null }>; approximatif: boolean }> {
  const lignes = await prisma.seoReferringDomain.findMany({
    where: { snapshotId },
    select: { domain: true, rank: true, backlinks: true, firstSeen: true, country: true },
    orderBy: [{ rank: "desc" }, { domain: "asc" }],
    take: LECTURE_COMPARAISON_MAX,
  });
  const domaines = new Map(lignes.map((l) => [domaineCle(l.domain), l]));
  return { domaines, approximatif: lignes.length >= LECTURE_COMPARAISON_MAX };
}

async function liensDe(prisma: Prisma, snapshotId: string) {
  const lignes = await prisma.seoBacklink.findMany({
    where: { snapshotId },
    select: { sourceUrl: true, targetUrl: true, anchor: true, dofollow: true, firstSeen: true, lastSeen: true, sourceRank: true },
    orderBy: [{ sourceRank: "desc" }, { id: "asc" }],
    take: LECTURE_COMPARAISON_MAX,
  });
  const nettoyer = (u: string) => u.replace(/\s+/g, "").replace(/#.*$/, "");
  const liens = new Map(lignes.map((l) => [`${nettoyer(l.sourceUrl)}\u0000${nettoyer(l.targetUrl)}`, l]));
  return { liens, approximatif: lignes.length >= LECTURE_COMPARAISON_MAX };
}

export const lireBacklinks = definirOutil({
  nom: "lire_backlinks",
  groupe: "concurrence-visibilite",
  libelle: "Backlinks d'un site",
  description:
    "Liens entrants (backlinks) d'UN site d'après les instantanés déjà enregistrés (aucun relevé payant n'est lancé). `vue` choisit le détail : " +
    "« resume » = dernier instantané (liens, domaines référents, dofollow / nofollow, autorité 0-100), évolution depuis l'instantané précédent, " +
    "liens et domaines vus pour la première fois dans les 30 derniers jours, courbe des 6 derniers instantanés, ancres les plus fréquentes ; " +
    "« domaines » = domaines référents principaux (rang, nombre de liens, première apparition) avec nouveaux et perdus depuis l'instantané précédent ; " +
    "« liens » = liens nouveaux et perdus depuis l'instantané précédent, puis liens les mieux classés (source, cible, ancre, dofollow) ; " +
    "« desaveux » = liens et domaines désavoués (fichier de désaveu ; chaque entrée porte son `id`, l'entryId qu'attend supprimer_entree_desaveu (groupe suppressions, via charger_outils)). À utiliser pour « combien de backlinks gagnés ce mois-ci ? ». " +
    "`siteId` : id du site (lister_sites) ; null = site de la conversation. " +
    `\`limite\` : taille de la liste principale (1 à ${LIMITE_MAX}) ; null = ${LIMITE_DEFAUT} (les listes « nouveaux » et « perdus » montrent au plus ${LIMITE_SECONDAIRE} éléments, le total est donné). Les comparaisons sont approximatives quand un instantané ne garde ` +
    "qu'une partie des liens (champ `approximatif`). Si aucun instantané n'existe, la réponse est vide : un relevé se lance depuis l'écran Backlinks.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    vue: z.enum(VUES).nullable().describe("resume, domaines, liens ou desaveux ; null = resume."),
    limite: schemaLimite(LIMITE_MAX, LIMITE_DEFAUT),
  }),
  resumer: (e) => `Backlinks du site ${e.siteId ?? "de la conversation"} (${e.vue ?? "resume"})`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const vue = e.vue ?? "resume";
    const limite = valeurBornee(e.limite, LIMITE_DEFAUT, LIMITE_MAX);
    const identite = { id: site.id, nom: site.nom, domaine: site.domaine };
    const prisma = ctx.prisma;

    if (vue === "desaveux") {
      const [total, parType, lignes] = await Promise.all([
        prisma.seoDisavow.count({ where: { siteId: site.id } }),
        prisma.seoDisavow.groupBy({ by: ["type"], where: { siteId: site.id }, _count: { _all: true } }),
        prisma.seoDisavow.findMany({ where: { siteId: site.id }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: limite, select: { id: true, type: true, value: true, note: true, createdAt: true } }),
      ]);
      const nombre = (t: string) => parType.find((x) => x.type === t)?._count._all ?? 0;
      return reussite(
        {
          site: identite,
          vue,
          total,
          domaines: nombre("domain"),
          urls: nombre("url"),
          desaveux: listeBornee(
            lignes.map((l) => ({ id: l.id, type: l.type, valeur: extrait(l.value, 150), motif: extrait(l.note, 150), ajouteLe: l.createdAt.toISOString() })),
            total,
          ),
        },
        total === 0 ? "Aucun désaveu" : `${total} désaveu(x) : ${nombre("domain")} domaine(s), ${nombre("url")} URL`,
      );
    }

    const recents = await instantanes(prisma, site.id, 6);
    const dernier = recents[0];
    if (!dernier) {
      return reussite({ site: identite, vue, instantane: null, note: "Aucun relevé de backlinks n'a encore été enregistré pour ce site." }, "Aucun instantané de backlinks");
    }
    const precedent = recents[1] ?? null;
    const evolution = precedent
      ? {
          precedentLe: precedent.date,
          liens: dernier.totalBacklinks - precedent.totalBacklinks,
          liensVariationPct: variationPct(dernier.totalBacklinks, precedent.totalBacklinks),
          domainesReferents: dernier.referringDomains - precedent.referringDomains,
          domainesVariationPct: variationPct(dernier.referringDomains, precedent.referringDomains),
          autorite: authorityFromRank(dernier.domainRank) !== null && authorityFromRank(precedent.domainRank) !== null ? (authorityFromRank(dernier.domainRank) as number) - (authorityFromRank(precedent.domainRank) as number) : null,
        }
      : null;

    if (vue === "resume") {
      const depuis = jourIso(new Date(ctx.maintenant().getTime() - (JOURS_RECENTS - 1) * 86_400_000));
      const [liensRecents, domainesRecents] = await Promise.all([
        prisma.seoBacklink.count({ where: { snapshotId: dernier.id, firstSeen: { gte: depuis } } }),
        prisma.seoReferringDomain.count({ where: { snapshotId: dernier.id, firstSeen: { gte: depuis } } }),
      ]);
      const repartitions = parseDistributions(dernier.breakdown);
      return reussite(
        {
          site: identite,
          vue,
          instantane: resumeInstantane(dernier),
          evolution,
          vusPourLaPremiereFoisSur30Jours: { depuis, liens: liensRecents, domainesReferents: domainesRecents },
          courbe: recents.map((s) => ({ date: s.date, liens: s.totalBacklinks, domainesReferents: s.referringDomains, autorite: authorityFromRank(s.domainRank) })).reverse(),
          ancresLesPlusFrequentes: (repartitions?.topAnchors ?? []).slice(0, Math.min(limite, 10)).map((a) => ({ ancre: extrait(a.anchor, 80), categorie: a.category, liens: a.backlinks, domainesReferents: a.referringDomains })),
          repartitionDesAncres: (repartitions?.anchors ?? []).map((a) => ({ categorie: a.category, liens: a.backlinks, partPct: a.percent })),
          liensCassesVersLeSite: repartitions?.brokenBacklinks ?? null,
          approximatif: repartitions ? repartitions.truncated.backlinks || repartitions.truncated.referringDomains : null,
          note: "Les liens et domaines « vus pour la première fois » ne couvrent que ceux gardés dans l'instantané ; le total officiel est `instantane.liensTotal`.",
        },
        `${dernier.totalBacklinks} lien(s) depuis ${dernier.referringDomains} domaine(s) au ${dernier.date}${evolution ? `, ${evolution.liens >= 0 ? "+" : ""}${evolution.liens} lien(s) depuis le ${evolution.precedentLe}` : ""}`,
      );
    }

    if (vue === "domaines") {
      const [actuels, avant] = await Promise.all([domainesDe(prisma, dernier.id), precedent ? domainesDe(prisma, precedent.id) : Promise.resolve(null)]);
      const mise = (d: { domain: string; rank: number | null; backlinks: number; firstSeen: string | null; country: string | null }) => ({ domaine: extrait(d.domain, 80), autorite: authorityFromRank(d.rank), liens: d.backlinks, premiereApparition: d.firstSeen, pays: d.country });
      const nouveaux = avant ? [...actuels.domaines].filter(([k]) => !avant.domaines.has(k)).map(([, v]) => v) : [];
      const perdus = avant ? [...avant.domaines].filter(([k]) => !actuels.domaines.has(k)).map(([, v]) => v) : [];
      return reussite(
        {
          site: identite,
          vue,
          instantane: resumeInstantane(dernier),
          domainesPrincipaux: listeBornee([...actuels.domaines.values()].slice(0, limite).map(mise), dernier.referringDomains),
          nouveauxDepuisLePrecedent: avant ? { precedentLe: precedent?.date ?? null, ...listeBornee(nouveaux.slice(0, LIMITE_SECONDAIRE).map(mise), nouveaux.length) } : null,
          perdusDepuisLePrecedent: avant ? { precedentLe: precedent?.date ?? null, ...listeBornee(perdus.slice(0, LIMITE_SECONDAIRE).map(mise), perdus.length) } : null,
          approximatif: actuels.approximatif || (avant?.approximatif ?? false),
        },
        `${dernier.referringDomains} domaine(s) référent(s)${avant ? `, ${nouveaux.length} nouveau(x) et ${perdus.length} perdu(s) depuis le ${precedent?.date}` : ""}`,
      );
    }

    // vue « liens »
    const [actuels, avant, total] = await Promise.all([liensDe(prisma, dernier.id), precedent ? liensDe(prisma, precedent.id) : Promise.resolve(null), prisma.seoBacklink.count({ where: { snapshotId: dernier.id } })]);
    const mise = (l: { sourceUrl: string; targetUrl: string; anchor: string | null; dofollow: boolean; firstSeen: string | null; lastSeen: string | null; sourceRank: number | null }) => ({
      source: cheminLien(l.sourceUrl),
      cible: cheminLien(l.targetUrl),
      ancre: extrait(l.anchor, 60),
      dofollow: l.dofollow,
      autoriteSource: authorityFromRank(l.sourceRank),
      premiereApparition: l.firstSeen,
      derniereApparition: l.lastSeen,
    });
    const nouveaux = avant ? [...actuels.liens].filter(([k]) => !avant.liens.has(k)).map(([, v]) => v) : [];
    const perdus = avant ? [...avant.liens].filter(([k]) => !actuels.liens.has(k)).map(([, v]) => v) : [];
    return reussite(
      {
        site: identite,
        vue,
        instantane: resumeInstantane(dernier),
        liensEnregistres: total,
        liensLesMieuxClasses: listeBornee([...actuels.liens.values()].slice(0, limite).map(mise), total),
        nouveauxDepuisLePrecedent: avant ? { precedentLe: precedent?.date ?? null, ...listeBornee(nouveaux.slice(0, LIMITE_SECONDAIRE).map(mise), nouveaux.length) } : null,
        perdusDepuisLePrecedent: avant ? { precedentLe: precedent?.date ?? null, ...listeBornee(perdus.slice(0, LIMITE_SECONDAIRE).map(mise), perdus.length) } : null,
        approximatif: actuels.approximatif || (avant?.approximatif ?? false),
        note: "Un instantané ne garde qu'une partie des liens (les mieux classés) : nouveaux et perdus sont une estimation. " + `Total officiel : ${dernier.totalBacklinks}.`,
      },
      `${total} lien(s) enregistré(s)${avant ? `, ${nouveaux.length} nouveau(x) et ${perdus.length} perdu(s) depuis le ${precedent?.date}` : ""}`,
    );
  },
});
