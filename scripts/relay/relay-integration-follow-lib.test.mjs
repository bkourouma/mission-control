import { describe, expect, it } from "vitest";
import { buildEntry, childEnv, cleanNote, isSafeBaseBranch, lotSignature, maskSecrets, outcomeFromRun, parseConfig, planFixRequests, selectLot, shouldRun } from "./integration-follow-lib.mjs";

const pr = (n, over = {}) => ({
  repo: "o/r",
  number: n,
  url: `https://github.com/o/r/pull/${n}`,
  branch: `claude/issue-${n}`,
  baseBranch: "main",
  headSha: `sha${n}`,
  state: "OPEN",
  draft: false,
  ci: { state: "SUCCESS", failedChecks: [] },
  hasConflicts: false,
  reviews: { decision: "NONE" },
  fix: { attempts: 0, state: "NONE" },
  status: "READY_TO_MERGE",
  ...over,
});

describe("selectLot", () => {
  it("aucune PR : lot vide, non prêt", () => {
    const lot = selectLot({ prs: [] });
    expect(lot).toMatchObject({ ready: false, empty: true, eligible: [], blocked: [] });
  });

  it("toutes vertes : prêt, base majoritaire", () => {
    const lot = selectLot({ prs: [pr(9), pr(8)] });
    expect(lot.ready).toBe(true);
    expect(lot.base).toBe("main");
    expect(lot.eligible.map((p) => p.number)).toEqual([8, 9]);
  });

  it("raisons de blocage : CI rouge, en cours, absente, conflit, avis, correction en cours", () => {
    const prs = [
      pr(1, { ci: { state: "FAILURE" }, status: "CI_FAILING" }),
      pr(2, { ci: { state: "PENDING" } }),
      pr(3, { ci: { state: "NONE" } }),
      pr(4, { hasConflicts: true }),
      pr(5, { reviews: { decision: "CHANGES_REQUESTED" } }),
      pr(6, { fix: { attempts: 1, state: "QUEUED" } }),
      pr(7, { fix: { attempts: 1, state: "RUNNING" } }),
      pr(8),
    ];
    const lot = selectLot({ prs });
    expect(lot.ready).toBe(false);
    expect(lot.eligible.map((p) => p.number)).toEqual([8]);
    const by = Object.fromEntries(lot.blocked.map((b) => [b.pr, b.reason]));
    expect(by[1]).toMatch(/CI en échec/);
    expect(by[2]).toMatch(/CI en cours/);
    expect(by[3]).toMatch(/aucun contrôle CI/);
    expect(by[4]).toMatch(/conflit/);
    expect(by[5]).toMatch(/modifications demandées/);
    expect(by[6]).toMatch(/correction en cours/);
    expect(by[7]).toMatch(/correction en cours/);
  });

  it("ALLOW_NO_CI : une PR sans contrôle est verte", () => {
    expect(selectLot({ prs: [pr(3, { ci: { state: "NONE" } })], allowNoCi: true }).ready).toBe(true);
  });

  it("brouillon ignoré (ni inclus ni bloquant)", () => {
    const lot = selectLot({ prs: [pr(1, { draft: true, ci: { state: "FAILURE" } }), pr(2)] });
    expect(lot.ready).toBe(true);
    expect(lot.eligible.map((p) => p.number)).toEqual([2]);
    expect(lot.blocked).toEqual([]);
    expect(selectLot({ prs: [pr(1, { draft: true })] }).empty).toBe(true);
  });

  it("correction épuisée (FAILED) exclue avec une note, sans bloquer", () => {
    const lot = selectLot({ prs: [pr(1, { status: "FAILED", ci: { state: "FAILURE" } }), pr(2)] });
    expect(lot.ready).toBe(true);
    expect(lot.eligible.map((p) => p.number)).toEqual([2]);
    expect(lot.notes.join(" ")).toMatch(/#1.*épuisée/);
  });

  it("base différente de la majoritaire : exclue avec une note", () => {
    const lot = selectLot({ prs: [pr(1), pr(2), pr(3, { baseBranch: "dev", ci: { state: "FAILURE" } })] });
    expect(lot.base).toBe("main");
    expect(lot.ready).toBe(true);
    expect(lot.eligible.map((p) => p.number)).toEqual([1, 2]);
    expect(lot.notes.join(" ")).toMatch(/#3.*dev/);
  });

  it("ignore les PR fermées, non claude/ et la branche d'intégration", () => {
    const lot = selectLot({ prs: [pr(1, { state: "MERGED" }), pr(2, { branch: "feature/x" }), pr(3, { branch: "claude/integration" }), pr(4)] });
    expect(lot.eligible.map((p) => p.number)).toEqual([4]);
    expect(selectLot({ prs: [pr(3, { branch: "claude/autre" })], integrationBranch: "claude/autre" }).empty).toBe(true);
  });
});

describe("lotSignature", () => {
  it("indifférente à l'ordre, sensible au sha et à la base", () => {
    const a = lotSignature([pr(1), pr(2)], "main");
    expect(lotSignature([pr(2), pr(1)], "main")).toBe(a);
    expect(lotSignature([pr(1), pr(2, { headSha: "autre" })], "main")).not.toBe(a);
    expect(lotSignature([pr(1), pr(2)], "dev")).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });

  it("sensible au commit de la base", () => {
    const a = lotSignature([pr(1)], "main", "a".repeat(40));
    expect(lotSignature([pr(1)], "main", "a".repeat(40))).toBe(a);
    expect(lotSignature([pr(1)], "main", "b".repeat(40))).not.toBe(a);
    expect(lotSignature([pr(1)], "main")).not.toBe(a);
  });
});

describe("isSafeBaseBranch", () => {
  it("accepte les noms de branche usuels, refuse le reste", () => {
    for (const b of ["main", "master", "release/2026-11", "v1.2_x"]) expect(isSafeBaseBranch(b)).toBe(true);
    for (const b of ["", null, "../x", "a..b", "/main", "main/", "ma in", "main?x=1", "a#b", "x".repeat(101)]) expect(isSafeBaseBranch(b)).toBe(false);
  });
});

describe("shouldRun", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  const entry = (over = {}) => ({ signature: "s", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T11:59:00Z", failedRetries: 0, ...over });
  const run = (e, over = {}) => shouldRun({ entry: e, signature: "s", now, retryMin: 60, maxRetries: 3, ...over });

  it("pas de fiche ou signature changée : oui, compteur à 0", () => {
    expect(run(null)).toMatchObject({ run: true, failedRetries: 0 });
    expect(run(entry({ signature: "autre", verdict: "FAILED", failedRetries: 2 }))).toMatchObject({ run: true, failedRetries: 0 });
  });

  it("même signature : READY_TO_MERGE et NEEDS_FIX → non", () => {
    expect(run(entry()).run).toBe(false);
    expect(run(entry({ verdict: "NEEDS_FIX" })).run).toBe(false);
  });

  it("FAILED : récent → non ; ancien → oui avec compteur +1 ; essais épuisés → non", () => {
    expect(run(entry({ verdict: "FAILED" })).run).toBe(false);
    const old = entry({ verdict: "FAILED", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 1 });
    expect(run(old)).toMatchObject({ run: true, failedRetries: 2 });
    expect(run(entry({ verdict: "FAILED", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 3 })).run).toBe(false);
    expect(run(entry({ verdict: "FAILED", updatedAt: "illisible" })).run).toBe(true);
  });
});

describe("planFixRequests", () => {
  const lot = [pr(8), pr(9)];
  const branches = (...names) => names.map((name) => ({ name, status: "integree" }));
  const seo = [{ path: "/", code: "h1_missing", level: "error", message: "Aucun H1" }, { path: "/", code: "title_length", level: "warn", message: "court" }];

  it("conflits : une cible par PR en conflit, avec les fichiers", () => {
    const p = planFixRequests({ result: { conflicts: [{ branch: "claude/issue-9", files: ["a.html", "b.html"] }], branches: branches("claude/issue-8") }, lot, base: "main" });
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]).toMatchObject({ attempt: 1 });
    expect(p.requests[0].pr.number).toBe(9);
    expect(p.requests[0].failures).toEqual([{ name: "Conflit d'intégration avec main", url: null, logTail: "Fichiers en conflit : a.html, b.html" }]);
  });

  it("SEO avec une seule PR intégrée : cible cette PR (erreurs seulement)", () => {
    const p = planFixRequests({ result: { branches: branches("claude/issue-8"), comparison: { hasBaseline: true, newIssues: seo } }, lot, base: "main" });
    expect(p.requests.map((r) => r.pr.number)).toEqual([8]);
    const tail = p.requests[0].failures[0].logTail;
    expect(tail).toMatch(/h1_missing/);
    expect(tail).not.toMatch(/title_length/);
  });

  it("sans comparaison : issues du test de fumée", () => {
    const p = planFixRequests({ result: { branches: branches("claude/issue-8"), smoke: { issues: seo } }, lot, base: "main" });
    expect(p.requests.map((r) => r.pr.number)).toEqual([8]);
    const q = planFixRequests({ result: { branches: branches("claude/issue-8"), comparison: { hasBaseline: false, newIssues: [] }, smoke: { issues: seo } }, lot, base: "main" });
    expect(q.requests).toHaveLength(1);
  });

  it("SEO avec plusieurs PR intégrées : aucune cible, une note", () => {
    const p = planFixRequests({ result: { branches: branches("claude/issue-8", "claude/issue-9"), comparison: { newIssues: seo } }, lot, base: "main" });
    expect(p.requests).toEqual([]);
    expect(p.notes).toEqual(["attribution impossible : plusieurs PR intégrées"]);
  });

  it("conflit sur #9 + SEO sur la seule PR intégrée #8 : deux demandes", () => {
    const p = planFixRequests({
      result: { branches: branches("claude/issue-8"), conflicts: [{ branch: "claude/issue-9", files: ["x"] }], comparison: { newIssues: seo } },
      lot,
      base: "main",
    });
    expect(p.requests.map((r) => r.pr.number)).toEqual([8, 9]);
  });

  it("tentatives épuisées, correction déjà en cours, désactivée", () => {
    const l = [pr(8, { fix: { attempts: 2, state: "SUCCEEDED" } }), pr(9, { fix: { attempts: 1, state: "RUNNING" } })];
    const result = { conflicts: [{ branch: "claude/issue-8", files: ["a"] }, { branch: "claude/issue-9", files: ["b"] }] };
    const p = planFixRequests({ result, lot: l, base: "main", maxAttempts: 2 });
    expect(p.requests).toEqual([]);
    expect(p.exhausted.map((x) => x.number)).toEqual([8]);
    expect(p.waiting.map((x) => x.number)).toEqual([9]);
    expect(planFixRequests({ result, lot: l, base: "main", maxAttempts: 0 }).requests).toEqual([]);
  });

  it("tentative suivante et journal borné et masqué", () => {
    const big = { path: "/", code: "x", level: "error", message: `ghp_${"a".repeat(30)} ${"y".repeat(20000)}` };
    const p = planFixRequests({ result: { branches: branches("claude/issue-8"), comparison: { newIssues: [big] } }, lot: [pr(8, { fix: { attempts: 1, state: "FAILED" } })], base: "main" });
    expect(p.requests[0].attempt).toBe(2);
    expect(p.requests[0].failures[0].logTail.length).toBeLessThanOrEqual(8192);
    expect(p.requests[0].failures[0].logTail).not.toMatch(/ghp_a/);
  });
});

describe("masquage", () => {
  it("masque jetons, en-têtes, --token et URL à mot de passe", () => {
    const raw = [
      `ghp_${"A".repeat(36)}`,
      `github_pat_${"B".repeat(40)}`,
      `sk-ant-api03-${"C".repeat(30)}`,
      `npm_${"D".repeat(36)}`,
      "Authorization: Bearer abcdef123456",
      "authorization: token xyz987",
      "run --token supersecret --x 1",
      "git clone https://user:pa55w0rd@github.com/o/r.git",
    ].join("\n");
    const m = maskSecrets(raw);
    for (const s of ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC", "DDDDDDDD", "abcdef123456", "xyz987", "supersecret", "pa55w0rd"]) expect(m).not.toContain(s);
    expect(m).toContain("github.com/o/r.git");
    expect(maskSecrets("rien à masquer")).toBe("rien à masquer");
  });

  it("cleanNote : masque puis tronque à 300 caractères", () => {
    const n = cleanNote(`${"z".repeat(500)} ghp_${"a".repeat(30)}`);
    expect(n.length).toBeLessThanOrEqual(300);
    expect(cleanNote(`avant ghp_${"a".repeat(30)} après`)).toBe("avant *** après");
  });
});

describe("configuration et environnement", () => {
  const defaults = { script: "/s/integrate.mjs", workRoot: "/w/integration" };
  it("valeurs par défaut", () => {
    expect(parseConfig({}, defaults)).toMatchObject({ enabled: true, integrationBranch: "claude/integration", keepRunning: false, maxPerCycle: 2, allowNoCi: false, retryMin: 60, maxRetries: 3, maxAttempts: 2, totalMin: 30, timeoutMs: 35 * 60_000, script: "/s/integrate.mjs", workRoot: "/w/integration" });
  });
  it("interrupteur, bornes et branche refusée", () => {
    for (const v of ["0", "false", "off", "non"]) expect(parseConfig({ MC_INTEGRATION_ENABLED: v }, defaults).enabled).toBe(false);
    expect(parseConfig({ MC_INTEGRATION_MAX_PER_CYCLE: "9" }, defaults).maxPerCycle).toBe(2);
    expect(parseConfig({ MC_INTEGRATION_MAX_PER_CYCLE: "5" }, defaults).maxPerCycle).toBe(5);
    expect(parseConfig({ MC_INTEGRATION_KEEP_RUNNING: "1", MC_INTEGRATION_ALLOW_NO_CI: "1" }, defaults)).toMatchObject({ keepRunning: true, allowNoCi: true });
    expect(parseConfig({ MC_INTEGRATION_BRANCH: "main" }, defaults).error).toMatch(/claude\//);
    expect(parseConfig({ MC_INTEGRATION_BRANCH: "claude/preview" }, defaults).integrationBranch).toBe("claude/preview");
  });
  it("childEnv retire les jetons du dashboard et de Claude, garde GH_TOKEN", () => {
    const e = childEnv({ INGEST_TOKEN: "a", AGENT_TOKEN: "b", CLAUDE_CODE_OAUTH_TOKEN: "c", ANTHROPIC_API_KEY: "d", ANTHROPIC_BASE_URL: "e", GH_TOKEN: "g", PATH: "/bin" }, { X: "1" });
    expect(Object.keys(e).sort()).toEqual(["GH_TOKEN", "PATH", "X"]);
  });
});

describe("outcomeFromRun et buildEntry", () => {
  const lot = [pr(8), pr(9)];
  const result = {
    verdict: "READY_TO_MERGE",
    integrationBranch: "claude/integration",
    branches: [{ name: "claude/issue-8", status: "integree" }, { name: "claude/issue-9", status: "conflit" }],
    reasons: ["Tout est intégré"],
    notes: ["x".repeat(500), `ghp_${"a".repeat(30)}`],
    preview: { keptRunning: true, pid: 1234, port: 4137, url: "http://127.0.0.1:4137", worktree: "/w/integration/o__r/wt-1/integration" },
  };

  it("verdicts", () => {
    expect(outcomeFromRun({ code: 0, result }).verdict).toBe("READY_TO_MERGE");
    expect(outcomeFromRun({ code: 0, result: null }).verdict).toBe("FAILED");
    expect(outcomeFromRun({ code: 0, result: { verdict: "???" } }).verdict).toBe("FAILED");
    expect(outcomeFromRun({ code: 1, result, stderrTail: "boom\nErreur avec ghp_" + "a".repeat(30) })).toMatchObject({ verdict: "FAILED" });
    expect(outcomeFromRun({ code: 1, result, stderrTail: `a\nghp_${"a".repeat(30)}` }).extraNotes.join()).not.toMatch(/ghp_a/);
    const t = outcomeFromRun({ code: -1, timedOut: true, result: null });
    expect(t.verdict).toBe("FAILED");
    expect(t.extraNotes.join()).toMatch(/délai dépassé/);
  });

  it("fiche : PR intégrées, notes bornées et masquées, site en marche", () => {
    const e = buildEntry({ repo: "o/r", signature: "sig", now: Date.parse("2026-10-27T12:00:00Z"), integrationBranch: "claude/integration", base: "main", lot, outcome: outcomeFromRun({ code: 0, result }), failedRetries: 0, resultFile: "/r.json" });
    expect(e).toMatchObject({ repo: "o/r", signature: "sig", updatedAt: "2026-10-27T12:00:00.000Z", defaultBranch: "main", heads: { 8: "sha8", 9: "sha9" }, pullRequests: [8], verdict: "READY_TO_MERGE", previewUrl: "http://127.0.0.1:4137", failedRetries: 0, resultFile: "/r.json" });
    expect(e.preview).toEqual({ pid: 1234, port: 4137, worktree: "/w/integration/o__r/wt-1/integration", workDir: "/w/integration/o__r/wt-1" });
    expect(e.notes[0]).toBe("Tout est intégré");
    expect(e.notes.every((n) => n.length <= 300)).toBe(true);
    expect(JSON.stringify(e)).not.toMatch(/ghp_a/);
  });

  it("10 notes au plus, les notes ajoutées sont conservées ; pas de site : null", () => {
    const many = { ...result, preview: null, notes: Array.from({ length: 30 }, (_, i) => `n${i}`) };
    const e = buildEntry({ repo: "o/r", signature: "s", now: 0, integrationBranch: "claude/integration", base: "main", lot, outcome: outcomeFromRun({ code: 0, result: many }), failedRetries: 1, extraNotes: ["attribution impossible : plusieurs PR intégrées"] });
    expect(e.notes).toHaveLength(10);
    expect(e.notes[9]).toBe("attribution impossible : plusieurs PR intégrées");
    expect(e).toMatchObject({ preview: null, previewUrl: null, resultFile: null });
  });
});
