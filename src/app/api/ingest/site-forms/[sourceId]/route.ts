import { authenticateSiteForm, receiveSiteForm, siteFormUnavailable } from "@/lib/crm/site-forms";
import { apiHandler } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";
export const POST = apiHandler(async (request: Request, context: { params: Promise<{ sourceId: string }> }) => {
  try {
    const auth = await authenticateSiteForm(
      (await context.params).sourceId, request.headers.get("authorization") ?? "",
      request.headers.get("x-mc-n8n-workflow") ?? "", request.headers.get("x-mc-n8n-execution") ?? "",
    );
    const result = await receiveSiteForm(auth, await readBoundedJson(request, { maxBytes: 16384 }));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return siteFormUnavailable(error); }
});
