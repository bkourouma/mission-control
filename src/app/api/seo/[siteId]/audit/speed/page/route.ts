import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { normalizeSpeedUrl } from "@/lib/seo/speed/pages";
import { getSpeedDetail, getSpeedHistory, MAX_HISTORY_DAYS } from "@/lib/seo/speed/read";

export const dynamic = "force-dynamic";

const URL_REQUIRED = "L'adresse de la page (url) est obligatoire.";

const querySchema = z.object({
  url: z.string({ error: URL_REQUIRED }).trim().min(1, URL_REQUIRED),
  device: z.enum(["MOBILE", "DESKTOP"], { error: "L'appareil doit être MOBILE ou DESKTOP." }).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La date doit être au format AAAA-MM-JJ.").optional(),
  days: z.coerce
    .number({ error: "Le nombre de jours doit être un nombre." })
    .int("Le nombre de jours doit être un entier.")
    .min(1, "Le nombre de jours doit être au moins 1.")
    .max(MAX_HISTORY_DAYS, `Le nombre de jours ne peut pas dépasser ${MAX_HISTORY_DAYS}.`)
    .optional(),
});

/** Historique (courbe) et détail d'une page : `?url=…&device=MOBILE|DESKTOP&date=AAAA-MM-JJ&days=90`. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/audit/speed/page">) => {
  const { siteId } = await ctx.params;
  const params = req.nextUrl.searchParams;
  const query = querySchema.parse({
    url: params.get("url") ?? undefined,
    device: params.get("device") ?? undefined,
    date: params.get("date") ?? undefined,
    days: params.get("days") ?? undefined,
  });
  const url = normalizeSpeedUrl(query.url);
  if (!url) throw new HttpError(400, "L'adresse de la page (url) n'est pas une adresse http(s) valide.");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  const history = await getSpeedHistory(siteId, url, { days: query.days, device: query.device });
  const detail = query.device ? await getSpeedDetail(siteId, url, query.device, query.date) : null;
  return Response.json({ url, history, detail }, { headers: { "Cache-Control": "no-store" } });
});
