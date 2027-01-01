// @vitest-environment node
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reponses = vi.hoisted(() => [] as { ok: (v: unknown) => void; ko: (e: Error) => void }[]);
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", async (original) => ({ ...(await original<object>()), api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock("@/lib/run-hooks", () => ({ useInvalidateRuns: () => () => {} }));
vi.mock("@/lib/seo-hooks", () => ({
  useInvalidateSeo: () => () => {},
  useSiteRepo: () => ({ isPending: false, data: { linked: { id: "d1", fullName: "acme/site", projectId: "p1" }, options: [] } }),
}));
vi.mock("@/components/ui/dialog", () => {
  const Boite = ({ children }: { children?: ReactNode }) => children;
  return { DialogDescription: Boite, DialogFooter: Boite, DialogHeader: Boite, DialogTitle: Boite };
});
import { DelegateForm } from "./seo-delegate";

/** Ouvre une nouvelle fenêtre (aucun état de la précédente) et rend son HTML et son envoi réel. */
function ouvrir(title: string) {
  let envoyer = () => {};
  const Fenetre = () => {
    const arbre = DelegateForm({ siteId: "s1", initial: { title, body: "Consigne" }, onClose: () => {} });
    const enfants = (arbre.props as { children: ReactElement<{ onSubmit?: (e: unknown) => void }>[] }).children;
    const form = enfants.find((n) => n.type === "form")!;
    envoyer = () => form.props.onSubmit!({ preventDefault: () => {} });
    return arbre;
  };
  const html = renderToStaticMarkup(createElement(Fenetre));
  return { html, envoyer, bouton: (html.match(/<button[^>]*>.*?<\/button>/g) ?? []).at(-1) ?? "" };
}
const laisserFinir = () => new Promise((resolve) => setTimeout(resolve, 0));
const DEJA = "Demande déjà envoyée, en attente de la réponse…";

beforeEach(() => {
  reponses.length = 0;
  api.mockReset().mockImplementation(() => new Promise((ok, ko) => reponses.push({ ok, ko })));
});

describe("DelegateForm : fenêtre fermée puis rouverte pendant l'envoi", () => {
  it.each([
    ["succès", () => reponses[0].ok({ id: "run1" })],
    ["échec", () => reponses[0].ko(new Error("refus"))],
  ])("%s : le bouton est montré en attente, rien ne repart, puis il se libère", async (nom, repondre) => {
    const premiere = ouvrir(nom);
    expect(premiere.bouton).not.toMatch(/aria-busy| disabled=/);
    premiere.envoyer();
    expect(api).toHaveBeenCalledTimes(1);

    const rouverte = ouvrir(nom);
    expect(rouverte.bouton).toContain('aria-busy="true"');
    expect(rouverte.html).toContain(DEJA);
    rouverte.envoyer();
    expect(api).toHaveBeenCalledTimes(1);
    // Une autre demande reste possible.
    expect(ouvrir(`${nom}, autre titre`).bouton).not.toMatch(/aria-busy| disabled=/);

    repondre();
    await laisserFinir();
    const libre = ouvrir(nom);
    expect(libre.bouton).not.toMatch(/aria-busy| disabled=/);
    expect(libre.html).not.toContain(DEJA);
  });
});
