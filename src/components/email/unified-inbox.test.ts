import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchiveConfirm } from "./quick-actions";
import { DRAFT_OPEN } from "./inbox-filters";
import { ReadingPane } from "./reading-pane";
import { UnifiedInbox } from "./unified-inbox";
import { ErrorState } from "@/components/ui/error-state";

// Sans DOM : on appelle le composant pendant un vrai rendu serveur. Les effets sont collectés (le serveur ne les joue
// pas) et les gestes sont faits pendant le rendu, où React accepte les changements d'état et rejoue le composant.
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => unknown) => void effects.push(effect),
}));
const query = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({ useInfiniteQuery: query }));
const patch = vi.hoisted(() => ({ mutate: vi.fn(), mutateAsync: vi.fn() }));
vi.mock("@/lib/hooks", () => ({
  useEmailPatch: () => patch,
  useStats: () => ({ data: undefined }),
  useSyncAccounts: () => ({ isPending: false, mutate: vi.fn() }),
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

const list = (ids: string[]) => ({
  data: { pages: [{ items: ids.map((id) => ({ id, isRead: false })), nextCursor: null }] },
  error: null,
  isLoading: false,
});

/** Rend la boîte ; `act` agit sur chaque passe de rendu (pour enchaîner des gestes). Renvoie le dernier arbre. */
function renderInbox(act: (tree: ReactNode, pass: number) => void = () => {}, open?: string): ReactNode {
  let tree: ReactNode = null;
  let pass = 0;
  renderToStaticMarkup(
    createElement(() => {
      effects.length = 0;
      tree = UnifiedInbox({ initial: { open } });
      act(tree, pass++);
      return null;
    }),
  );
  return tree;
}

/** Joue les effets de la dernière passe et frappe une touche sur l'écouteur global réellement branché. */
function press(key: string) {
  const listeners: ((e: unknown) => void)[] = [];
  vi.stubGlobal("window", { addEventListener: (type: string, fn: (e: unknown) => void) => type === "keydown" && listeners.push(fn), removeEventListener: () => {} });
  for (const effect of effects) effect();
  expect(listeners).toHaveLength(1);
  listeners[0]({ key, target: { closest: () => null }, preventDefault: () => {} });
}

let draftOpen = false;

beforeEach(() => {
  draftOpen = false;
  query.mockReset().mockReturnValue(list(["a", "b", "c"]));
  patch.mutate.mockReset();
  patch.mutateAsync.mockReset();
  vi.stubGlobal("document", { querySelector: (selector: string) => (draftOpen && selector === DRAFT_OPEN ? {} : null) });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("UnifiedInbox : erreur du premier chargement", () => {
  const failed = { data: undefined, error: new Error("Serveur indisponible"), isLoading: false };
  const retrying = { data: undefined, error: null, isLoading: true };

  it("reste affichée pendant une nouvelle tentative, sans revenir au squelette", () => {
    query.mockReturnValueOnce(failed).mockReturnValue(retrying);
    const tree = renderInbox();
    expect(query.mock.calls.length).toBeGreaterThan(1);
    expect(find(tree, ErrorState)?.props.description).toBe("Serveur indisponible");
  });

  it("n'apparaît pas pendant un premier chargement sans échec", () => {
    query.mockReturnValue(retrying);
    expect(find(renderInbox(), ErrorState)).toBeNull();
  });

  it("disparaît quand la liste arrive", () => {
    query.mockReturnValueOnce(failed).mockReturnValue(list(["a"]));
    expect(find(renderInbox(), ErrorState)).toBeNull();
  });
});

describe("UnifiedInbox : archivage", () => {
  it("« e » puis la confirmation : mutate appelé, rien à attendre, message suivant ouvert", () => {
    let result: unknown = "non appelé";
    const tree = renderInbox((current, pass) => {
      const confirm = find(current, ArchiveConfirm)!.props as { open: boolean; onConfirm: () => unknown; onOpenChange: (o: boolean) => void };
      if (pass === 0) press("e");
      else if (pass === 1) {
        expect(confirm.open).toBe(true);
        result = confirm.onConfirm();
        confirm.onOpenChange(false); // ce que fait ConfirmDialog dès que onConfirm n'a rien renvoyé à attendre
      }
    }, "b");

    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({ id: "b", patch: { archived: true } });
    expect(patch.mutateAsync).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
    expect(find(tree, ArchiveConfirm)?.props.open).toBe(false);
    expect(find(tree, ReadingPane)?.props.id).toBe("c");
  });
});

describe("UnifiedInbox : raccourcis clavier", () => {
  it("« u » change l'état lu du message ouvert", () => {
    renderInbox((_tree, pass) => pass === 0 && press("u"), "a");
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({ id: "a", patch: { isRead: true } });
  });

  it("sont muets tant qu'un brouillon de réponse existe", () => {
    draftOpen = true;
    const tree = renderInbox((_tree, pass) => {
      if (pass > 0) return;
      for (const key of ["u", "e", "j", "Escape"]) press(key);
    }, "a");
    expect(patch.mutate).not.toHaveBeenCalled();
    expect(find(tree, ArchiveConfirm)?.props.open).toBe(false);
    expect(find(tree, ReadingPane)?.props.id).toBe("a");
  });
});
