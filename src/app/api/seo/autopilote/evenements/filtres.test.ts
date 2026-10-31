import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { analyserFiltres, construireCurseur } from "./filtres";

const p = (q: string) => analyserFiltres(new URLSearchParams(q));
const refus = (q: string): HttpError => {
  try {
    p(q);
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error(`« ${q} » aurait dû être refusé`);
};

describe("analyserFiltres", () => {
  it("valeurs par défaut", () => {
    expect(p("")).toEqual({ siteId: undefined, types: undefined, severities: undefined, from: undefined, to: undefined, before: undefined, limit: 50 });
  });

  it("listes séparées par des virgules ou répétées, sans doublons", () => {
    expect(p("type=MERGED,DEPLOY_OK&type=MERGED&gravite=INFO,CRITICAL")).toMatchObject({ types: ["MERGED", "DEPLOY_OK"], severities: ["INFO", "CRITICAL"] });
  });

  it("type et gravité inconnus : 400 en français", () => {
    expect(refus("type=NOPE")).toMatchObject({ status: 400 });
    expect(refus("type=NOPE").message).toContain("Valeur inconnue pour « type »");
    expect(refus("gravite=GRAVE").message).toContain("Valeurs admises : INFO, WARNING, CRITICAL");
  });

  it("limit borné à [1, 200] et refusé si non numérique", () => {
    expect(p("limit=0").limit).toBe(1);
    expect(p("limit=9999").limit).toBe(200);
    expect(p("limit=-5").limit).toBe(1);
    expect(p("limit=25").limit).toBe(25);
    expect(refus("limit=beaucoup").status).toBe(400);
  });

  it("dates : jour réel, bornes inclusives en UTC", () => {
    const f = p("du=2026-10-01&au=2026-10-15");
    expect(f.from?.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(f.to?.toISOString()).toBe("2026-10-15T23:59:59.999Z");
    expect(refus("du=2026-02-30").status).toBe(400);
    expect(refus("au=hier").status).toBe(400);
    expect(refus("du=2026-10-10&au=2026-10-01").message).toContain("précéder");
  });

  it("site : un seul identifiant sûr", () => {
    expect(p("site=abc_1-2").siteId).toBe("abc_1-2");
    expect(refus("site=a,b").status).toBe(400);
    expect(refus("site=a' OR 1=1").status).toBe(400);
  });

  it("curseur : date seule ou date~id, sinon 400", () => {
    const date = new Date("2026-10-30T10:00:00.000Z");
    expect(p("before=2026-10-30T10:00:00.000Z").before).toEqual({ createdAt: date, id: null });
    expect(p(`before=${encodeURIComponent(construireCurseur({ createdAt: date, id: "ev_1" }))}`).before).toEqual({ createdAt: date, id: "ev_1" });
    expect(refus("before=demain").status).toBe(400);
    expect(refus("before=2026-10-30T10:00:00.000Z~a b").status).toBe(400);
  });
});
