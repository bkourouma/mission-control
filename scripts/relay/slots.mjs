/**
 * Choix des runs à démarrer en parallèle (logique pure) : emplacements libres, un seul run par dépôt, un seul par worktree.
 */
export const DEFAULT_MAX_PARALLEL = 2;
export const HARD_MAX_PARALLEL = 8;

/** Nombre maximal de runs en parallèle : entier 1..8 ; plus grand que 8 => 8 ; vide / invalide / <= 0 => 2. */
export function parseMaxParallel(raw) {
  const s = String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) return DEFAULT_MAX_PARALLEL;
  const n = Number(s);
  if (n < 1) return DEFAULT_MAX_PARALLEL;
  return Math.min(n, HARD_MAX_PARALLEL);
}

const toMs = (v) => {
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
};

/**
 * @param {{id:string,repo:string,createdAt:string|number,worktree?:string}[]} candidates
 * @returns {{start:object[],skipped:{id:string,reason:"slots"|"repo-locked"|"repo-duplicate"|"worktree-busy"}[]}}
 */
export function pickRunnable(candidates, { maxParallel = DEFAULT_MAX_PARALLEL, running = [], lockedRepos = [] } = {}) {
  const free = Math.max(0, Math.min(maxParallel, HARD_MAX_PARALLEL) - running.length);
  const busyRepos = new Set([...running.map((r) => r.repo), ...lockedRepos]);
  const busyWorktrees = new Set(running.map((r) => r.worktree).filter(Boolean));
  const startingRepos = new Set();
  const start = [];
  const skipped = [];
  const sorted = [...candidates].sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
  for (const c of sorted) {
    if (busyRepos.has(c.repo)) skipped.push({ id: c.id, reason: "repo-locked" });
    else if (startingRepos.has(c.repo)) skipped.push({ id: c.id, reason: "repo-duplicate" });
    else if (c.worktree && busyWorktrees.has(c.worktree)) skipped.push({ id: c.id, reason: "worktree-busy" });
    else if (start.length >= free) skipped.push({ id: c.id, reason: "slots" });
    else {
      start.push(c);
      startingRepos.add(c.repo);
      if (c.worktree) busyWorktrees.add(c.worktree);
    }
  }
  return { start, skipped };
}
