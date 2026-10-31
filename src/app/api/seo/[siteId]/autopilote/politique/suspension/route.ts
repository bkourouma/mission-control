import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { recordEvent } from "@/lib/seo/autopilote/journal";
import { loadSiteOverride, PAUSE_REASON_MAX_CHARS, pauseSite, resumeSite } from "@/lib/seo/autopilote/politique";
import { parsePatch, traduireErreurs } from "@/app/api/seo/autopilote/politique/erreurs";
import { SITE_ARCHIVE } from "@/app/api/seo/autopilote/politique/erreurs";
import { buildSiteResponse } from "@/app/api/seo/autopilote/politique/reponse";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 4 * 1024;
const DEFAULT_MOTIF = "Suspendu par vous depuis les paramètres du site.";

const bodySchema = z
  .object({
    action: z.enum(["suspendre", "reprendre"], { error: "« action » doit valoir « suspendre » ou « reprendre »." }),
    motif: z
      .string({ error: "Le motif doit être un texte." })
      .trim()
      .max(PAUSE_REASON_MAX_CHARS, `Le motif est limité à ${PAUSE_REASON_MAX_CHARS} caractères.`)
      .optional(),
  })
  .strict();

/** Suspend ou reprend les fusions d'un site (idempotent). Réponse : politique du site à jour. */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/autopilote/politique/suspension">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true, archivedAt: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  if (site.archivedAt) throw new HttpError(409, SITE_ARCHIVE);
  const { action, motif } = parsePatch(bodySchema, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const body = await traduireErreurs(async () => {
    const wasPaused = ((await loadSiteOverride(siteId))?.pausedAt ?? null) !== null;
    if (action === "suspendre") {
      await pauseSite(siteId, motif || DEFAULT_MOTIF);
      if (!wasPaused) {
        await recordEvent({ type: "SITE_PAUSED", actor: "USER", severity: "WARNING", siteId, message: `Fusions suspendues par vous pour ${site.name}.` });
      }
    } else {
      await resumeSite(siteId);
      if (wasPaused) {
        await recordEvent({ type: "SITE_RESUMED", actor: "USER", severity: "INFO", siteId, message: `Fusions reprises par vous pour ${site.name}.` });
      }
    }
    return buildSiteResponse(siteId);
  });
  return Response.json(body, { headers: NO_STORE });
});
