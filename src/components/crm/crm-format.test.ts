import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/crm" }));
import { ApiError } from "@/lib/api-client";
import type { GuestCounts } from "@/lib/crm/core";
import { NETWORK_ERROR, compte, funnelSegments, plannedDate, publicErrorMessage, rsvpChoiceLocked } from "./crm-format";
import { FunnelBar } from "./parts";

const counts = (n: number) => ({ total: n * 7, targeted: n, invited: n, accepted: n, maybe: n, declined: n, attended: n, noShow: 0 }) as GuestCounts;

describe("plannedDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 10, 12, 0));
  });
  afterEach(() => vi.useRealTimers());
  const at = (y: number, m: number, d: number) => new Date(y, m, d, 9, 0).toISOString();

  it("dit aujourd'hui et demain", () => {
    expect(plannedDate(at(2026, 5, 10))).toBe("aujourd'hui");
    expect(plannedDate(at(2026, 5, 11))).toBe("demain");
  });
  it("écrit le jour et le mois cette année, ajoute l'année sinon", () => {
    expect(plannedDate(at(2026, 8, 15))).toBe("mar. 15 sept.");
    expect(plannedDate(at(2027, 0, 5))).toBe("5 janv. 2027");
  });
});

describe("accords", () => {
  it("garde le singulier pour zéro et un", () => {
    expect([0, 1, 2].map((n) => compte(n, "prospect"))).toEqual(["0 prospect", "1 prospect", "2 prospects"]);
  });
  it("accorde les libellés de l'entonnoir", () => {
    expect(funnelSegments(counts(1)).map((s) => s.label)).toEqual(["présent", "confirmé", "peut-être", "sans réponse", "décliné ou absent", "à inviter"]);
    expect(funnelSegments(counts(2)).map((s) => s.label)).toEqual(["présents", "confirmés", "peut-être", "sans réponse", "déclinés ou absents", "à inviter"]);
  });
  it("écrit des libellés accordés dans la barre, sa légende et son nom accessible", () => {
    const html = renderToStaticMarkup(createElement(FunnelBar, { counts: counts(1), legend: true }));
    expect(html).toContain('title="1 confirmé"');
    expect(html).toContain("1 présent, 1 confirmé, 1 peut-être");
    expect(html).not.toMatch(/1 (présents|confirmés|déclinés)/);
  });
});

describe("page de réponse", () => {
  it("masque le choix pour un invité pointé présent ou absent seulement", () => {
    expect(["ATTENDED", "NO_SHOW"].map(rsvpChoiceLocked)).toEqual([true, true]);
    expect(["TARGETED", "INVITED", "ACCEPTED", "MAYBE", "DECLINED", null].some(rsvpChoiceLocked)).toBe(false);
  });
  it("traduit une coupure réseau et garde le message du serveur", () => {
    expect(publicErrorMessage(new TypeError("Failed to fetch"))).toBe(NETWORK_ERROR);
    expect(publicErrorMessage(new ApiError(409, "Cet événement est terminé."))).toBe("Cet événement est terminé.");
    expect(publicErrorMessage(new SyntaxError("Unexpected token"))).toBe("Une erreur est survenue. Réessayez.");
  });
});
