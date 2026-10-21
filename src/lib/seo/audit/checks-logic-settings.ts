/**
 * État et réglage des contrôles d'un site (lot 2) : activation et niveau par contrôle du catalogue.
 * Les routes appellent patchCheck puis requestReevaluation (checks-logic-recalc).
 */
import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { AUDIT_CHECKS, getCheck } from "./checks-catalog";
import { buildEffectiveChecks } from "./checks-logic-registry";
import { AUDIT_SEVERITIES, type AuditReportId, type AuditSeverity } from "./types";

export type CheckState = {
  id: string;
  report: AuditReportId;
  label: string;
  explanation: string;
  howToFix: string;
  scope: "page" | "site";
  defaultSeverity: AuditSeverity;
  /** Niveau effectif (surcharge, sinon niveau par défaut). */
  severity: AuditSeverity;
  enabled: boolean;
  /** Vrai si une surcharge existe pour ce site. */
  overridden: boolean;
  informational: boolean;
  params: Record<string, number>;
};

const patchSchema = z
  .object({
    enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }).optional(),
    severity: z.enum(AUDIT_SEVERITIES, { error: "Niveau inconnu (ERROR, WARNING, NOTICE ou null attendu)." }).nullable().optional(),
  })
  .refine((v) => v.enabled !== undefined || v.severity !== undefined, { message: "Précisez au moins « enabled » ou « severity »." });

async function assertSite(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

type OverrideRow = { checkId: string; enabled: boolean; severity: string | null };

function toStates(rows: OverrideRow[]): CheckState[] {
  const effective = new Map(buildEffectiveChecks(rows).map((e) => [e.id, e]));
  const overridden = new Set(rows.map((r) => r.checkId));
  return AUDIT_CHECKS.map((c) => {
    const e = effective.get(c.id);
    return {
      id: c.id,
      report: c.report,
      label: c.label,
      explanation: c.explanation,
      howToFix: c.howToFix,
      scope: c.scope,
      defaultSeverity: c.defaultSeverity,
      severity: e ? e.severity : c.defaultSeverity,
      enabled: e ? e.enabled : true,
      overridden: overridden.has(c.id),
      informational: c.informational === true,
      params: { ...(c.params ?? {}) },
    };
  });
}

/** Les contrôles du catalogue (ordre du catalogue) tels qu'ils s'appliquent à ce site. */
export async function listChecks(siteId: string): Promise<CheckState[]> {
  await assertSite(siteId);
  const rows = await prisma.siteCheckOverride.findMany({ where: { siteId }, select: { checkId: true, enabled: true, severity: true } });
  return toStates(rows);
}

/**
 * Active, désactive ou change le niveau d'un contrôle. `severity: null` rétablit le niveau par défaut. Si le résultat
 * revient aux valeurs par défaut (activé, niveau nul), la ligne de surcharge est supprimée.
 */
export async function patchCheck(siteId: string, checkId: string, input: unknown): Promise<CheckState> {
  await assertSite(siteId);
  const def = getCheck(checkId);
  if (!def) throw notFound("Contrôle");
  if (def.informational) throw new HttpError(400, "Ce contrôle est informatif : il n'a ni niveau ni état à régler.");
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Données invalides.");

  const existing = await prisma.siteCheckOverride.findUnique({ where: { siteId_checkId: { siteId, checkId } }, select: { enabled: true, severity: true } });
  const enabled = parsed.data.enabled ?? existing?.enabled ?? true;
  const severity = parsed.data.severity !== undefined ? parsed.data.severity : (existing?.severity ?? null);

  if (enabled && severity === null) {
    await prisma.siteCheckOverride.deleteMany({ where: { siteId, checkId } });
  } else {
    await prisma.siteCheckOverride.upsert({
      where: { siteId_checkId: { siteId, checkId } },
      create: { siteId, checkId, enabled, severity },
      update: { enabled, severity },
    });
  }
  const states = await listChecks(siteId);
  return states.find((s) => s.id === checkId) as CheckState;
}
