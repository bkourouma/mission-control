import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DELETE_KEY_CONFIRM, KeyDangerActions, parseUrlLines, REGENERATE_KEY_CONFIRM, submissionLabel } from "./indexnow-panel";

describe("parseUrlLines", () => {
  it("une adresse par ligne, lignes vides et espaces ignorés", () => {
    expect(parseUrlLines(" https://a.com/x \r\n\n  \nhttps://a.com/y")).toEqual(["https://a.com/x", "https://a.com/y"]);
    expect(parseUrlLines("")).toEqual([]);
  });
});

describe("submissionLabel", () => {
  it("écrit le code de réponse en cas de refus", () => {
    expect(submissionLabel({ ok: true, httpStatus: 200 })).toBe("Accepté");
    expect(submissionLabel({ ok: false, httpStatus: 403 })).toBe("Refusé (code 403)");
    expect(submissionLabel({ ok: false, httpStatus: null })).toBe("Sans réponse");
  });
});

describe("confirmations de la clé", () => {
  afterEach(() => vi.unstubAllGlobals());

  type DialogProps = { title: string; description: string; confirmLabel: string; destructive?: boolean; onConfirm: () => unknown; trigger: ReactElement<{ onClick?: () => void }> };

  function setup() {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const run = vi.fn((_kind: "key" | "delete", fn: () => Promise<unknown>) => fn());
    // Composant sans hook : on lit directement l'arbre qu'il rend (pas de DOM de test dans le dépôt).
    const tree = KeyDangerActions({ base: "/api/x", disabled: false, regenerating: false, run: run as never, onState: () => {} }) as ReactElement<{ children: ReactNode[] }>;
    const dialogs = tree.props.children.filter((c): c is ReactElement<DialogProps> => isValidElement(c) && c.type === ConfirmDialog);
    return { fetchMock, run, dialogs };
  }

  it("les boutons ouvrent seulement la confirmation : aucun appel tant qu'on n'a pas confirmé", () => {
    const { fetchMock, run, dialogs } = setup();
    expect(dialogs).toHaveLength(2);
    for (const dialog of dialogs) {
      // Le bouton est le déclencheur du dialogue, sans action propre.
      expect(dialog.props.trigger.props.onClick).toBeUndefined();
      expect(dialog.props.destructive).toBe(true);
    }
    expect(run).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("seule la confirmation appelle l'API (POST pour régénérer, DELETE pour supprimer)", () => {
    const { fetchMock, dialogs } = setup();
    const [regenerate, remove] = dialogs;
    expect(regenerate.props).toMatchObject(REGENERATE_KEY_CONFIRM);
    expect(remove.props).toMatchObject(DELETE_KEY_CONFIRM);
    regenerate.props.onConfirm();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/x/cle", expect.objectContaining({ method: "POST" }));
    remove.props.onConfirm();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/x/cle", expect.objectContaining({ method: "DELETE" }));
  });

  it("prévient que l'ancien fichier de clé ne sera plus valable", () => {
    expect(REGENERATE_KEY_CONFIRM.title).toBe("Régénérer la clé ?");
    expect(REGENERATE_KEY_CONFIRM.description).toBe("L'ancien fichier de clé publié sur votre site ne sera plus valable : il faudra publier le nouveau.");
    expect(REGENERATE_KEY_CONFIRM.confirmLabel).toBe("Oui, régénérer");
    expect(DELETE_KEY_CONFIRM.confirmLabel).toBe("Oui, supprimer");
  });
});
