import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDialog } from "./project-dialog";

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
vi.mock("@/lib/kanban-hooks", () => ({ PROJECT_COLORS: ["#6366f1"], useInvalidateProjects: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));

const projectA = { id: "p1", name: "Alpha", description: null, color: "#6366f1", status: "ACTIVE", repos: [] };
const projectB = { ...projectA, id: "p2", name: "Bêta" };

let resolve: () => void = () => {};
let reject: (error: Error) => void = () => {};
const api = vi.fn(() => new Promise<void>((done, fail) => ((resolve = done), (reject = fail))));

function mount(project = projectA) {
  seen.effects = [];
  const onOpenChange = vi.fn();
  renderToStaticMarkup(h(ProjectDialog, { open: true, onOpenChange, project: project as never }));
  const cleanups = seen.effects.map((effect) => effect());
  const unmount = () => cleanups.forEach((cleanup) => typeof cleanup === "function" && cleanup());
  return { onOpenChange, unmount, confirm: seen.confirm as () => Promise<void> };
}

beforeEach(() => {
  seen.api = api;
  api.mockClear();
});

describe("ProjectDialog : suppression et verrou par projet", () => {
  it("fiche restée ouverte : un seul DELETE, et la réussite la ferme", async () => {
    const sheet = mount();
    const done = sheet.confirm();
    await expect(sheet.confirm()).rejects.toThrow("déjà en cours");
    expect(api.mock.calls).toEqual([["/api/projects/p1", { method: "DELETE" }]]);
    resolve();
    await done;
    expect(sheet.onOpenChange.mock.calls).toEqual([[false]]);
    sheet.unmount();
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

  it("fiche d'un autre projet ouverte entre-temps : la réponse tardive ne la ferme pas", async () => {
    const first = mount();
    const done = first.confirm();
    first.unmount();
    const other = mount(projectB);
    resolve();
    await done;
    expect(first.onOpenChange).not.toHaveBeenCalled();
    expect(other.onOpenChange).not.toHaveBeenCalled();
    other.unmount();
  });

  it("échec : la fiche reste ouverte et le verrou est rendu", async () => {
    const sheet = mount();
    const failed = sheet.confirm();
    reject(new Error("Base indisponible"));
    await expect(failed).rejects.toThrow("Base indisponible");
    expect(sheet.onOpenChange).not.toHaveBeenCalled();

    const retry = sheet.confirm();
    expect(api).toHaveBeenCalledTimes(2);
    resolve();
    await retry;
    sheet.unmount();
  });
});
