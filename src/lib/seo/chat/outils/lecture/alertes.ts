/**
 * Outils de lecture « alertes » du chat : `lire_alertes_seo` (SeoAlert, par site) et `lire_alertes_systeme` (AlertLog + battement du
 * worker). Lecture seule, Prisma injecté. Les textes de message envoyés par WhatsApp (`AlertLog.text`) ne sont JAMAIS lus.
 */
import { z } from "zod";
import { appearedAtOf, DEFAULT_SITE_ALERT_SETTINGS } from "@/lib/seo/alerts/types";
import { definirOutil, reussite } from "../contrat";
import { extrait, filtreSite, indexSites, iso, listeBornee, schemaJours, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";

const LIMITE_ALERTES_DEFAUT = 15;
const LIMITE_ALERTES_MAX = 25;

/** Même seuil que l'écran d'accueil (`HEARTBEAT_TIMEOUT_MS` de src/lib/dashboard.ts) : sans battement depuis 5 minutes, le worker est hors ligne. */
const SEUIL_HORS_LIGNE_MS = 5 * 60_000;

// ── lire_alertes_seo ──────────────────────────────────────────

export const lireAlertesSeo = definirOutil({
  nom: "lire_alertes_seo",
  groupe: "alertes-rapports",
  libelle: "Alertes SEO",
  description:
    "Lit les alertes SEO des sites (chute de position, page en erreur, baisse de trafic, nouveau problème bloquant, concurrent passé devant, cannibalisation possible…). " +
    "Renvoie le nombre d'alertes par type et par gravité (critical, warning, info), puis une liste bornée (id, site, type, gravité, titre court, " +
    "dates de premier et dernier constat, statut) triée de la plus récemment vue à la plus ancienne, et le nombre de règles d'alerte " +
    "personnalisées actives. Quand un seul site est visé (siteId ou site de la conversation), renvoie aussi `regles` (règles personnalisées d'alerte de positions avec leur identifiant : " +
    "ce sont ceux qu'attendent modifier_regle_alerte et supprimer_regle_alerte (groupe suppressions, via charger_outils), champ regleId) et `reglages` (réglages d'alertes du site, ceux que modifie regler_alertes_site). " +
    "Chaque alerte porte son id et son siteId (marquer_alerte_traitee : alerteId, siteId). Par défaut : alertes OUVERTES (statut OPEN) de tous les sites, ou du site de la conversation. " +
    "`siteId` : id d'un site (voir lister_sites), null = tous les sites visibles. `statut` : OPEN, SEEN (vue), RESOLVED, ou TOUTES ; null = OPEN. " +
    "`gravite` : critical, warning, info ; null = toutes. `jours` : ne garde que les alertes revues depuis N jours ; null = sans limite de date. " +
    "Pour traiter une alerte, enchaîner avec les outils du site concerné.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    statut: z.enum(["OPEN", "SEEN", "RESOLVED", "TOUTES"]).nullable().describe("Statut des alertes : OPEN (ouvertes), SEEN (vues), RESOLVED (résolues) ou TOUTES ; null = OPEN."),
    gravite: z.enum(["critical", "warning", "info"]).nullable().describe("Gravité cherchée ; null = toutes les gravités."),
    jours: schemaJours(366, 30).describe("Ne garde que les alertes revues au cours des N derniers jours (1 à 366) ; null = aucune limite de date."),
    limite: schemaLimite(LIMITE_ALERTES_MAX, LIMITE_ALERTES_DEFAUT),
  }),
  resumer: (e) => `Alertes SEO ${e.statut ?? "OPEN"}${e.gravite ? ` (${e.gravite})` : ""}`,
  executer: async (e, ctx) => {
    const siteId = siteDePortee(ctx, e.siteId);
    const statut = e.statut ?? "OPEN";
    const limite = valeurBornee(e.limite, LIMITE_ALERTES_DEFAUT, LIMITE_ALERTES_MAX);
    // Import différé : ce module ouvre la base à l'import, ce que le registre des outils ne doit pas faire.
    const { lastSeenOf } = await import("@/lib/seo/alerts/queries");
    const depuis = e.jours === null ? null : new Date(ctx.maintenant().getTime() - valeurBornee(e.jours, 30, 366) * 86_400_000);
    const where = {
      ...filtreSite(siteId),
      ...(statut === "TOUTES" ? {} : { status: statut }),
      ...(e.gravite ? { severity: e.gravite } : {}),
      // Comme l'écran (`lastSeenOf`) : une alerte résolue date au plus tard de sa résolution.
      ...(depuis ? { lastSeenAt: { gte: depuis }, NOT: { status: "RESOLVED", resolvedAt: { not: null, lt: depuis } } } : {}),
    };
    // Tri sur la dernière constatation affichée : colonnes légères de toutes les alertes filtrées, puis les seules lignes gardées.
    const legeres = await ctx.prisma.seoAlert.findMany({ where, select: { id: true, status: true, lastSeenAt: true, resolvedAt: true } });
    const ids = legeres
      .sort((a, b) => lastSeenOf(b).getTime() - lastSeenOf(a).getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limite)
      .map((a) => a.id);
    const [alertes, total, groupes, regles, sites, lignesRegles, lignesReglages] = await Promise.all([
      ctx.prisma.seoAlert.findMany({
        where: { id: { in: ids } },
        select: { id: true, siteId: true, kind: true, severity: true, status: true, title: true, subject: true, detail: true, firstSeenAt: true, lastSeenAt: true, resolvedAt: true },
      }),
      ctx.prisma.seoAlert.count({ where }),
      ctx.prisma.seoAlert.groupBy({ by: ["kind", "severity"], where, _count: { _all: true } }),
      ctx.prisma.seoAlertRule.count({ where: { ...filtreSite(siteId), enabled: true } }),
      indexSites(ctx),
      siteId ? ctx.prisma.seoAlertRule.findMany({ where: { siteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 20 }) : Promise.resolve(null),
      siteId ? ctx.prisma.seoSiteAlertSettings.findUnique({ where: { siteId } }) : Promise.resolve(null),
    ]);
    const parGravite: Record<string, number> = {};
    const parType: Record<string, number> = {};
    const parTypeEtGravite: Array<{ type: string; gravite: string; nombre: number }> = [];
    for (const g of groupes) {
      parGravite[g.severity] = (parGravite[g.severity] ?? 0) + g._count._all;
      parType[g.kind] = (parType[g.kind] ?? 0) + g._count._all;
      parTypeEtGravite.push({ type: g.kind, gravite: g.severity, nombre: g._count._all });
    }
    const liste = listeBornee(
      alertes.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map((a) => ({
        id: a.id,
        siteId: a.siteId,
        type: a.kind,
        gravite: a.severity,
        statut: a.status,
        titre: extrait(a.title, 100),
        sujet: extrait(a.subject, 60),
        premierConstat: iso(appearedAtOf(a)),
        dernierConstat: iso(lastSeenOf(a)),
        ...(a.resolvedAt ? { resolueLe: iso(a.resolvedAt) } : {}),
      })),
      total,
    );
    return reussite(
      {
        filtres: { siteId, statut, gravite: e.gravite, jours: e.jours },
        total: liste.total,
        affiches: liste.affiches,
        tronque: liste.tronque,
        parGravite,
        parType,
        parTypeEtGravite,
        reglesPersonnaliseesActives: regles,
        ...(lignesRegles
          ? {
              regles: lignesRegles.map((r) => ({
                id: r.id,
                nom: extrait(r.name, 80),
                cible: r.target,
                motCleId: r.keywordId,
                etiquette: extrait(r.tag, 40),
                condition: r.condition,
                seuil: r.threshold,
                appareil: r.device,
                actif: r.enabled,
              })),
            }
          : {}),
        ...(siteId
          ? {
              reglages: {
                ...DEFAULT_SITE_ALERT_SETTINGS,
                ...(lignesReglages
                  ? {
                      enabled: lignesReglages.enabled,
                      pageError: lignesReglages.pageError,
                      positionDrop: lignesReglages.positionDrop,
                      leaveTop10: lignesReglages.leaveTop10,
                      newKeywords: lignesReglages.newKeywords,
                      trafficDrop: lignesReglages.trafficDrop,
                      newBlockingIssue: lignesReglages.newBlockingIssue,
                      competitorAhead: lignesReglages.competitorAhead,
                      cannibalisation: lignesReglages.cannibalisation,
                      weeklyDigest: lignesReglages.weeklyDigest,
                      taskReminders: lignesReglages.taskReminders,
                      positionDropPlaces: lignesReglages.positionDropPlaces,
                      cannibalisationPlaces: lignesReglages.cannibalisationPlaces,
                      trafficDropPct: lignesReglages.trafficDropPct,
                      trafficMinClicks: lignesReglages.trafficMinClicks,
                      newKeywordMinImpressions: lignesReglages.newKeywordMinImpressions,
                      priorityTag: extrait(lignesReglages.priorityTag, 40),
                    }
                  : {}),
              },
            }
          : {}),
        sites: Object.fromEntries([...new Set(liste.elements.map((a) => a.siteId))].map((id) => [id, sites.get(id)?.nom ?? null])),
        alertes: liste.elements,
      },
      `${liste.total} alerte(s) SEO (${statut})${parGravite.critical ? `, dont ${parGravite.critical} critique(s)` : ""}`,
    );
  },
});

// ── lire_alertes_systeme ──────────────────────────────────────

export const lireAlertesSysteme = definirOutil({
  nom: "lire_alertes_systeme",
  groupe: "alertes-rapports",
  libelle: "Alertes système et battement du worker",
  description:
    "Lit les alertes SYSTÈME envoyées par le tableau de bord (e-mail reçu, tâche en erreur, serveur hors ligne, CI en échec, projet à l'arrêt, " +
    "carte en retard, récapitulatif…) : type, statut d'envoi (SENT envoyée, FAILED échec d'envoi), nombre de tentatives, date. " +
    "Le texte des messages n'est jamais renvoyé. Renvoie aussi le BATTEMENT du serveur de travail (worker/OpenClaw) : dernier battement, état de santé " +
    "(ONLINE, BUSY, ERROR, ou OFFLINE sans battement depuis plus de 5 minutes), retard en secondes, charge CPU/mémoire/disque. " +
    "`jours` : fenêtre des alertes (défaut 7, max 90). `statut` : SENT ou FAILED ; null = tous. Pour les alertes SEO d'un site, utiliser lire_alertes_seo.",
  genre: "LECTURE",
  schema: z.object({
    jours: schemaJours(90, 7),
    statut: z.enum(["SENT", "FAILED"]).nullable().describe("Statut d'envoi : SENT (envoyée) ou FAILED (échec d'envoi) ; null = tous."),
    limite: schemaLimite(LIMITE_ALERTES_MAX, LIMITE_ALERTES_DEFAUT),
  }),
  resumer: (e) => `Alertes système des ${valeurBornee(e.jours, 7, 90)} derniers jours`,
  executer: async (e, ctx) => {
    const maintenant = ctx.maintenant();
    const jours = valeurBornee(e.jours, 7, 90);
    const limite = valeurBornee(e.limite, LIMITE_ALERTES_DEFAUT, LIMITE_ALERTES_MAX);
    const where = { createdAt: { gte: new Date(maintenant.getTime() - jours * 86_400_000) }, ...(e.statut ? { status: e.statut } : {}) };
    const [alertes, total, parType, battements] = await Promise.all([
      // `text` (message WhatsApp) et `error` (réponse du fournisseur) ne sont volontairement pas lus.
      ctx.prisma.alertLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: limite, select: { id: true, kind: true, status: true, attempts: true, createdAt: true, updatedAt: true } }),
      ctx.prisma.alertLog.count({ where }),
      ctx.prisma.alertLog.groupBy({ by: ["kind", "status"], where, _count: { _all: true } }),
      ctx.prisma.systemHeartbeat.findMany({ orderBy: { receivedAt: "desc" }, take: 20, select: { source: true, status: true, cpuPercent: true, memPercent: true, diskPercent: true, message: true, receivedAt: true } }),
    ]);

    // Un battement par source (le plus récent), comme l'écran d'accueil.
    const derniers = new Map<string, (typeof battements)[number]>();
    for (const b of battements) if (!derniers.has(b.source)) derniers.set(b.source, b);
    const sources = [...derniers.values()].slice(0, 5).map((b, rang) => {
      const retardMs = Math.max(0, maintenant.getTime() - b.receivedAt.getTime());
      const horsLigne = b.source !== "demo" && retardMs > SEUIL_HORS_LIGNE_MS;
      return {
        // La source peut nommer l'infrastructure ou un autre site : libellé neutre en conversation de site.
        source: ctx.siteId ? `serveur de travail ${rang + 1}` : b.source,
        etat: horsLigne ? "OFFLINE" : b.status,
        dernierBattement: iso(b.receivedAt),
        retardSecondes: Math.round(retardMs / 1000),
        cpuPourcent: b.cpuPercent,
        memoirePourcent: b.memPercent,
        disquePourcent: b.diskPercent,
        // Texte libre du worker : peut citer un autre site, donc réservé à la discussion générale.
        message: ctx.siteId ? null : extrait(b.message, 120),
      };
    });

    const liste = listeBornee(
      alertes.map((a) => ({ id: a.id, type: a.kind, statut: a.status, tentatives: a.attempts, creeeLe: iso(a.createdAt), miseAJourLe: iso(a.updatedAt) })),
      total,
    );
    const echecs = parType.filter((g) => g.status === "FAILED").reduce((s, g) => s + g._count._all, 0);
    return reussite(
      {
        periode: { jours, depuis: iso(new Date(maintenant.getTime() - jours * 86_400_000)) },
        total: liste.total,
        affiches: liste.affiches,
        tronque: liste.tronque,
        echecsEnvoi: echecs,
        parTypeEtStatut: parType.map((g) => ({ type: g.kind, statut: g.status, nombre: g._count._all })),
        alertes: liste.elements,
        worker: { aucunBattement: sources.length === 0, sources },
      },
      `${liste.total} alerte(s) système sur ${jours} jour(s), ${echecs} échec(s) d'envoi ; worker ${sources[0] ? sources[0].etat : "sans battement"}`,
    );
  },
});
