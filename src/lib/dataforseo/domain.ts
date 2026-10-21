/** Domaines : normalisation et rapprochement (jamais de faux positif « autreexemple.com » pour « exemple.com »). */

/** Domaine en minuscules, sans protocole, chemin, port ni « www. ». Chaîne vide si illisible. */
export function normalizeDomain(input: string | null | undefined): string {
  if (!input) return "";
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0] ?? "";
  s = s.replace(/^[^@]*@/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  s = s.replace(/^www\./, "");
  return s;
}

/** `host` est-il `domain` ou l'un de ses sous-domaines ? */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = normalizeDomain(host);
  const d = normalizeDomain(domain);
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}
