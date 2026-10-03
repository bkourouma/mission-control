import { requireIngestToken } from "@/lib/auth";
import { claimNextRun } from "@/lib/claude-runs";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Le relais du VPS prend la prochaine demande confiée à Claude  (Authorization: Bearer <INGEST_TOKEN>)
 *
 *  POST (sans corps) → {"run":null} s'il n'y a rien à faire, sinon
 *        {"run":{"id":"…","repo":"bkourouma/abracodabra","title":"…","body":"…"|null,"issueNumber":12|null,"defaultBranch":"main"|null}}
 *        Le run passe à RUNNING. Si issueNumber est null, le relais crée l'issue (gh) et la rapporte avec POST /api/ingest/runs/:id.
 *        Un seul run à la fois par dépôt.
 */
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  return Response.json({ run: await claimNextRun() });
});
