import { siteFormStatusSchema, siteFormUnavailable, updateSiteFormStatus } from "@/lib/crm/site-forms";
import { apiHandler } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";
export const PATCH = apiHandler(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  try {
    const status = siteFormStatusSchema.parse(await readBoundedJson(request, { maxBytes: 1024 }));
    return Response.json(await updateSiteFormStatus((await context.params).id, status), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return siteFormUnavailable(error); }
});
