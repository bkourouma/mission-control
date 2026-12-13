/**
 * Outil de LECTURE des rapports SEO planifiés (`SeoReport`) et de leurs exécutions (`SeoReportRun`).
 *
 * Lecture par `ctx.prisma` uniquement (aucune génération, aucun envoi). Les destinataires (`recipients`), les blocs de configuration,
 * le chemin du fichier PDF et le résumé rédigé ne sont JAMAIS lus : seulement la fréquence, l'état, les dates, la taille et un
 * motif d'échec court.
 */
import { z } from "zod";
import { definirOutil, reussite } from "../contrat";
import { extrait, filtreSite, indexSites, iso, listeBornee, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";

const STATUTS_EXECUTION = ["DRAFT", "READY", "SENT", "FAILED"] as const;
/** Rapports configurés renvoyés au plus. */
const RAPPORTS_MAX = 15;

export const lireRapportsSeo = definirOutil({
  nom: "lire_rapports_seo",
  groupe: "alertes-rapports",
  libelle: "Lecture des rapports SEO planifiés",
  description:
    "Rapports SEO configurés (nom, modèle, fréquence none (à la demande) / daily / weekly / monthly, période couverte, envoi automatique ou à la main, envoi par e-mail configuré ou non) " +
    "et leurs EXÉCUTIONS récentes (période couverte, statut Brouillon / Prêt / Envoyé / Échec, date d'envoi, taille du PDF, motif d'échec court). " +
    "À utiliser pour « quels rapports sont partis cette semaine ? », « un rapport a-t-il échoué ? », « quels rapports attendent un envoi à la main ? ». " +
    "Période par défaut : 30 jours (sur la date de création de l'exécution). Les destinataires ne sont jamais montrés. Filtre : statut d'exécution. " +
    "Chaque rapport porte son id et son siteId : ce sont ceux qu'attend supprimer_rapport_programme (groupe suppressions, via charger_outils) (rapportId, siteId). " +
    "Site : null = site de la conversation, sinon tous les sites.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    jours: schemaJours(180, 30),
    statut: z.enum(STATUTS_EXECUTION).nullable().describe("Ne lister que les exécutions de ce statut (DRAFT, READY, SENT, FAILED) ; null = tous."),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => `Rapports SEO${e.siteId ? ` du site ${e.siteId}` : ""}`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const jours = valeurBornee(e.jours, 30, 180);
    const limite = valeurBornee(e.limite, 10, 20);
    const du = new Date(ctx.maintenant().getTime() - jours * 86_400_000);
    const porteeSite = filtreSite(portee);
    const whereRuns = { ...porteeSite, createdAt: { gte: du }, ...(e.statut ? { status: e.statut } : {}) };

    const [rapports, nbRapports, executions, totalExecutions, parStatut, sites] = await Promise.all([
      ctx.prisma.seoReport.findMany({
        where: porteeSite,
        orderBy: [{ schedule: "asc" }, { name: "asc" }],
        take: RAPPORTS_MAX,
        select: { id: true, siteId: true, name: true, template: true, schedule: true, autoSend: true, periodPreset: true, senderAccountId: true, createdAt: true },
      }),
      ctx.prisma.seoReport.count({ where: porteeSite }),
      ctx.prisma.seoReportRun.findMany({
        where: whereRuns,
        orderBy: { createdAt: "desc" },
        take: limite,
        select: { id: true, reportId: true, siteId: true, periodStart: true, periodEnd: true, status: true, pdfBytes: true, error: true, sentAt: true, createdAt: true },
      }),
      ctx.prisma.seoReportRun.count({ where: whereRuns }),
      ctx.prisma.seoReportRun.groupBy({ by: ["status"], where: { ...porteeSite, createdAt: { gte: du } }, _count: { _all: true } }),
      indexSites(ctx),
    ]);

    // Dernière exécution de chaque rapport affiché (une seule requête bornée).
    const ids = rapports.map((r) => r.id);
    const dernieres = ids.length
      ? await ctx.prisma.seoReportRun.findMany({
          where: { reportId: { in: ids } },
          orderBy: { createdAt: "desc" },
          take: ids.length * 2,
          select: { reportId: true, status: true, createdAt: true, sentAt: true },
        })
      : [];
    const derniere = new Map<string, (typeof dernieres)[number]>();
    for (const d of dernieres) if (!derniere.has(d.reportId)) derniere.set(d.reportId, d);
    const noms = new Map(rapports.map((r) => [r.id, r.name]));

    const compte = Object.fromEntries(parStatut.map((g) => [g.status, g._count._all]));
    return reussite(
      {
        periode: { jours, depuis: iso(du) },
        rapports: listeBornee(
          rapports.map((r) => {
            const d = derniere.get(r.id);
            return {
              id: r.id,
              siteId: r.siteId,
              site: sites.get(r.siteId)?.nom ?? null,
              nom: extrait(r.name, 80),
              modele: r.template,
              frequence: r.schedule,
              periodeCouverte: r.periodPreset,
              envoiAutomatique: r.autoSend,
              envoiParEmailConfigure: r.senderAccountId !== null,
              derniereExecution: d ? { statut: d.status, creeeLe: iso(d.createdAt), envoyeLe: iso(d.sentAt) } : null,
            };
          }),
          nbRapports,
        ),
        executionsParStatut: compte,
        executions: listeBornee(
          executions.map((x) => ({
            id: x.id,
            rapportId: x.reportId,
            rapport: extrait(noms.get(x.reportId) ?? null, 80),
            site: sites.get(x.siteId)?.nom ?? null,
            periodeDu: x.periodStart,
            periodeAu: x.periodEnd,
            statut: x.status,
            envoyeLe: iso(x.sentAt),
            tailleOctetsPdf: x.pdfBytes,
            erreur: extrait(x.error, 150),
            creeLe: iso(x.createdAt),
          })),
          totalExecutions,
        ),
      },
      `${nbRapports} rapport(s) configuré(s), ${totalExecutions} exécution(s) sur ${jours} jours, ${compte.SENT ?? 0} envoyée(s), ${compte.FAILED ?? 0} en échec`,
    );
  },
});
