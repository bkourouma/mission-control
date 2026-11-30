import { requestSpeedMeasure, runSpeedSeries, type SpeedSeriesSummary } from "@/lib/seo/speed/measure";
import { RefusLanceur, type Lanceur } from "./types";

export const MESSAGE_CLE_PAGESPEED_ABSENTE = "Clé PageSpeed absente : renseignez PAGESPEED_API_KEY sur le serveur.";

/** Vrai si la clé PageSpeed est renseignée sur le serveur (décision du brief : sans clé, l'action est indisponible). */
export function clePageSpeedPresente(): boolean {
  return (process.env.PAGESPEED_API_KEY ?? "").trim() !== "";
}

function resumer(summary: SpeedSeriesSummary): string {
  let msg = `${summary.measured} mesure(s) enregistrée(s), ${summary.failed} en échec`;
  if (summary.skipped > 0) msg += `, ${summary.skipped} déjà faite(s)`;
  msg += ".";
  if (summary.message) msg += ` ${summary.message}`;
  else if (summary.stoppedBy) msg += ` Série interrompue (${summary.stoppedBy}).`;
  return msg;
}

/**
 * Mesures PageSpeed du site, sans jamais forcer (le quota « 10 par jour » ne concerne que `force`). La série tourne en fond :
 * sans identifiant de run, on capture sa promesse (`deps.runSeries`) et on la renvoie en `enFond` pour clore le journal.
 */
export const lanceurVitesse: Lanceur = {
  actionId: "VITESSE_PAGESPEED",
  async devis() {
    if (!clePageSpeedPresente()) return { coutUsd: 0, disponible: false, raison: MESSAGE_CLE_PAGESPEED_ABSENTE };
    return { coutUsd: 0, detail: "Mesures PageSpeed des pages principales (mobile et ordinateur), sans forcer", disponible: true };
  },
  async lancer(ctx) {
    if (!clePageSpeedPresente()) throw new RefusLanceur("INDISPONIBLE", MESSAGE_CLE_PAGESPEED_ABSENTE);
    let serie: Promise<SpeedSeriesSummary> | null = null;
    const result = await requestSpeedMeasure(
      ctx.siteId,
      {},
      {
        runSeries: (siteId, opts) => {
          serie = runSpeedSeries(siteId, opts);
          return serie;
        },
      },
    );
    if (result.status === "refused") {
      throw new RefusLanceur(result.code === 409 ? "DEJA_EN_COURS" : "INDISPONIBLE", result.message);
    }
    if (result.status === "nothing") return { statut: "OK", message: result.message };
    const capturee: Promise<SpeedSeriesSummary | null> = serie ?? Promise.resolve(null);
    const enFond = capturee.then(
      (summary) => ({ message: summary ? resumer(summary) : "Série de mesures terminée." }),
      () => {
        throw new Error("La série de mesures PageSpeed a échoué.");
      },
    );
    // Le dispatcher lit `enFond` ; ce `catch` évite un rejet non géré s'il ne l'attache pas à temps.
    enFond.catch(() => undefined);
    return { statut: "EN_COURS", message: `Mesures PageSpeed démarrées (${result.planned} à faire).`, enFond };
  },
};
