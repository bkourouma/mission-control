import { describe, expect, it } from "vitest";
import { avecCoutFacture, coutFactureDe, transmettreCoutFacture } from "./cout-facture";

describe("coût facturé porté par l'erreur", () => {
  it("attache, relit et transmet le coût", () => {
    const e = avecCoutFacture(new Error("x"), 0.024);
    expect(coutFactureDe(e)).toBe(0.024);
    expect(Object.keys(e)).toEqual([]); // non énumérable : n'apparaît ni dans un JSON ni dans un journal
    const t = transmettreCoutFacture(e, new Error("traduite"));
    expect(coutFactureDe(t)).toBe(0.024);
  });

  it("inconnu → null ; valeurs invalides ignorées", () => {
    expect(coutFactureDe(new Error("x"))).toBeNull();
    expect(coutFactureDe(null)).toBeNull();
    expect(coutFactureDe("x")).toBeNull();
    expect(coutFactureDe(avecCoutFacture(new Error("x"), Number.NaN))).toBeNull();
    expect(coutFactureDe(avecCoutFacture(new Error("x"), -1))).toBeNull();
    expect(transmettreCoutFacture(new Error("a"), "b")).toBe("b");
  });
});
