/** Traduit les erreurs réseau / IMAP / SMTP / Google en messages compréhensibles (en français). */
export function describeMailError(err: unknown): string {
  const e = err as {
    code?: string;
    message?: string;
    responseText?: string;
    response?: string;
    authenticationFailed?: boolean;
  };
  const code = e?.code ?? "";
  // `response` n'est un texte que pour IMAP/SMTP ; pour Google c'est un objet (d'où « [object Response] » sinon).
  const raw = (e?.responseText || (typeof e?.response === "string" ? e.response : "") || e?.message || String(err)).toString();

  if (e?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|EAUTH|Username and Password not accepted/i.test(raw + code)) {
    return "Identifiants refusés. Avec Gmail, iCloud ou Yahoo, il faut un « mot de passe d'application » (validation en 2 étapes activée), pas votre mot de passe habituel.";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Serveur introuvable : vérifiez l'adresse de l'hôte (faute de frappe ?).";
  if (code === "ECONNREFUSED") return "Connexion refusée : vérifiez le port et l'option SSL/TLS.";
  if (code === "ETIMEDOUT" || code === "CONNECT_TIMEOUT" || code === "ESOCKET" || /timeout/i.test(raw)) {
    return "Le serveur ne répond pas (délai dépassé). Vérifiez l'hôte, le port et votre connexion.";
  }
  if (/self.signed|certificate|CERT_|UNABLE_TO_VERIFY/i.test(raw + code)) {
    return "Certificat du serveur non valide (connexion refusée par sécurité).";
  }
  if (/quota exceeded|rateLimitExceeded|userRateLimitExceeded/i.test(raw)) {
    return "Google limite temporairement le débit de cette boîte (quota par minute dépassé). La synchronisation reprend toute seule.";
  }
  if (/invalid_grant/i.test(raw)) {
    return "L'autorisation Google a expiré ou a été révoquée : reconnectez le compte.";
  }
  return raw.length > 300 ? `${raw.slice(0, 297)}…` : raw;
}

/** Vrai si l'erreur indique un refus d'accès définitif (inutile de réessayer tel quel). */
export function isAuthFailure(err: unknown): boolean {
  const e = err as { code?: string | number; message?: string; responseText?: string; authenticationFailed?: boolean };
  const raw = `${e?.responseText ?? ""} ${e?.message ?? ""} ${e?.code ?? ""}`;
  return !!e?.authenticationFailed || /AUTHENTICATIONFAILED|EAUTH|invalid_grant|invalid_client|unauthorized_client|Invalid credentials/i.test(raw);
}
