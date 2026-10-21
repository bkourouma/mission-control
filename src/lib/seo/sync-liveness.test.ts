import { describe, expect, it } from "vitest";
import { ABANDON_AFTER_MS, isRunAlive, lastSignOfLife } from "@/lib/seo/sync-liveness";

const NOW = new Date("2026-10-20T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;

describe("signe de vie d'une collecte", () => {
  it("le seuil d'abandon est de 30 minutes", () => {
    expect(ABANDON_AFTER_MS).toBe(30 * MIN);
  });

  it("le battement prime sur le démarrage ; sans battement, le démarrage sert de repli", () => {
    expect(lastSignOfLife({ startedAt: ago(120 * MIN), heartbeatAt: ago(5 * MIN) })).toEqual(ago(5 * MIN));
    expect(lastSignOfLife({ startedAt: ago(40 * MIN), heartbeatAt: null })).toEqual(ago(40 * MIN));
    expect(lastSignOfLife({ startedAt: ago(40 * MIN) })).toEqual(ago(40 * MIN));
  });

  it("vivante grâce au battement même si elle a démarré il y a 2 h", () => {
    expect(isRunAlive({ startedAt: ago(120 * MIN), heartbeatAt: ago(5 * MIN) }, NOW)).toBe(true);
  });

  it("sans battement : vivante sous 30 min, abandonnée au-delà (repli sur startedAt)", () => {
    expect(isRunAlive({ startedAt: ago(29 * MIN), heartbeatAt: null }, NOW)).toBe(true);
    expect(isRunAlive({ startedAt: ago(31 * MIN), heartbeatAt: null }, NOW)).toBe(false);
  });

  it("battement ancien : abandonnée même si le démarrage est plus récent", () => {
    expect(isRunAlive({ startedAt: ago(5 * MIN), heartbeatAt: ago(40 * MIN) }, NOW)).toBe(false);
  });

  it("la limite exacte de 30 minutes est déjà l'abandon", () => {
    expect(isRunAlive({ startedAt: ago(30 * MIN), heartbeatAt: null }, NOW)).toBe(false);
  });
});
