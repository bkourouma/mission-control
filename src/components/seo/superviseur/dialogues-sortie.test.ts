// @vitest-environment node
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImmediateAction } from "../autopilote/reglages/global/logic";
import { ConfirmDialog as ConfirmationAutopilote } from "../autopilote/reglages/global/confirm-dialog";
import { ApplyDialog, DismissDialog } from "./apply-dialog";
import { DevisDialog } from "./centre/devis-dialog";
import { ListeSitesLances, SITE_MASQUE } from "./centre/liste-sites-lances";
import type { RecommendationDto } from "./types";

// Pas de DOM de test : la fenêtre est rendue en ligne et l'on garde le « onOpenChange » réellement câblé (Échap, croix, clic dehors).
const fermetures = vi.hoisted(() => [] as ((open: boolean) => void)[]);
vi.mock("@/components/ui/dialog", () => {
  const Boite = ({ children }: { children?: ReactNode }) => children;
  return {
    Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (o: boolean) => void; children: ReactNode }) => {
      if (open) fermetures.push(onOpenChange);
      return open ? children : null;
    },
    DialogContent: Boite,
    DialogDescription: Boite,
    DialogFooter: Boite,
    DialogHeader: Boite,
    DialogTitle: Boite,
  };
});

beforeEach(() => {
  fermetures.length = 0;
});

const rec = { id: "r1", siteId: "s1", title: "Corriger le titre", kind: "ON_PAGE", status: "PROPOSED", site: { id: "s1", name: "Alpha" } } as unknown as RecommendationDto;
const action = { id: "serp", libelle: "Relevé" } as never;

const boites: [string, (onCancel: () => void) => ReactNode][] = [
  ["Appliquer", (onCancel) => createElement(ApplyDialog, { rec, busy: true, error: null, onConfirm: () => {}, onCancel })],
  ["Rejeter", (onCancel) => createElement(DismissDialog, { rec, busy: true, error: null, reason: "", onReasonChange: () => {}, onConfirm: () => {}, onCancel })],
  ["Réglages globaux de l'autopilote", (onCancel) => createElement(ConfirmationAutopilote, { action: "cut" as ImmediateAction, busy: true, error: null, onConfirm: () => {}, onCancel })],
  ["Devis", (onCancel) => createElement(DevisDialog, { open: true, action, siteIds: ["s1"], masques: [], nomSite: () => "Alpha", busy: true, onCancel, onConfirm: () => {} })],
];

describe("fenêtres pendant un envoi sans réponse", () => {
  it.each(boites)("%s : Échap ferme, le bouton de sortie est actif et l'envoi est désactivé", (_nom, element) => {
    const onCancel = vi.fn();
    const html = renderToStaticMarkup(element(onCancel));
    fermetures[0]?.(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
    const boutons = html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    const sortie = boutons.find((b) => />(Fermer|Annuler)</.test(b));
    expect(sortie).toBeDefined();
    expect(sortie).not.toMatch(/ disabled(=|>| )/);
    expect(boutons.at(-1)).toMatch(/ disabled(=|>| )/);
  });
});

describe("liste des sites d'un lancement par lot", () => {
  const noms: Record<string, string> = { s1: "Alpha", s2: "Bêta" };
  it("chaque site est nommé, ceux que le filtre cache sont signalés", () => {
    const html = renderToStaticMarkup(createElement(ListeSitesLances, { siteIds: ["s1", "s2"], masques: ["s2"], nomSite: (id) => noms[id]! }));
    expect(html).toContain("Alpha");
    expect(html.indexOf(SITE_MASQUE)).toBeGreaterThan(html.indexOf("Bêta"));
    expect(html.match(new RegExp(SITE_MASQUE, "g"))).toHaveLength(1);
  });
  it("le devis signale aussi les sites masqués", () => {
    const html = renderToStaticMarkup(createElement(DevisDialog, { open: true, action, siteIds: ["s1", "s2"], masques: ["s2"], nomSite: (id: string) => noms[id]!, busy: false, onCancel: () => {}, onConfirm: () => {} }));
    expect(html).toContain("Alpha");
    expect(html.indexOf(SITE_MASQUE)).toBeGreaterThan(html.indexOf("Bêta"));
  });
});
