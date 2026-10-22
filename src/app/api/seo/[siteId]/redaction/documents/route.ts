import type { NextRequest } from "next/server";
import { z } from "zod";
import { createDocument, listDocuments } from "@/lib/seo/writing/documents";
import { json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { createDocumentSchema, type WritingDocStatus, type WritingDocType } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  q: z.string({ error: "La recherche doit être un texte." }).trim().max(200, "La recherche est trop longue.").optional(),
  type: z.enum(["ARTICLE", "OPTIMIZED_PAGE", "OTHER"], { error: "Le type de document est invalide." }).optional(),
  statut: z.enum(["GENERATING", "DRAFT", "IN_REVIEW", "VALIDATED"], { error: "Le statut du document est invalide." }).optional(),
  limite: z.coerce
    .number({ error: "La limite est invalide." })
    .int("La limite est invalide.")
    .min(1, "La limite est invalide.")
    .max(500, "La limite ne peut pas dépasser 500.")
    .optional(),
});

/** Documents du site, le plus récemment modifié d'abord (paramètres : q, type, statut, limite). */
export const GET = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  const params = req.nextUrl.searchParams;
  const query = listQuerySchema.parse({
    q: params.get("q") ?? undefined,
    type: params.get("type") ?? undefined,
    statut: params.get("statut") ?? undefined,
    limite: params.get("limite") ?? undefined,
  });
  const documents = await listDocuments(site.id, {
    q: query.q,
    type: query.type as WritingDocType | undefined,
    status: query.statut as WritingDocStatus | undefined,
    limit: query.limite,
  });
  return json({ documents });
});

/** Crée un document vide (aucun appel payant : la création reste permise sur un site archivé). */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  const input = await readBody(req, createDocumentSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  const document = await createDocument(site, input);
  return json({ document }, 201);
});
