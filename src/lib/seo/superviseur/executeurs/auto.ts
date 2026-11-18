import type { Recommendation } from "../types";
import type { ExecContext, ExecOutcome, Executor } from "./types";

export type AutoClass = "AUDIT" | "SPEED" | "POSITIONS";

function normaliser(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Quel relevé automatique correspond à la recommandation : positions, vitesse, ou audit (repli, y compris sources AUDIT et ALERT). */
export function classifyAuto(rec: Pick<Recommendation, "source" | "title" | "detail">): AutoClass {
  const t = normaliser(`${rec.title} ${rec.detail}`);
  if (rec.source === "POSITIONS" || /position|classement/.test(t)) return "POSITIONS";
  if (/vitesse|pagespeed|\blcp\b|\bcls\b|core web|performance|temps de chargement/.test(t)) return "SPEED";
  return "AUDIT";
}

type EnqueueOutcome = { ok: true } | { ok: false; message: string; code?: string };
type SpeedOutcome = { status: "started"; planned: number } | { status: "nothing"; message: string } | { status: "refused"; code: number; message: string };

export interface AutoDeps {
  enqueueAudit: (siteId: string) => Promise<EnqueueOutcome>;
  requestSpeedMeasure: (siteId: string) => Promise<SpeedOutcome>;
}

const defaultDeps: AutoDeps = {
  async enqueueAudit(siteId) {
    const { enqueueAudit } = await import("@/lib/seo/audit/job-queue");
    return enqueueAudit(siteId, "MANUAL");
  },
  async requestSpeedMeasure(siteId) {
    const { requestSpeedMeasure } = await import("@/lib/seo/speed/measure");
    return requestSpeedMeasure(siteId, {});
  },
};

const LIBELLES: Record<AutoClass, string> = { AUDIT: "audit du site", SPEED: "mesure de vitesse", POSITIONS: "positions" };

/** Exécuteur EXTERNAL_AUTO : met en file un relevé existant ; ne lance jamais rien de payant. */
export function createAutoExecutor(deps: Partial<AutoDeps> = {}): Executor {
  const d: AutoDeps = { ...defaultDeps, ...deps };
  return {
    kind: "EXTERNAL_AUTO",
    async check() {
      // Le site archivé est refusé plus haut par l'orchestrateur.
    },
    async run(ctx: ExecContext): Promise<ExecOutcome> {
      const classe = classifyAuto(ctx.rec);
      await ctx.log(`Relevé automatique choisi : ${LIBELLES[classe]}.`);

      if (classe === "POSITIONS") {
        await ctx.log("Les positions sont relevées chaque semaine dans le plafond DataForSEO ; un relevé à la demande existe via le bouton « Relever maintenant » de l'écran Positions (coût affiché avant envoi). Rien n'est lancé ici.");
        return {
          type: "waiting",
          summary:
            "Le relevé des positions se fait automatiquement chaque semaine dans le plafond DataForSEO ; rien n'est lancé depuis ici. Pour un relevé immédiat, utilisez le bouton « Relever maintenant » de l'écran Positions (le coût est affiché avant l'envoi), puis marquez cette recommandation comme faite.",
        };
      }

      if (classe === "AUDIT") {
        const r = await d.enqueueAudit(ctx.site.id);
        if (r.ok) return { type: "done", summary: "Un audit a été mis en file : ses résultats alimenteront la boîte de réception." };
        if (r.code === "AUDIT_ALREADY_RUNNING") return { type: "done", summary: "Un audit est déjà en file ou en cours : il fera ce relevé." };
        throw new Error(r.message);
      }

      const r = await d.requestSpeedMeasure(ctx.site.id);
      if (r.status === "started") {
        const s = r.planned > 1 ? "s" : "";
        return { type: "done", summary: `Une mesure de vitesse est lancée (${r.planned} mesure${s} prévue${s}).` };
      }
      if (r.status === "nothing") return { type: "done", summary: r.message };
      if (r.code === 409) return { type: "done", summary: "Une mesure est déjà en cours." };
      throw new Error(r.message);
    },
  };
}
