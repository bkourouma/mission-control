import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { PAGE_CHECKS_A } from "./checks-logic-pages-a";
import { PAGE_CHECKS_B } from "./checks-logic-pages-b";
import { PAGE_CHECKS_C } from "./checks-logic-pages-c";
import { PAGE_CHECKS_D } from "./checks-logic-pages-d";
import { SITE_CHECKS } from "./checks-logic-site";
import {
  PAGE_REGISTRY,
  SITE_REGISTRY,
  buildEffectiveChecks,
  evaluatePageChecks,
  evaluateSiteChecks,
  registryCoverage,
} from "./checks-logic-registry";
import { createCheckErrorCounter } from "./checks-logic-errors";
import { makeEnv, makeFacts, makePage, makeSiteEnv } from "./checks-logic-testkit";

const all = () => buildEffectiveChecks([]);
const pageCheck = (informational: boolean) => AUDIT_CHECKS.find((c) => c.scope === "page" && (c.informational === true) === informational)!;

describe("couverture du registre", () => {
  it("couvre les 126 contrôles du catalogue, sans manque ni excédent", () => {
    expect(AUDIT_CHECKS).toHaveLength(126);
    expect(registryCoverage()).toEqual({ missing: [], extra: [] });
    expect(Object.keys(PAGE_REGISTRY).length + Object.keys(SITE_REGISTRY).length).toBe(126);
  });

  it("n'a aucun doublon entre les registres", () => {
    const keys = [...Object.keys(PAGE_CHECKS_A), ...Object.keys(PAGE_CHECKS_B), ...Object.keys(PAGE_CHECKS_C), ...Object.keys(PAGE_CHECKS_D), ...Object.keys(SITE_CHECKS)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("range chaque contrôle dans le registre de sa portée", () => {
    for (const c of AUDIT_CHECKS) {
      expect(c.scope === "page" ? c.id in PAGE_REGISTRY : c.id in SITE_REGISTRY, c.id).toBe(true);
    }
  });
});

describe("buildEffectiveChecks", () => {
  it("produit un contrôle effectif par contrôle du catalogue, avec les valeurs du catalogue", () => {
    const eff = all();
    expect(eff).toHaveLength(AUDIT_CHECKS.length);
    for (const c of AUDIT_CHECKS) {
      const e = eff.find((x) => x.id === c.id)!;
      expect(e).toMatchObject({ scope: c.scope, enabled: true, severity: c.defaultSeverity, informational: c.informational === true });
      expect(e.params).toEqual(c.params ?? {});
    }
  });

  it("applique l'activation et le niveau surchargés", () => {
    const id = AUDIT_CHECKS[0].id;
    const e = buildEffectiveChecks([{ checkId: id, enabled: false, severity: "NOTICE" }]).find((x) => x.id === id)!;
    expect(e.enabled).toBe(false);
    expect(e.severity).toBe("NOTICE");
  });

  it("garde le niveau par défaut quand la surcharge n'a pas de niveau", () => {
    const c = AUDIT_CHECKS[1];
    const e = buildEffectiveChecks([{ checkId: c.id, enabled: true, severity: null }]).find((x) => x.id === c.id)!;
    expect(e.severity).toBe(c.defaultSeverity);
  });

  it("ignore un niveau invalide et un contrôle inconnu", () => {
    const c = AUDIT_CHECKS[2];
    const eff = buildEffectiveChecks([
      { checkId: c.id, enabled: true, severity: "GRAVE" },
      { checkId: "n-existe-pas", enabled: false, severity: "ERROR" },
    ]);
    expect(eff).toHaveLength(AUDIT_CHECKS.length);
    expect(eff.find((x) => x.id === c.id)!.severity).toBe(c.defaultSeverity);
    expect(eff.some((x) => x.id === "n-existe-pas")).toBe(false);
  });
});

describe("evaluatePageChecks", () => {
  it("ne produit aucun problème pour la page saine (les informatifs sont ignorés)", () => {
    expect(evaluatePageChecks(makePage(), makeEnv(), all())).toEqual([]);
  });

  it("produit les problèmes attendus pour des pages cassées (une 404 n'est pas jugée sur son contenu)", () => {
    const gone = evaluatePageChecks(makePage({ id: 6, statusCode: 404, title: null, titleLength: null, h1: null, h1Count: 0 }), makeEnv(), all());
    expect(gone.map((d) => d.checkId)).toContain("page-http-4xx");
    expect(gone.map((d) => d.checkId)).not.toContain("title-missing");
    const bare = evaluatePageChecks(makePage({ id: 7, title: null, titleLength: null, h1: null, h1Count: 0 }), makeEnv(), all());
    expect(bare.every((d) => d.pageId === 7)).toBe(true);
    expect(bare.map((d) => d.checkId)).toEqual(expect.arrayContaining(["title-missing", "h1-missing"]));
  });

  it("n'évalue pas un contrôle désactivé", () => {
    const page = makePage({ title: null, titleLength: null });
    expect(evaluatePageChecks(page, makeEnv(), all()).some((d) => d.checkId === "title-missing")).toBe(true);
    const off = buildEffectiveChecks([{ checkId: "title-missing", enabled: false, severity: null }]);
    expect(evaluatePageChecks(page, makeEnv(), off).some((d) => d.checkId === "title-missing")).toBe(false);
  });

  it("utilise le niveau surchargé", () => {
    const page = makePage({ title: null, titleLength: null });
    const eff = buildEffectiveChecks([{ checkId: "title-missing", enabled: true, severity: "NOTICE" }]);
    expect(evaluatePageChecks(page, makeEnv(), eff).find((d) => d.checkId === "title-missing")?.severity).toBe("NOTICE");
  });

  it("neutralise une exception levée par un contrôle et garde les autres", () => {
    const registry = {
      "title-missing": () => {
        throw new Error("boum");
      },
      "h1-missing": () => ({ a: 1 }),
    };
    const drafts = evaluatePageChecks(makePage({ id: 3 }), makeEnv(), all(), registry);
    expect(drafts).toEqual([{ checkId: "h1-missing", pageId: 3, severity: "WARNING", detail: { a: 1 } }]);
  });

  it("met detail à null quand l'objet est vide, et ignore les contrôles informatifs", () => {
    const info = pageCheck(true);
    const registry = { "h1-missing": () => ({}), [info.id]: () => ({ x: 1 }) };
    const drafts = evaluatePageChecks(makePage(), makeEnv(), all(), registry);
    expect(drafts).toEqual([{ checkId: "h1-missing", pageId: 1, severity: "WARNING", detail: null }]);
  });
});

describe("evaluateSiteChecks", () => {
  it("ne produit rien pour des faits sains", () => {
    expect(evaluateSiteChecks(makeFacts(), makeSiteEnv(), all())).toEqual([]);
  });

  it("produit des problèmes de site (pageId nul) pour des faits cassés", () => {
    const facts = makeFacts({
      robotsTxt: { present: false, valid: false, text: null },
      certificate: { valid: false, validUntil: new Date(Date.now() - 86_400_000) },
      httpRedirectsToHttps: false,
    });
    const drafts = evaluateSiteChecks(facts, makeSiteEnv({ site: { hasRobotsTxt: false } }), all());
    const ids = drafts.map((d) => d.checkId);
    expect(ids).toEqual(expect.arrayContaining(["robots-missing", "cert-expired", "http-no-redirect-to-https"]));
    expect(drafts.every((d) => d.pageId === null)).toBe(true);
  });

  it("respecte la désactivation, le niveau surchargé et neutralise les exceptions", () => {
    const first = AUDIT_CHECKS.find((c) => c.scope === "site" && !c.informational)!;
    const second = AUDIT_CHECKS.filter((c) => c.scope === "site" && !c.informational)[1];
    const reg = {
      [first.id]: () => ({ ok: false }),
      [second.id]: () => {
        throw new Error("boum");
      },
    };
    const eff = buildEffectiveChecks([{ checkId: first.id, enabled: true, severity: "ERROR" }]);
    expect(evaluateSiteChecks(makeFacts(), makeSiteEnv(), eff, reg)).toEqual([{ checkId: first.id, pageId: null, severity: "ERROR", detail: { ok: false } }]);
    const off = buildEffectiveChecks([{ checkId: first.id, enabled: false, severity: null }]);
    expect(evaluateSiteChecks(makeFacts(), makeSiteEnv(), off, reg)).toEqual([]);
  });
});

describe("compteur d'erreurs de contrôle (5e argument)", () => {
  const boom = () => {
    throw new Error("contenu de page secret");
  };
  it("compte un contrôle de page qui lève, par identifiant, sans donnée de page", () => {
    const errors = createCheckErrorCounter();
    const registry = { "title-missing": boom, "h1-missing": () => ({ a: 1 }) };
    const drafts = evaluatePageChecks(makePage({ id: 3 }), makeEnv(), all(), registry, errors);
    expect(drafts.map((d) => d.checkId)).toEqual(["h1-missing"]);
    evaluatePageChecks(makePage({ id: 4 }), makeEnv(), all(), registry, errors);
    expect(errors.summary()).toEqual([{ checkId: "title-missing", count: 2 }]);
    expect(JSON.stringify(errors.summary())).not.toContain("secret");
    expect(JSON.stringify(errors.summary())).not.toContain("exemple.com");
  });
  it("compte un contrôle de site qui lève ; summary() est trié (nombre décroissant, puis identifiant)", () => {
    const errors = createCheckErrorCounter();
    const [a, b, c] = AUDIT_CHECKS.filter((x) => x.scope === "site" && !x.informational).map((x) => x.id);
    evaluateSiteChecks(makeFacts(), makeSiteEnv(), all(), { [a]: boom, [b]: boom, [c]: boom }, errors);
    evaluateSiteChecks(makeFacts(), makeSiteEnv(), all(), { [c]: boom }, errors);
    const s = errors.summary();
    expect(s[0]).toEqual({ checkId: c, count: 2 });
    expect(s.slice(1)).toEqual([a, b].sort().map((checkId) => ({ checkId, count: 1 })));
  });
  it("sans compteur, une exception reste neutralisée sans erreur", () => {
    expect(() => evaluatePageChecks(makePage(), makeEnv(), all(), { "title-missing": boom })).not.toThrow();
    expect(() => evaluateSiteChecks(makeFacts(), makeSiteEnv(), all(), { "robots-missing": boom })).not.toThrow();
  });
  it("un contrôle qui ne lève pas ne laisse aucune trace", () => {
    const errors = createCheckErrorCounter();
    evaluatePageChecks(makePage(), makeEnv(), all(), PAGE_REGISTRY, errors);
    expect(errors.summary()).toEqual([]);
  });
});
