import { ZodError } from "zod";

/** Erreur « métier » avec un code HTTP : les routes la transforment en réponse JSON propre. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const notFound = (what = "Ressource") => new HttpError(404, `${what} introuvable.`);

/**
 * Enveloppe un route handler : validation zod → 400, HttpError → son code, le reste → 500.
 * (Le détail technique d'une 500 reste dans les logs serveur, pas dans la réponse.)
 */
export function apiHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof ZodError) {
        return Response.json(
          { error: err.issues[0]?.message ?? "Données invalides.", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
          { status: 400 },
        );
      }
      if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
      console.error("[api]", err);
      return Response.json({ error: "Erreur interne du serveur." }, { status: 500 });
    }
  };
}

/** Lit un corps JSON sans planter sur un corps vide / invalide. */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
}
