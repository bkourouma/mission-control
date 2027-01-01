import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import { KeywordDialog } from "./keyword-dialog";

// Rendu statique : les effets sont recueillis puis exécutés à la main (montage), leur nettoyage joue le démontage.
const seen = vi.hoisted(() => ({ effects: [] as (() => unknown)[], confirm: undefined as unknown, remove: undefined as unknown }));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, default: react, useEffect: (effect: () => unknown) => void seen.effects.push(effect) };
});
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children?: ReactNode }) => h(Fragment, null, children);
  return { Dialog: Box, DialogContent: Box, DialogDescription: Box, DialogHeader: Box, DialogTitle: Box };
});
vi.mock("@/components/ui/confirm-dialog", () => ({
  ConfirmDialog: (props: { onConfirm: () => Promise<void> }) => ((seen.confirm = props.onConfirm), null),
}));
vi.mock("../top10/top10-panel", () => ({ Top10Panel: () => null }));
vi.mock("./keywords-api", async (original) => ({
  ...(await original<typeof import("./keywords-api")>()),
  getKeywordPlace: () => new Promise(() => {}),
  deleteKeyword: (...args: unknown[]) => (seen.remove as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));

const rowA = {
  keywordId: "k1",
  query: "cabinet comptable",
  place: null,
  tags: [],
  targetPage: null,
  url: null,
  position: 3,
  checked: true,
  places: null,
  kind: null,
  volume: null,
  difficulty: null,
  intent: null,
  cpc: null,
  features: [],
  ownFeatures: [],
  devices: [],
  competitors: [],
} as unknown as OverviewRow;
const rowB = { ...rowA, keywordId: "k2", query: "audit" } as OverviewRow;

let resolve: () => void = () => {};
let reject: (error: Error) => void = () => {};
const remove = vi.fn(() => new Promise<void>((done, fail) => ((resolve = done), (reject = fail))));

function mount(row = rowA) {
  seen.effects = [];
  const onClose = vi.fn();
  renderToStaticMarkup(h(KeywordDialog, { row, siteId: "s1", competitors: [], readOnly: false, onClose }));
  const cleanups = seen.effects.map((effect) => effect());
  const unmount = () => cleanups.forEach((cleanup) => typeof cleanup === "function" && cleanup());
  return { onClose, unmount, confirm: seen.confirm as () => Promise<void> };
}

beforeEach(() => {
  seen.remove = remove;
  remove.mockClear();
});

describe("KeywordDialog : retrait et verrou par mot-clé", () => {
  it("fiche restée ouverte : un seul retrait, et la réussite la ferme", async () => {
    const sheet = mount();
    const done = sheet.confirm();
    await expect(sheet.confirm()).rejects.toThrow("déjà en cours");
    expect(remove.mock.calls).toEqual([["s1", "k1"]]);
    resolve();
    await done;
    expect(sheet.onClose).toHaveBeenCalledTimes(1);
    sheet.unmount();
  });

  it("fiche rouverte pendant la requête : pas de second retrait, puis la fiche affichée se ferme", async () => {
    const first = mount();
    const done = first.confirm();
    first.unmount();
    const second = mount();
    await expect(second.confirm()).rejects.toThrow("déjà en cours");
    expect(remove).toHaveBeenCalledTimes(1);
    resolve();
    await done;
    expect(first.onClose).not.toHaveBeenCalled();
    expect(second.onClose).toHaveBeenCalledTimes(1);
    second.unmount();
  });

  it("fiche d'un autre mot-clé ouverte entre-temps : la réponse tardive ne la ferme pas", async () => {
    const first = mount();
    const done = first.confirm();
    first.unmount();
    const other = mount(rowB);
    resolve();
    await done;
    expect(first.onClose).not.toHaveBeenCalled();
    expect(other.onClose).not.toHaveBeenCalled();
    other.unmount();
  });

  it("échec : la fiche reste ouverte et le verrou est rendu", async () => {
    const sheet = mount();
    const failed = sheet.confirm();
    reject(new Error("Base indisponible"));
    await expect(failed).rejects.toThrow("Base indisponible");
    expect(sheet.onClose).not.toHaveBeenCalled();

    const retry = sheet.confirm();
    expect(remove).toHaveBeenCalledTimes(2);
    resolve();
    await retry;
    sheet.unmount();
  });
});
