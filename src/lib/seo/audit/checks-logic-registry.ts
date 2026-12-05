/**
 * Registre des contrôles et évaluation d'une page ou d'un site.
 *
 * Fusionne les registres de logique (pages A, B, C, D et site), applique les surcharges par site (SiteCheckOverride) et
 * transforme les résultats des fonctions de contrôle en problèmes prêts à être écrits (IssueDraft).
 * Les contrôles informatifs sont évalués par leurs auteurs mais ne produisent jamais de problème ici.
 */
import { prisma } from "@/lib/db";
import { AUDIT_CHECKS } from "./checks-catalog";
import { PAGE_CHECKS_A } from "./checks-logic-pages-a";
import { PAGE_CHECKS_B } from "./checks-logic-pages-b";
import { PAGE_CHECKS_C } from "./checks-logic-pages-c";
import { PAGE_CHECKS_D } from "./checks-logic-pages-d";
import { STRUCTURED_PAGE_CHECKS } from "./checks-logic-structured";
import { SITE_CHECKS } from "./checks-logic-site";
import type {
  CheckErrorCounter,
  CheckDetail,
  EffectiveCheck,
  IssueDraft,
  PageCheckEnv,
  PageCheckRegistry,
  PageRow,
  SiteCheckEnv,
  SiteCheckRegistry,
} from "./checks-logic-types";
import type { AuditSiteFactsExtended } from "./site-facts";
import { AUDIT_SEVERITIES, type AuditSeverity } from "./types";

export const PAGE_REGISTRY: PageCheckRegistry = { ...PAGE_CHECKS_A, ...PAGE_CHECKS_B, ...PAGE_CHECKS_C, ...PAGE_CHECKS_D, ...STRUCTURED_PAGE_CHECKS };
export const SITE_REGISTRY: SiteCheckRegistry = SITE_CHECKS;

/**
 * Écart entre le catalogue et les registres : `missing` = contrôles du catalogue sans fonction dans le registre de leur
 * portée ; `extra` = fonctions sans contrôle au catalogue, ou rangées dans le registre d'une autre portée.
 */
export function registryCoverage(): { missing: string[]; extra: string[] } {
  const missing: string[] = [];
  const extra: string[] = [];
  const known = new Map(AUDIT_CHECKS.map((c) => [c.id, c.scope]));
  for (const c of AUDIT_CHECKS) {
    const registry: Record<string, unknown> = c.scope === "page" ? PAGE_REGISTRY : SITE_REGISTRY;
    if (typeof registry[c.id] !== "function") missing.push(c.id);
  }
  for (const id of Object.keys(PAGE_REGISTRY)) if (known.get(id) !== "page") extra.push(id);
  for (const id of Object.keys(SITE_REGISTRY)) if (known.get(id) !== "site") extra.push(id);
  return { missing, extra };
}

const isSeverity = (v: unknown): v is AuditSeverity => typeof v === "string" && (AUDIT_SEVERITIES as readonly string[]).includes(v);

/** Contrôles effectifs d'un site : un par contrôle du catalogue, surcharges appliquées (inconnues et niveaux invalides ignorés). */
export function buildEffectiveChecks(overrides: { checkId: string; enabled: boolean; severity: string | null }[]): EffectiveCheck[] {
  const byId = new Map(overrides.map((o) => [o.checkId, o]));
  return AUDIT_CHECKS.map((c) => {
    const o = byId.get(c.id);
    return {
      id: c.id,
      scope: c.scope,
      enabled: o ? o.enabled : true,
      severity: o && isSeverity(o.severity) ? o.severity : c.defaultSeverity,
      params: { ...(c.params ?? {}) },
      informational: c.informational === true,
    };
  });
}

export async function loadEffectiveChecks(siteId: string): Promise<EffectiveCheck[]> {
  const rows = await prisma.siteCheckOverride.findMany({ where: { siteId }, select: { checkId: true, enabled: true, severity: true } });
  return buildEffectiveChecks(rows);
}

function toDraft(check: EffectiveCheck, pageId: number | null, result: CheckDetail): IssueDraft {
  return { checkId: check.id, pageId, severity: check.severity, detail: Object.keys(result).length > 0 ? result : null };
}

/** Problèmes d'une page. Une fonction de contrôle qui lève est ignorée pour cette page : l'audit n'échoue jamais à cause d'un contrôle. */
export function evaluatePageChecks(page: PageRow, env: PageCheckEnv, checks: EffectiveCheck[], registry: PageCheckRegistry = PAGE_REGISTRY, errors?: CheckErrorCounter): IssueDraft[] {
  const out: IssueDraft[] = [];
  for (const check of checks) {
    if (check.scope !== "page" || !check.enabled || check.informational) continue;
    const fn = registry[check.id];
    if (!fn) continue;
    let result: CheckDetail | null;
    try {
      result = fn(page, env, check.params);
    } catch {
      errors?.record(check.id);
      continue;
    }
    if (result) out.push(toDraft(check, page.id, result));
  }
  return out;
}

/** Problèmes du site (pageId nul), mêmes règles que pour une page. */
export function evaluateSiteChecks(facts: AuditSiteFactsExtended, env: SiteCheckEnv, checks: EffectiveCheck[], registry: SiteCheckRegistry = SITE_REGISTRY, errors?: CheckErrorCounter): IssueDraft[] {
  const out: IssueDraft[] = [];
  for (const check of checks) {
    if (check.scope !== "site" || !check.enabled || check.informational) continue;
    const fn = registry[check.id];
    if (!fn) continue;
    let result: CheckDetail | null;
    try {
      result = fn(facts, env, check.params);
    } catch {
      errors?.record(check.id);
      continue;
    }
    if (result) out.push(toDraft(check, null, result));
  }
  return out;
}
