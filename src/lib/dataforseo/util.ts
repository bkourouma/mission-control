/** Lecture défensive de JSON : tout champ absent ou mal typé donne null ou une valeur neutre. */

export function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
export function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
export function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}
export function pick(rec: Record<string, unknown> | null, ...path: string[]): unknown {
  let cur: unknown = rec;
  for (const key of path) {
    const r = asRecord(cur);
    if (!r) return undefined;
    cur = r[key];
  }
  return cur;
}
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
