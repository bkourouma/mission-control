import { requireAgentToken } from "@/lib/auth";
import { apiHandler, HttpError } from "@/lib/http";
import { applyPrSnapshot, PR_SNAPSHOT_MAX_BYTES, prSnapshotSchema } from "@/lib/seo/superviseur/pr-status";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Instantané de suivi des pull requests poussé par le relais toutes les 5 minutes (contrat : docs/superviseur/relais.md §9(b)).
 * `Authorization: Bearer <AGENT_TOKEN>` (401 jeton absent ou faux, 503 jeton non configuré), vérifié AVANT toute lecture du corps.
 * Corps JSON de 2 Mo au plus (413 sinon) ; `version` doit valoir 1, les champs inconnus sont ignorés (400 si un champ connu est invalide).
 * Réponse 200 `{ ok, received, matched, updated, ignored, errors? }` : l'erreur d'une PR n'empêche ni les autres ni la réponse.
 * Idempotent : rejouer le même corps n'écrit rien.
 */
export const POST = apiHandler(async (req: Request) => {
  requireAgentToken(req);

  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > PR_SNAPSHOT_MAX_BYTES) throw new HttpError(413, "Corps de requête trop volumineux (2 Mo au plus).");
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > PR_SNAPSHOT_MAX_BYTES) throw new HttpError(413, "Corps de requête trop volumineux (2 Mo au plus).");

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  const snapshot = prSnapshotSchema.parse(raw);
  return Response.json(await applyPrSnapshot(snapshot), { headers: NO_STORE });
});
