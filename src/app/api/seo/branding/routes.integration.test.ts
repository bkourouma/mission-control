import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Routes du réglage de la structure contre une VRAIE base SQLite temporaire (migrations réelles), sans aucun mock. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let logoRoute: typeof import("./logo/route");

// PNG 1x1 valide.
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const JPEG_B64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF-contenu-de-test")]).toString("base64");
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

const GOOD_SVG = `<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>`;
const HOSTILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div/></foreignObject><image href="http://evil.test/a.png"/><a href="javascript:alert(1)"><rect width="5" height="5" fill="url(http://evil.test/x)"/></a><use href="http://evil.test/s.svg#a"/><style>@import url(http://evil.test/x.css)</style><circle cx="5" cy="5" r="4"/></svg>`;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-branding-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
  logoRoute = await import("./logo/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const URL_BASE = "http://localhost/api/seo/branding";
const put = (body: unknown, raw = false) => route.PUT(new Request(URL_BASE, { method: "PUT", body: raw ? (body as string) : JSON.stringify(body) }));
const get = () => route.GET();
// La route ignore le paramètre ?v= : il n est pas transmis ici, le handler ne lit pas la requête.
const getLogo = () => logoRoute.GET();
const base = { name: "Alliance Consultants", primaryColor: "#112233", accentColor: "#AABBCC" };

describe("routes du réglage de la structure (intégration)", () => {
  it("lecture par défaut : valeurs du contrat, aucune ligne créée, 404 sans logo", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).branding).toEqual({ name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", hasLogo: false, logoMime: null, updatedAt: null });
    expect(await db.prisma.seoBranding.count()).toBe(0);
    const logo = await getLogo();
    expect(logo.status).toBe(404);
    expect((await logo.json()).error).toBe("Logo introuvable.");
  });

  it("enregistre les couleurs (normalisées en minuscules) sans toucher au logo", async () => {
    const res = await put(base);
    expect(res.status).toBe(200);
    const { branding } = await res.json();
    expect(branding).toMatchObject({ name: "Alliance Consultants", primaryColor: "#112233", accentColor: "#aabbcc", hasLogo: false, logoMime: null });
    expect(typeof branding.updatedAt).toBe("string");
    expect((await (await get()).json()).branding.primaryColor).toBe("#112233");
  });

  it("refuse une couleur invalide, un champ inconnu, un JSON illisible et un corps trop gros", async () => {
    expect((await put({ ...base, primaryColor: "rouge" })).status).toBe(400);
    expect((await put({ ...base, accentColor: "#12345" })).status).toBe(400);
    expect((await put({ ...base, extra: 1 })).status).toBe(400);
    const bad = await put("{pas du json", true);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBeTruthy();
    const big = await put({ ...base, name: "x".repeat(700 * 1024) });
    expect(big.status).toBe(400);
    expect((await big.json()).error).toBeTruthy();
  });

  it("logo PNG valide : enregistré, servi avec les bons en-têtes, absent du DTO", async () => {
    const res = await put({ ...base, logo: { mime: "image/png", data: PNG_B64 } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).branding).toMatchObject({ hasLogo: true, logoMime: "image/png" });
    expect(text).not.toContain(PNG_B64);
    expect(await (await get()).text()).not.toContain(PNG_B64.slice(0, 30));

    const logo = await getLogo();
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect(logo.headers.get("cache-control")).toBe("private, max-age=300");
    expect(logo.headers.get("x-content-type-options")).toBe("nosniff");
    expect(logo.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(Buffer.from(await logo.arrayBuffer()).toString("base64")).toBe(PNG_B64);
  });

  it("logo absent du corps : le logo reste inchangé", async () => {
    const res = await put({ ...base, name: "Nouveau nom" });
    expect((await res.json()).branding).toMatchObject({ name: "Nouveau nom", hasLogo: true, logoMime: "image/png" });
    expect((await getLogo()).status).toBe(200);
  });

  it("logo JPEG valide", async () => {
    const res = await put({ ...base, logo: { mime: "image/jpeg", data: JPEG_B64 } });
    expect((await res.json()).branding.logoMime).toBe("image/jpeg");
    expect((await getLogo()).headers.get("content-type")).toBe("image/jpeg");
  });

  it("refuse un contenu qui n'a pas la signature binaire du type annoncé", async () => {
    const res = await put({ ...base, logo: { mime: "image/png", data: Buffer.from("ceci n'est pas une image PNG").toString("base64") } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("PNG");
    expect((await put({ ...base, logo: { mime: "image/jpeg", data: PNG_B64 } })).status).toBe(400);
    expect((await put({ ...base, logo: { mime: "image/png", data: "pas du base64!" } })).status).toBe(400);
  });

  it("logo SVG légitime enregistré avec xmlns", async () => {
    const res = await put({ ...base, logo: { mime: "image/svg+xml", data: b64(GOOD_SVG) } });
    expect(res.status).toBe(200);
    const logo = await getLogo();
    expect(logo.headers.get("content-type")).toBe("image/svg+xml");
    const svg = await logo.text();
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain('viewBox="0 0 10 10"');
  });

  it("logo SVG hostile : nettoyé, rien d'actif dans le contenu servi", async () => {
    const res = await put({ ...base, logo: { mime: "image/svg+xml", data: b64(HOSTILE_SVG) } });
    expect(res.status).toBe(200);
    const svg = (await (await getLogo()).text()).replace(' xmlns="http://www.w3.org/2000/svg"', "");
    expect(svg).toContain("<circle");
    for (const bad of [/<script/i, /onload/i, /foreignObject/i, /<image/i, /<style/i, /<a[\s>]/i, /javascript:/i, /https?:/i, /evil/i]) expect(svg).not.toMatch(bad);
    const row = await db.prisma.seoBranding.findUniqueOrThrow({ where: { id: 1 } });
    expect(Buffer.from(row.logoData!, "base64").toString("utf8")).not.toMatch(/<script|onload|evil/i);
  });

  it("refuse un SVG inutilisable et garde l'ancien logo", async () => {
    const before = await db.prisma.seoBranding.findUniqueOrThrow({ where: { id: 1 } });
    for (const raw of ["<svg><script>alert(1)</script></svg>", "<svg></svg>", "<svg><rect"]) {
      const res = await put({ ...base, logo: { mime: "image/svg+xml", data: b64(raw) } });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Ce fichier SVG n'est pas utilisable (il est vide, illisible ou contient des éléments non autorisés).");
    }
    const after = await db.prisma.seoBranding.findUniqueOrThrow({ where: { id: 1 } });
    expect(after.logoData).toBe(before.logoData);
  });

  it("logo retiré : plus d'image, 404", async () => {
    const res = await put({ ...base, logo: null });
    expect((await res.json()).branding).toMatchObject({ hasLogo: false, logoMime: null });
    expect((await getLogo()).status).toBe(404);
    const row = await db.prisma.seoBranding.findUniqueOrThrow({ where: { id: 1 } });
    expect(row).toMatchObject({ logoMime: null, logoData: null });
    expect(await db.prisma.seoBranding.count()).toBe(1);
  });
});
