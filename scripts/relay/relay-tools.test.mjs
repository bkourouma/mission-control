import { describe, expect, it } from "vitest";
import {
  ALLOWED_TOOLS,
  DISALLOWED_TOOLS,
  RUN_KINDS,
  SEO_ALLOWED_TOOLS,
  SEO_DISALLOWED_TOOLS,
  SUPERVISEUR_ALLOWED_TOOLS,
  assertSafeToolLists,
  claudeArgsFor,
  limitsFor,
  toolsFor,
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
      expect(a[5]).toBe(k === "SEO_AUDIT" ? "default" : "acceptEdits");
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
  });
  it("surcharge par variable", () => {
    expect(limitsFor("ISSUE", { MC_CLAUDE_MAX_MINUTES: "10", MC_CLAUDE_MAX_BUDGET_USD: "1.5" })).toEqual({ maxMs: 600_000, budget: 1.5 });
    expect(limitsFor("SEO_AUDIT", { MC_SEO_MAX_MINUTES: "5", MC_CLAUDE_MAX_BUDGET_USD: "2" })).toEqual({ maxMs: 300_000, budget: 2 });
    expect(limitsFor("SUPERVISEUR", { MC_SUPERVISOR_MAX_MINUTES: "20", MC_SUPERVISOR_MAX_BUDGET_USD: "8", MC_SUPERVISOR_MAX_SUBAGENTS: "2" })).toEqual({ maxMs: 1_200_000, budget: 8, maxSubagents: 2 });
    expect(limitsFor("PR_FIX", { MC_PR_FIX_MAX_MINUTES: "7", MC_PR_FIX_MAX_BUDGET_USD: "1" })).toEqual({ maxMs: 420_000, budget: 1 });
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
