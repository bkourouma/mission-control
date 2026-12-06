import { prisma } from "@/lib/db";
import { getSiteIndexationStatus } from "@/lib/seo/indexation/read";
import { buildIndexationCandidates, INDEXATION_EVAL_KINDS } from "./indexation-eval";
import { loadOpenAlerts, reconcileAlerts } from "./store";

/**
 * Alertes « Page importante non indexée » (worker, toutes les 30 minutes). Pour chaque site actif, lit les inspections
 * Search Console DÉJÀ enregistrées (aucune inspection n'est déclenchée : quota Google), puis crée, met à jour ou résout les
 * alertes par `reconcileAlerts` (idempotent : un même constat n'est jamais dupliqué). L'envoi (WhatsApp, e-mail) reste
 * celui du moteur d'alertes, avec ses règles habituelles.
 *
 * Interrupteurs : l'interrupteur général du site et celui des « pages importantes en erreur » (pas d'interrupteur dédié,
 * schéma figé). Éteints : aucune alerte créée, et les alertes ouvertes de ce type sont résolues.
 *
 * Renvoie le nombre d'alertes créées, rouvertes ou résolues.
 */
export async function seoIndexationAlertsTick(deps: { now?: Date } = {}): Promise<number> {
  const now = deps.now ?? new Date();
  const sites = await prisma.site.findMany({
    where: { archivedAt: null },
    select: { id: true, alertSettings: { select: { enabled: true, pageError: true } } },
    orderBy: { createdAt: "asc" },
  });
  let changed = 0;
  for (const site of sites) {
    try {
      const active = !site.alertSettings || (site.alertSettings.enabled && site.alertSettings.pageError);
      if (!active) {
        const s = await reconcileAlerts({ siteId: site.id, kinds: INDEXATION_EVAL_KINDS, candidates: [], keepKeys: [], now });
        changed += s.created + s.reopened + s.resolved;
        continue;
      }
      const [status, openAlerts] = await Promise.all([getSiteIndexationStatus(site.id, { now }), loadOpenAlerts(site.id, INDEXATION_EVAL_KINDS)]);
      const result = buildIndexationCandidates({ siteId: site.id, status, openAlerts });
      const s = await reconcileAlerts({ siteId: site.id, kinds: INDEXATION_EVAL_KINDS, candidates: result.candidates, keepKeys: result.keepKeys, returnedKeys: result.returnedKeys, now });
      changed += s.created + s.reopened + s.resolved;
    } catch (e) {
      // Un site en échec n'arrête pas les autres ; le message brut n'est jamais journalisé (il pourrait contenir une adresse).
      console.error(`[alertes SEO indexation] site ${site.id} : ${e instanceof Error ? e.name : "erreur"}`);
    }
  }
  return changed;
}
