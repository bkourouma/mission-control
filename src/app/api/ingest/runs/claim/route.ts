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
 *        Un seul run à la fois par dépôt, tous types confondus. `kind` vaut ISSUE, SUPERVISEUR (même forme), PR_FIX
 *        (repo, branch, prNumber, prUrl, defaultBranch, attempt, maxAttempts, failures:[{name,url,logTail?}]), PR_REVIEW
 *        (vérification d'une pull request en lecture seule : repo, prNumber, prUrl, branch, defaultBranch, headSha, prompt, auth) ou SEO_AUDIT.
 *        Les PR_FIX en attente passent avant les autres demandes, puis les PR_REVIEW. Les PR_REVIEW ne sont servies que si
 *        MC_SERVE_PR_REVIEW est posé (absent ou vide : elles restent en file).
 */
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  return Response.json({ run: await claimNextRun() });
});
