import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { SpeedMeasurePanel } from "./measure-panel";
import { PageRemeasure } from "./page-remeasure";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");
const base = { siteId: "s1", initialRunning: false, lastMeasuredAt: null };
const boutonDesactive = (out: string, libelle: string) =>
  [...out.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].some((m) => m[0].includes(libelle) && / disabled=""/.test(m[0]));

describe("SpeedMeasurePanel", () => {
  it("actif par défaut, sans mesure", () => {
    const out = html(createElement(SpeedMeasurePanel, base));
    expect(out).toContain("Aucune mesure pour l&#x27;instant");
    expect(out).toContain("Mesurer maintenant");
    expect(boutonDesactive(out, "Mesurer maintenant")).toBe(false);
  });
  it("affiche la date de dernière mesure", () => {
    expect(html(createElement(SpeedMeasurePanel, { ...base, lastMeasuredAt: "2026-10-20T10:00:00.000Z" }))).toContain("Dernière mesure :");
  });
  it("désactivé si archivé", () => {
    expect(boutonDesactive(html(createElement(SpeedMeasurePanel, { ...base, archived: true })), "Mesurer maintenant")).toBe(true);
  });
  it("en cours : libellé et bouton désactivé", () => {
    const out = html(createElement(SpeedMeasurePanel, { ...base, initialRunning: true }));
    expect(out).toContain("Mesure en cours…");
    expect(boutonDesactive(out, "Mesure en cours")).toBe(true);
  });
});

describe("PageRemeasure", () => {
  const props = { siteId: "s1", url: "https://a.test/x", durableFailure: false };
  it("Mesurer cette page : actif, sans bouton Forcer au départ", () => {
    const out = html(createElement(PageRemeasure, props));
    expect(out).toContain("Mesurer cette page");
    expect(boutonDesactive(out, "Mesurer cette page")).toBe(false);
    expect(out).not.toContain("Forcer");
  });
  it("échec durable : encart, bouton secondaire, pas de Forcer", () => {
    const out = html(createElement(PageRemeasure, { ...props, durableFailure: true }));
    expect(out).toContain("Cette page échoue depuis plusieurs jours.");
    expect(out).toContain("section Audit");
    expect(out).toContain("Réessayer");
    expect(out).not.toContain("Forcer");
  });
  it("archivé et en cours : désactivé", () => {
    expect(boutonDesactive(html(createElement(PageRemeasure, { ...props, archived: true })), "Mesurer cette page")).toBe(true);
    const out = html(createElement(PageRemeasure, { ...props, initialRunning: true }));
    expect(out).toContain("Mesure en cours…");
    expect(boutonDesactive(out, "Mesure en cours")).toBe(true);
  });
});
