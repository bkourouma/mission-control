import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let dir: string;
let prisma: typeof import("@/lib/db")["prisma"];
let service: typeof import("./site-forms");
let route: typeof import("@/app/api/ingest/site-forms/[sourceId]/route");
let listRoute: typeof import("@/app/api/crm/site-forms/route");
const now = new Date();
const realToken = randomBytes(32).toString("base64url");
const testToken = randomBytes(32).toString("base64url");
const immoToken = randomBytes(32).toString("base64url");
const sourceId = "site-form-clinique-v1";
const workflowId = "mcFormCliniqueV1";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const envelope = (over: Record<string, unknown> = {}) => ({ version: 1, submissionId: randomUUID(), submittedAt: now.toISOString(), source: "site-vitrine-cliniquepro", locale: "fr", lead: { structure: "Clinique", volume: "10-50", need: "Démonstration", role: "Direction", name: "RECETTE ISOLÉE", company: "EXEMPLE RECETTE", email: "recette@example.invalid", phone: "+000000000" }, ...over });
const authenticate = (token = realToken, at = now) => service.authenticateSiteForm(sourceId, `Bearer ${token}`, workflowId, "12345", at);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-site-forms-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  process.env.APP_URL = "https://mc.test";
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  ({ prisma } = await import("@/lib/db"));
  service = await import("./site-forms");
  route = await import("@/app/api/ingest/site-forms/[sourceId]/route");
  listRoute = await import("@/app/api/crm/site-forms/route");
  const site = await prisma.site.create({ data: { name: "Clinique recette", domain: "clinique.example.test", scopeValue: "clinique.example.test" } });
  await prisma.siteFormSource.create({ data: { id: sourceId, siteId: site.id, label: "Clinique recette", domain: site.domain, sourceKey: "site-vitrine-cliniquepro", workflowId, tokenHash: hash(realToken), testTokenHash: hash(testToken), testEnabledUntil: new Date(now.getTime() + 2 * 3600000) } });
  const immo = await prisma.site.create({ data: { name: "Immo recette", domain: "immo.example.test", scopeValue: "immo.example.test" } });
  await prisma.siteFormSource.create({ data: { id: "site-form-immotopia-v1", siteId: immo.id, label: "Immo recette", domain: immo.domain, sourceKey: "site-vitrine", workflowId: "mcFormImmotopiaV1", tokenHash: hash(immoToken) } });
}, 60000);
afterAll(async () => { await prisma?.$disconnect(); if (dir) rmSync(dir, { recursive: true, force: true }); });

describe("réception durable et séparée des formulaires", () => {
  it("acquitte une vraie écriture puis retrouve la demande NEW dans la boîte réelle", async () => {
    const body = envelope();
    const ack = await service.receiveSiteForm(await authenticate(), body, now);
    expect(ack).toMatchObject({ version: 1, accepted: true, sourceId, submissionId: body.submissionId, isTest: false, duplicate: false, receivedAt: now.toISOString() });
    const row = await prisma.siteFormRequest.findUniqueOrThrow({ where: { id: ack.receiptId } });
    expect(row).toMatchObject({ status: "NEW", workflowId, workflowExecutionId: "12345", isTest: false });
    const inbox = await service.listSiteFormRequests(service.siteFormQuerySchema.parse({ submissionId: body.submissionId }));
    expect(inbox.requests[0]).toMatchObject({ id: ack.receiptId, status: "NEW", lead: { name: "RECETTE ISOLÉE" } });
    expect(JSON.stringify(inbox)).not.toContain("tokenHash");
    expect(JSON.stringify(inbox)).not.toContain(realToken);
  });

  it("déduplique un retry avec date changée et conserve le reçu original après traitement", async () => {
    const body = envelope(); const auth = await authenticate();
    const first = await service.receiveSiteForm(auth, body, now);
    await service.updateSiteFormStatus(first.receiptId, { status: "DONE" });
    const again = await service.receiveSiteForm(auth, { ...body, submittedAt: "2020-01-01T00:00:00Z" }, now);
    expect(again).toEqual({ ...first, duplicate: true });
    expect(await prisma.siteFormRequest.count({ where: { submissionId: body.submissionId } })).toBe(1);
    expect((await prisma.siteFormRequest.findUniqueOrThrow({ where: { id: first.receiptId } })).status).toBe("DONE");
  });

  it("conserve l'identité du workflow d'origine quand la configuration évolue", async () => {
    const body = envelope();
    const ack = await service.receiveSiteForm(await authenticate(), body, now);
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { workflowId: "changedWorkflowV2" } });
    const inbox = await service.listSiteFormRequests(service.siteFormQuerySchema.parse({ submissionId: body.submissionId }));
    expect(inbox.requests[0]).toMatchObject({ id: ack.receiptId, workflowId, workflowExecutionId: "12345" });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { workflowId } });
  });

  it("reçoit le contrat Immo sans champ need et garde les credentials propres à chaque site", async () => {
    const body = envelope();
    const immoBody = { ...body, source: "site-vitrine", locale: "en", lead: { ...body.lead, need: undefined } };
    await expect(service.authenticateSiteForm("site-form-immotopia-v1", `Bearer ${realToken}`, "mcFormImmotopiaV1", "100", now)).rejects.toMatchObject({ status: 401 });
    const auth = await service.authenticateSiteForm("site-form-immotopia-v1", `Bearer ${immoToken}`, "mcFormImmotopiaV1", "100", now);
    const ack = await service.receiveSiteForm(auth, immoBody, now);
    const row = await prisma.siteFormRequest.findUniqueOrThrow({ where: { id: ack.receiptId } });
    expect(row).toMatchObject({ sourceId: "site-form-immotopia-v1", locale: "en", workflowId: "mcFormImmotopiaV1" });
    expect(JSON.parse(row.lead).need).toBeUndefined();
  });

  it("refuse de réutiliser l'identifiant pour des données métier différentes", async () => {
    const body = envelope(); const auth = await authenticate();
    await service.receiveSiteForm(auth, body, now);
    await expect(service.receiveSiteForm(auth, { ...body, lead: { ...body.lead, company: "Autre" } }, now)).rejects.toMatchObject({ status: 409 });
  });

  it("sépare la recette par jeton même avec le même identifiant, sans prospect ni mesure SEO", async () => {
    const body = envelope();
    const real = await service.receiveSiteForm(await authenticate(), body, now);
    const test = await service.receiveSiteForm(await authenticate(testToken), body, now);
    expect(test.isTest).toBe(true); expect(test.receiptId).not.toBe(real.receiptId);
    const normal = await service.listSiteFormRequests(service.siteFormQuerySchema.parse({ submissionId: body.submissionId }));
    const recipe = await service.listSiteFormRequests(service.siteFormQuerySchema.parse({ mode: "test", submissionId: body.submissionId }));
    expect(normal.requests.map(r => r.id)).toEqual([real.receiptId]);
    expect(recipe.requests.map(r => r.id)).toEqual([test.receiptId]);
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.contactActivity.count()).toBe(0);
    expect(await prisma.seoBusinessObservation.count()).toBe(0);
    expect(await prisma.seoBusinessReceipt.count()).toBe(0);
  });

  it("refuse un mode de test public ou tout champ non contractuel", async () => {
    const auth = await authenticate();
    await expect(service.receiveSiteForm(auth, envelope({ isTest: true }), now)).rejects.toBeInstanceOf(Error);
    await expect(service.receiveSiteForm(auth, envelope({ siteId: "other" }), now)).rejects.toBeInstanceOf(Error);
    await expect(service.receiveSiteForm(auth, { ...envelope(), lead: { ...envelope().lead, budgetConfirmed: true } }, now)).rejects.toBeInstanceOf(Error);
  });

  it("refuse jeton inconnu, workflow ou exécution usurpés", async () => {
    await expect(authenticate(randomBytes(32).toString("base64url"))).rejects.toMatchObject({ status: 401 });
    await expect(service.authenticateSiteForm(sourceId, `Bearer ${realToken}`, "wrongWorkflow", "123", now)).rejects.toMatchObject({ status: 403 });
    await expect(service.authenticateSiteForm(sourceId, `Bearer ${realToken}`, workflowId, "../private", now)).rejects.toMatchObject({ status: 403 });
  });

  it("borne la fenêtre recette à quatre heures sans bloquer le jeton réel", async () => {
    const source = await prisma.siteFormSource.findUniqueOrThrow({ where: { id: sourceId } });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { testEnabledUntil: new Date(now.getTime() - 1) } });
    await expect(authenticate(testToken)).rejects.toMatchObject({ status: 401 });
    expect((await authenticate()).isTest).toBe(false);
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { testEnabledUntil: new Date(now.getTime() + 5 * 3600000) } });
    await expect(authenticate(testToken)).rejects.toMatchObject({ status: 401 });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { testEnabledUntil: source.testEnabledUntil } });
  });

  it("recontrôle suspension et rotation entre authentification et commit", async () => {
    const auth = await authenticate();
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { enabled: false } });
    await expect(service.receiveSiteForm(auth, envelope(), now)).rejects.toMatchObject({ status: 503 });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { enabled: true, tokenHash: hash(randomBytes(32).toString("base64url")) } });
    await expect(service.receiveSiteForm(auth, envelope(), now)).rejects.toMatchObject({ status: 401 });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { tokenHash: hash(realToken) } });
  });

  it("refuse une fenêtre recette expirée pendant l'attente avant écriture", async () => {
    const source = await prisma.siteFormSource.findUniqueOrThrow({ where: { id: sourceId } });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { testEnabledUntil: new Date(now.getTime() + 3600000) } });
    const auth = await authenticate(testToken);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now.getTime() + 2 * 3600000);
    try { await expect(service.receiveSiteForm(auth, envelope(), now)).rejects.toMatchObject({ status: 401 }); }
    finally { clock.mockRestore(); await prisma.siteFormSource.update({ where: { id: sourceId }, data: { testEnabledUntil: source.testEnabledUntil } }); }
  });

  it("refuse source, domaine, date initiale et besoin incohérents", async () => {
    const auth = await authenticate();
    await expect(service.receiveSiteForm(auth, envelope({ source: "site-vitrine" }), now)).rejects.toMatchObject({ status: 403 });
    await expect(service.receiveSiteForm(auth, envelope({ submittedAt: new Date(now.getTime() - 2 * 86400000).toISOString() }), now)).rejects.toMatchObject({ status: 400 });
    await expect(service.receiveSiteForm(auth, { ...envelope(), lead: { ...envelope().lead, need: undefined } }, now)).rejects.toBeInstanceOf(Error);
    const source = await prisma.siteFormSource.findUniqueOrThrow({ where: { id: sourceId } });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { domain: "another.example.test" } });
    await expect(authenticate()).rejects.toMatchObject({ status: 503 });
    await prisma.siteFormSource.update({ where: { id: sourceId }, data: { domain: source.domain } });
  });

  it("garde un seul reçu après deux livraisons concurrentes et leur reprise", async () => {
    const body = envelope(); const auth = await authenticate();
    await Promise.allSettled([service.receiveSiteForm(auth, body, now), service.receiveSiteForm(auth, body, now)]);
    const resumed = await service.receiveSiteForm(auth, body, now);
    expect(resumed.duplicate).toBe(true);
    expect(await prisma.siteFormRequest.count({ where: { submissionId: body.submissionId } })).toBe(1);
  });

  it("purge seulement la recette ancienne et les demandes réelles traitées depuis90j", async () => {
    const make = async (isTest: boolean, age: number, status: "NEW" | "IN_PROGRESS" | "DONE" = "NEW") => {
      const ack = await service.receiveSiteForm(await authenticate(isTest ? testToken : realToken), envelope(), now);
      const at = new Date(now.getTime() - age * 86400000);
      await prisma.siteFormRequest.update({ where: { id: ack.receiptId }, data: { status, receivedAt: at, updatedAt: at } });
      return ack.receiptId;
    };
    const oldTest = await make(true, 8); const keptTest = await make(true, 6);
    const oldReal = await make(false, 91, "DONE"); const keptReal = await make(false, 89, "DONE");
    const unhandled = await make(false, 200, "NEW"); const pending = await make(false, 200, "IN_PROGRESS");
    expect(await service.cleanupSiteFormRequests(now)).toEqual({ testDeleted: 1, realDeleted: 1 });
    expect(await prisma.siteFormRequest.count({ where: { id: { in: [oldTest, oldReal] } } })).toBe(0);
    expect(await prisma.siteFormRequest.count({ where: { id: { in: [keptTest, keptReal, unhandled, pending] } } })).toBe(4);
  });
});

describe("routes de réception", () => {
  const request = (body: unknown, token = realToken) => new Request(`https://mc.test/api/ingest/site-forms/${sourceId}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-mc-n8n-workflow": workflowId, "x-mc-n8n-execution": "67890" }, body: JSON.stringify(body) });
  const context = () => ({ params: Promise.resolve({ sourceId }) });
  it("retourne l'ACK contractuel après persistance, sans exposer les champs du demandeur", async () => {
    const body = envelope(); const response = await route.POST(request(body), context());
    expect(response.status).toBe(200);
    const ack = await response.json();
    expect(Object.keys(ack).sort()).toEqual(["version", "accepted", "sourceId", "submissionId", "receiptId", "receivedAt", "duplicate", "isTest"].sort());
    expect(await prisma.siteFormRequest.count({ where: { id: ack.receiptId } })).toBe(1);
    expect(JSON.stringify(ack)).not.toContain(body.lead.email);
  });
  it("authentifie avant de lire le corps et refuse un payload supérieur à16KiB", async () => {
    const invalid = await route.POST(request({ isTest: true }, randomBytes(32).toString("base64url")), context());
    expect(invalid.status).toBe(401);
    const tooBig = await route.POST(request({ value: "x".repeat(17000) }), context());
    expect(tooBig.status).toBe(400); // convention du lecteur borné partagé de l'application
  });
  it("ne journalise pas une erreur interne ou des données personnelles", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => service.siteFormUnavailable(new Error("private@example.invalid"))).toThrow("temporairement indisponible");
    expect(log).not.toHaveBeenCalled();log.mockRestore();
  });
  it("expose uniquement les demandes réelles par défaut à la route de boîte privée", async () => {
    const response = await listRoute.GET(new Request("https://mc.test/api/crm/site-forms"));
    const data = await response.json();
    expect(data.mode).toBe("real");expect(data.requests.every((row: { isTest: boolean }) => !row.isTest)).toBe(true);
  });
});
