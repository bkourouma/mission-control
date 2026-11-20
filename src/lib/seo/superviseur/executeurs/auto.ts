import type { Recommendation } from "../types";
import type { ExecContext, ExecOutcome, Executor } from "./types";
import type { CollectionKind, EnqueueCollection } from "../../operations/queue";

export type AutoClass = "AUDIT" | "SPEED" | "POSITIONS";

export function classifyAuto(rec: Pick<Recommendation, "source" | "title" | "detail">): AutoClass {
  const text = `${rec.title} ${rec.detail}`.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (rec.source === "POSITIONS" || /position|classement/.test(text)) return "POSITIONS";
  if (/vitesse|pagespeed|\blcp\b|\bcls\b|core web|performance|temps de chargement/.test(text)) return "SPEED";
  return "AUDIT";
}

export interface AutoDeps {
  enqueueCollection: (input: EnqueueCollection) => Promise<{ id: string }>;
}

const defaultDeps: AutoDeps = {
  async enqueueCollection(input) {
    return (await import("../../operations/collectes")).enqueueAutomaticMeasure(input);
  },
};

/** The worker closes the action only after it obtains the requested measurement. */
export function createAutoExecutor(deps: Partial<AutoDeps> = {}): Executor {
  const d = { ...defaultDeps, ...deps };
  return {
    kind: "EXTERNAL_AUTO",
    async check() {},
    async run(ctx: ExecContext): Promise<ExecOutcome> {
      const kind: CollectionKind = classifyAuto(ctx.rec);
      const job = await d.enqueueCollection({ siteId: ctx.site.id, kind, recommendationId: ctx.rec.id, actionRunId: ctx.actionRunId });
      await ctx.log(`Demande de relevé enregistrée (${kind}, ${job.id}). Le résultat sera contrôlé par le worker.`);
      return { type: "waiting", keepActionRunOpen: true, summary: "La demande de mesure est enregistrée. L’action sera terminée après réception d’un résultat exploitable." };
    },
  };
}
