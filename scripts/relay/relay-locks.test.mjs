import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { acquire, isPidAlive, listLocks, readLock, tryAcquire } from "./locks.mjs";

const root = mkdtempSync(join(tmpdir(), "relay-locks-"));
let dir;
let n = 0;
beforeEach(() => {
  dir = join(root, `d${++n}`);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("noms et pid", () => {
  it("nom de verrou sûr : caractères spéciaux remplacés, 150 caractères au plus", () => {
    expect(basename(tryAcquire(dir, "a/b c:d").path)).toBe("a_b_c_d.lock");
    expect(basename(tryAcquire(dir, "x".repeat(300)).path)).toBe(`${"x".repeat(150)}.lock`);
  });
  it("isPidAlive", () => {
    expect(isPidAlive(process.pid)).toBe(true);
    expect(isPidAlive(0)).toBe(false);
    expect(isPidAlive(-1)).toBe(false);
    expect(isPidAlive(2 ** 31 - 2)).toBe(false);
  });
});

describe("tryAcquire", () => {
  it("acquisition exclusive : le second est refusé tant que le verrou est tenu", () => {
    const a = tryAcquire(dir, "repo-o__a", { info: { runId: "r1" } });
    expect(a.acquired).toBe(true);
    const b = tryAcquire(dir, "repo-o__a");
    expect(b.acquired).toBe(false);
    expect(b.holder).toMatchObject({ pid: process.pid, token: a.token, runId: "r1" });
    expect(readLock(dir, "repo-o__a")).toMatchObject({ pid: process.pid, token: a.token });
  });
  it("release libère, est idempotent et ne supprime pas le verrou d'un autre", () => {
    const a = tryAcquire(dir, "x");
    a.release();
    a.release();
    expect(existsSync(a.path)).toBe(false);
    const b = tryAcquire(dir, "x");
    expect(b.acquired).toBe(true);
    a.release(); // ancien porteur : ne touche pas au verrou de b
    expect(readLock(dir, "x").token).toBe(b.token);
  });
  it("reprend un verrou dont le pid est mort", () => {
    const a = tryAcquire(dir, "x", { pid: 4242, isAlive: () => true });
    expect(a.acquired).toBe(true);
    const b = tryAcquire(dir, "x", { isAlive: (p) => p !== 4242 });
    expect(b.acquired).toBe(true);
    expect(readLock(dir, "x").token).toBe(b.token);
    a.release(); // n'enlève pas celui de b
    expect(readLock(dir, "x").token).toBe(b.token);
    expect(readdirSync(dir).filter((f) => f.includes("stale"))).toEqual([]);
  });
  it("reprend un verrou trop vieux (staleMs, now injecté) même si le pid vit", () => {
    let t = 1_000_000;
    const a = tryAcquire(dir, "x", { now: () => t, isAlive: () => true });
    t += 5_000;
    expect(tryAcquire(dir, "x", { now: () => t, staleMs: 10_000, isAlive: () => true }).acquired).toBe(false);
    t += 6_000;
    const b = tryAcquire(dir, "x", { now: () => t, staleMs: 10_000, isAlive: () => true });
    expect(b.acquired).toBe(true);
    expect(b.token).not.toBe(a.token);
  });
  it("écrit staleMs dans le verrou seulement s'il est > 0", () => {
    expect(tryAcquire(dir, "a", { staleMs: 5000 }).acquired).toBe(true);
    expect(readLock(dir, "a").staleMs).toBe(5000);
    tryAcquire(dir, "b");
    expect(readLock(dir, "b")).not.toHaveProperty("staleMs");
  });
  it("péremption : la durée du PORTEUR prime sur celle de l'acquéreur", () => {
    let t = 1_000_000;
    const live = () => true;
    const MIN = 60_000;
    tryAcquire(dir, "x", { now: () => t, staleMs: 55 * MIN, isAlive: live, info: { kind: "SUPERVISEUR" } });
    t += 20 * MIN; // au-delà des 10 min de l'acquéreur, en deçà des 55 min du porteur
    expect(tryAcquire(dir, "x", { now: () => t, staleMs: 10 * MIN, isAlive: live }).acquired).toBe(false);
    t += 36 * MIN; // 56 min : la durée du porteur est dépassée
    expect(tryAcquire(dir, "x", { now: () => t, staleMs: 10 * MIN, isAlive: live }).acquired).toBe(true);
  });
  it("porteur sans staleMs : régi par celui de l'acquéreur ; pid mort => repris dans tous les cas", () => {
    let t = 1_000_000;
    const live = () => true;
    tryAcquire(dir, "x", { now: () => t, isAlive: live });
    t += 15 * 60_000;
    expect(tryAcquire(dir, "x", { now: () => t, staleMs: 10 * 60_000, isAlive: live }).acquired).toBe(true);
    tryAcquire(dir, "y", { now: () => t, staleMs: 10 ** 9, pid: 5151, isAlive: live });
    expect(tryAcquire(dir, "y", { now: () => t, staleMs: 10 * 60_000, isAlive: (p) => p !== 5151 }).acquired).toBe(true);
  });
  it("staleMs = 0 : jamais périmé par l'âge", () => {
    let t = 0;
    tryAcquire(dir, "x", { now: () => t, isAlive: () => true });
    t = 10 ** 12;
    expect(tryAcquire(dir, "x", { now: () => t, staleMs: 0, isAlive: () => true }).acquired).toBe(false);
  });
  it("deux reprises d'un verrou périmé : un seul gagnant", () => {
    tryAcquire(dir, "x", { pid: 777, isAlive: () => true });
    const dead = (p) => p !== 777;
    const r1 = tryAcquire(dir, "x", { isAlive: dead });
    const r2 = tryAcquire(dir, "x", { isAlive: dead });
    expect([r1.acquired, r2.acquired].filter(Boolean)).toHaveLength(1);
    expect(r2.holder.token).toBe(r1.token);
  });
  it("fichier illisible : respecté s'il est récent, repris s'il a plus de 60 s", () => {
    tryAcquire(dir, "x").release();
    const path = join(dir, "x.lock");
    writeFileSync(path, "{pas du json");
    expect(tryAcquire(dir, "x").acquired).toBe(false);
    const old = new Date(Date.now() - 120_000);
    utimesSync(path, old, old);
    expect(tryAcquire(dir, "x").acquired).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(process.pid);
  });
});

describe("acquire (avec attente)", () => {
  it("sans attente : même forme que tryAcquire", async () => {
    expect((await acquire(dir, "x")).acquired).toBe(true);
    const r = await acquire(dir, "x");
    expect(r.acquired).toBe(false);
  });
  it("attend puis obtient le verrou libéré (sleep injecté)", async () => {
    const a = tryAcquire(dir, "x");
    const waits = [];
    const slept = [];
    const r = await acquire(dir, "x", {
      waitMs: 5000,
      pollMs: 1000,
      onWait: (holder, waited) => waits.push([holder.token, waited]),
      sleep: async (ms) => {
        slept.push(ms);
        if (slept.length === 2) a.release();
      },
    });
    expect(r.acquired).toBe(true);
    expect(slept).toEqual([1000, 1000]);
    expect(waits).toEqual([[a.token, 0], [a.token, 1000]]);
  });
  it("onWait asynchrone : l'attente le patiente", async () => {
    tryAcquire(dir, "x");
    const order = [];
    const r = await acquire(dir, "x", {
      waitMs: 2000,
      pollMs: 1000,
      onWait: async (_h, waited) => {
        await Promise.resolve();
        order.push(`wait${waited}`);
      },
      sleep: async (ms) => order.push(`sleep${ms}`),
    });
    expect(r.acquired).toBe(false);
    expect(order).toEqual(["wait0", "sleep1000", "wait1000", "sleep1000"]);
  });
  it("onWait rend « abort » : arrêt immédiat avec aborted:true", async () => {
    const a = tryAcquire(dir, "x");
    const slept = [];
    const r = await acquire(dir, "x", { waitMs: 60_000, pollMs: 1000, onWait: async () => "abort", sleep: async (ms) => slept.push(ms) });
    expect(r).toMatchObject({ acquired: false, aborted: true });
    expect(r.holder.token).toBe(a.token);
    expect(slept).toEqual([]);
  });
  it("abandonne quand waitMs est écoulé", async () => {
    tryAcquire(dir, "x");
    const slept = [];
    const r = await acquire(dir, "x", { waitMs: 2500, pollMs: 1000, sleep: async (ms) => slept.push(ms) });
    expect(r.acquired).toBe(false);
    expect(slept).toEqual([1000, 1000, 500]);
  });
});

describe("listLocks", () => {
  it("liste les verrous et marque les périmés", () => {
    expect(listLocks(join(dir, "absent"))).toEqual([]);
    tryAcquire(dir, "vivant");
    tryAcquire(dir, "mort", { pid: 31337, isAlive: () => true });
    const l = listLocks(dir, { isAlive: (p) => p !== 31337 });
    expect(l.map((x) => [x.name, x.stale])).toEqual([["mort", true], ["vivant", false]]);
    expect(l[1].holder.pid).toBe(process.pid);
    expect(listLocks(dir).find((x) => x.name === "vivant").stale).toBe(false);
  });
});
