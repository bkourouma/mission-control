import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enqueueFixRequest, listFixRequests, listIntegrations, listPrs, loadIntegration, loadPr, readJson, recordOpenedPr, removeFixRequest, removeIntegration, saveIntegration, savePr, stateDir, writeJsonAtomic } from "./state.mjs";

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relay-state-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("stateDir", () => {
  it("MC_STATE_DIR l'emporte, sinon « state » à côté de WORK_ROOT", () => {
    expect(stateDir({ MC_STATE_DIR: "/x/etat" }, "/a/b/work")).toBe("/x/etat");
    expect(stateDir({}, join("a", "b", "work"))).toBe(join("a", "b", "state"));
  });
});

describe("écriture atomique", () => {
  it("crée les dossiers, termine par LF, ne laisse aucun fichier temporaire", () => {
    const p = join(dir, "a", "b", "x.json");
    writeJsonAtomic(p, { a: 1 });
    const raw = readFileSync(p, "utf8");
    expect(raw.endsWith("}\n")).toBe(true);
    expect(raw).not.toContain("\r");
    expect(JSON.parse(raw)).toEqual({ a: 1 });
    expect(readdirSync(join(dir, "a", "b"))).toEqual(["x.json"]);
    writeJsonAtomic(p, { a: 2 });
    expect(readJson(p)).toEqual({ a: 2 });
  });
  it("readJson : repli si absent ou illisible", () => {
    expect(readJson(join(dir, "nope.json"), "repli")).toBe("repli");
    writeFileSync(join(dir, "bad.json"), "{pas du json");
    expect(readJson(join(dir, "bad.json"), null)).toBeNull();
  });
});

describe("fiches de PR", () => {
  const opened = { repo: "o/r", number: 8, url: "https://github.com/o/r/pull/8", branch: "claude/issue-7", runId: "run1", issueNumber: 7, now: Date.parse("2026-10-27T10:00:00Z") };

  it("recordOpenedPr crée la fiche avec une correction vide", () => {
    const pr = recordOpenedPr(dir, opened);
    expect(pr).toEqual({
      repo: "o/r",
      number: 8,
      url: opened.url,
      branch: "claude/issue-7",
      runId: "run1",
      issueNumber: 7,
      openedAt: "2026-10-27T10:00:00.000Z",
      fix: { attempts: 0, state: "NONE", lastAttemptAt: null, lastError: null, forSha: null },
    });
    expect(existsSync(join(dir, "prs", "o__r-8.json"))).toBe(true);
    expect(loadPr(dir, "o/r", 8)).toEqual(pr);
  });

  it("recordOpenedPr déduit le numéro de l'adresse", () => {
    expect(recordOpenedPr(dir, { ...opened, number: undefined }).number).toBe(8);
    expect(() => recordOpenedPr(dir, { ...opened, number: undefined, url: "https://x/y" })).toThrow();
  });

  it("recordOpenedPr n'écrase pas les compteurs de correction", () => {
    const pr = recordOpenedPr(dir, opened);
    savePr(dir, { ...pr, fix: { ...pr.fix, attempts: 2, state: "FAILED", forSha: "abc", lastError: "boum" } });
    const again = recordOpenedPr(dir, { ...opened, runId: "autre", now: Date.parse("2027-01-01T00:00:00Z") });
    expect(again.fix).toMatchObject({ attempts: 2, state: "FAILED", forSha: "abc", lastError: "boum" });
    expect(again.runId).toBe("run1");
    expect(again.openedAt).toBe("2026-10-27T10:00:00.000Z");
  });

  it("loadPr : null si absente ; listPrs liste tout", () => {
    expect(loadPr(dir, "o/r", 1)).toBeNull();
    expect(listPrs(dir)).toEqual([]);
    recordOpenedPr(dir, opened);
    recordOpenedPr(dir, { ...opened, repo: "o/autre", number: 3, url: "https://github.com/o/autre/pull/3" });
    mkdirSync(join(dir, "prs"), { recursive: true });
    writeFileSync(join(dir, "prs", "casse.json"), "{pas du json");
    expect(listPrs(dir).map((p) => `${p.repo}#${p.number}`).sort()).toEqual(["o/autre#3", "o/r#8"]);
  });
});

describe("demandes de correction", () => {
  const req = (over = {}) => ({
    id: "o__r-8-1",
    repo: "o/r",
    number: 8,
    url: "https://github.com/o/r/pull/8",
    branch: "claude/issue-7",
    baseBranch: "main",
    headSha: "abc",
    attempt: 1,
    maxAttempts: 2,
    createdAt: "2026-10-27T10:00:00.000Z",
    failures: [{ name: "test", url: "https://x/actions/runs/1" }],
    ...over,
  });

  it("dépose, n'écrase pas une demande existante", () => {
    expect(enqueueFixRequest(dir, req())).toEqual({ id: "o__r-8-1", created: true });
    expect(enqueueFixRequest(dir, req({ headSha: "autre" }))).toEqual({ id: "o__r-8-1", created: false });
    expect(listFixRequests(dir)).toHaveLength(1);
    expect(listFixRequests(dir)[0].headSha).toBe("abc");
  });

  it("calcule l'id s'il manque ; un id douteux ne sort pas du dossier", () => {
    expect(enqueueFixRequest(dir, req({ id: undefined, attempt: 2 })).id).toBe("o__r-8-2");
    enqueueFixRequest(dir, req({ id: "../../evil" }));
    expect(existsSync(join(dir, "evil.json"))).toBe(false);
    expect(readdirSync(join(dir, "fix-requests"))).toHaveLength(2);
  });

  it("liste triée par createdAt, retrait idempotent", () => {
    enqueueFixRequest(dir, req({ id: "b", createdAt: "2026-10-27T12:00:00.000Z" }));
    enqueueFixRequest(dir, req({ id: "a", createdAt: "2026-10-27T11:00:00.000Z" }));
    enqueueFixRequest(dir, req({ id: "c", createdAt: "2026-10-27T09:00:00.000Z" }));
    expect(listFixRequests(dir).map((r) => r.id)).toEqual(["c", "a", "b"]);
    removeFixRequest(dir, "a");
    removeFixRequest(dir, "a");
    removeFixRequest(dir, "inconnue");
    expect(listFixRequests(dir).map((r) => r.id)).toEqual(["c", "b"]);
  });

  it("dossier absent : liste vide", () => {
    expect(listFixRequests(join(dir, "rien"))).toEqual([]);
  });
});

describe("fiches d'intégration", () => {
  const entry = (over = {}) => ({ repo: "o/r", signature: "s", updatedAt: "2026-10-27T10:00:00.000Z", verdict: "READY_TO_MERGE", pullRequests: [7], failedRetries: 0, ...over });

  it("enregistre, relit, remplace", () => {
    expect(loadIntegration(dir, "o/r")).toBeNull();
    expect(saveIntegration(dir, entry())).toEqual(entry());
    expect(existsSync(join(dir, "integrations", "o__r.json"))).toBe(true);
    expect(loadIntegration(dir, "o/r")).toEqual(entry());
    saveIntegration(dir, entry({ verdict: "FAILED" }));
    expect(loadIntegration(dir, "o/r").verdict).toBe("FAILED");
    expect(readdirSync(join(dir, "integrations"))).toEqual(["o__r.json"]);
  });

  it("refuse une fiche d'un autre dépôt ou illisible", () => {
    mkdirSync(join(dir, "integrations"), { recursive: true });
    writeFileSync(join(dir, "integrations", "o__r.json"), "{pas du json");
    expect(loadIntegration(dir, "o/r")).toBeNull();
    writeFileSync(join(dir, "integrations", "o__r.json"), JSON.stringify(entry({ repo: "o/autre" })));
    expect(loadIntegration(dir, "o/r")).toBeNull();
  });

  it("liste triée, fiches invalides ignorées ; retrait idempotent", () => {
    expect(listIntegrations(dir)).toEqual([]);
    saveIntegration(dir, entry({ repo: "o/b" }));
    saveIntegration(dir, entry({ repo: "o/a" }));
    writeFileSync(join(dir, "integrations", "casse.json"), "[1,2]");
    writeFileSync(join(dir, "integrations", "vide.json"), "{}");
    expect(listIntegrations(dir).map((e) => e.repo)).toEqual(["o/a", "o/b"]);
    removeIntegration(dir, "o/a");
    removeIntegration(dir, "o/a");
    removeIntegration(dir, "inconnu/x");
    expect(listIntegrations(dir).map((e) => e.repo)).toEqual(["o/b"]);
  });
});
