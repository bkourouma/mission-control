import { describe, expect, it } from "vitest";
import { staleMessage, syncState } from "./sync-state";

const now = Date.parse("2026-01-01T12:00:00Z");
const account = (lastSyncAt: string | null, extra = {}) => ({ enabled: true, demo: false, lastSyncAt, ...extra });

describe("état de la synchronisation", () => {
  it("ne dit rien sans compte réel actif", () => {
    expect(syncState([account(null, { demo: true }), account(null, { enabled: false })], now).status).toBe("none");
  });

  it("suit la synchro la plus récente, avec un seuil de 5 minutes", () => {
    expect(syncState([account("2026-01-01T09:00:00Z"), account("2026-01-01T11:56:00Z")], now).status).toBe("ok");
    expect(syncState([account("2026-01-01T11:54:00Z")], now).status).toBe("stale");
    expect(syncState([account(null)], now).status).toBe("stale");
  });

  it("parle sans jargon", () => {
    expect(staleMessage("il y a 3 heures")).toBe(
      "Les nouveaux messages n'arrivent plus (dernière synchro il y a 3 heures). Prévenez la personne qui gère le serveur.",
    );
    expect(staleMessage(null)).toContain("aucune synchro");
    expect(staleMessage(null)).not.toContain("npm");
  });
});
