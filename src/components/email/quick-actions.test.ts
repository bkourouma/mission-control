import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEmailPatch } from "@/lib/hooks";
import { ArchiveConfirm, QuickActions } from "./quick-actions";

const mutation = vi.hoisted(() => ({ mutate: vi.fn(), mutateAsync: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
// `useMutation` rend ses options avec les espions : on peut appeler le `onError` réellement écrit dans le hook.
vi.mock("@tanstack/react-query", () => ({
  useMutation: (options: object) => ({ ...options, ...mutation }),
  useQueryClient: () => ({ setQueryData: vi.fn() }),
  useQuery: vi.fn(),
}));

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;

function find(node: ReactNode, type: unknown): Element | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as Element;
  return element.type === type ? element : find(element.props.children, type);
}

/** Appelle un composant ou un hook pendant un vrai rendu et renvoie son résultat. */
function during<T>(call: () => T): T {
  let result!: T;
  renderToStaticMarkup(
    createElement(() => {
      result = call();
      return null;
    }),
  );
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("QuickActions : archivage", () => {
  it("lance la requête sans rien renvoyer à la confirmation (fermeture immédiate)", () => {
    const tree = during(() => QuickActions({ email: { id: "e1", isRead: true, workflow: "NONE" } }));
    const confirm = find(tree, ArchiveConfirm)!.props as unknown as { onConfirm: () => unknown };
    expect(confirm.onConfirm()).toBeUndefined();
    expect(mutation.mutate).toHaveBeenCalledExactlyOnceWith({ id: "e1", patch: { archived: true } }, expect.anything());
    expect(mutation.mutateAsync).not.toHaveBeenCalled();
  });
});

describe("useEmailPatch : message d'échec", () => {
  const fail = (patch: object) => {
    const options = during(useEmailPatch) as unknown as { onError: (err: Error, vars: object, ctx: undefined) => void };
    options.onError(new Error("Serveur indisponible"), { id: "e1", patch }, undefined);
  };

  it("nomme l'archivage, en un seul message", () => {
    fail({ archived: true });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("L'archivage a échoué : Serveur indisponible");
  });

  it("garde le message du serveur pour les autres modifications", () => {
    fail({ isRead: true });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Serveur indisponible");
  });
});
