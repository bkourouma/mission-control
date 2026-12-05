import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { addToAggregate, looksLikeBot, parseLogLine, parseNginxDay, pathOfTarget, run, toBatches } from "./ship-bot-logs.mjs";

const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)";
const line = (over = {}) => {
  const f = { ip: "203.0.113.9", time: "05/Dec/2026:10:12:13 +0000", req: "GET /tarifs?utm=x HTTP/1.1", status: 200, ref: "-", ua: GPT, ...over };
  return `${f.ip} - - [${f.time}] "${f.req}" ${f.status} 1234 "${f.ref}" "${f.ua}"`;
};

describe("parseNginxDay", () => {
  it("convertit en jour UTC", () => {
    expect(parseNginxDay("05/Dec/2026:10:12:13 +0000")).toBe("2026-12-05");
    expect(parseNginxDay("05/Dec/2026:00:30:00 +0200")).toBe("2026-12-04");
    expect(parseNginxDay("05/Dec/2026:23:30:00 -0100")).toBe("2026-12-06");
    expect(parseNginxDay("32/Dec/2026:10:00:00 +0000")).toBeNull();
    expect(parseNginxDay("n'importe quoi")).toBeNull();
    expect(parseNginxDay("05/Xxx/2026:10:12:13 +0000")).toBeNull();
  });
});

describe("pathOfTarget", () => {
  it("retire paramètres et ancre, exige un « / » initial, borne la longueur", () => {
    expect(pathOfTarget("/a/b?x=1#y")).toBe("/a/b");
    expect(pathOfTarget("https://exemple.com/p?q")).toBe("/p");
    expect(pathOfTarget("http://exemple.com")).toBe("/");
    expect(pathOfTarget("*")).toBeNull();
    expect(pathOfTarget("/" + "a".repeat(500))).toHaveLength(300);
  });
});

describe("parseLogLine", () => {
  it("analyse une ligne valide sans IP, référent ni paramètres", () => {
    const parsed = parseLogLine(line({ ref: "https://google.com/" }));
    expect(parsed).toEqual({ day: "2026-12-05", path: "/tarifs", status: 200, userAgent: GPT });
    expect(JSON.stringify(parsed)).not.toContain("203.0.113.9");
    expect(JSON.stringify(parsed)).not.toContain("google.com");
  });
  it("gère les guillemets échappés", () => {
    const parsed = parseLogLine(line({ ua: 'Bot \\"x\\" GPTBot/1.1' }));
    expect(parsed?.userAgent).toBe('Bot "x" GPTBot/1.1');
    expect(parseLogLine(line({ req: 'GET /a\\"b HTTP/1.1' }))?.path).toBe('/a"b');
  });
  it("ignore les lignes invalides", () => {
    expect(parseLogLine("")).toBeNull();
    expect(parseLogLine("pas une ligne de journal")).toBeNull();
    expect(parseLogLine(line({ req: "-" }))).toBeNull();
    expect(parseLogLine(line({ req: "GET * HTTP/1.1" }))).toBeNull();
    expect(parseLogLine(line({ time: "hier" }))).toBeNull();
    expect(parseLogLine(line({ status: 99 }))).toBeNull();
  });
});

describe("filtre et agrégation", () => {
  it("ne garde que les robots suivis", () => {
    expect(looksLikeBot(GPT)).toBe(true);
    expect(looksLikeBot("Mozilla/5.0 (Windows NT 10.0) Chrome/120")).toBe(false);
    expect(looksLikeBot(undefined)).toBe(false);
  });
  it("additionne les passages identiques", () => {
    const agg = new Map();
    expect(addToAggregate(agg, parseLogLine(line()))).toBe(true);
    addToAggregate(agg, parseLogLine(line({ req: "GET /tarifs?autre=1 HTTP/1.1" })));
    addToAggregate(agg, parseLogLine(line({ status: 404 })));
    expect(addToAggregate(agg, parseLogLine(line({ ua: "Chrome" })))).toBe(false);
    expect(addToAggregate(agg, null)).toBe(false);
    const rows = [...agg.values()];
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.status === 200)?.hits).toBe(2);
    expect(rows.find((r) => r.status === 404)?.hits).toBe(1);
  });
  it("découpe en lots", () => {
    const agg = new Map();
    for (let i = 0; i < 5; i++) addToAggregate(agg, parseLogLine(line({ req: `GET /p${i} HTTP/1.1` })));
    expect(toBatches(agg, 2).map((b) => b.length)).toEqual([2, 2, 1]);
  });
});

describe("run", () => {
  const input = () => Readable.from([[line(), line(), "n'importe quoi", line({ ua: "Chrome" })].join("\n") + "\n"]);
  it("--dry-run affiche sans envoyer et sans variables", async () => {
    const out = vi.fn();
    const send = vi.fn();
    const code = await run({ input: input(), env: {}, argv: ["--dry-run"], out, err: vi.fn(), send });
    expect(code).toBe(0);
    expect(send).not.toHaveBeenCalled();
    const first = JSON.parse(out.mock.calls[0][0]);
    expect(first.entries).toEqual([{ day: "2026-12-05", userAgent: GPT, path: "/tarifs", status: 200, hits: 2 }]);
    expect(out.mock.calls.at(-1)[0]).toContain("4 ligne(s) lue(s), 1 invalide(s), 2 passage(s) de robot");
  });
  it("exige les variables hors --dry-run et refuse les options inconnues", async () => {
    const err = vi.fn();
    expect(await run({ input: input(), env: { MC_URL: "x" }, argv: [], out: vi.fn(), err, send: vi.fn() })).toBe(2);
    expect(err.mock.calls[0][0]).toContain("MC_SITE_ID, INGEST_TOKEN");
    expect(await run({ input: input(), env: {}, argv: ["--oups"], out: vi.fn(), err: vi.fn(), send: vi.fn() })).toBe(2);
  });
  it("envoie les lots par la fonction fournie (jamais le réseau) et renvoie 1 si refusé", async () => {
    const send = vi.fn(async () => ({}));
    const env = { MC_URL: "https://mc.test", MC_SITE_ID: "s1", INGEST_TOKEN: "t" };
    expect(await run({ input: input(), env, argv: [], out: vi.fn(), err: vi.fn(), send })).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    const failing = vi.fn(async () => { throw new Error("Envoi refusé (401)"); });
    const err = vi.fn();
    expect(await run({ input: input(), env, argv: [], out: vi.fn(), err, send: failing })).toBe(1);
    expect(err).toHaveBeenCalledWith("Envoi refusé (401)");
  });
});
