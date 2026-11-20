import { requireIngestToken } from "@/lib/auth";
import { apiHandler, HttpError } from "@/lib/http";
import { ingestRobotEvents } from "@/lib/seo/operations/collectes-indexation";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  if (Number(req.headers.get("content-length")) > 500_000)
    throw new HttpError(413, "Lot de journaux trop volumineux.");
  return Response.json(
    await ingestRobotEvents(await readBoundedJson(req, { maxBytes: 500_000 })),
  );
});
