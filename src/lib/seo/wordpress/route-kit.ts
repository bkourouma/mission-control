import { apiHandler } from "@/lib/http";
import { NO_STORE_HEADERS, json } from "@/lib/seo/writing/route-kit";
import { wpErrorUserMessage } from "./errors";
import { WordPressError, type WordPressErrorCode } from "./types";

export { json };

/** Statut renvoyé à NOTRE écran (jamais 401 : l'écran y verrait une session expirée). */
export function wordPressHttpStatus(code: WordPressErrorCode): number {
  switch (code) {
    case "INVALID_URL":
    case "INSECURE_URL":
    case "BLOCKED_ADDRESS":
    case "BAD_PORT":
      return 400;
    case "INVALID_DATA":
      return 422;
    case "ALREADY_LIVE":
    case "POST_GONE":
      return 409;
    default:
      return 502;
  }
}

/** `apiHandler` + traduction des `WordPressError` en `{ error, code }` (message français sans secret). */
export function wordpressHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof WordPressError) {
        return Response.json({ error: wpErrorUserMessage(err), code: err.code }, { status: wordPressHttpStatus(err.code), headers: NO_STORE_HEADERS });
      }
      throw err;
    }
  });
}
