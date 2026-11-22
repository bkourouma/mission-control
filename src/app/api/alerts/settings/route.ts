import { updateAlertSettings } from "@/lib/alerts/settings";
import { apiHandler, readJson } from "@/lib/http";
import { alertSettingsPatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Modifie une ou plusieurs options (activation, destinataire, règles, heures calmes). */
export const PUT = apiHandler(async (req: Request) => {
  const patch = alertSettingsPatchSchema.parse(await readJson(req));
  const s = await updateAlertSettings(patch);
  // `recipient` = numéro tel qu'enregistré (normalisé) : la page l'affiche à la place de la saisie.
  return Response.json({ ok: true, enabled: s.enabled, recipient: s.recipient });
});
