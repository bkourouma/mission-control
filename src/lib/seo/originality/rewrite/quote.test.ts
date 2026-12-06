import { describe, expect, it } from "vitest";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { RewriteHttpError } from "./errors";
import { buildRewriteRequest, buildRewriteRequests, type RewritePromptInput } from "./prompt";
import { buildRewriteQuote, checkRewriteBudget, checkRewriteCost } from "./quote";

const MODEL = "deepseek/deepseek-v4.1-flash-1017";

const input: Omit<RewritePromptInput, "retry"> = {
  keyword: "gestion immobilière",
  tone: "Neutre",
  site: { id: "s1", name: "Site", domain: "site.ci" },
  profile: null,
  passages: [{ index: 0, original: "un passage assez long ".repeat(30), excerpt: "extrait", before: "avant", after: "après" }],
};

function catchError(fn: () => void): RewriteHttpError {
  try {
    fn();
  } catch (err) {
    return err as RewriteHttpError;
  }
  throw new Error("aucune erreur levée");
}

describe("buildRewriteQuote", () => {
  it("compte l'appel initial et la retentative au pire cas, minimum 0,01 $", () => {
    const requests = buildRewriteRequests(input);
    const quote = buildRewriteQuote({ request: { passages: 1, ...requests }, model: MODEL });
    const single = buildRewriteQuote({ request: { passages: 1, initial: requests.initial, retry: { ...requests.initial, user: "", maxOutputTokens: 0, system: [] } }, model: MODEL });
    expect(quote.passages).toBe(1);
    expect(quote.estimatedCostUsd).toBeGreaterThanOrEqual(0.01);
    expect(quote.estimatedCostUsd).toBeGreaterThanOrEqual(single.estimatedCostUsd);
    expect(Math.round(quote.estimatedCostUsd * 100)).toBeCloseTo(quote.estimatedCostUsd * 100, 6); // au centime
  });

  it("vaut exactement (initial + retentative) × tentatives du client IA, arrondi au centime", () => {
    expect(AI_COMPLETE_MAX_ATTEMPTS).toBe(2);
    const requests = buildRewriteRequests(input);
    const cost = (r: typeof requests.initial) =>
      estimateMaxCostUsd(MODEL, { inputChars: r.system.reduce((n, b) => n + b.text.length, 0) + r.user.length, maxOutputTokens: r.maxOutputTokens });
    const expected = (cost(requests.initial) + cost(requests.retry)) * AI_COMPLETE_MAX_ATTEMPTS;
    const quote = buildRewriteQuote({ request: { passages: 1, ...requests }, model: MODEL });
    expect(quote.estimatedCostUsd).toBe(Math.max(0.01, Math.ceil(Math.round(expected * 1e6) / 1e4) / 100));
    expect(quote.estimatedCostUsd).toBeGreaterThanOrEqual(expected);
  });

  it("la requête de retentative est plus grande que la requête initiale", () => {
    const { initial, retry } = buildRewriteRequests(input);
    expect(retry.user.length).toBeGreaterThan(initial.user.length);
  });

  it("sans passage : 0", () => {
    const requests = buildRewriteRequests({ ...input, passages: [] });
    expect(buildRewriteQuote({ request: { passages: 0, ...requests }, model: MODEL })).toEqual({ passages: 0, estimatedCostUsd: 0 });
  });

  it("le devis est stable pour une même demande", () => {
    const a = buildRewriteQuote({ request: { passages: 1, ...buildRewriteRequests(input) }, model: MODEL });
    const b = buildRewriteQuote({ request: { passages: 1, ...buildRewriteRequests(input) }, model: MODEL });
    expect(a).toEqual(b);
    expect(buildRewriteRequest(input).maxOutputTokens).toBeGreaterThan(800);
  });
});

describe("checkRewriteBudget", () => {
  it("402 cap_reached si le plafond est atteint", () => {
    const err = catchError(() => checkRewriteBudget({ estimatedUsd: 0.05, remainingUsd: 0 }));
    expect(err).toBeInstanceOf(RewriteHttpError);
    expect(err.status).toBe(402);
    expect(err.code).toBe("cap_reached");
    expect(err.message).toContain("Paramètres › IA");
  });
  it("402 si l'estimation dépasse le reste, avec montants formatés", () => {
    const err = catchError(() => checkRewriteBudget({ estimatedUsd: 0.5, remainingUsd: 0.2 }));
    expect(err.status).toBe(402);
    expect(err.message).toContain("0,50 $");
    expect(err.message).toContain("0,20 $");
  });
  it("passe si le reste couvre l'estimation (égalité comprise)", () => {
    expect(() => checkRewriteBudget({ estimatedUsd: 0.2, remainingUsd: 0.2 })).not.toThrow();
  });
});

describe("checkRewriteCost", () => {
  const quote = { passages: 2, estimatedCostUsd: 0.08 };
  it("409 cost_changed avec le devis à jour", () => {
    const err = catchError(() => checkRewriteCost({ estimatedUsd: 0.08, maxCostUsd: 0.05, quote }));
    expect(err.status).toBe(409);
    expect(err.code).toBe("cost_changed");
    expect(err.extra.quote).toEqual(quote);
  });
  it("NaN est traité comme un coût changé", () => {
    expect(catchError(() => checkRewriteCost({ estimatedUsd: 0.08, maxCostUsd: Number.NaN, quote })).code).toBe("cost_changed");
  });
  it("passe quand le montant confirmé couvre l'estimation", () => {
    expect(() => checkRewriteCost({ estimatedUsd: 0.08, maxCostUsd: 0.08, quote })).not.toThrow();
  });
});
