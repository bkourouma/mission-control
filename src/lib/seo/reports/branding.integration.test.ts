import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";

/** Service du réglage de la structure contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./branding");

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-brandsvc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("./branding");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("service du réglage de la structure", () => {
  it("lecture sans ligne : valeurs par défaut, aucune ligne créée", async () => {
    const { dto, logo } = await svc.getBranding();
    expect(dto).toEqual({ name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", hasLogo: false, logoMime: null, updatedAt: null });
    expect(logo).toBeNull();
    expect(await db.prisma.seoBranding.count()).toBe(0);
  });

  it("enregistre un logo PNG, le renvoie à part et le garde quand il est absent", async () => {
    const dto = await svc.saveBranding({ name: "  Ma structure  ", primaryColor: "#000000", accentColor: "#ffffff", logo: { mime: "image/png", data: PNG_B64 } });
    expect(dto).toMatchObject({ name: "Ma structure", hasLogo: true, logoMime: "image/png" });
    expect(JSON.stringify(dto)).not.toContain(PNG_B64);
    await svc.saveBranding({ name: "Autre", primaryColor: "#000000", accentColor: "#ffffff" });
    const { logo } = await svc.getBranding();
    expect(logo).toEqual({ mime: "image/png", data: PNG_B64 });
  });

  it("refuse un faux PNG avec une erreur HTTP 400 en français", async () => {
    const error = await svc
      .saveBranding({ name: "", primaryColor: "#000000", accentColor: "#ffffff", logo: { mime: "image/png", data: Buffer.from("texte").toString("base64") } })
      .catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(400);
  });

  it("un SVG est enregistré nettoyé, redimensionné seulement par son contenu nettoyé", async () => {
    const raw = `<svg><script>alert(1)</script><rect width="5" height="5"/></svg>`;
    await svc.saveBranding({ name: "", primaryColor: "#000000", accentColor: "#ffffff", logo: { mime: "image/svg+xml", data: Buffer.from(raw).toString("base64") } });
    const { logo } = await svc.getBranding();
    const stored = Buffer.from(logo!.data, "base64").toString("utf8");
    expect(stored).toContain("<rect");
    expect(stored).toContain("xmlns=");
    expect(stored).not.toContain("script");
  });
});
