import { describe, expect, it } from "vitest";
import {
  assertWritableBranch,
  buildPushArgs,
  computeVerdict,
  isProtectedBranch,
  isValidRefName,
  parseArgs,
  renderMarkdown,
  USAGE,
  resolveIntegrationBranch,
  sanitizePrBranches,
  slugify,
  splitCommand,
  timeoutsFromEnv,
} from "./core.mjs";

describe("noms de branches et garde-fou « jamais la branche par défaut »", () => {
  it("valide les noms de branches", () => {
    for (const ok of ["claude/integration", "claude/issue-12", "claude/seo-rapport-2026-10-24-ab12"]) expect(isValidRefName(ok)).toBe(true);
    for (const bad of ["", "-f", "--force", "a..b", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "/a", "a/", "a//b", "a.lock", "x@{1}", ".caché/x"]) expect(isValidRefName(bad)).toBe(false);
  });
  it("protège la branche par défaut et main/master/HEAD", () => {
    expect(isProtectedBranch("main", "main")).toBe(true);
    expect(isProtectedBranch("master", "main")).toBe(true);
    expect(isProtectedBranch("refs/heads/prod-site", "prod-site")).toBe(true);
    expect(isProtectedBranch("HEAD", "main")).toBe(true);
    expect(isProtectedBranch("claude/integration", "main")).toBe(false);
  });
  it("refuse d'écrire hors de claude/ ou sur la branche par défaut", () => {
    expect(() => assertWritableBranch("main", "main")).toThrow(/protégée/);
    expect(() => assertWritableBranch("release-2026", "release-2026")).toThrow(/protégée/);
    expect(() => assertWritableBranch("feature/x", "main")).toThrow(/claude\//);
    expect(() => assertWritableBranch("claude/../main", "main")).toThrow(/invalide/);
    expect(assertWritableBranch("claude/integration", "main")).toBe("claude/integration");
  });
  it("la branche d'intégration a un défaut et reste sous claude/", () => {
    expect(resolveIntegrationBranch("", "main")).toBe("claude/integration");
    expect(resolveIntegrationBranch(undefined, "main")).toBe("claude/integration");
    expect(resolveIntegrationBranch("claude/preview-seo", "main")).toBe("claude/preview-seo");
    expect(() => resolveIntegrationBranch("main", "main")).toThrow();
    expect(() => resolveIntegrationBranch("integration", "main")).toThrow(/claude\//);
    // même une branche « claude/… » égale à la branche par défaut d'un dépôt atypique est refusée
    expect(() => resolveIntegrationBranch("claude/base", "claude/base")).toThrow(/protégée/);
  });
  it("trie les branches de PR : ordre conservé, doublons et refus signalés", () => {
    const r = sanitizePrBranches(["claude/a", "origin/claude/b", "claude/a", "main", "feature/z", "claude/integration", "--force", "claude/c"], {
      defaultBranch: "main",
      integrationBranch: "claude/integration",
    });
    expect(r.accepted).toEqual(["claude/a", "claude/b", "claude/c"]);
    expect(r.rejected.map((x) => x.name)).toEqual(["main", "feature/z", "claude/integration", "--force"]);
  });
  it("le push est un refspec explicite vers la branche d'intégration uniquement", () => {
    expect(buildPushArgs({ remote: "origin", branch: "claude/integration", defaultBranch: "main" })).toEqual(["push", "origin", "HEAD:refs/heads/claude/integration"]);
    expect(buildPushArgs({ remote: "origin", branch: "claude/integration", defaultBranch: "main", leaseSha: "abcdef1234567" })).toEqual([
      "push",
      "--force-with-lease=refs/heads/claude/integration:abcdef1234567",
      "origin",
      "HEAD:refs/heads/claude/integration",
    ]);
    expect(() => buildPushArgs({ remote: "origin", branch: "main", defaultBranch: "main" })).toThrow();
    expect(() => buildPushArgs({ remote: "origin", branch: "master", defaultBranch: "main", leaseSha: "abcdef1" })).toThrow();
    expect(() => buildPushArgs({ remote: "origin", branch: "claude/x", defaultBranch: "main", leaseSha: "pas-une-empreinte" })).toThrow(/Empreinte/);
    expect(() => buildPushArgs({ remote: "--mirror", branch: "claude/x", defaultBranch: "main" })).toThrow();
    // aucun argument dangereux
    const args = buildPushArgs({ remote: "origin", branch: "claude/integration", defaultBranch: "main", leaseSha: "abcdef1" });
    for (const forbidden of ["--all", "--mirror", "--force", "-f", "--delete"]) expect(args).not.toContain(forbidden);
    expect(args.some((a) => a.startsWith("+"))).toBe(false);
  });
});

describe("lecture de la ligne de commande", () => {
  const base = ["--repo-dir", "/srv/site", "--branches", "claude/a,claude/b"];
  it("lit les options et valeurs par défaut", () => {
    const o = parseArgs(base, {});
    expect(o.repoDir).toBe("/srv/site");
    expect(o.branches).toEqual(["claude/a", "claude/b"]);
    expect(o.remote).toBe("origin");
    expect(o.keepRunning).toBe(false);
    expect(o.noPush).toBe(false);
    expect(o.previewPort).toBeNull();
  });
  it("accepte --option=valeur, les options répétées et les drapeaux", () => {
    const o = parseArgs(["--repo-dir=/x", "--branch", "claude/a", "--branch=claude/b", "--page", "/", "--pages", "/a,/b", "--keep-running", "--no-push", "--no-baseline", "--preview-port", "4150", "--start-cmd", "npm start -- -p {port}"], {
      MC_PREVIEW_PORT_RANGE: "4300-4310",
    });
    expect(o.branches).toEqual(["claude/a", "claude/b"]);
    expect(o.pages).toEqual(["/", "/a", "/b"]);
    expect([o.keepRunning, o.noPush, o.noBaseline]).toEqual([true, true, true]);
    expect(o.previewPort).toBe(4150);
    expect(o.startCommand).toBe("npm start -- -p {port}");
    expect(o.portRangeRaw).toBe("4300-4310");
  });
  it("signale le mauvais usage", () => {
    expect(parseArgs([], {}).error).toMatch(/repo-dir/);
    expect(parseArgs(["--repo-dir", "/x"], {}).error).toMatch(/branche/);
    expect(parseArgs([...base, "--bidon"], {}).error).toMatch(/inconnue/);
    expect(parseArgs([...base, "--preview-port", "80"], {}).error).toMatch(/1024/);
    expect(parseArgs([...base, "--keep-running=oui"], {}).error).toMatch(/valeur/);
    expect(parseArgs([...base, "--remote"], {}).error).toMatch(/valeur/);
    expect(parseArgs([...base, "--remote", "-x"], {}).error).toMatch(/distant/);
    expect(parseArgs([...base, "--default-branch", "a..b"], {}).error).toMatch(/invalide/);
  });
  it("--help sans autre option", () => {
    expect(parseArgs(["--help"], {}).help).toBe(true);
  });
  it("découpe GIT_CMD et lit les délais", () => {
    expect(splitCommand('docker exec "mon conteneur" git')).toEqual(["docker", "exec", "mon conteneur", "git"]);
    const t = timeoutsFromEnv({ MC_INTEGRATION_BUILD_TIMEOUT_MIN: "3", MC_INTEGRATION_START_TIMEOUT_S: "zzz", MC_INTEGRATION_TOTAL_MIN: "1" });
    expect(t.buildMs).toBe(180_000);
    expect(t.startMs).toBe(60_000);
    expect(t.totalMs).toBe(30 * 60_000); // 1 est sous le minimum : défaut
    expect(slugify("D:\\work\\mon site")).toBe("mon-site");
    expect(slugify("bkourouma/immotopia")).toBe("immotopia");
  });
});

describe("verdict", () => {
  const ok = { ok: true };
  const merged = [{ name: "claude/a", status: "integree" }];
  const smoke = { issues: [], errors: 0, warnings: 0 };
  it("READY_TO_MERGE : tout intégré, site démarré, pas de nouvelle erreur", () => {
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke, comparison: { newIssues: [] } }).verdict).toBe("READY_TO_MERGE");
  });
  it("les erreurs déjà présentes sur la branche par défaut ne bloquent pas, les avertissements non plus", () => {
    const withExisting = { ...smoke, issues: [{ path: "/", code: "robots_missing", level: "error", message: "x" }] };
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke: withExisting, comparison: { newIssues: [{ path: "/", code: "title_length", level: "warn", message: "w" }] } }).verdict).toBe("READY_TO_MERGE");
  });
  it("NEEDS_FIX : nouvelle erreur SEO", () => {
    const v = computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke, comparison: { newIssues: [{ path: "/x", code: "h1_multiple", level: "error", message: "2 H1" }] } });
    expect(v.verdict).toBe("NEEDS_FIX");
    expect(v.reasons.join(" ")).toMatch(/\/x/);
  });
  it("NEEDS_FIX : sans référence, toutes les erreurs comptent", () => {
    const withErr = { issues: [{ path: "/", code: "noindex", level: "error", message: "noindex" }] };
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke: withErr, comparison: null }).verdict).toBe("NEEDS_FIX");
  });
  it("NEEDS_FIX : chacune des nouvelles erreurs PR-5 (X-Robots-Tag, canonical, sitemap, lien interne, hreflang) bloque la fusion", () => {
    const pr5Codes = [
      "noindex_header",
      "canonical_missing",
      "canonical_invalid",
      "canonical_out_of_origin",
      "canonical_target_error",
      "canonical_target_noindex",
      "sitemap_page_missing",
      "internal_link_broken",
      "hreflang_invalid_code",
      "hreflang_duplicate",
      "hreflang_target_error",
      "hreflang_target_noindex",
      "hreflang_no_return",
    ];
    for (const code of pr5Codes) {
      const issue = { path: "/tarifs", code, level: "error", message: `Erreur ${code}` };
      const v = computeVerdict({
        branches: merged,
        steps: { install: ok, build: ok, start: ok },
        smoke: { issues: [issue], errors: 1, warnings: 0 },
        comparison: { newIssues: [issue] },
      });
      expect(v.verdict, code).toBe("NEEDS_FIX");
      expect(v.reasons.join(" "), code).toContain(`/tarifs`);
    }
  });
  it("NEEDS_FIX : un conflit, même si le reste est vert", () => {
    const v = computeVerdict({ branches: [...merged, { name: "claude/b", status: "conflit" }], steps: { install: ok, build: ok, start: ok }, smoke, comparison: { newIssues: [] } });
    expect(v.verdict).toBe("NEEDS_FIX");
    expect(v.reasons[0]).toMatch(/claude\/b/);
  });
  it("NEEDS_FIX : tout en conflit ; FAILED : rien à intégrer", () => {
    expect(computeVerdict({ branches: [{ name: "claude/a", status: "conflit" }] }).verdict).toBe("NEEDS_FIX");
    expect(computeVerdict({ branches: [{ name: "claude/a", status: "deja_a_jour" }] }).verdict).toBe("FAILED");
  });
  it("FAILED : build ou démarrage en échec, erreur fatale, test de fumée absent", () => {
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: { ok: false }, start: null }, smoke: null }).verdict).toBe("FAILED");
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: { ok: false, timedOut: true } }, smoke: null }).reasons.join(" ")).toMatch(/délai/);
    expect(computeVerdict({ fatalError: "git a planté", branches: merged }).verdict).toBe("FAILED");
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke: null }).verdict).toBe("FAILED");
  });
  it("NEEDS_FIX : poussée en échec, jamais « prêt à fusionner »", () => {
    const v = computeVerdict({ branches: merged, steps: { install: ok, build: ok, start: ok }, smoke, comparison: { newIssues: [] }, pushError: "stale info" });
    expect(v.verdict).toBe("NEEDS_FIX");
    expect(v.reasons.join(" ")).toMatch(/Poussée.*stale info/);
    expect(computeVerdict({ branches: merged, steps: { install: ok, build: { ok: false }, start: null }, smoke: null, pushError: "x" }).verdict).toBe("FAILED");
  });
  it("FAILED prime sur NEEDS_FIX", () => {
    const v = computeVerdict({ branches: [...merged, { name: "claude/b", status: "conflit" }], steps: { install: ok, build: { ok: false }, start: null }, smoke: null });
    expect(v.verdict).toBe("FAILED");
    expect(v.reasons.length).toBeGreaterThan(1);
  });
});

describe("résumé Markdown", () => {
  it("produit un résumé en français avec tableau des branches et anomalies", () => {
    const md = renderMarkdown({
      verdict: "NEEDS_FIX",
      reasons: ["Conflit de fusion avec « claude/b »."],
      integrationBranch: "claude/integration",
      defaultBranch: "main",
      defaultSha: "0123456789abcdef",
      remote: "origin",
      push: { done: true },
      repoDir: "/srv/site",
      durationMs: 12_000,
      branches: [
        { name: "claude/a", status: "integree", detail: "fusionnée" },
        { name: "claude/b", status: "conflit", detail: "1 fichier(s) en conflit : index.html" },
      ],
      steps: { install: { name: "installation", skipped: true, ok: true }, build: { name: "construction", ok: false, command: "npm run build", durationMs: 2000, logExcerpt: "boum" } },
      smoke: { pages: [{ path: "/", status: 200 }], errors: 1, warnings: 0, issues: [] },
      comparison: { hasBaseline: true, newIssues: [{ path: "/", level: "error", message: "title manquant" }], existingIssues: [], fixedIssues: [], changes: [{ path: "/", field: "title", before: "A|B", after: "C" }] },
      baseline: {},
      notes: ["note"],
    });
    expect(md).toMatch(/À CORRIGER/);
    expect(md).toMatch(/\| `claude\/b` \| CONFLIT/);
    expect(md).toMatch(/title manquant/);
    expect(md).toMatch(/A\\\|B/);
    expect(md).toMatch(/boum/);
    expect(md).not.toMatch(/\r/);
  });
  it("neutralise le contenu non fiable : blocs de code, balises HTML, mentions", () => {
    const md = renderMarkdown({
      verdict: "NEEDS_FIX",
      reasons: ["SEO : / — <img src=x onerror=alert(1)> @maintainer"],
      integrationBranch: "claude/integration",
      defaultBranch: "main",
      remote: "origin",
      push: { done: false, reason: "refusée @admin" },
      repoDir: "/srv/site",
      durationMs: 1000,
      branches: [],
      steps: { build: { name: "construction", ok: false, command: "npm run `evil`", logExcerpt: ["avant", "```", "</details><script>x</script> @bob", "```", "apres"].join("\n") } },
      smoke: { pages: [{ path: "/", status: 200 }], errors: 0, warnings: 0, issues: [] },
      comparison: {
        hasBaseline: true,
        newIssues: [{ path: "/<b>", level: "warn", message: "titre <script> @eve" }],
        existingIssues: [],
        fixedIssues: [],
        changes: [{ path: "/", field: "title", before: "<b>Avant</b> @alice", after: "Après | `code`" }],
      },
      notes: ["note @zoe <i>"],
    });
    // le journal ne peut pas refermer son bloc de code : une seule paire de clôtures
    expect(md.match(/^```$/gm)).toHaveLength(2);
    // balises et mentions : inertes dans le bloc de code, neutralisées partout ailleurs
    const outside = md.replace(/^```$[\s\S]*?^```$/gm, "");
    expect(outside).not.toMatch(/<(?!\/?details|\/?summary)[a-z/]/i);
    expect(outside).not.toMatch(/@[a-z]/i);
    expect(outside).toContain("&lt;b&gt;Avant&lt;/b&gt; &#64;alice");
    expect(outside).toContain("Après \\| 'code'");
  });
});

describe("aide", () => {
  it("--preview-port mentionne MC_PREVIEW_PORT_RANGE et le port libre", () => {
    expect(USAGE).toMatch(/--preview-port[^\n]*libre[^\n]*MC_PREVIEW_PORT_RANGE[^\n]*4100-4199/);
  });
});
