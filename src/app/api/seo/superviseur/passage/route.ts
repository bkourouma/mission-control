import { z } from "zod";
import { apiHandler, HttpError } from "@/lib/http";
import { isSupervisorEnabled } from "@/lib/seo/superviseur/config";
import { listPasses, type SupervisorPass } from "@/lib/seo/superviseur/journal";
import { findRunningPass, PassageDejaEnCours, startSupervisorPass } from "@/lib/seo/superviseur/passage";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const bodySchema = z
  .object({
    relaunchAudits: z.boolean({ error: "« relaunchAudits » doit être vrai ou faux." }).optional(),
    siteIds: z
      .array(z.string({ error: "Chaque identifiant de site doit être un texte." }).trim().min(1, "Un identifiant de site ne peut pas être vide."), { error: "« siteIds » doit être une liste d'identifiants." })
      .max(200, "200 sites au plus par passage.")
      .optional(),
  })
  .strict();

/** Corps JSON facultatif : absent ou vide = `{}` ; tout autre contenu doit être un objet valide. */
async function readOptionalBody(req: Request): Promise<z.infer<typeof bodySchema>> {
  const text = (await req.text()).trim();
  if (!text) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  return bodySchema.parse(raw);
}

/**
 * Verrou local anti-course : posé avant tout `await` de démarrage, il empêche deux POST simultanés de lancer deux passages dans ce
 * processus (entre processus, `findRunningPass` fait foi). Relâché à la fin du passage ou si le démarrage échoue.
 */
let starting: { passId: string | null } | null = null;

const iso = (d: Date) => d.toISOString();
const passDto = (p: SupervisorPass) => ({
  id: p.id,
  startedAt: iso(p.startedAt),
  finishedAt: p.finishedAt ? iso(p.finishedAt) : null,
  sitesChecked: p.sitesChecked,
  newRecommendations: p.newRecommendations,
  updatedRecommendations: p.updatedRecommendations,
  errors: p.errors,
  trigger: p.trigger,
});

const alreadyRunning = (passId: string | null) => Response.json({ error: "Un passage est déjà en cours.", passId }, { status: 409, headers: NO_STORE });

/** Dernier passage terminé et passage en cours : `{ last, running, hourlyEnabled }` (`hourlyEnabled` : le passage horaire automatique est-il activé ?). */
export const GET = apiHandler(async () => {
  const [running, recent] = await Promise.all([findRunningPass(), listPasses(100)]);
  const last = recent.find((p) => p.finishedAt !== null) ?? null;
  return Response.json({ last: last ? passDto(last) : null, running: running ? { id: running.id, startedAt: iso(running.startedAt) } : null, hourlyEnabled: isSupervisorEnabled() }, { headers: NO_STORE });
});

/**
 * Lance un passage du superviseur à la demande, sans attendre sa fin.
 * Corps facultatif `{ relaunchAudits?, siteIds? }`. 202 `{ passId }` ; 409 `{ error, passId }` si un passage est déjà en cours
 * (passId nul si le passage concurrent n'a pas encore d'identifiant) ; 400 si le corps est invalide.
 */
export const POST = apiHandler(async (req: Request) => {
  const body = await readOptionalBody(req);
  if (starting) return alreadyRunning(starting.passId);
  const lock: { passId: string | null } = { passId: null };
  starting = lock;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (starting === lock) starting = null;
  };
  try {
    const running = await findRunningPass();
    if (running) {
      release();
      return alreadyRunning(running.id);
    }
    const { passId, done } = await startSupervisorPass({ trigger: "MANUAL", siteIds: body.siteIds, relaunchAudits: body.relaunchAudits });
    lock.passId = passId;
    void done.then(release, release);
    return Response.json({ passId }, { status: 202, headers: NO_STORE });
  } catch (err) {
    release();
    // Un passage ouvert par un autre appel (autre processus ou tick) entre la lecture et le démarrage : même réponse que le contrôle préalable.
    if (err instanceof PassageDejaEnCours) return alreadyRunning(err.passId);
    throw err;
  }
});
