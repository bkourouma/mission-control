import { notFound, readJson } from "@/lib/http";
import { createDisavowStore } from "@/lib/seo/backlinks/disavow-store";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { assertWritable, disavowNoteBody } from "../../params";

export const dynamic = "force-dynamic";

/** Modifie la note d'une entrée (corps `{ note }`, texte ou null). 404 si l'entrée n'appartient pas au site. */
export const PATCH = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/desaveu/[entryId]">) => {
  const { siteId, entryId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  assertWritable(site);
  const note = disavowNoteBody(await readJson(req));
  const entry = await createDisavowStore().updateNote(site.id, entryId, note);
  if (!entry) throw notFound("Entrée de désaveu");
  return jsonNoStore({ entry });
});

/** Retire une entrée de la liste. 404 si l'entrée n'appartient pas au site. */
export const DELETE = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/desaveu/[entryId]">) => {
  const { siteId, entryId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  assertWritable(site);
  if (!(await createDisavowStore().remove(site.id, entryId))) throw notFound("Entrée de désaveu");
  return jsonNoStore({ ok: true });
});
