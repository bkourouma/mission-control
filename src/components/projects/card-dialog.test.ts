import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CardDialog } from "./card-dialog";

// Rendu statique : les effets sont recueillis puis exécutés à la main (montage), leur nettoyage joue le démontage.
const seen = vi.hoisted(() => ({ effects: [] as (() => unknown)[], confirm: undefined as unknown, api: undefined as unknown }));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, default: react, useEffect: (effect: () => unknown) => void seen.effects.push(effect) };
});
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children?: ReactNode }) => h(Fragment, null, children);
  return { Dialog: Box, DialogContent: Box, DialogDescription: Box, DialogFooter: Box, DialogHeader: Box, DialogTitle: Box };
});
vi.mock("@/components/ui/confirm-dialog", () => ({
  ConfirmDialog: (props: { onConfirm: () => Promise<void> }) => ((seen.confirm = props.onConfirm), null),
}));
vi.mock("@/lib/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/api-client")>()),
  api: (...args: unknown[]) => (seen.api as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("@/lib/kanban-hooks", () => ({ useInvalidateProjects: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));

const card = { id: "c1", title: "Tâche", description: null, status: "TODO", priority: "NORMAL", dueDate: null, blocker: null, email: null };
let resolve: () => void = () => {};
const api = vi.fn(() => new Promise<void>((done) => (resolve = done)));

function mount() {
  seen.effects = [];
  const onOpenChange = vi.fn();
  renderToStaticMarkup(h(CardDialog, { open: true, onOpenChange, projectId: "p1", card: card as never }));
  const cleanups = seen.effects.map((effect) => effect());
  const unmount = () => cleanups.forEach((cleanup) => typeof cleanup === "function" && cleanup());
  return { onOpenChange, unmount, confirm: seen.confirm as () => Promise<void> };
}

beforeEach(() => {
  seen.api = api;
  api.mockClear();
});

describe("CardDialog : suppression et réponse tardive", () => {
  it("fiche restée ouverte : la réussite la ferme", async () => {
    const sheet = mount();
    const done = sheet.confirm();
    resolve();
    await done;
    expect(sheet.onOpenChange.mock.calls).toEqual([[false]]);
    sheet.unmount();
  });

  it("fiche fermée entre-temps : la réussite ne ferme rien", async () => {
    const sheet = mount();
    const done = sheet.confirm();
    sheet.unmount();
    resolve();
    await done;
    expect(sheet.onOpenChange).not.toHaveBeenCalled();
  });

  it("fiche rouverte pendant la requête : pas de second DELETE, puis la fiche affichée se ferme", async () => {
    const first = mount();
    const done = first.confirm();
    first.unmount();
    const second = mount();
    await expect(second.confirm()).rejects.toThrow("déjà en cours");
    expect(api).toHaveBeenCalledTimes(1);
    resolve();
    await done;
    expect(first.onOpenChange).not.toHaveBeenCalled();
    expect(second.onOpenChange.mock.calls).toEqual([[false]]);
    second.unmount();
  });
});
