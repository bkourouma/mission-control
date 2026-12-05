import { readJson } from "@/lib/http";
import { createDisavowStore } from "@/lib/seo/backlinks/disavow-store";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { assertWritable, disavowAddBody } from "../params";

export const dynamic = "force-dynamic";

/** Liste de désaveu du site (plus récentes d'abord) : `{ items, total }`. Lecture seule. */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/desaveu">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const items = await createDisavowStore().list(site.id);
  return jsonNoStore({ items, total: items.length });
});

/**
 * Ajoute un domaine ou une page à la liste (corps `{ type: "domain" | "url", value, note? }`). L'application n'envoie rien à Google.
 * 201 `{ entry, created: true }` ; si l'entrée existe déjà : 200 `{ entry, created: false }` et la note est mise à jour si elle est fournie.
 * Refus : 400 `invalid_param`, 409 `site_archived`, 404 site inconnu.
 */
export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/desaveu">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  assertWritable(site);
  const entry = disavowAddBody(await readJson(req), site.domain);
  const result = await createDisavowStore().add(site.id, entry);
  return jsonNoStore(result, result.created ? 201 : 200);
});
