import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main, parseArgs } from "./pr-follow.mjs";
import { tryAcquire } from "./locks.mjs";
import { enqueueFixRequest, listFixRequests, listPrs, loadPr, saveIntegration, savePr } from "./state.mjs";

const TOKEN = "agent-secret-token-xyz";

// Faux gh : lance par `node`. Lit data.json (PR par dépôt, journaux par run) et note chaque appel dans calls.log.
const FAKE_GH = String.raw`
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
const args = process.argv.slice(2);
appendFileSync(join(dir, "calls.log"), args.join(" ") + "\n");
const arg = (name) => args[args.indexOf(name) + 1];
if (args[0] === "pr" && args[1] === "list") {
  const repo = arg("--repo");
  if (!data.prs[repo]) { process.stderr.write("gh: Could not resolve to a Repository (HTTP 404)\n"); process.exit(1); }
  process.stdout.write(JSON.stringify(data.prs[repo]));
} else if (args[0] === "run" && args[1] === "view") {
  const log = data.logs?.[args[2]];
  if (log === undefined) { process.stderr.write("gh: run not found\n"); process.exit(1); }
  process.stdout.write(log);
} else { process.stderr.write("commande inconnue\n"); process.exit(1); }
`;

let root;
let dataDir;
let stateRoot;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "relay-prfollow-"));
  dataDir = join(root, "gh");
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, "fake-gh.mjs"), FAKE_GH);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const failedRun = (id, name = "test") => ({
  __typename: "CheckRun",
  name,
  status: "COMPLETED",
  conclusion: "FAILURE",
  detailsUrl: `https://github.com/o/r/actions/runs/${id}/job/9`,
});
const rawPr = (over = {}) => ({
  number: 8,
  url: "https://github.com/o/r/pull/8",
  title: "Corrige X",
  headRefName: "claude/issue-7",
  baseRefName: "main",
  headRefOid: "sha1",
  state: "OPEN",
  isDraft: false,
  mergedAt: null,
  closedAt: null,
  createdAt: "2026-10-26T10:00:00Z",
  updatedAt: "2026-10-27T10:00:00Z",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "",
  reviews: [],
  comments: [],
  statusCheckRollup: [failedRun(123)],
  isCrossRepository: false,
  author: { login: "claude" },
  ...over,
});
const setGh = (prs, logs = { 123: "Error: test failed\nexpected 1 to be 2" }) => writeFileSync(join(dataDir, "data.json"), JSON.stringify({ prs: { "o/r": prs }, logs }));
const ghCalls = () => (existsSync(join(dataDir, "calls.log")) ? readFileSync(join(dataDir, "calls.log"), "utf8").trim().split("\n").filter(Boolean) : []);

/** Vrai petit serveur HTTP : enregistre les requêtes, répond avec le statut demandé. */
async function startStub(status = 200) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: status < 300 }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

let stub;
let sd; // dossier d'état
beforeEach(() => {
  stateRoot = mkdtempSync(join(root, "etat-"));
  sd = join(stateRoot, "state");
  writeFileSync(join(dataDir, "calls.log"), "");
  stub = null;
});
afterEach(async () => {
  if (stub) await stub.close();
  rmSync(stateRoot, { recursive: true, force: true });
});

const envFor = (over = {}) => ({
  GH_CMD: `"${process.execPath}" "${join(dataDir, "fake-gh.mjs")}"`,
  WORK_ROOT: join(stateRoot, "work"),
  MC_STATE_DIR: sd,
  MC_PR_FOLLOW_REPOS: "o/r",
  AGENT_TOKEN: TOKEN,
  DASHBOARD_URL: stub?.url ?? "http://127.0.0.1:1",
  ...over,
});
async function cycle(over = {}, argv = []) {
  const lines = [];
  const errors = [];
  const code = await main({ argv, env: envFor(over), log: (m) => lines.push(String(m)), logError: (m) => errors.push(String(m)) });
  return { code, out: lines.join("\n"), err: errors.join("\n") };
}

describe("parseArgs", () => {
  it("lit les options", () => {
    expect(parseArgs(["--dry-run", "--repo", "o/r"])).toEqual({ dryRun: true, repo: "o/r" });
    expect(parseArgs(["--repo=o/r"])).toEqual({ dryRun: false, repo: "o/r" });
    expect(parseArgs(["--repo", "n'importe quoi"]).error).toBeTruthy();
    expect(parseArgs(["--bidon"]).error).toBeTruthy();
  });
});

describe("pr-follow main (faux gh + vrai serveur HTTP)", { timeout: 30_000 }, () => {
  it("(1) CI rouge : POST avec jeton et bon corps, demande de correction, état de la PR mis à jour", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle();
    expect(r.code, r.err).toBe(0);

    expect(stub.seen).toHaveLength(1);
    const req = stub.seen[0];
    expect(req).toMatchObject({ method: "POST", url: "/api/seo/superviseur/pr-status", auth: `Bearer ${TOKEN}` });
    expect(req.body).toMatchObject({ version: 1, source: "relay-pr-follow" });
    expect(typeof req.body.generatedAt).toBe("string");
    expect(req.body.pullRequests).toHaveLength(1);
    expect(req.body.pullRequests[0]).toMatchObject({
      repo: "o/r",
      number: 8,
      branch: "claude/issue-7",
      headSha: "sha1",
      state: "OPEN",
      issueNumber: 7,
      status: "CI_FAILING",
      ci: { state: "FAILURE", failed: 1, failedChecks: [{ name: "test", url: "https://github.com/o/r/actions/runs/123/job/9" }] },
      fix: { attempts: 1, maxAttempts: 2, state: "QUEUED" },
    });

    const reqs = listFixRequests(sd);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ id: "o__r-8-1", repo: "o/r", number: 8, branch: "claude/issue-7", baseBranch: "main", headSha: "sha1", attempt: 1, maxAttempts: 2 });
    expect(reqs[0].failures).toEqual([{ name: "test", url: "https://github.com/o/r/actions/runs/123/job/9", logTail: "Error: test failed\nexpected 1 to be 2" }]);
    expect(ghCalls().some((c) => c.startsWith("run view 123 --repo o/r --log-failed"))).toBe(true);

    expect(loadPr(sd, "o/r", 8).fix).toMatchObject({ attempts: 1, state: "QUEUED", forSha: "sha1" });
  });

  it("(2) second cycle sur le même headSha : pas de seconde demande", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    await cycle();
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(listFixRequests(sd)).toHaveLength(1);
    expect(loadPr(sd, "o/r", 8).fix.attempts).toBe(1);
    expect(stub.seen).toHaveLength(2); // un envoi par cycle
    expect(stub.seen[1].body.pullRequests[0].fix).toMatchObject({ attempts: 1, state: "QUEUED" });
  });

  it("(3) route 404 : journalisé, code 0, la demande de correction est quand même créée", async () => {
    setGh([rawPr()]);
    stub = await startStub(404);
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(r.err).toContain("404");
    expect(r.err).toContain("pas encore disponible");
    expect(listFixRequests(sd)).toHaveLength(1);
  });

  it("(4) 401 : code 0 sans afficher le jeton", async () => {
    setGh([rawPr()]);
    stub = await startStub(401);
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(r.err).toContain("401");
    expect(r.out + r.err).not.toContain(TOKEN);
  });

  it("(5) dashboard injoignable : code 0", async () => {
    setGh([rawPr()]);
    const probe = await startStub();
    const dead = probe.url;
    await probe.close();
    const r = await cycle({ DASHBOARD_URL: dead });
    expect(r.code).toBe(0);
    expect(r.err).toContain("injoignable");
    expect(listFixRequests(sd)).toHaveLength(1);
  });

  it("(6) sans AGENT_TOKEN : aucun envoi, demandes de correction quand même", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle({ AGENT_TOKEN: "" });
    expect(r.code).toBe(0);
    expect(stub.seen).toHaveLength(0);
    expect(r.out).toContain("AGENT_TOKEN absent");
    expect(listFixRequests(sd)).toHaveLength(1);
  });

  it("(7) --dry-run : rien d'envoyé ni écrit, JSON affiché", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle({}, ["--dry-run"]);
    expect(r.code).toBe(0);
    expect(stub.seen).toHaveLength(0);
    expect(listFixRequests(sd)).toHaveLength(0);
    expect(listPrs(sd)).toHaveLength(0);
    expect(existsSync(sd)).toBe(false);
    const json = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1));
    expect(json).toMatchObject({ version: 1, source: "relay-pr-follow" });
    expect(json.pullRequests[0]).toMatchObject({ number: 8, status: "CI_FAILING" });
    expect(ghCalls().some((c) => c.startsWith("run view"))).toBe(false);
  });

  it("(8) branche non claude/* ou fork : ignorée", async () => {
    setGh([rawPr({ number: 1, headRefName: "feat/autre" }), rawPr({ number: 2, isCrossRepository: true }), rawPr({ number: 3, headRefName: "claude/issue-3", statusCheckRollup: [] })]);
    stub = await startStub();
    await cycle();
    expect(stub.seen[0].body.pullRequests.map((p) => p.number)).toEqual([3]);
    expect(listFixRequests(sd)).toHaveLength(0);
  });

  it("(9) aucun jeton dans stdout / stderr, y compris si gh ou le serveur le renvoie", async () => {
    setGh([rawPr()]);
    stub = await startStub(500);
    const r = await cycle({ INGEST_TOKEN: "ingest-secret-abc" });
    expect(r.code).toBe(0);
    expect(r.out + r.err).not.toContain(TOKEN);
    expect(r.out + r.err).not.toContain("ingest-secret-abc");
    const dry = await cycle({}, ["--dry-run"]);
    expect(dry.out + dry.err).not.toContain(TOKEN);
  });

  it("(10) tentatives épuisées : EXHAUSTED, status FAILED, aucune demande", async () => {
    mkdirSync(join(sd, "prs"), { recursive: true });
    writeFileSync(
      join(sd, "prs", "o__r-8.json"),
      JSON.stringify({ repo: "o/r", number: 8, url: "https://github.com/o/r/pull/8", branch: "claude/issue-7", runId: "cmus1", issueNumber: 7, openedAt: "2026-10-26T10:00:00.000Z", fix: { attempts: 2, state: "SUCCEEDED", lastAttemptAt: "2026-10-27T09:00:00.000Z", lastError: null, forSha: "sha1" } }),
    );
    setGh([rawPr({ headRefOid: "sha2" })]); // nouveau commit, CI toujours rouge
    stub = await startStub();
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(listFixRequests(sd)).toHaveLength(0);
    expect(loadPr(sd, "o/r", 8).fix).toMatchObject({ attempts: 2, state: "EXHAUSTED" });
    expect(stub.seen[0].body.pullRequests[0]).toMatchObject({ status: "FAILED", runId: "cmus1", fix: { attempts: 2, maxAttempts: 2, state: "EXHAUSTED" } });
    // et un cycle de plus ne change rien
    await cycle();
    expect(listFixRequests(sd)).toHaveLength(0);
  });

  it("MC_PR_FIX_MAX_ATTEMPTS=0 : aucune demande", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    await cycle({ MC_PR_FIX_MAX_ATTEMPTS: "0" });
    expect(listFixRequests(sd)).toHaveLength(0);
    expect(stub.seen[0].body.pullRequests[0]).toMatchObject({ status: "CI_FAILING", fix: { maxAttempts: 0, state: "NONE" } });
  });

  it("journal introuvable : la demande est créée sans logTail", async () => {
    setGh([rawPr()], {});
    stub = await startStub();
    await cycle();
    expect(listFixRequests(sd)[0].failures).toEqual([{ name: "test", url: "https://github.com/o/r/actions/runs/123/job/9" }]);
  });

  it("le journal est tronqué à 8 Ko de fin", async () => {
    setGh([rawPr()], { 123: `${"a".repeat(20_000)}FIN` });
    stub = await startStub();
    await cycle();
    const tail = listFixRequests(sd)[0].failures[0].logTail;
    expect(Buffer.byteLength(tail)).toBeLessThanOrEqual(8192);
    expect(tail.endsWith("FIN")).toBe(true);
  });

  it("fenêtre : PR fusionnée récente suivie, ancienne ignorée ; dépôt inconnu ignoré sans erreur", async () => {
    const recent = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
    const old = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString();
    setGh([
      rawPr({ number: 1, headRefName: "claude/issue-1", state: "MERGED", mergedAt: recent, statusCheckRollup: [] }),
      rawPr({ number: 2, headRefName: "claude/issue-2", state: "MERGED", mergedAt: old, updatedAt: old, statusCheckRollup: [] }),
    ]);
    stub = await startStub();
    const r = await cycle({ MC_PR_FOLLOW_REPOS: "o/r,o/inconnu" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("o/inconnu : ignoré");
    expect(stub.seen[0].body.pullRequests.map((p) => [p.number, p.status])).toEqual([[1, "MERGED"]]);
  });

  it("les dépôts des PR déjà suivies sont relevés sans configuration", async () => {
    mkdirSync(join(sd, "prs"), { recursive: true });
    writeFileSync(join(sd, "prs", "o__r-8.json"), JSON.stringify({ repo: "o/r", number: 8, url: "u", branch: "claude/issue-7", openedAt: "2026-10-26T10:00:00.000Z" }));
    setGh([rawPr({ statusCheckRollup: [] })]);
    stub = await startStub();
    await cycle({ MC_PR_FOLLOW_REPOS: "" });
    expect(stub.seen[0].body.pullRequests).toHaveLength(1);
  });

  // Fiche suivie avec une correction en cours, déposée il y a `agoMs`, et sa demande dans fix-requests.
  const seedFix = (state, attempts, agoMs) => {
    const at = new Date(Date.now() - agoMs).toISOString();
    savePr(sd, { repo: "o/r", number: 8, url: "u", branch: "claude/issue-7", openedAt: at, fix: { attempts, state, lastAttemptAt: at, lastError: null, forSha: "sha1" } });
    enqueueFixRequest(sd, { id: `o__r-8-${attempts}`, repo: "o/r", number: 8, attempt: attempts, maxAttempts: 2, headSha: "sha1", createdAt: at, failures: [] });
  };

  it("correction QUEUED périmée : FAILED, demande supprimée, nouvelle demande déposée (tentative < max)", async () => {
    seedFix("QUEUED", 1, 3 * 3600_000);
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("périmée");
    expect(listFixRequests(sd).map((q) => q.id)).toEqual(["o__r-8-2"]);
    expect(loadPr(sd, "o/r", 8).fix).toMatchObject({ attempts: 2, state: "QUEUED", forSha: "sha1" });
  });

  it("correction RUNNING périmée à la dernière tentative : FAILED puis épuisée, demande supprimée", async () => {
    seedFix("RUNNING", 2, 3 * 3600_000);
    setGh([rawPr()]);
    stub = await startStub();
    await cycle();
    expect(listFixRequests(sd)).toEqual([]);
    const fix = loadPr(sd, "o/r", 8).fix;
    expect(fix).toMatchObject({ attempts: 2, state: "EXHAUSTED", forSha: "sha1" });
    expect(fix.lastError).toContain("périmée");
  });

  it("correction QUEUED récente : inchangée (attente)", async () => {
    seedFix("QUEUED", 1, 60_000);
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle();
    expect(r.out).not.toContain("périmée");
    expect(listFixRequests(sd).map((q) => q.id)).toEqual(["o__r-8-1"]);
    expect(loadPr(sd, "o/r", 8).fix).toMatchObject({ attempts: 1, state: "QUEUED" });
  });

  const fiche = (over = {}) => ({ repo: "o/r", signature: "s", updatedAt: "2026-10-27T10:00:00Z", integrationBranch: "claude/integration", defaultBranch: "main", heads: { 8: "sha1" }, pullRequests: [8], verdict: "READY_TO_MERGE", notes: ["tout est vert"], previewUrl: null, preview: null, failedRetries: 0, resultFile: null, ...over });
  const mergedPr9 = () => rawPr({ number: 9, headRefName: "claude/issue-9", state: "MERGED", mergedAt: "2026-10-27T09:00:00Z", statusCheckRollup: [] });

  it("(I1) sans fiche : integrations vaut []", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    const r = await cycle();
    expect(r.code, r.err).toBe(0);
    expect(stub.seen[0].body.integrations).toEqual([]);
    expect(r.out).toContain("0 intégration(s) jointe(s)");
  });

  it("(I2) fiche fraîche jointe, clés exactes, un seul POST", async () => {
    setGh([rawPr({ statusCheckRollup: [] })]);
    saveIntegration(sd, fiche({ previewUrl: "http://127.0.0.1:4100" }));
    stub = await startStub();
    const r = await cycle();
    expect(r.code, r.err).toBe(0);
    expect(stub.seen).toHaveLength(1);
    const [e] = stub.seen[0].body.integrations;
    expect(e).toEqual({ repo: "o/r", branch: "claude/integration", verdict: "READY_TO_MERGE", previewUrl: "http://127.0.0.1:4100", notes: ["tout est vert"], pullRequests: [8], heads: { 8: "sha1" } });
    expect(Object.keys(e)).toEqual(["repo", "branch", "verdict", "previewUrl", "notes", "pullRequests", "heads"]);
    expect(r.out).toContain("1 intégration(s) jointe(s)");
  });

  it("(I3) fiche périmée (autre sha) ou PR fusionnée : non jointe", async () => {
    setGh([rawPr({ headRefOid: "sha2", statusCheckRollup: [] })]);
    saveIntegration(sd, fiche());
    stub = await startStub();
    await cycle();
    expect(stub.seen[0].body.integrations).toEqual([]);
    setGh([rawPr({ statusCheckRollup: [] }), mergedPr9()]);
    saveIntegration(sd, fiche({ heads: { 8: "sha1", 9: "sha1" }, pullRequests: [8, 9] }));
    await cycle();
    expect(stub.seen[1].body.integrations).toEqual([]);
  });

  it("(I4) fiche malformée ignorée sans faire échouer le cycle", async () => {
    setGh([rawPr({ statusCheckRollup: [] })]);
    saveIntegration(sd, fiche({ verdict: "BIZARRE" }));
    stub = await startStub();
    const r = await cycle();
    expect(r.code, r.err).toBe(0);
    expect(stub.seen[0].body.integrations).toEqual([]);
  });

  it("(I5) dépôt dont le relevé échoue : sa fiche n'est pas envoyée", async () => {
    setGh([rawPr({ statusCheckRollup: [] })]);
    saveIntegration(sd, fiche());
    saveIntegration(sd, fiche({ repo: "o/absent" }));
    stub = await startStub();
    const r = await cycle({ MC_PR_FOLLOW_REPOS: "o/r,o/absent" });
    expect(r.code, r.err).toBe(0);
    expect(stub.seen[0].body.integrations.map((e) => e.repo)).toEqual(["o/r"]);
  });

  it("(I6) --dry-run : integrations dans le JSON affiché, rien d'envoyé", async () => {
    setGh([rawPr({ statusCheckRollup: [] })]);
    saveIntegration(sd, fiche());
    stub = await startStub();
    const r = await cycle({}, ["--dry-run"]);
    expect(r.code).toBe(0);
    expect(stub.seen).toHaveLength(0);
    const json = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1));
    expect(Object.keys(json.integrations[0])).toEqual(["repo", "branch", "verdict", "notes", "pullRequests", "heads"]);
  });

  it("verrou pr-follow tenu : cycle sauté, code 0, aucune requête ; libéré ensuite", async () => {
    setGh([rawPr()]);
    stub = await startStub();
    const held = tryAcquire(join(sd, "locks"), "pr-follow", { info: { kind: "pr-follow" } });
    expect(held.acquired).toBe(true);
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(r.out).toContain("déjà en cours, on saute");
    expect(stub.seen).toHaveLength(0);
    expect(ghCalls()).toEqual([]);
    held.release();
    const r2 = await cycle();
    expect(r2.out).not.toContain("on saute");
    expect(stub.seen).toHaveLength(1);
    expect(existsSync(join(sd, "locks", "pr-follow.lock"))).toBe(false);
  });

  it("option inconnue : code 2", async () => {
    const r = await cycle({}, ["--bidon"]);
    expect(r.code).toBe(2);
  });
});
