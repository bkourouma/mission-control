import { hardNavigate } from "@/lib/navigate";

/** Petit client d'API côté navigateur : JSON in / JSON out, erreurs avec le message renvoyé par le serveur. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Code d'erreur métier renvoyé par le serveur (`{ error, code }`), s'il y en a un. */
    public readonly errorCode?: string,
    /** Corps JSON de l'erreur, quand il y en a un (par exemple `passId` d'un 409). */
    public readonly body?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(url: string, init?: Omit<RequestInit, "body"> & { body?: unknown }): Promise<T> {
  const { body, headers, ...rest } = init ?? {};
  const res = await fetch(url, {
    cache: "no-store",
    ...rest,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    // Session expirée : retour à la connexion, puis retour ici.
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let code: string | undefined;
    let errBody: Record<string, unknown> | undefined;
    try {
      const parsed = (await res.json()) as Record<string, unknown> | null;
      if (parsed && typeof parsed === "object") {
        errBody = parsed;
        if (typeof parsed.error === "string") message = parsed.error;
        if (typeof parsed.code === "string") code = parsed.code;
      }
    } catch {
      /* réponse non JSON */
    }
    throw new ApiError(res.status, message, code, errBody);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}
