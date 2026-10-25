import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import { createRateLimitedReader, describeReadError, READ_ERROR_MAX_CHARS } from "./reader";

const page = (url: string): ReadPage => ({
  url,
  finalUrl: url,
  title: `Titre ${url}`,
  metaDescription: null,
  h1: null,
  lang: "fr",
  headings: [],
  text: "un deux trois",
  wordCount: 3,
  imagesCount: 0,
  readAt: "2026-10-24T10:00:00.000Z",
});
const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://exemple.com/p${i}`);
const tick = () => new Promise<void>((r) => setImmediate(r));

describe("lecture à débit limité", () => {
  it("lit toutes les pages, au plus 4 en parallèle", async () => {
    let running = 0;
    let max = 0;
    const reader = createRateLimitedReader({
      delayMs: 0,
      sleep: async () => {},
      readPage: async (url) => {
        running++;
        max = Math.max(max, running);
        await tick();
        await tick();
        running--;
        return page(url);
      },
    });
    const out = await reader.readAll(urls(20), "exemple.com");
    expect(out).toHaveLength(20);
    expect(out.every((o) => o.ok)).toBe(true);
    expect(out.map((o) => o.index)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(max).toBeLessThanOrEqual(4);
    expect(max).toBeGreaterThan(1);
  });

  it("espace deux départs de au moins delayMs (sleep simulé)", async () => {
    const events: string[] = [];
    const sleeps: number[] = [];
    const reader = createRateLimitedReader({
      delayMs: 250,
      sleep: async (ms) => {
        sleeps.push(ms);
        events.push("sleep");
      },
      readPage: async (url) => {
        events.push(`start:${url.slice(-2)}`);
        return page(url);
      },
    });
    await reader.readAll(urls(4), "exemple.com");
    expect(sleeps).toEqual([250, 250, 250]);
    // Un départ de lecture est toujours précédé d'une attente, sauf le premier.
    expect(events.filter((e) => e !== "sleep")).toHaveLength(4);
    expect(events[0]).toBe("start:p0");
    for (let i = 1; i < events.length; i += 2) expect(events[i]).toBe("sleep");
  });

  it("une erreur de lecture donne un échec borné au lieu de lever", async () => {
    const reader = createRateLimitedReader({
      delayMs: 0,
      sleep: async () => {},
      readPage: async (url) => {
        if (url.endsWith("p1")) throw new HttpError(422, "La page répond avec une erreur.\n" + "x".repeat(500));
        if (url.endsWith("p2")) throw new Error("secret interne jeton=abc");
        return page(url);
      },
    });
    const out = await reader.readAll(urls(3), "exemple.com");
    expect(out[0].ok).toBe(true);
    const e1 = out[1];
    const e2 = out[2];
    expect(e1.ok).toBe(false);
    if (!e1.ok) {
      expect(e1.error.length).toBeLessThanOrEqual(READ_ERROR_MAX_CHARS);
      expect(e1.error).toContain("La page répond avec une erreur.");
      expect(e1.error).not.toContain("\n");
    }
    if (!e2.ok) expect(e2.error).not.toContain("secret");
    expect(e2.ok).toBe(false);
  });

  it("describeReadError ne divulgue pas une erreur inconnue", () => {
    expect(describeReadError(new Error("mot de passe: hunter2"))).toBe("Lecture impossible : une erreur inattendue est survenue.");
  });

  it("l'annulation est contrôlée avant chaque lecture", async () => {
    let canceled = false;
    const started: string[] = [];
    const reader = createRateLimitedReader({
      delayMs: 0,
      concurrency: 1,
      sleep: async () => {},
      readPage: async (url) => {
        started.push(url);
        if (started.length === 2) canceled = true;
        return page(url);
      },
    });
    const out = await reader.readAll(urls(10), "exemple.com", { isCanceled: () => canceled });
    expect(started).toHaveLength(2);
    expect(out).toHaveLength(2);
  });

  it("annulation pendant l'attente du débit : aucune lecture ne part", async () => {
    let canceled = false;
    const started: string[] = [];
    const reader = createRateLimitedReader({
      delayMs: 10,
      concurrency: 1,
      sleep: async () => {
        canceled = true;
      },
      readPage: async (url) => {
        started.push(url);
        return page(url);
      },
    });
    await reader.readAll(urls(5), "exemple.com", { isCanceled: () => canceled });
    expect(started).toEqual(["https://exemple.com/p0"]);
  });
});
