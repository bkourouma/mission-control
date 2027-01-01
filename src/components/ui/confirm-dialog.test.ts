import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, type ConfirmDialogProps } from "./confirm-dialog";

type ButtonProps = { children: ReactNode; variant?: string; className?: string; disabled?: boolean; onClick: () => unknown };
type RootProps = { onOpenChangeComplete: (open: boolean) => void; open: boolean; disablePointerDismissal?: boolean; onOpenChange: (open: boolean) => void; children: ReactNode };

const seen = vi.hoisted(() => ({ buttons: [] as unknown[], root: undefined as unknown, content: undefined as unknown }));

// Le dialogue passe par un portail, absent du rendu serveur : éléments simples à la place.
vi.mock("@/components/ui/dialog", () => {
  const box = (tag: string) => {
    const Box = ({ children }: { children?: ReactNode }) => h(tag, null, children);
    return Box;
  };
  return {
    Dialog: (props: RootProps) => {
      seen.root = props;
      return h(Fragment, null, props.children);
    },
    DialogContent: (props: { children: ReactNode; role?: string; showCloseButton?: boolean }) => {
      seen.content = props;
      return h("div", { role: props.role }, props.children);
    },
    DialogHeader: box("header"),
    DialogTitle: box("h2"),
    DialogDescription: box("p"),
    DialogFooter: box("footer"),
    DialogTrigger: ({ render }: { render: ReactNode }) => h(Fragment, null, render),
  };
});
vi.mock("@/components/ui/button", () => ({
  Button: (props: ButtonProps) => {
    seen.buttons.push(props);
    return h("button", null, props.children);
  },
}));

beforeEach(() => {
  seen.buttons = [];
});

function mount(props: Partial<ConfirmDialogProps> = {}) {
  const onConfirm = vi.fn<() => unknown>();
  const onOpenChange = vi.fn();
  const html = renderToStaticMarkup(
    h(ConfirmDialog, {
      open: true,
      onOpenChange,
      title: "Supprimer ce site ?",
      description: "Cette action est définitive.",
      confirmLabel: "Supprimer le site",
      onConfirm,
      ...props,
    }),
  );
  const [cancel, confirm] = seen.buttons as ButtonProps[];
  return { html, cancel, confirm, root: seen.root as RootProps, onConfirm: (props.onConfirm ?? onConfirm) as typeof onConfirm, onOpenChange };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("ConfirmDialog", () => {
  it("alertdialog avec titre, description et boutons en français, sans croix ni fermeture au clic extérieur", () => {
    const { html, root } = mount();
    expect(html).toContain('<div role="alertdialog"><header><h2>Supprimer ce site ?</h2><p>Cette action est définitive.</p></header>');
    expect(html).toContain("<footer><button>Annuler</button><button>Supprimer le site</button></footer>");
    expect(html).not.toContain('role="alert"');
    expect(root.open).toBe(true);
    expect(root.disablePointerDismissal).toBe(true);
    expect(seen.content).toMatchObject({ showCloseButton: false });
  });

  it("bouton destructif en aplat plein, bouton normal sinon", () => {
    const danger = mount({ destructive: true }).confirm;
    expect(danger.variant).toBe("destructive");
    expect(danger.className?.split(" ")).toEqual(expect.arrayContaining(["bg-destructive", "text-destructive-foreground"]));
    seen.buttons = [];
    const normal = mount().confirm;
    expect(normal.variant).toBe("default");
    expect(normal.className).not.toContain("destructive");
  });

  it("annuler ferme sans exécuter l'action", () => {
    const { cancel, onConfirm, onOpenChange } = mount();
    cancel.onClick();
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirmer exécute l'action puis ferme", async () => {
    const { confirm, onConfirm, onOpenChange } = mount();
    await confirm.onClick();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("reste ouvert si l'action échoue", async () => {
    const { confirm, onOpenChange } = mount({ onConfirm: () => Promise.reject(new Error("refus")) });
    await confirm.onClick();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("pendant l'action : pas de double envoi ni de fermeture", async () => {
    let finish = () => {};
    const action = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { confirm, root, onOpenChange } = mount({ onConfirm: action });
    confirm.onClick();
    confirm.onClick();
    root.onOpenChange(false); // touche Échap
    expect(action).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("double déclenchement d'une action sans promesse : un seul appel, même après la fin de l'action", async () => {
    const { confirm, onConfirm } = mount();
    confirm.onClick();
    confirm.onClick();
    await settle();
    confirm.onClick();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("après une action asynchrone réussie : verrouillé jusqu'à la fermeture complète, puis de nouveau cliquable", async () => {
    const action = vi.fn(() => Promise.resolve());
    const { confirm, root } = mount({ onConfirm: action });
    await confirm.onClick();
    await confirm.onClick();
    expect(action).toHaveBeenCalledTimes(1);
    root.onOpenChangeComplete(false);
    await confirm.onClick();
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("après un échec : on peut réessayer", async () => {
    const action = vi.fn(() => Promise.reject(new Error("refus")));
    const { confirm } = mount({ onConfirm: action });
    await confirm.onClick();
    await confirm.onClick();
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("confirmDisabled désactive le bouton et bloque l'action", async () => {
    const { confirm, onConfirm } = mount({ confirmDisabled: true });
    expect(confirm.disabled).toBe(true);
    await confirm.onClick();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
