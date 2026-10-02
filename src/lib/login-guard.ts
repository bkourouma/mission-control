/**
 * Verrouillage anti-force-brute de la page de connexion (en mémoire : un seul processus web).
 *  - Par adresse IP : 5 échecs en 15 min → cette adresse est bloquée jusqu'à 15 min après son dernier échec.
 *  - Global : 30 échecs en 15 min (attaque répartie sur plusieurs adresses) → toute connexion est suspendue 5 min.
 * Un redémarrage remet les compteurs à zéro : nginx limite aussi le débit en amont (deploy/nginx-dashboard.conf).
 */
export type GuardResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export type GuardOptions = { ipMax: number; windowMs: number; ipLockMs: number; globalMax: number; globalLockMs: number };

const DEFAULTS: GuardOptions = { ipMax: 5, windowMs: 15 * 60_000, ipLockMs: 15 * 60_000, globalMax: 30, globalLockMs: 5 * 60_000 };

export class LoginGuard {
  private byIp = new Map<string, number[]>();
  private all: number[] = [];
  private globalLockedUntil = 0;
  private ipLockedUntil = new Map<string, number>();

  constructor(
    private readonly opts: GuardOptions = DEFAULTS,
    private readonly now: () => number = Date.now,
  ) {}

  private prune(list: number[], t: number): number[] {
    return list.filter((x) => t - x < this.opts.windowMs);
  }

  check(ip: string): GuardResult {
    const t = this.now();
    const lock = Math.max(this.globalLockedUntil, this.ipLockedUntil.get(ip) ?? 0);
    if (lock > t) return { ok: false, retryAfterSeconds: Math.ceil((lock - t) / 1000) };
    return { ok: true };
  }

  fail(ip: string): void {
    const t = this.now();
    const mine = this.prune(this.byIp.get(ip) ?? [], t);
    mine.push(t);
    this.byIp.set(ip, mine);
    if (mine.length >= this.opts.ipMax) this.ipLockedUntil.set(ip, t + this.opts.ipLockMs);

    this.all = this.prune(this.all, t);
    this.all.push(t);
    if (this.all.length >= this.opts.globalMax) {
      this.globalLockedUntil = t + this.opts.globalLockMs;
      this.all = [];
    }
    if (this.byIp.size > 5000) this.byIp.clear(); // borne mémoire
  }

  success(ip: string): void {
    this.byIp.delete(ip);
    this.ipLockedUntil.delete(ip);
  }
}

export const loginGuard = new LoginGuard();
