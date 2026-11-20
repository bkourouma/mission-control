import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { AiError } from "../ai/errors";

let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let service: typeof import("../ai-visibility/service");
let queue: typeof import("./queue");
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collection-review-"));
  const file = join(dir, "test.db");
  writeFileSync(file, "");
  process.env.DATABASE_URL = `file:${file.replace(/\\/g, "/")}`;
  execFileSync(
    process.execPath,
    [
      join(process.cwd(), "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { env: process.env, stdio: "pipe" },
  );
  prisma = (await import("@/lib/db")).prisma;
  service = await import("../ai-visibility/service");
  queue = await import("./queue");
}, 60_000);
afterAll(async () => {
  await prisma?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
const deps = {
  getAiState: () => ({
    configured: true,
    model: "perplexity/sonar",
    message: null,
  }),
  remainingUsd: async () => 10,
  models: () => ["perplexity/sonar"],
};
async function createRun() {
  const site = await prisma.site.create({
    data: {
      name: "Revue",
      domain: "revue.example",
      scopeValue: "revue.example",
    },
  });
  await prisma.seoAiPrompt.create({
    data: { siteId: site.id, text: "Quel outil de facturation ?" },
  });
  const run = await service.startRun(site.id, {}, deps);
  const job = await queue.claimCollection(prisma);
  return { site, run, job: job! };
}
describe("revue indépendante des appels payants ambigus", () => {
  it("un HTTP 404 permanent arrête les reprises tout en conservant les succès et le snapshot historique", async () => {
    const { site, run, job } = await createRun();
    const prompt = await prisma.seoAiPrompt.findFirstOrThrow({ where: { siteId: site.id } });
    const retired = "openai/gpt-4o-mini-search-preview";
    const models = JSON.stringify(["perplexity/sonar", retired]);
    const before = await prisma.seoAiVisibilityRun.update({ where: { id: run.id }, data: { models, costUsd: 0.01 } });
    const success = await prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId: prompt.id, promptText: prompt.text, model: "perplexity/sonar", state: "OK", cited: true, costUsd: 0.01 } });
    let calls = 0;
    await expect(service.processDurableVisibilityRun(site.id, run.id, new AbortController().signal, job, { ...deps,
      search: async pair => { calls++; expect(pair.model).toBe(retired); throw new AiError("bad_request", "Le modèle n’est plus disponible", { status: 404 }); },
    })).rejects.toThrow("partiel");
    await queue.failCollection(job, prisma);
    const after = await prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: run.id } });
    const saved = await prisma.seoCollectionJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(calls).toBe(1);
    expect(after).toMatchObject({ state: "STOPPED", models, costUsd: 0.01, promptsSnapshot: before.promptsSnapshot });
    expect(await prisma.seoAiVisibilityResult.findUniqueOrThrow({ where: { id: success.id } })).toEqual(success);
    expect(saved).toMatchObject({ status: "FAILED", stage: "MODEL_UNAVAILABLE", activeKey: null });
    expect(await queue.claimCollection(prisma, new Date(Date.now() + 60 * 60_000))).toBeNull();
    const shown = await service.getRun(site.id, run.id);
    expect(shown).toMatchObject({ state: "STOPPED", total: 2, succeeded: 1, failed: 1, resumable: false });
    expect(shown.message).toContain("partiel");
    await expect(service.resumeRun(site.id, run.id, deps)).rejects.toThrow();
  });
  it("ne libère pas la réservation ni le site pendant une annulation en vol", async () => {
    const { site, run, job } = await createRun();
    await prisma.seoCollectionJob.update({
      where: { id: job.id },
      data: {
        stage: "DISPATCHING",
        payload: JSON.stringify({
          runId: run.id,
          pendingPair: "prompt\u0000model",
        }),
      },
    });
    await service.cancelRun(site.id, run.id);
    const cancelled = await prisma.seoCollectionJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(cancelled.activeKey).toBe(`${site.id}:AI_VISIBILITY`);
    expect(cancelled.stage).toBe("CANCEL_REQUESTED");
    await expect(service.startRun(site.id, {}, deps)).rejects.toThrow();
    await prisma.seoCollectionJob.update({
      where: { id: job.id },
      data: { status: "FAILED", stage: "AMBIGUOUS", activeKey: null },
    });
  });
  it("conserve pendingPair et ne rejoue pas automatiquement un timeout fournisseur", async () => {
    const { site, run, job } = await createRun();
    await expect(
      service.processDurableVisibilityRun(
        site.id,
        run.id,
        new AbortController().signal,
        job,
        {
          ...deps,
          search: async () => {
            throw new AiError("timeout", "Fournisseur sans confirmation");
          },
        },
      ),
    ).rejects.toThrow();
    await queue.failCollection(job, prisma);
    const failed = await prisma.seoCollectionJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(failed.stage).toBe("AMBIGUOUS");
    expect(failed.status).toBe("FAILED");
    expect(failed.payload).toContain("pendingPair");
    await expect(service.resumeRun(site.id, run.id, deps)).rejects.toThrow();
  });
  it("interrompt le fournisseur à la demande d'annulation d'un autre processus", async () => {
    const { site, run, job } = await createRun();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let aborted = false;
    const work = service.processDurableVisibilityRun(
      site.id,
      run.id,
      new AbortController().signal,
      job,
      {
        ...deps,
        search: async (_pair, signal) => {
          entered();
          return new Promise((_resolve, reject) =>
            signal?.addEventListener(
              "abort",
              () => {
                aborted = true;
                reject(new AiError("aborted", "Appel interrompu"));
              },
              { once: true },
            ),
          );
        },
      },
    );
    const observed = expect(work).rejects.toThrow("ambigu");
    await started;
    await service.cancelRun(site.id, run.id);
    await observed;
    await queue.failCollection(job, prisma);
    expect(aborted).toBe(true);
    expect(
      (
        await prisma.seoCollectionJob.findUniqueOrThrow({
          where: { id: job.id },
        })
      ).stage,
    ).toBe("AMBIGUOUS");
    expect(
      await prisma.seoAiVisibilityResult.count({ where: { runId: run.id } }),
    ).toBe(0);
  });
  it("un ancien propriétaire ne peut plus écrire une réponse après perte du bail", async () => {
    const { site, run, job } = await createRun();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let respond!: () => void;
    const work = service.processDurableVisibilityRun(
      site.id,
      run.id,
      new AbortController().signal,
      job,
      {
        ...deps,
        search: async () => {
          entered();
          return new Promise((resolve) => {
            respond = () =>
              resolve({ text: "Réponse", citations: [], costUsd: 0.01 });
          });
        },
      },
    );
    const observed = expect(work).rejects.toThrow("Bail perdu");
    await started;
    await prisma.seoCollectionJob.update({
      where: { id: job.id },
      data: { leaseToken: "new-owner" },
    });
    respond();
    await observed;
    expect(
      await prisma.seoAiVisibilityResult.count({ where: { runId: run.id } }),
    ).toBe(0);
    await prisma.seoCollectionJob.update({
      where: { id: job.id },
      data: { status: "FAILED", stage: "AMBIGUOUS", activeKey: null },
    });
  });
});
