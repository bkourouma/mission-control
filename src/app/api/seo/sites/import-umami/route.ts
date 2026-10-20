import { apiHandler } from "@/lib/http";
import { importUmamiSites } from "@/lib/seo/sites";
import { sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

/** Importe les sites déjà suivis dans Umami (sans effet si Umami n'est pas configuré). */
export const POST = apiHandler(async () => Response.json(await importUmamiSites(sharedClient())));
