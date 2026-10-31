import { describe, expect, it } from "vitest";
import {
  ALLOWED_TOOLS,
  DISALLOWED_TOOLS,
  RUN_KINDS,
  SEO_ALLOWED_TOOLS,
  SEO_DISALLOWED_TOOLS,
  SUPERVISEUR_ALLOWED_TOOLS,
  VERIFIER_ALLOWED_TOOLS,
  VERIFIER_DISALLOWED_TOOLS,
  assertSafeToolLists,
  claudeArgsFor,
  limitsFor,
  otherReviewDirReadRules,
  toolsFor,
  workRootReadRules,
} from "./tools.mjs";

describe("listes d'outils", () => {
  it("ALLOWED_TOOLS et SEO_* strictement identiques à l'existant", () => {
    expect(ALLOWED_TOOLS).toEqual([
      "Read", "Glob", "Grep", "Edit", "Write", "MultiEdit", "NotebookEdit", "TodoWrite",
      "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", "Bash(git add:*)", "Bash(git commit:*)",
      "Bash(npm:*)", "Bash(npx:*)", "Bash(node:*)", "Bash(pnpm:*)", "Bash(yarn:*)", "Bash(ls:*)", "Bash(mkdir:*)",
    ]);
    expect(SEO_ALLOWED_TOOLS).toEqual(["Read", "Glob", "Grep", "TodoWrite", "WebSearch", "WebFetch"]);
    expect(SEO_DISALLOWED_TOOLS.slice(0, 8)).toEqual(["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Read(//home/node/.openclaw/**)", "Glob(//home/node/.openclaw/**)", "Grep(//home/node/.openclaw/**)"]);
    for (const t of ["Read", "Glob", "Grep", "Edit", "Write"]) {
      for (const p of ["~/.claude-env", "~/.claude-env/**", "~/.config/gh/**", "//home/node/.claude-env", "//home/node/.claude-env/**", "//home/node/.config/gh/**"]) expect(SEO_DISALLOWED_TOOLS).toContain(`${t}(${p})`);
    }
  });
  it("le superviseur peut lancer des sous-agents", () => {
    expect(SUPERVISEUR_ALLOWED_TOOLS).toEqual([...ALLOWED_TOOLS, "Task", "Agent"]);
    expect(ALLOWED_TOOLS).not.toContain("Task");
  });
  it("aucun outil autorisé ne permet push, docker, ssh, force, no-verify, .env, openclaw", () => {
    for (const list of [ALLOWED_TOOLS, SUPERVISEUR_ALLOWED_TOOLS]) {
      for (const t of list) expect(t).not.toMatch(/push|docker|ssh|--force|--no-verify|\.env|openclaw/i);
    }
  });
  it("DISALLOWED_TOOLS contient les interdits (existants et nouveaux)", () => {
    for (const t of [
      "WebFetch", "WebSearch", "Read(//home/node/.openclaw/**)", "Edit(//home/node/.openclaw/**)", "Write(//home/node/.openclaw/**)",
      "Bash(git push:*)", "Bash(gh:*)", "Bash(curl:*)", "Bash(wget:*)", "Bash(docker:*)", "Bash(ssh:*)", "Bash(scp:*)", "Bash(sudo:*)",
      "Bash(*--force*)", "Bash(*--no-verify*)", "Read(**/.env)", "Read(**/.env.*)", "Bash(cat *.env*)",
    ]) expect(DISALLOWED_TOOLS).toContain(t);
  });
  it("DISALLOWED_TOOLS interdit lecture, écriture et édition de ~/.claude-env et ~/.config/gh", () => {
    for (const t of ["Read", "Edit", "Write"]) {
      for (const p of ["~/.claude-env", "~/.claude-env/**", "~/.config/gh/**", "//home/node/.claude-env", "//home/node/.claude-env/**", "//home/node/.config/gh/**"]) expect(DISALLOWED_TOOLS).toContain(`${t}(${p})`);
    }
    for (const bad of ["Read(~/.claude-env/x)", "Bash(cat ~/.config/gh/hosts.yml)"]) {
      expect(() => assertSafeToolLists({ allowed: [...ALLOWED_TOOLS, bad], disallowed: DISALLOWED_TOOLS }), bad).toThrow(Error);
    }
  });
});

describe("toolsFor et assertSafeToolLists", () => {
  it("toolsFor par type", () => {
    expect(toolsFor("ISSUE")).toEqual({ allowed: ALLOWED_TOOLS, disallowed: DISALLOWED_TOOLS });
    expect(toolsFor("PR_FIX").allowed).toEqual(ALLOWED_TOOLS);
    expect(toolsFor("SUPERVISEUR").allowed).toEqual(SUPERVISEUR_ALLOWED_TOOLS);
    expect(toolsFor("SEO_AUDIT")).toEqual({ allowed: SEO_ALLOWED_TOOLS, disallowed: SEO_DISALLOWED_TOOLS });
    expect(toolsFor("PR_REVIEW")).toEqual({ allowed: VERIFIER_ALLOWED_TOOLS, disallowed: VERIFIER_DISALLOWED_TOOLS });
    expect(() => toolsFor("AUTRE")).toThrow(Error);
  });
  it("les listes livrées sont sûres pour chaque type", () => {
    for (const k of RUN_KINDS) expect(() => assertSafeToolLists(toolsFor(k), k)).not.toThrow();
  });
  it("lève sur une liste piégée", () => {
    const base = toolsFor("ISSUE");
    for (const bad of ["Bash(git push:*)", "Bash(docker:*)", "Bash(ssh:*)", "Bash(sudo:*)", "Bash(curl:*)", "Bash(gh:*)", "Bash(git commit --no-verify:*)", "Bash(git reset --force:*)", "Read(**/.env)", "Read(//home/node/.openclaw/**)", "WebFetch", "WebSearch"]) {
      expect(() => assertSafeToolLists({ allowed: [...base.allowed, bad], disallowed: base.disallowed }), bad).toThrow(Error);
    }
  });
  it("lève si un interdit de base manque", () => {
    const base = toolsFor("ISSUE");
    for (const miss of ["Bash(git push:*)", "Bash(docker:*)", "Bash(ssh:*)", "Read(//home/node/.openclaw/**)"]) {
      expect(() => assertSafeToolLists({ allowed: base.allowed, disallowed: base.disallowed.filter((d) => d !== miss) })).toThrow(Error);
    }
  });
  it("le web n'est permis que pour SEO_AUDIT", () => {
    const seo = toolsFor("SEO_AUDIT");
    expect(() => assertSafeToolLists(seo)).toThrow(Error);
    expect(() => assertSafeToolLists(seo, "SEO_AUDIT")).not.toThrow();
  });
});

describe("claudeArgsFor", () => {
  const head = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode"];
  it("même ordre d'arguments que l'existant pour chaque type", () => {
    for (const k of RUN_KINDS) {
      const a = claudeArgsFor(k, { model: "m", budget: 5 });
      expect(a.slice(0, 5)).toEqual(head);
      expect(a[5]).toBe(k === "SEO_AUDIT" || k === "PR_REVIEW" ? "default" : "acceptEdits");
      expect(a[6]).toBe("--allowedTools");
      const dis = a.indexOf("--disallowedTools");
      expect(a.slice(7, dis)).toEqual(toolsFor(k).allowed);
      expect(a.slice(dis + 1, dis + 1 + toolsFor(k).disallowed.length)).toEqual(toolsFor(k).disallowed);
      expect(a.slice(-4)).toEqual(["--max-budget-usd", "5", "--model", "m"]);
    }
  });
  it("sans budget ni modèle : ni --max-budget-usd ni --model", () => {
    const a = claudeArgsFor("ISSUE", {});
    expect(a).not.toContain("--max-budget-usd");
    expect(a).not.toContain("--model");
    expect(claudeArgsFor("ISSUE")).toEqual(a);
  });
  it("type inconnu => Error", () => {
    expect(() => claudeArgsFor("X", {})).toThrow(Error);
  });
});

describe("limitsFor", () => {
  it("valeurs par défaut", () => {
    expect(limitsFor("ISSUE", {})).toEqual({ maxMs: 45 * 60_000, budget: 5 });
    expect(limitsFor("SEO_AUDIT", {})).toEqual({ maxMs: 30 * 60_000, budget: 5 });
    expect(limitsFor("SUPERVISEUR", {})).toEqual({ maxMs: 45 * 60_000, budget: 5, maxSubagents: 3 });
    expect(limitsFor("PR_FIX", {})).toEqual({ maxMs: 30 * 60_000, budget: 3 });
    expect(limitsFor("PR_REVIEW", {})).toEqual({ maxMs: 10 * 60_000, budget: 1 });
  });
  it("surcharge par variable", () => {
    expect(limitsFor("ISSUE", { MC_CLAUDE_MAX_MINUTES: "10", MC_CLAUDE_MAX_BUDGET_USD: "1.5" })).toEqual({ maxMs: 600_000, budget: 1.5 });
    expect(limitsFor("SEO_AUDIT", { MC_SEO_MAX_MINUTES: "5", MC_CLAUDE_MAX_BUDGET_USD: "2" })).toEqual({ maxMs: 300_000, budget: 2 });
    expect(limitsFor("SUPERVISEUR", { MC_SUPERVISOR_MAX_MINUTES: "20", MC_SUPERVISOR_MAX_BUDGET_USD: "8", MC_SUPERVISOR_MAX_SUBAGENTS: "2" })).toEqual({ maxMs: 1_200_000, budget: 8, maxSubagents: 2 });
    expect(limitsFor("PR_FIX", { MC_PR_FIX_MAX_MINUTES: "7", MC_PR_FIX_MAX_BUDGET_USD: "1" })).toEqual({ maxMs: 420_000, budget: 1 });
    expect(limitsFor("PR_REVIEW", { MC_VERIFIER_MAX_MINUTES: "4", MC_VERIFIER_MAX_BUDGET_USD: "0.5" })).toEqual({ maxMs: 240_000, budget: 0.5 });
    expect(limitsFor("PR_REVIEW", { MC_VERIFIER_MAX_MINUTES: "abc", MC_VERIFIER_MAX_BUDGET_USD: "-1" })).toEqual({ maxMs: 600_000, budget: 1 });
  });
  it("sous-agents bornés 1..5", () => {
    expect(limitsFor("SUPERVISEUR", { MC_SUPERVISOR_MAX_SUBAGENTS: "99" }).maxSubagents).toBe(3);
    expect(limitsFor("SUPERVISEUR", { MC_SUPERVISOR_MAX_SUBAGENTS: "0.5" }).maxSubagents).toBe(1);
    expect(limitsFor("SUPERVISEUR", { MC_SUPERVISOR_MAX_SUBAGENTS: "-3" }).maxSubagents).toBe(3);
  });
  it("valeurs invalides => défaut ; type inconnu => Error", () => {
    for (const v of ["abc", "0", "-5", "", "NaN", "Infinity"]) expect(limitsFor("ISSUE", { MC_CLAUDE_MAX_MINUTES: v, MC_CLAUDE_MAX_BUDGET_USD: v })).toEqual({ maxMs: 45 * 60_000, budget: 5 });
    expect(limitsFor("PR_FIX", undefined)).toEqual({ maxMs: 30 * 60_000, budget: 3 });
    expect(() => limitsFor("X", {})).toThrow(Error);
  });
});

describe("vérificateur de pull request (PR_REVIEW)", () => {
  it("autorisés : exactement Read, Glob, Grep", () => {
    expect(VERIFIER_ALLOWED_TOOLS).toEqual(["Read", "Glob", "Grep"]);
    expect(toolsFor("PR_REVIEW").allowed).toEqual(["Read", "Glob", "Grep"]);
  });
  it("interdits : écriture, shell, sous-agents, web, secrets de l'hôte", () => {
    for (const t of ["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Task", "Agent", "TodoWrite", "WebFetch", "WebSearch", "Bash(git push:*)", "Glob(//home/node/.openclaw/**)", "Grep(//home/node/.openclaw/**)", "Read(//home/node/.openclaw/**)"]) {
      expect(VERIFIER_DISALLOWED_TOOLS, t).toContain(t);
    }
    for (const t of ["Glob", "Grep"]) {
      for (const p of ["~/.claude-env", "~/.claude-env/**", "~/.config/gh/**", "//home/node/.claude-env/**", "//home/node/.config/gh/**"]) expect(VERIFIER_DISALLOWED_TOOLS).toContain(`${t}(${p})`);
    }
    expect(new Set(VERIFIER_DISALLOWED_TOOLS).size).toBe(VERIFIER_DISALLOWED_TOOLS.length);
  });
  it("les listes livrées passent le garde-fou", () => {
    expect(() => assertSafeToolLists(toolsFor("PR_REVIEW"), "PR_REVIEW")).not.toThrow();
  });
  it("le garde-fou lève si l'autorisé contient autre chose que Read/Glob/Grep", () => {
    const base = toolsFor("PR_REVIEW");
    for (const extra of ["Bash", "Edit", "Write", "TodoWrite", "Task", "Bash(ls:*)", "Read(src/**)"]) {
      expect(() => assertSafeToolLists({ allowed: [...base.allowed, extra], disallowed: base.disallowed }, "PR_REVIEW"), extra).toThrow(Error);
    }
  });
  it("le garde-fou lève si un interdit essentiel manque", () => {
    const base = toolsFor("PR_REVIEW");
    for (const miss of ["Bash", "Edit", "Write", "WebFetch", "WebSearch", "Bash(git push:*)"]) {
      expect(() => assertSafeToolLists({ allowed: base.allowed, disallowed: base.disallowed.filter((d) => d !== miss) }, "PR_REVIEW"), miss).toThrow(Error);
    }
  });
  it("arguments : permission-mode default, jamais acceptEdits, budget et modèle", () => {
    const a = claudeArgsFor("PR_REVIEW", { model: "m", budget: 1 });
    expect(a[a.indexOf("--permission-mode") + 1]).toBe("default");
    expect(a).not.toContain("acceptEdits");
    expect(a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"))).toEqual(["Read", "Glob", "Grep"]);
    expect(a.slice(-4)).toEqual(["--max-budget-usd", "1", "--model", "m"]);
  });
  it("--strict-mcp-config pour PR_REVIEW uniquement, après la liste des interdits", () => {
    const a = claudeArgsFor("PR_REVIEW", { model: "m", budget: 1 });
    expect(a).toContain("--strict-mcp-config");
    expect(a.indexOf("--strict-mcp-config")).toBeGreaterThan(a.indexOf("--disallowedTools"));
    for (const k of ["ISSUE", "SEO_AUDIT", "SUPERVISEUR", "PR_FIX"]) expect(claudeArgsFor(k, { model: "m", budget: 1 }), k).not.toContain("--strict-mcp-config");
  });
  it("lectures bornées : système et HOME interdits en Read, Glob et Grep (formes ~ et //home/node)", () => {
    const d = toolsFor("PR_REVIEW").disallowed;
    for (const t of ["Read", "Glob", "Grep"]) {
      for (const sys of ["//proc/**", "//sys/**", "//etc/**", "//root/**"]) expect(d, `${t} ${sys}`).toContain(`${t}(${sys})`);
      for (const h of [".claude/**", ".claude.json", ".claude-env*", ".claude-env*/**", ".config/**", ".ssh/**", ".gitconfig", ".git-credentials", ".npmrc", ".openclaw/**"]) {
        expect(d, `${t} ~/${h}`).toContain(`${t}(~/${h})`);
        expect(d, `${t} //home/node/${h}`).toContain(`${t}(//home/node/${h})`);
      }
    }
    expect(() => assertSafeToolLists(toolsFor("PR_REVIEW"), "PR_REVIEW")).not.toThrow();
  });
  it("workRoot : cache, wt, state et seo-* interdits, jamais rev-<id> ni le dossier entier ; sans workRoot rien d'ajouté", () => {
    const withRoot = claudeArgsFor("PR_REVIEW", { workRoot: "/home/node/work/" });
    const d = withRoot.slice(withRoot.indexOf("--disallowedTools") + 1, withRoot.indexOf("--strict-mcp-config"));
    for (const t of ["Read", "Glob", "Grep"]) for (const sub of ["cache", "wt", "state", "seo-*"]) expect(d, `${t} ${sub}`).toContain(`${t}(//home/node/work/${sub}/**)`);
    expect(d.some((x) => x.includes("/work/rev-") || x.includes("/work/**") || x.includes("/work)"))).toBe(false);
    const withState = claudeArgsFor("PR_REVIEW", { workRoot: "/home/node/work", stateDir: "/home/node/state" });
    for (const t of ["Read", "Glob", "Grep"]) expect(withState).toContain(`${t}(//home/node/state/**)`);
    expect(workRootReadRules(undefined, ["/x/state"])).toEqual(["Read(//x/state/**)", "Glob(//x/state/**)", "Grep(//x/state/**)"]);
    expect(workRootReadRules(undefined)).toEqual([]);
    expect(workRootReadRules("  ")).toEqual([]);
    expect(workRootReadRules("C:\\relais\\work")).toContain("Read(C:/relais/work/cache/**)");
    const without = claudeArgsFor("PR_REVIEW", {});
    expect(without.filter((x) => x.includes("/work/"))).toEqual([]);
    expect(claudeArgsFor("ISSUE", { workRoot: "/home/node/work" }).filter((x) => x.includes("/work/"))).toEqual([]);
  });
  it("dossiers rev-* des autres runs : interdits un par un, le sien reste lisible ; sans reviewDir rien d'ajouté", () => {
    const names = ["rev-mon-run", "rev-autre1", "rev-autre_2", "cache", "rev-", "rev-bad name", "revue"];
    const rules = otherReviewDirReadRules("/home/node/work/", "rev-mon-run", names);
    for (const t of ["Read", "Glob", "Grep"]) {
      for (const n of ["rev-autre1", "rev-autre_2"]) {
        expect(rules).toContain(`${t}(//home/node/work/${n})`);
        expect(rules).toContain(`${t}(//home/node/work/${n}/**)`);
      }
    }
    expect(rules.some((r) => r.includes("rev-mon-run"))).toBe(false);
    expect(rules.some((r) => r.includes("cache") || r.includes("revue") || r.includes("bad"))).toBe(false);
    expect(otherReviewDirReadRules("/w", undefined, names)).toEqual([]);
    expect(otherReviewDirReadRules("", "rev-x", names)).toEqual([]);
    expect(otherReviewDirReadRules("/w", "../x", names)).toEqual([]);
    const args = claudeArgsFor("PR_REVIEW", { workRoot: "/home/node/work", reviewDir: "rev-mon-run", reviewSiblings: names });
    expect(args).toContain("Read(//home/node/work/rev-autre1/**)");
    expect(args.some((x) => x.includes("rev-mon-run"))).toBe(false);
    expect(claudeArgsFor("PR_REVIEW", { workRoot: "/home/node/work", reviewSiblings: names }).some((x) => x.includes("rev-autre1"))).toBe(false);
    expect(claudeArgsFor("ISSUE", { workRoot: "/home/node/work", reviewDir: "rev-mon-run", reviewSiblings: names }).some((x) => x.includes("rev-autre1"))).toBe(false);
  });
  it("sans liste fournie, les voisins sont lus dans workRoot (dossier absent : rien)", () => {
    expect(otherReviewDirReadRules("/chemin/inexistant/xyz", "rev-a")).toEqual([]);
  });
});
