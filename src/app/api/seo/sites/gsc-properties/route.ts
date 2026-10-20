import { apiHandler } from "@/lib/http";
import { listGscPropertyOptions } from "@/lib/seo/sites-sources";

export const dynamic = "force-dynamic";

/** Les propriétés Search Console proposées dans le formulaire (toujours 200). */
export const GET = apiHandler(async () => Response.json(await listGscPropertyOptions()));
