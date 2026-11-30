import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alertSettingsPatchSchema } from "@/lib/schemas";

/** Réglages d'alertes : interrupteurs de l'autopilote SEO (lecture et écriture) sur une vraie base temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let alertsRoute: typeof import("./route");
let settingsRoute: typeof import("./settings/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-alerts-"));
  const url = `file:${join(dir, "test.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  alertsRoute = await import("./route");
  settingsRoute = await import("./settings/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const put = (body: unknown) =>
  new NextRequest("http://localhost/api/alerts/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const read = async () => {
  const res = await alertsRoute.GET();
  return (await res.json()) as { settings: Record<string, unknown> };
};

describe("schéma AlertSettingsPatch", () => {
  it("accepte les deux interrupteurs de l'autopilote", () => {
    expect(alertSettingsPatchSchema.parse({ alertAutopilot: false, autopilotWeekly: false })).toEqual({ alertAutopilot: false, autopilotWeekly: false });
  });
  it("refuse une valeur non booléenne", () => {
    expect(alertSettingsPatchSchema.safeParse({ alertAutopilot: "oui" }).success).toBe(false);
    expect(alertSettingsPatchSchema.safeParse({ autopilotWeekly: 1 }).success).toBe(false);
  });
});

describe("/api/alerts : interrupteurs de l'autopilote SEO", () => {
  it("les deux sont actifs par défaut", async () => {
    const { settings } = await read();
    expect(settings.alertAutopilot).toBe(true);
    expect(settings.autopilotWeekly).toBe(true);
  });

  it("PUT les passe à false et les relit", async () => {
    const res = await settingsRoute.PUT(put({ alertAutopilot: false, autopilotWeekly: false }));
    expect(res.status).toBe(200);
    const { settings } = await read();
    expect(settings.alertAutopilot).toBe(false);
    expect(settings.autopilotWeekly).toBe(false);
  });

  it("refuse une valeur non booléenne (400) sans rien changer", async () => {
    const res = await settingsRoute.PUT(put({ alertAutopilot: "non" }));
    expect(res.status).toBe(400);
    const { settings } = await read();
    expect(settings.alertAutopilot).toBe(false);
  });
});

describe("/api/alerts/settings : numéro destinataire", () => {
  it("renvoie le numéro tel qu'enregistré (normalisé), pour que la page l'affiche", async () => {
    const res = await settingsRoute.PUT(put({ recipient: "+225 01 51 01 36 99" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, recipient: "+2250151013699" });
    expect((await read()).settings.recipient).toBe("+2250151013699");
  });

  it("refuse un numéro invalide (400 expliqué) sans rien changer", async () => {
    const res = await settingsRoute.PUT(put({ recipient: "abc" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^Numéro invalide/);
    expect((await read()).settings.recipient).toBe("+2250151013699");
  });

  it("un numéro vide le retire", async () => {
    const res = await settingsRoute.PUT(put({ recipient: null }));
    expect(await res.json()).toMatchObject({ ok: true, recipient: null });
  });
});
