import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Création d'un site : domaine déjà suivi (confirmation) et fréquence d'audit d'un site neuf, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sites-dup-"));
  const url = `file:${join(dir, "test.db").split("\\").join("/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const post = (body: unknown) =>
  route.POST(new NextRequest("http://localhost/api/seo/sites", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const json = async <T>(res: Response) => (await res.json()) as T;

describe("POST /api/seo/sites : domaine déjà suivi", () => {
  it("refuse (409, code dédié, nom du site existant) sans confirmation, accepte avec", async () => {
    const first = await post({ name: "EcoleDigitale", domain: "ecoledigitale.allianceconsultants.net" });
    expect(first.status).toBe(201);

    const refused = await post({ name: "TEST", domain: "ecoledigitale.allianceconsultants.net" });
    expect(refused.status).toBe(409);
    expect(await json<Record<string, unknown>>(refused)).toMatchObject({
      code: "duplicate_domain",
      error: "Ce domaine est déjà suivi par le site « EcoleDigitale ».",
      existingSite: { name: "EcoleDigitale", archived: false },
    });
    expect(await db.prisma.site.count({ where: { domain: "ecoledigitale.allianceconsultants.net" } })).toBe(1);

    const accepted = await post({ name: "TEST", domain: "ecoledigitale.allianceconsultants.net", confirmDuplicateDomain: true });
    expect(accepted.status).toBe(201);
    expect(await db.prisma.site.count({ where: { domain: "ecoledigitale.allianceconsultants.net" } })).toBe(2);
  });

  it("ignore protocole, www. et casse", async () => {
    await post({ name: "Base", domain: "casse.example.com" });
    for (const domain of ["https://www.CASSE.example.com/page", "HTTP://Casse.Example.COM", "www.casse.example.com"]) {
      expect((await post({ domain })).status, domain).toBe(409);
    }
  });

  it("compte un site archivé", async () => {
    const res = await post({ name: "Ancien", domain: "archive.example.com" });
    const { id } = await json<{ id: string }>(res);
    await db.prisma.site.update({ where: { id }, data: { archivedAt: new Date() } });
    const refused = await post({ domain: "https://archive.example.com" });
    expect(refused.status).toBe(409);
    expect(await json<Record<string, unknown>>(refused)).toMatchObject({ code: "duplicate_domain", existingSite: { name: "Ancien", archived: true } });
  });

  it("un domaine neuf n'est pas bloqué", async () => {
    expect((await post({ domain: "neuf.example.com" })).status).toBe(201);
  });
});

describe("POST /api/seo/sites : audit d'un site neuf", () => {
  it("est hebdomadaire par défaut", async () => {
    const { id } = await json<{ id: string }>(await post({ domain: "hebdo.example.com" }));
    const settings = await db.prisma.siteAuditSettings.findUnique({ where: { siteId: id } });
    expect(settings?.frequency).toBe("WEEKLY");
  });
});
