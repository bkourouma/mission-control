import type { NextRequest } from "next/server";
import { HttpError } from "@/lib/http";
import { deleteDocument, getDocument, updateDocument } from "@/lib/seo/writing/documents";
import { json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { updateDocumentSchema } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]">;

export const GET = writingHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  return json({ document: await getDocument(site.id, docId) });
});

/**
 * Enregistrement automatique (titre, contenu, statut, brief) : aucune version n'est créée. `briefValidated` valide
 * (vrai) ou dévalide (faux) le brief : l'empreinte est calculée par le serveur sur le brief enregistré.
 */
export const PATCH = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const input = await readBody(req, updateDocumentSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  if (input.status === "GENERATING") throw new HttpError(400, "Ce statut est réservé à la génération.");
  return json({ document: await updateDocument(site.id, docId, input) });
});

export const DELETE = writingHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  await deleteDocument(site.id, docId);
  return json({ ok: true });
});
