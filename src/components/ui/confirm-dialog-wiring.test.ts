import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./confirm-dialog";

// Le rendu statique ne lance pas les effets : ils sont recueillis puis exécutés à la main. Sans DOM, un nouveau rendu
// du même montage reste hors de portée ; on vérifie ici ce que chaque montage demande au contrôleur.
const seen = vi.hoisted(() => ({ effects: [] as (() => unknown)[], calls: [] as string[], root: undefined as unknown }));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const collect = (effect: () => unknown) => void seen.effects.push(effect);
  return { ...react, default: react, useEffect: collect, useLayoutEffect: collect };
});
vi.mock("@/components/ui/confirm-controller", () => ({
  IDLE: { pending: false, locked: false, closable: false, error: null },
  createConfirmController: () =>
    Object.fromEntries(["attach", "detach", "opened", "closed", "reset"].map((name) => [name, () => void seen.calls.push(name)])),
}));
vi.mock("@/components/ui/dialog", () => {
  const Box = () => null;
  return {
    Dialog: (props: unknown) => ((seen.root = props), null),
    DialogContent: Box,
    DialogDescription: Box,
    DialogFooter: Box,
    DialogHeader: Box,
    DialogTitle: Box,
    DialogTrigger: Box,
  };
});

function mount(open: boolean) {
  renderToStaticMarkup(h(ConfirmDialog, { open, title: "t", description: "d", confirmLabel: "ok", onConfirm: () => {} }));
  return seen.effects.map((effect) => effect());
}

beforeEach(() => {
  seen.effects = [];
  seen.calls = [];
});

describe("ConfirmDialog : branchement du contrôleur", () => {
  it("ouverte : attach puis opened ; detach au démontage", () => {
    const cleanups = mount(true);
    expect(seen.calls).toEqual(["attach", "opened"]);
    for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
    expect(seen.calls).toEqual(["attach", "opened", "detach"]);
  });

  it("fermée par le parent : closed", () => {
    mount(false);
    expect(seen.calls).toEqual(["attach", "closed"]);
  });

  it("fin de l'animation : reset à la fermeture seulement", () => {
    mount(true);
    const root = seen.root as { onOpenChangeComplete: (open: boolean) => void };
    seen.calls = [];
    root.onOpenChangeComplete(true);
    root.onOpenChangeComplete(false);
    expect(seen.calls).toEqual(["reset"]);
  });
});
