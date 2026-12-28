import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
// Le menu est rendu dans un portail, donc absent du rendu serveur : on le remplace par des balises simples pour voir son contenu.
vi.mock("@/components/ui/dropdown-menu", async () => {
  const { createElement: el } = await import("react");
  type P = { children?: import("react").ReactNode };
  return {
    DropdownMenu: ({ children }: P) => el("div", null, children),
    DropdownMenuTrigger: ({ render, children }: P & { render: import("react").ReactElement }) => el("div", null, render, children),
    DropdownMenuContent: ({ children }: P) => el("div", { "data-menu": true }, children),
    DropdownMenuItem: ({ children }: P) => el("div", { role: "menuitem" }, children),
  };
});
import type { ReportsCrudApi } from "./api-types";
import { ReportRow, ReportsList } from "./reports-list";
import { SendSettings } from "./send-settings";
import type { SeoReportDto } from "@/lib/seo/reports/types";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const report: SeoReportDto = {
  id: "r1",
  siteId: "s1",
  name: "Mensuel",
  template: "monthly",
  blocks: [],
  schedule: "monthly",
  recipients: ["a@exemple.fr", "b@exemple.fr"],
  senderAccountId: null,
  autoSend: true,
  periodPreset: "last_month",
  nextDueAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const never = () => new Promise<never>(() => {});
const api: ReportsCrudApi = {
  listReports: never,
  getReport: never,
  createReport: never,
  updateReport: never,
  deleteReport: never,
  listSenderAccounts: never,
};

describe("ReportsList", () => {
  const h = html(createElement(ReportsList, { context: { siteId: "s1" }, api }));
  it("affiche le squelette de chargement accessible", () => {
    expect(h).toContain('role="status"');
    expect(h).toContain("Chargement des rapports");
  });
  it("propose les 6 modèles prêts et le rapport personnalisé", () => {
    for (const name of ["Rapport SEO mensuel", "Search Console", "Google Analytics 4", "Audit complet", "Concurrence", "Contenu et originalité", "Rapport personnalisé"]) {
      expect(h).toContain(name);
    }
    expect(h.match(/aria-pressed/g)).toHaveLength(7);
    expect(h).toContain('aria-pressed="true"');
    expect(h).toContain("Nouveau rapport");
    expect(h).toContain("Créer le rapport");
    expect(h).toContain(">Nom</label>");
    expect(h).toContain('value="Rapport SEO mensuel"');
  });
});

describe("ReportRow", () => {
  const h = html(createElement(ReportRow, { report: { ...report, id: "r/1" }, siteId: "s 1", api, onDeleted: () => {} }));
  it("propose un lien « Ouvrir » vers le rapport, comme le titre", () => {
    const href = 'href="/seo/s%201/rapports/r%2F1"';
    expect(h).toContain(href);
    expect(h.split(href).length - 1).toBe(2);
    expect(h).toMatch(/<a [^>]*href="\/seo\/s%201\/rapports\/r%2F1"[^>]*>Ouvrir<span/);
  });
  it("range la suppression dans le menu « Plus d'actions »", () => {
    expect(h).toContain('aria-label="Plus d&#x27;actions pour le rapport « Mensuel »"');
    expect(h).toMatch(/role="menuitem"[^>]*>(?:<svg.*?<\/svg>)?Supprimer</);
  });
});

describe("SendSettings", () => {
  const h = html(createElement(SendSettings, { report, api }));
  it("libellés français et champs étiquetés", () => {
    for (const t of ["Rythme", "Période du rapport", "Destinataires", "Compte expéditeur", "Envoi automatique", "Aucun compte choisi", "Enregistrer les réglages", "Mois écoulé"]) {
      expect(h).toContain(t);
    }
    expect(h).toContain("Une adresse par ligne ou séparées par des virgules");
    expect(h).toContain("Activé : le rapport part dès qu&#x27;il est produit.");
    expect(h).toContain("Prochaine production : ");
    expect(h).toContain('role="switch"');
  });
  it("pastilles retirables, avertissement de compte, bouton désactivé sans changement", () => {
    expect(h).toContain('aria-label="Retirer a@exemple.fr"');
    expect(h).toContain('role="note"');
    expect(h).toContain("Aucun compte expéditeur");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Enregistrer les réglages/);
  });
});
