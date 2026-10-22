/** Logique pure de l'état « audit en cours ». */

/** Total estimé : pages découvertes, sinon plafond du site ; 0 si inconnu. */
export function estimatedTotal(pagesDiscovered: number, maxPages: number): number {
  const t = pagesDiscovered > 0 ? pagesDiscovered : maxPages;
  return Number.isFinite(t) && t > 0 ? t : 0;
}

/** Pourcentage entier (0-100) de pages explorées sur le total estimé. */
export function progressPercent(pagesCrawled: number, pagesDiscovered: number, maxPages: number): number {
  const total = estimatedTotal(pagesDiscovered, maxPages);
  if (total <= 0 || !Number.isFinite(pagesCrawled) || pagesCrawled <= 0) return 0;
  return Math.min(100, Math.max(0, Math.floor((pagesCrawled / total) * 100)));
}

const nf = new Intl.NumberFormat("fr-FR");

/** « 120 pages explorées sur environ 800 » ; sans total connu : « 120 pages explorées ». */
export function progressText(pagesCrawled: number, pagesDiscovered: number, maxPages: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(pagesCrawled) ? pagesCrawled : 0));
  const base = `${nf.format(n)} ${n > 1 ? "pages explorées" : "page explorée"}`;
  const total = estimatedTotal(pagesDiscovered, maxPages);
  return total > 0 ? `${base} sur environ ${nf.format(total)}` : base;
}

/** Durée lisible : « 12 s », « 3 min 05 s », « 1 h 02 min ». */
export function formatDuration(totalSeconds: number): string {
  const s = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  if (s < 60) return `${s} s`;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)} min ${pad(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} min`;
}

/** Durée écoulée depuis une date ISO ; « Pas encore démarré » si absente ou invalide. `now` est injectable. */
export function elapsedLabel(startedAt: string | null, now: Date | number = Date.now()): string {
  if (!startedAt) return "Pas encore démarré";
  const start = new Date(startedAt).getTime();
  const fin = typeof now === "number" ? now : now.getTime();
  if (Number.isNaN(start) || Number.isNaN(fin)) return "Pas encore démarré";
  return formatDuration((fin - start) / 1000);
}

export const RUN_STATUS_LABEL = { QUEUED: "En attente", RUNNING: "En cours" } as const;
