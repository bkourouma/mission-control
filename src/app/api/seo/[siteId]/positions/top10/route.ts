import { z } from "zod";
import { apiHandler, HttpError, notFound } from "@/lib/http";
import { enumParam, intParam, jsonNoStore, readBoundedJson, requiredParam } from "@/lib/seo/audit/score-route";
import { getRankClient } from "@/lib/seo/rank-client";
import { RANK_DEVICES } from "@/lib/seo/rank-types";
import { lireTop10MotCle, SEMAINES_MAX, SEMAINES_MIN } from "@/lib/seo/serp-historique/lecture";
import { releverTop10Maintenant } from "@/lib/seo/serp-historique/releve-maintenant";

export const dynamic = "force-dynamic";

const BODY_MAX_BYTES = 16 * 1024;
const MOT_CLE_INTROUVABLE = "Mot-clé introuvable.";

type Ctx = { params: Promise<{ siteId: string }> };

const corpsSchema = z.strictObject({
  motCleId: z.string({ error: "« motCleId » est obligatoire." }).trim().min(1, "« motCleId » est obligatoire."),
  appareils: z
    .array(z.enum(RANK_DEVICES, { error: "Chaque appareil doit être « desktop » ou « mobile »." }), { error: "« appareils » doit être une liste." })
    .min(1, "Choisissez au moins un appareil.")
    .max(2, "Choisissez deux appareils au plus.")
    .refine((l) => new Set(l).size === l.length, "Chaque appareil ne peut être choisi qu'une fois.")
    .optional(),
  confirmeUsd: z.number({ error: "« confirmeUsd » doit être un nombre." }).finite("« confirmeUsd » doit être un nombre.").min(0, "« confirmeUsd » ne peut pas être négatif.").optional(),
});

/** Historique du top 10 Google d'un mot-clé suivi. Lecture seule : aucune écriture, aucun appel DataForSEO. */
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const motCleId = requiredParam(sp, "motCleId");
  const appareil = enumParam(sp, "appareil", RANK_DEVICES);
  const semaines = intParam(sp, "semaines", { min: SEMAINES_MIN, max: SEMAINES_MAX });
  const lecture = await lireTop10MotCle({ siteId, motCleId, appareil, semaines });
  if (!lecture) throw new HttpError(404, MOT_CLE_INTROUVABLE);
  return jsonNoStore({ lecture });
});

/**
 * « Relever le top 10 maintenant » : sans `confirmeUsd` égal au coût du devis, renvoie seulement le devis (rien n'est envoyé ni dépensé).
 * Appareils par défaut : les deux. Les plafonds sont appliqués par la bibliothèque.
 */
export const POST = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const parsed = corpsSchema.safeParse(await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Données invalides.");
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  const motCle = await prisma.seoKeyword.findFirst({ where: { id: parsed.data.motCleId, seoSiteId: siteId }, select: { id: true } });
  if (!motCle) throw new HttpError(404, MOT_CLE_INTROUVABLE);
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : aucun relevé ne peut être lancé.");
  const resultat = await releverTop10Maintenant({ siteId, motCleId: motCle.id, appareils: parsed.data.appareils, confirmeUsd: parsed.data.confirmeUsd, client: getRankClient() });
  return jsonNoStore(resultat);
});
