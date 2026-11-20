import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { ingestBusinessEvent } from "@/lib/seo/operations/business";

export const dynamic = "force-dynamic";
export const POST = apiHandler(
  async (req: Request, ctx: { params: Promise<{ sourceId: string }> }) => {
    const authorization = req.headers.get("authorization") ?? "";
    if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization))
      throw new HttpError(401, "Jeton métier requis.");
    const result = await ingestBusinessEvent(
      (await ctx.params).sourceId,
      authorization.slice(7),
      await readBoundedJson(req, { maxBytes: 65_536 }),
    );
    return Response.json(result);
  },
);
