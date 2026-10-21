import { apiHandler } from "@/lib/http";
import { listOrphanKeywords } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Les mots-clés hérités sans site du module (jamais cachés), avec leur nombre. */
export const GET = apiHandler(async () => Response.json(await listOrphanKeywords(), { headers: { "Cache-Control": "no-store" } }));
