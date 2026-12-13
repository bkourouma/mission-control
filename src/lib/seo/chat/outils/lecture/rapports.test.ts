import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireRapportsSeo } from "./rapports";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface Sortie {
  periode: { jours: number };
  rapports: Liste<{ nom: string; frequence: string; envoiParEmailConfigure: boolean; derniereExecution: { statut: string } | null }>;
  executionsParStatut: Record<string, number>;
  executions: Liste<{ statut: string; rapport: string | null; erreur: string | null; tailleOctetsPdf: number | null; siteId: string }>;
}

const entrees = { siteId: null, jours: null, statut: null, limite: null };
const MAIL = "secret.destinataire@client.test";

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;

beforeAll(async () => {
  base = await creerBaseTest("rapports");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;
  const mensuel = await p.seoReport.create({ data: { siteId: alpha, name: "Rapport mensuel", template: "monthly", schedule: "monthly", recipients: JSON.stringify([MAIL]) } });
  const hebdo = await p.seoReport.create({ data: { siteId: alpha, name: "Hebdo GSC", template: "gsc", schedule: "weekly", autoSend: false, recipients: JSON.stringify([MAIL]) } });
  const rb = await p.seoReport.create({ data: { siteId: beta, name: "Rapport de Beta", recipients: JSON.stringify([MAIL]) } });
  const run = (reportId: string, siteId: string, k: string, extra: Record<string, unknown>) =>
    p.seoReportRun.create({ data: { reportId, siteId, periodStart: "2026-11-01", periodEnd: "2026-11-30", dedupKey: k, ...extra } as never });
  await run(mensuel.id, alpha, "r1", { status: "SENT", sentAt: ilYaJours(2), createdAt: ilYaJours(2), pdfBytes: 12345, pdfPath: "data/secret-chemin.pdf" });
  await run(hebdo.id, alpha, "r2", { status: "FAILED", error: "Compte e-mail déconnecté", createdAt: ilYaJours(1) });
  await run(hebdo.id, alpha, "r3", { status: "READY", createdAt: ilYaJours(40) });
  await run(rb.id, beta, "r4", { status: "SENT", sentAt: ilYaJours(1), createdAt: ilYaJours(1), summary: "RESUME-IA-PRIVE" });
}, 120_000);

afterAll(async () => {
  await base.fermer();
});

describe("lire_rapports_seo", () => {
  it("liste les rapports et les exécutions des 30 derniers jours", async () => {
    const d = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, siteId: alpha }, base.contexte());
    expect(d.periode.jours).toBe(30);
    expect(d.rapports.total).toBe(2);
    expect(d.executions.total).toBe(2);
    expect(d.executionsParStatut).toEqual({ SENT: 1, FAILED: 1 });
    expect(d.executions.elements[0]).toMatchObject({ statut: "FAILED", rapport: "Hebdo GSC", erreur: "Compte e-mail déconnecté" });
    expect(d.rapports.elements.find((r) => r.nom === "Hebdo GSC")?.derniereExecution?.statut).toBe("FAILED");
  });

  it("filtre par statut et étend la période", async () => {
    const f = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, siteId: alpha, statut: "SENT" }, base.contexte());
    expect(f.executions.elements.map((x) => x.tailleOctetsPdf)).toEqual([12345]);
    const long = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, siteId: alpha, jours: 60 }, base.contexte());
    expect(long.executions.total).toBe(3);
  });

  it("borne les listes", async () => {
    const d = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, limite: 1 }, base.contexte());
    expect(d.executions).toMatchObject({ total: 3, affiches: 1, tronque: true });
  });

  it("répond vide, refuse un site inconnu, respecte le site de la conversation", async () => {
    const v = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, siteId: vide }, base.contexte());
    expect(v.rapports.total).toBe(0);
    expect(v.executions.total).toBe(0);
    expect((await echecDe(lireRapportsSeo, { ...entrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<Sortie>(lireRapportsSeo, entrees, base.contexte({ siteId: beta }));
    expect(b.rapports.elements.map((r) => r.nom)).toEqual(["Rapport de Beta"]);
    expect(JSON.stringify(b)).not.toContain("Hebdo");
  });

  it("ne renvoie jamais les destinataires, le chemin du PDF ni le résumé, et reste compact", async () => {
    const compte = await base.prisma.account.create({ data: { provider: "imap", email: "exp@alpha.test" } as never }).catch(() => null);
    if (compte) await base.prisma.seoReport.updateMany({ where: { siteId: alpha }, data: { senderAccountId: compte.id } });
    const m = await base.prisma.seoReport.create({ data: { siteId: vide, name: "N".repeat(400), recipients: JSON.stringify([MAIL]) } });
    await base.prisma.seoReportRun.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ reportId: m.id, siteId: vide, periodStart: "2026-11-01", periodEnd: "2026-11-30", dedupKey: `v${i}`, status: "FAILED", error: "e".repeat(500), createdAt: ilYaJours(i % 20) })),
    });
    const l = await lancerComplet(lireRapportsSeo, { ...entrees, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    for (const texte of [l.texteModele, (await lancerComplet(lireRapportsSeo, { ...entrees, siteId: alpha }, base.contexte())).texteModele]) {
      expect(texte).not.toContain(MAIL);
      expect(texte).not.toContain("secret-chemin");
      expect(texte).not.toContain("RESUME-IA-PRIVE");
    }
    const d = await donneesDe<Sortie>(lireRapportsSeo, { ...entrees, siteId: alpha }, base.contexte());
    if (compte) expect(d.rapports.elements.every((r) => r.envoiParEmailConfigure)).toBe(true);
  });
});
