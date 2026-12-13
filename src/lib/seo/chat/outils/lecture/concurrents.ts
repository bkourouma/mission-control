/**
 * Outil de lecture des CONCURRENTS d'un site : `lire_concurrents` (vues `resume`, `historique`, `pages`).
 *
 * LECTURE SEULE : concurrents suivis (`SiteCompetitor`), instantanés mensuels déjà enregistrés (`SeoCompetitorSnapshot`) et pages
 * concurrentes repérées par la veille des sitemaps (`SeoCompetitorPage`). Aucun appel DataForSEO / Labs, aucune veille lancée.
 * Titres et adresses de pages concurrentes = texte tiers, coupés.
 */
import { z } from "zod";
import { definirOutil, reussite, type ResultatExecution } from "../contrat";

/** Données d'un résultat : objet JSON compact (les formes varient selon la vue demandée). */
type Donnees = Record<string, unknown>;
import { arrondi, extrait, iso, listeBornee, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, valeurBornee, variationPct } from "./communs";

const VUES = ["resume", "historique", "pages"] as const;
const LIMITE_DEFAUT = 10;
const LIMITE_MAX = 20;
/** Concurrents détaillés par mois dans la vue « historique » (6 mois chacun : la réponse reste compacte). */
const HISTORIQUE_CONCURRENTS_MAX = 5;
const PAGES_PAR_CONCURRENT_MAX = 10;
const JOURS_DEFAUT = 30;
const JOURS_MAX = 180;
const MOIS_HISTORIQUE = 6;
const CONCURRENTS_MAX = 50;

const domaineCle = (d: string): string => d.trim().toLowerCase().replace(/^www\./, "");

function adresseCourte(url: string, max = 120): string | null {
  return extrait(url.replace(/^https?:\/\/(www\.)?/i, ""), max);
}

interface InstantaneConcurrent {
  domain: string;
  month: string;
  organicTraffic: number | null;
  keywordsCount: number | null;
  top3: number | null;
  top10: number | null;
  authority: number | null;
  referringDomains: number | null;
}

const mesures = (s: InstantaneConcurrent) => ({
  mois: s.month,
  traficOrganiqueEstime: arrondi(s.organicTraffic, 0),
  motsClesPositionnes: s.keywordsCount,
  top3: s.top3,
  top10: s.top10,
  autorite: s.authority,
  domainesReferents: s.referringDomains,
});

export const lireConcurrents = definirOutil({
  nom: "lire_concurrents",
  groupe: "concurrence-visibilite",
  libelle: "Concurrents d'un site",
  description:
    "Concurrents suivis d'UN site et leurs chiffres enregistrés. `vue` : « resume » = liste des concurrents avec leur dernier instantané mensuel " +
    "(trafic organique estimé, mots-clés positionnés, top 3 / top 10, autorité 0-100, domaines référents), variation depuis le mois précédent, " +
    "nombre de pages concurrentes repérées et état de la veille du sitemap ; « historique » = les 6 derniers mois d'instantanés (un concurrent " +
    "précis avec `domaine`, sinon tous) ; « pages » = pages concurrentes nouvellement apparues dans leur sitemap sur `jours` jours (domaine, " +
    "adresse courte, titre, date) : utile pour savoir ce que publient les concurrents. `siteId` : id du site (lister_sites) ; null = site de la " +
    "conversation. `domaine` : domaine d'un concurrent (ex. « concurrent.com »), null = tous. " +
    `\`limite\` : taille des listes (1 à ${LIMITE_MAX}, 5 au plus pour la vue historique) ; null = ${LIMITE_DEFAUT}. \`jours\` : fenêtre de la vue « pages » (1 à ${JOURS_MAX}) ; null = ${JOURS_DEFAUT}. ` +
    "Chaque concurrent (vues resume et historique) porte son `id` : c'est le concurrentId qu'attend retirer_concurrent. " +
    "L'écart de mots-clés (mots-clés des concurrents que le site n'a pas) n'est pas enregistré : il se calcule à la demande depuis l'écran Concurrents " +
    "(appel payant), cet outil ne le fournit pas. Aucune collecte n'est lancée : un mois sans instantané reste vide.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    vue: z.enum(VUES).nullable().describe("resume, historique ou pages ; null = resume."),
    domaine: z.string().min(1).max(120).nullable().describe("Domaine d'un concurrent suivi (sans https:// ni www.) pour filtrer ; null = tous les concurrents."),
    jours: schemaJours(JOURS_MAX, JOURS_DEFAUT),
    limite: schemaLimite(LIMITE_MAX, LIMITE_DEFAUT),
  }),
  resumer: (e) => `Concurrents du site ${e.siteId ?? "de la conversation"} (${e.vue ?? "resume"})`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const vue = e.vue ?? "resume";
    const limite = valeurBornee(e.limite, LIMITE_DEFAUT, LIMITE_MAX);
    const jours = valeurBornee(e.jours, JOURS_DEFAUT, JOURS_MAX);
    const filtre = e.domaine ? domaineCle(e.domaine) : null;
    const identite = { id: site.id, nom: site.nom, domaine: site.domaine };
    const prisma = ctx.prisma;
    const filtreDomaine = filtre ? { domain: filtre } : {};

    const [totalConcurrents, concurrents] = await Promise.all([
      prisma.siteCompetitor.count({ where: { siteId: site.id, ...filtreDomaine } }),
      prisma.siteCompetitor.findMany({
        where: { siteId: site.id, ...filtreDomaine },
        orderBy: [{ domain: "asc" }],
        take: vue === "pages" ? CONCURRENTS_MAX : vue === "historique" ? Math.min(limite, HISTORIQUE_CONCURRENTS_MAX) : limite,
        select: { id: true, domain: true, name: true, sitemapCheckedAt: true, sitemapStatus: true },
      }),
    ]);

    if (vue === "pages") {
      const depuis = new Date(ctx.maintenant().getTime() - jours * 86_400_000);
      const filtrePages = { siteId: site.id, ...filtreDomaine, firstSeenAt: { gte: depuis } };
      const [total, parDomaine, pages] = await Promise.all([
        prisma.seoCompetitorPage.count({ where: filtrePages }),
        prisma.seoCompetitorPage.groupBy({ by: ["domain"], where: filtrePages, _count: { _all: true }, orderBy: { _count: { id: "desc" } }, take: PAGES_PAR_CONCURRENT_MAX }),
        prisma.seoCompetitorPage.findMany({ where: filtrePages, orderBy: [{ firstSeenAt: "desc" }, { id: "desc" }], take: limite, select: { domain: true, url: true, title: true, firstSeenAt: true } }),
      ]);
      return reussite(
        {
          site: identite,
          vue,
          periode: { depuis: depuis.toISOString(), jours },
          nouvellesPagesParConcurrent: parDomaine.map((d) => ({ domaine: d.domain, pages: d._count._all })),
          nouvellesPages: listeBornee(
            pages.map((p) => ({ domaine: p.domain, page: adresseCourte(p.url), titre: extrait(p.title, 200), apparueLe: iso(p.firstSeenAt) })),
            total,
          ),
          note: total === 0 ? "Aucune nouvelle page concurrente repérée sur la période (la veille des sitemaps s'active par concurrent)." : null,
        },
        `${total} nouvelle(s) page(s) concurrente(s) sur ${jours} jour(s)`,
      );
    }

    const domaines = concurrents.map((c) => c.domain);
    if (domaines.length === 0) {
      return reussite({ site: identite, vue, concurrents: listeBornee([], totalConcurrents), note: "Aucun concurrent suivi pour ce site (ou aucun ne correspond au domaine demandé)." }, "Aucun concurrent suivi");
    }

    // Une requête bornée par concurrent (au plus `limite` concurrents) : chacun garde ses propres derniers mois.
    const nombreMois = vue === "historique" ? MOIS_HISTORIQUE : 2;
    const lots = await Promise.all(
      domaines.map((domain) =>
        prisma.seoCompetitorSnapshot.findMany({
          where: { siteId: site.id, domain },
          orderBy: { month: "desc" },
          take: nombreMois,
          select: { domain: true, month: true, organicTraffic: true, keywordsCount: true, top3: true, top10: true, authority: true, referringDomains: true },
        }),
      ),
    );
    const instantanes = lots.flat();
    const parDomaine = new Map<string, InstantaneConcurrent[]>(lots.map((l, i) => [domaines[i] as string, l]));

    if (vue === "historique") {
      const elements = concurrents.map((c) => ({ id: c.id, domaine: c.domain, nom: extrait(c.name, 80), mois: (parDomaine.get(c.domain) ?? []).slice(0, MOIS_HISTORIQUE).map(mesures).reverse() }));
      const total = instantanes.length;
      return reussite(
        { site: identite, vue, concurrents: listeBornee(elements, totalConcurrents), instantanesLus: total, note: total === 0 ? "Aucun instantané mensuel enregistré pour ces concurrents." : null },
        `${elements.length} concurrent(s), ${total} instantané(s) mensuel(s)`,
      );
    }

    // vue « resume »
    const [pagesParDomaine, pagesRecentes] = await Promise.all([
      prisma.seoCompetitorPage.groupBy({ by: ["domain"], where: { siteId: site.id, domain: { in: domaines } }, _count: { _all: true } }),
      prisma.seoCompetitorPage.groupBy({ by: ["domain"], where: { siteId: site.id, domain: { in: domaines }, firstSeenAt: { gte: new Date(ctx.maintenant().getTime() - JOURS_DEFAUT * 86_400_000) } }, _count: { _all: true } }),
    ]);
    const nbPages = new Map(pagesParDomaine.map((p) => [p.domain, p._count._all]));
    const nbRecentes = new Map(pagesRecentes.map((p) => [p.domain, p._count._all]));
    const elements = concurrents.map((c) => {
      const [dernier, avant] = parDomaine.get(c.domain) ?? [];
      return {
        id: c.id,
        domaine: extrait(c.domain, 80),
        nom: extrait(c.name, 40),
        dernierInstantane: dernier ? mesures(dernier) : null,
        variationDepuisLeMoisPrecedent: dernier && avant ? { precedentMois: avant.month, traficPct: variationPct(dernier.organicTraffic, avant.organicTraffic), motsClesPct: variationPct(dernier.keywordsCount, avant.keywordsCount), top10Delta: dernier.top10 !== null && avant.top10 !== null ? dernier.top10 - avant.top10 : null, domainesReferentsDelta: dernier.referringDomains !== null && avant.referringDomains !== null ? dernier.referringDomains - avant.referringDomains : null } : null,
        pagesSurveillees: nbPages.get(c.domain) ?? 0,
        nouvellesPagesSur30Jours: nbRecentes.get(c.domain) ?? 0,
        veilleSitemap: { statut: c.sitemapStatus, controleLe: iso(c.sitemapCheckedAt) },
      };
    });
    const avecDonnees = elements.filter((x) => x.dernierInstantane !== null).length;
    return reussite(
      { site: identite, vue, concurrents: listeBornee(elements, totalConcurrents), concurrentsAvecInstantane: avecDonnees },
      `${totalConcurrents} concurrent(s) suivi(s), ${avecDonnees} avec un instantané mensuel`,
    );
  },
});
