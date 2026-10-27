import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRepoReport, collectClaudeSessions, isEmptyRepoError, isRelayBranch, mapCi, mapCommit, mapClaudeSessions, parseArgs, parseRecentPages, splitCommand, sumCounts } from "./collect-github.mjs";

const SCRIPT = fileURLToPath(new URL("./collect-github.mjs", import.meta.url));

// Fixture réaliste : commit renvoyé par GET /repos/{o}/{r}/commits (champs inutiles conservés exprès).
const rawCommit = {
  sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  node_id: "C_kwDOAA",
  commit: {
    author: { name: "Baba Kourouma", email: "baba@example.com", date: "2026-09-30T08:00:00Z" },
    committer: { name: "GitHub", email: "noreply@github.com", date: "2026-09-30T08:05:00Z" },
    message: "Corrige le login\n\nLe cookie n'était pas renvoyé derrière le proxy.",
  },
  author: { login: "bkourouma", id: 1 },
  html_url: "https://github.com/bkourouma/immotopia/commit/a1b2c3d",
};

describe("splitCommand", () => {
  it("découpe sur les espaces", () => {
    expect(splitCommand("docker exec openclaw-openclaw-gateway-1 gh")).toEqual(["docker", "exec", "openclaw-openclaw-gateway-1", "gh"]);
    expect(splitCommand("  gh  ")).toEqual(["gh"]);
    expect(splitCommand("")).toEqual([]);
  });
  it("accepte les guillemets pour un chemin avec espaces", () => {
    expect(splitCommand('node "C:\\Mes Outils\\gh.mjs"')).toEqual(["node", "C:\\Mes Outils\\gh.mjs"]);
  });
});

describe("mapCi", () => {
  const run = (status, conclusion) => ({ status, conclusion, html_url: "https://github.com/o/r/actions/runs/9" });
  it("succès / échec", () => {
    expect(mapCi(run("completed", "success"))).toEqual({ status: "SUCCESS", url: "https://github.com/o/r/actions/runs/9" });
    for (const c of ["failure", "timed_out", "startup_failure"]) expect(mapCi(run("completed", c)).status).toBe("FAILURE");
  });
  it("en cours ou en attente → PENDING", () => {
    for (const s of ["queued", "in_progress", "waiting", "requested", "pending"]) expect(mapCi(run(s, null)).status).toBe("PENDING");
  });
  it("aucun run → NONE", () => {
    expect(mapCi(undefined)).toEqual({ status: "NONE" });
  });
  it("annulé / ignoré / neutre / action requise → rien à envoyer", () => {
    for (const c of ["cancelled", "skipped", "neutral", "action_required"]) expect(mapCi(run("completed", c))).toBeUndefined();
  });
  it("n'envoie qu'une adresse http(s)", () => {
    expect(mapCi({ status: "completed", conclusion: "success", html_url: "javascript:alert(1)" }).url).toBeNull();
  });
});

describe("mapCommit", () => {
  it("garde 7 caractères de sha, la première ligne du message et la date ISO du commiteur", () => {
    expect(mapCommit(rawCommit)).toEqual({ sha: "a1b2c3d", message: "Corrige le login", author: "Baba Kourouma", date: "2026-09-30T08:05:00.000Z" });
  });
  it("retombe sur le login quand le nom manque", () => {
    const c = { ...rawCommit, commit: { ...rawCommit.commit, author: { date: "2026-09-30T08:00:00Z" }, committer: undefined } };
    expect(mapCommit(c)).toMatchObject({ author: "bkourouma", date: "2026-09-30T08:00:00.000Z" });
  });
  it("null si inexploitable", () => {
    expect(mapCommit(null)).toBeNull();
    expect(mapCommit({ sha: "abc", commit: { message: "x", author: { date: "pas une date" } } })).toBeNull();
  });
});

describe("décomptes", () => {
  it("somme les pages", () => {
    expect(sumCounts("30\n12\n")).toBe(42);
    expect(sumCounts("")).toBe(0);
  });
  it("lit les pages de commits récents", () => {
    const out = [JSON.stringify({ n: 100, c: rawCommit }), JSON.stringify({ n: 20, c: { ...rawCommit, sha: "ffffffffff" } }), ""].join("\n");
    const r = parseRecentPages(out);
    expect(r.commits7d).toBe(120);
    expect(r.first.sha).toBe(rawCommit.sha);
    expect(parseRecentPages("")).toEqual({ commits7d: 0, first: null });
  });
  it("reconnaît un dépôt vide", () => {
    expect(isEmptyRepoError("Git Repository is empty. (HTTP 409)")).toBe(true);
    expect(isEmptyRepoError("Not Found (HTTP 404)")).toBe(false);
  });
});

describe("buildRepoReport / parseArgs", () => {
  it("omet ci quand l'état est inchangé, et url quand absente", () => {
    const base = { fullName: "o/r", defaultBranch: "main", lastCommit: null, commits7d: 0, openPrs: 0 };
    expect("ci" in buildRepoReport({ ...base, ci: undefined })).toBe(false);
    expect(buildRepoReport({ ...base, ci: { status: "NONE" } }).ci).toEqual({ status: "NONE" });
    expect(buildRepoReport({ ...base, ci: { status: "FAILURE", url: "https://x.y/z" } }).ci).toEqual({ status: "FAILURE", url: "https://x.y/z" });
  });
  it("lit les options", () => {
    expect(parseArgs(["--dry-run", "--repo", "o/r"])).toEqual({ dryRun: true, repo: "o/r" });
    expect(parseArgs(["--repo=o/r"])).toEqual({ dryRun: false, repo: "o/r" });
    expect(parseArgs(["--repo", "n'importe quoi"]).error).toBeTruthy();
    expect(parseArgs(["--bidon"]).error).toBeTruthy();
  });
});

// ───────────────────────── intégration ─────────────────────────

const FAKE_GH = String.raw`
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
const args = process.argv.slice(2);
if (process.env.CALLS_LOG) appendFileSync(process.env.CALLS_LOG, args.join(" ") + "\n");
const path = args[args.length - 1];
const fail = (msg) => { process.stderr.write(msg + "\n"); process.exit(1); };
let m;
if (args[0] !== "api") fail("commande inconnue");
if ((m = path.match(/^repos\/([^/]+\/[^/]+)$/))) {
  const r = data[m[1]];
  if (!r) fail("gh: Not Found (HTTP 404)");
  console.log(JSON.stringify({ full_name: m[1], default_branch: r.branch, private: true }));
} else if ((m = path.match(/^repos\/([^/]+\/[^/]+)\/commits\?(.*)$/))) {
  const r = data[m[1]];
  const q = new URLSearchParams(m[2]);
  if (r.empty) fail("gh: Git Repository is empty. (HTTP 409)");
  if (q.has("since")) {
    const total = r.recent;
    for (let left = total, first = true; first || left > 0; first = false) {
      const n = Math.min(100, left);
      console.log(JSON.stringify({ n, c: n ? r.commit : null }));
      left -= n;
    }
  } else console.log(JSON.stringify(r.commit ? [r.commit] : []));
} else if ((m = path.match(/^repos\/([^/]+\/[^/]+)\/pulls\?/))) {
  const r = data[m[1]];
  for (let left = r.prs, first = true; first || left > 0; first = false) { console.log(Math.min(100, left)); left -= 100; }
} else if ((m = path.match(/^repos\/([^/]+\/[^/]+)\/actions\/runs\?/))) {
  const r = data[m[1]];
  if (r.ciError) fail("gh: Resource not accessible (HTTP 403)");
  console.log(JSON.stringify({ total_count: r.run ? 1 : 0, workflow_runs: r.run ? [r.run] : [] }));
} else fail("route inconnue : " + path);
`;

let dir;
const origin = (n) => ({ ...rawCommit, sha: n + rawCommit.sha.slice(n.length) });
const DATA = {
  "bkourouma/immotopia": {
    branch: "main",
    recent: 250, // 3 pages
    commit: rawCommit,
    prs: 2,
    run: { status: "completed", conclusion: "success", html_url: "https://github.com/bkourouma/immotopia/actions/runs/1" },
  },
  "bkourouma/vieux": { branch: "master", recent: 0, commit: origin("9999999"), prs: 0, run: { status: "completed", conclusion: "cancelled", html_url: "https://github.com/x/y/actions/runs/2" } },
  "bkourouma/vide": { branch: "main", empty: true, prs: 0 },
  "bkourouma/sans-ci": { branch: "main", recent: 3, commit: rawCommit, prs: 101, ciError: true },
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "collect-gh-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "fake-gh.mjs"), FAKE_GH);
  writeFileSync(join(dir, "data.json"), JSON.stringify(DATA));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Faux dashboard : joue GET (liste) et POST (rapport) en vérifiant l'en-tête Bearer. */
async function startStub({ repos, unmatched = [] }) {
  const seen = { gets: 0, posts: [], auth: [] };
  const server = createServer((req, res) => {
    seen.auth.push(req.headers.authorization);
    if (req.headers.authorization !== "Bearer secret-token-xyz") {
      res.writeHead(401).end("{}");
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET") {
        seen.gets++;
        res.end(JSON.stringify({ repos }));
      } else {
        const parsed = JSON.parse(body);
        seen.posts.push(parsed);
        res.end(JSON.stringify({ ok: true, updated: parsed.repos.length - unmatched.length, unmatched }));
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

function run(args, env) {
  return new Promise((resolveP) => {
    execFile(process.execPath, [SCRIPT, ...args], { env: { ...process.env, INGEST_TOKEN: "", DASHBOARD_URL: "", GH_CMD: "", ...env }, timeout: 60_000 }, (err, stdout, stderr) => {
      resolveP({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
}
let callsSeq = 0;
/** Faux gh + un fichier d'appels PROPRE à l'appelant (aucun état partagé entre tests). */
const ghEnv = () => {
  const callsLog = join(dir, `calls-${process.pid}-${++callsSeq}.log`);
  writeFileSync(callsLog, "");
  return { GH_CMD: `node "${join(dir, "fake-gh.mjs")}"`, CALLS_LOG: callsLog };
};
const calls = (gh) => readFileSync(gh.CALLS_LOG, "utf8").trim().split("\n");

describe("collect-github (intégration)", { timeout: 30_000 }, () => {
  it("relève, rapporte en un seul POST et reste exécutable en CLI", async () => {
    const stub = await startStub({ repos: ["bkourouma/immotopia", "bkourouma/vieux", "bkourouma/vide", "bkourouma/inexistant", "bkourouma/sans-ci"], unmatched: ["bkourouma/vide"] });
    try {
      const r = await run([], { ...ghEnv(), DASHBOARD_URL: stub.url + "/", INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code, r.stderr).toBe(0);
      expect(stub.seen.gets).toBe(1);
      expect(stub.seen.posts).toHaveLength(1);
      expect(new Set(stub.seen.auth)).toEqual(new Set(["Bearer secret-token-xyz"]));

      const byName = Object.fromEntries(stub.seen.posts[0].repos.map((x) => [x.fullName, x]));
      expect(Object.keys(byName).sort()).toEqual(["bkourouma/immotopia", "bkourouma/sans-ci", "bkourouma/vide", "bkourouma/vieux"]); // « inexistant » sauté
      expect(byName["bkourouma/immotopia"]).toEqual({
        fullName: "bkourouma/immotopia",
        defaultBranch: "main",
        lastCommit: { sha: "a1b2c3d", message: "Corrige le login", author: "Baba Kourouma", date: "2026-09-30T08:05:00.000Z" },
        commits7d: 250,
        openPrs: 2,
        ci: { status: "SUCCESS", url: "https://github.com/bkourouma/immotopia/actions/runs/1" },
      });
      expect(byName["bkourouma/vieux"]).toMatchObject({ commits7d: 0, lastCommit: { sha: "9999999" }, defaultBranch: "master" });
      expect("ci" in byName["bkourouma/vieux"]).toBe(false); // run annulé → inchangé
      expect(byName["bkourouma/vide"]).toMatchObject({ lastCommit: null, commits7d: 0, openPrs: 0 });
      expect(byName["bkourouma/vide"].ci).toEqual({ status: "NONE" });
      expect(byName["bkourouma/sans-ci"]).toMatchObject({ commits7d: 3, openPrs: 101 });
      expect("ci" in byName["bkourouma/sans-ci"]).toBe(false); // API Actions illisible → inchangé

      expect(r.stdout).toContain("bkourouma/inexistant : ignoré");
      expect(r.stdout).toMatch(/Bilan : 4 relevé\(s\), 1 ignoré\(s\) ; dashboard : 3 mis à jour, unmatched : bkourouma\/vide/);
      expect(r.stdout + r.stderr).not.toContain("secret-token-xyz");
    } finally {
      await stub.close();
    }
  });

  it("fait au plus 6 appels gh par dépôt courant (7 si rien depuis 7 jours) : 4 de suivi + 2 pour les sessions Claude", async () => {
    const gh = ghEnv();
    const stub = await startStub({ repos: ["bkourouma/immotopia"] });
    try {
      await run([], { ...gh, DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(calls(gh)).toHaveLength(6);
    } finally {
      await stub.close();
    }
  });

  it("--dry-run n'envoie rien ; --repo ne consulte pas le dashboard", async () => {
    const stub = await startStub({ repos: ["bkourouma/immotopia"] });
    try {
      const r = await run(["--dry-run", "--repo", "bkourouma/immotopia"], { ...ghEnv(), DASHBOARD_URL: stub.url }); // sans jeton : ok, aucune requête
      expect(r.code, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout.slice(r.stdout.indexOf("{"), r.stdout.lastIndexOf("}") + 1)).repos[0].fullName).toBe("bkourouma/immotopia");
      expect(stub.seen.gets + stub.seen.posts.length).toBe(0);

      const r2 = await run(["--dry-run"], { ...ghEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r2.code).toBe(0);
      expect(stub.seen.gets).toBe(1);
      expect(stub.seen.posts).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });

  it("--repo seul : un POST d'un dépôt", async () => {
    const stub = await startStub({ repos: [] });
    try {
      const r = await run(["--repo", "bkourouma/vide"], { ...ghEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code, r.stderr).toBe(0);
      expect(stub.seen.gets).toBe(0);
      expect(stub.seen.posts[0].repos.map((x) => x.fullName)).toEqual(["bkourouma/vide"]);
    } finally {
      await stub.close();
    }
  });

  it("jeton absent → erreur claire, code 2, aucune requête", async () => {
    const stub = await startStub({ repos: ["bkourouma/immotopia"] });
    try {
      const r = await run([], { ...ghEnv(), DASHBOARD_URL: stub.url });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("INGEST_TOKEN manquant");
      expect(stub.seen.gets).toBe(0);
    } finally {
      await stub.close();
    }
  });

  it("mauvais jeton → code 1 sans afficher le jeton", async () => {
    const stub = await startStub({ repos: ["bkourouma/immotopia"] });
    try {
      const r = await run([], { ...ghEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "mauvais-jeton" });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("401");
      expect(r.stdout + r.stderr).not.toContain("mauvais-jeton");
    } finally {
      await stub.close();
    }
  });

  it("dashboard injoignable → code 1", async () => {
    const stub = await startStub({ repos: [] });
    const url = stub.url;
    await stub.close(); // port désormais fermé
    const r = await run([], { ...ghEnv(), DASHBOARD_URL: url, INGEST_TOKEN: "secret-token-xyz" });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("injoignable");
  });

  it("tous les dépôts en échec → code 1, rien n'est posté", async () => {
    const stub = await startStub({ repos: ["bkourouma/inexistant", "bkourouma/autre"] });
    try {
      const r = await run([], { ...ghEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code).toBe(1);
      expect(stub.seen.posts).toHaveLength(0);
      expect(r.stdout).toContain("bkourouma/autre : ignoré");
    } finally {
      await stub.close();
    }
  });

  it("gh introuvable → tous ignorés, code 1", async () => {
    const r = await run(["--repo", "bkourouma/immotopia"], { GH_CMD: "commande-qui-nexiste-pas", DASHBOARD_URL: "http://127.0.0.1:1", INGEST_TOKEN: "secret-token-xyz" });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("commande introuvable");
  });
});

// ── Sessions claude.ai/code ──

const NOW = Date.parse("2026-10-03T12:00:00Z");
const pr = (over) => ({ number: 7, title: "Ajoute le menu", state: "open", merged_at: null, html_url: "https://github.com/o/d/pull/7", updated_at: "2026-10-03T10:00:00Z", head: { ref: "claude/menu-ab12cd" }, body: "", ...over });

describe("mapClaudeSessions", () => {
  it("une PR de branche claude/* ou portant un lien de session est une session ; l'état suit la PR", () => {
    const out = mapClaudeSessions({
      now: NOW,
      prs: [
        pr(),
        pr({ number: 8, head: { ref: "feat/x" }, body: "Résumé\nhttps://claude.ai/code/session_01AbCdEf\n_Generated by Claude Code_", merged_at: "2026-10-03T09:00:00Z", state: "closed", updated_at: "2026-10-03T09:00:00Z" }),
        pr({ number: 9, head: { ref: "claude/abandon-zz" }, state: "closed", updated_at: "2026-10-02T09:00:00Z" }),
        pr({ number: 10, head: { ref: "feat/humain" }, body: "fait à la main" }),
      ],
    });
    expect(out.map((s) => [s.branch, s.prNumber, s.prState])).toEqual([
      ["claude/menu-ab12cd", 7, "OPEN"],
      ["feat/x", 8, "MERGED"],
      ["claude/abandon-zz", 9, "CLOSED"],
    ]);
    expect(out[1].sessionUrl).toBe("https://claude.ai/code/session_01AbCdEf");
    expect(out[0].sessionUrl).toBeNull();
    expect(out[0].updatedAt).toBe("2026-10-03T10:00:00.000Z");
  });
  it("les branches du relais du VPS (claude/issue-N) sont des runs, pas des sessions", () => {
    expect(isRelayBranch("claude/issue-12")).toBe(true);
    expect(isRelayBranch("claude/issue-12-e53e")).toBe(false);
    expect(mapClaudeSessions({ now: NOW, prs: [pr({ head: { ref: "claude/issue-12" } })], branches: [{ name: "claude/issue-13", committedDate: "2026-10-03T10:00:00Z" }] })).toEqual([]);
  });
  it("une branche sans PR compte si elle a bougé dans les 14 jours ; sans doublon avec une PR", () => {
    const out = mapClaudeSessions({
      now: NOW,
      prs: [pr()],
      branches: [
        { name: "claude/menu-ab12cd", committedDate: "2026-10-03T11:00:00Z" }, // déjà dans une PR
        { name: "claude/seule-xy", committedDate: "2026-10-01T11:00:00Z" },
        { name: "claude/vieille-aa", committedDate: "2026-09-01T11:00:00Z" },
        { name: "main", committedDate: "2026-10-03T11:00:00Z" },
        { name: "claude/sans-date" },
      ],
    });
    expect(out.map((s) => s.branch)).toEqual(["claude/menu-ab12cd", "claude/seule-xy"]);
    expect(out[1]).toMatchObject({ prNumber: null, prState: null, prUrl: null, title: "claude/seule-xy" });
  });
  it("PR trop anciennes ignorées, adresse non http(s) écartée, la plus récente d'une même branche gagne", () => {
    const out = mapClaudeSessions({
      now: NOW,
      prs: [pr({ number: 20, html_url: "javascript:alert(1)" }), pr({ number: 19, updated_at: "2026-10-01T10:00:00Z" }), pr({ number: 3, head: { ref: "claude/vieux" }, updated_at: "2026-08-01T10:00:00Z" })],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ prNumber: 20, prUrl: null });
  });
  it("au plus 60 entrées", () => {
    const branches = Array.from({ length: 80 }, (_, i) => ({ name: `claude/b${i}`, committedDate: "2026-10-03T10:00:00Z" }));
    expect(mapClaudeSessions({ now: NOW, branches })).toHaveLength(60);
  });
});

describe("collectClaudeSessions / buildRepoReport", () => {
  it("2 appels gh : la liste des PR, puis les branches (GraphQL, le préfixe est ajouté au nom)", async () => {
    const seen = [];
    const gh = async (args) => {
      seen.push(args.join(" "));
      if (args[1] === "graphql") return JSON.stringify({ data: { repository: { refs: { nodes: [{ name: "seule-xy", target: { committedDate: new Date().toISOString() } }] } } } });
      return JSON.stringify([{ ...pr(), updated_at: new Date().toISOString() }]);
    };
    const out = await collectClaudeSessions("bkourouma/immotopia", gh);
    expect(out.map((s) => s.branch).sort()).toEqual(["claude/menu-ab12cd", "claude/seule-xy"]);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain("repos/bkourouma/immotopia/pulls?state=all");
    expect(seen[1]).toContain("owner=bkourouma");
  });
  it("GraphQL en échec : les PR suffisent ; liste des PR en échec : l'erreur remonte (le dépôt n'est pas abandonné pour autant)", async () => {
    const gh = async (args) => {
      if (args[1] === "graphql") throw new Error("HTTP 502");
      return JSON.stringify([{ ...pr(), updated_at: new Date().toISOString() }]);
    };
    expect(await collectClaudeSessions("o/d", gh)).toHaveLength(1);
    await expect(collectClaudeSessions("o/d", async () => { throw new Error("HTTP 403"); })).rejects.toThrow("HTTP 403");
  });
  it("le rapport n'a le champ que s'il y a quelque chose à dire", () => {
    const base = { fullName: "o/d", defaultBranch: "main", lastCommit: null, commits7d: 0, openPrs: 0 };
    expect("claudeSessions" in buildRepoReport({ ...base, claudeSessions: [] })).toBe(false);
    expect("claudeSessions" in buildRepoReport({ ...base })).toBe(false);
    expect(buildRepoReport({ ...base, claudeSessions: [{ branch: "claude/x" }] }).claudeSessions).toHaveLength(1);
  });
});
