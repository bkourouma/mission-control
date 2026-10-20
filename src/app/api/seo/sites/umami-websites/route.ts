import { apiHandler } from "@/lib/http";
import { listUmamiWebsiteOptions } from "@/lib/seo/sites-sources";

export const dynamic = "force-dynamic";

/** Les sites Umami proposés dans le formulaire (toujours 200). */
export const GET = apiHandler(async () => Response.json(await listUmamiWebsiteOptions()));
