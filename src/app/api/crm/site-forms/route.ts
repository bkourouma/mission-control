import { listSiteFormRequests, siteFormQuerySchema, siteFormUnavailable } from "@/lib/crm/site-forms";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";
export const GET = apiHandler(async (request: Request) => {
  try {
    const query = siteFormQuerySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json(await listSiteFormRequests(query), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return siteFormUnavailable(error); }
});
