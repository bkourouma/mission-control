import { createElement as h, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "./theme-toggle";

const state = vi.hoisted(() => ({
  theme: "light",
  hydrated: true,
  setTheme: vi.fn(),
  group: undefined as { value?: string; onValueChange: (value: string) => void } | undefined,
}));

vi.mock("next-themes", () => ({ useTheme: () => ({ theme: state.theme, setTheme: state.setTheme }) }));

// Sans DOM, on choisit la branche de useSyncExternalStore : navigateur (hydraté) ou rendu serveur.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_: unknown, client: () => unknown, server: () => unknown) => (state.hydrated ? client() : server()),
}));

// Le menu passe par un portail, absent du rendu serveur : éléments simples à la place.
vi.mock("@/components/ui/dropdown-menu", () => {
  const Box = ({ children }: { children?: ReactNode }) => h(Fragment, null, children);
  return {
    DropdownMenu: Box,
    DropdownMenuContent: Box,
    DropdownMenuTrigger: ({ render, children }: { render: ReactElement<Record<string, unknown>>; children: ReactNode }) =>
      h("button", { "aria-label": render.props["aria-label"] as string }, children),
    DropdownMenuRadioGroup: (props: { value?: string; onValueChange: (value: string) => void; children: ReactNode; "aria-label": string }) => {
      state.group = props;
      return h("div", { role: "group", "aria-label": props["aria-label"] }, props.children);
    },
    DropdownMenuRadioItem: ({ value, children }: { value: string; children: ReactNode }) => h("div", { role: "menuitemradio", "data-value": value }, children),
  };
});

const render = (variant?: "segmented") => renderToStaticMarkup(h(ThemeToggle, { variant }));
const LABELS = ["Clair", "Sombre", "Système"];
const VALUES = ["light", "dark", "system"];

beforeEach(() => {
  state.theme = "light";
  state.hydrated = true;
  state.group = undefined;
  state.setTheme.mockClear();
});

describe("ThemeToggle compact", () => {
  it("nomme le bouton et le groupe, et propose les trois choix en français", () => {
    const html = render();
    expect(html).toContain('<button aria-label="Changer le thème">');
    expect(html).toContain('role="group" aria-label="Thème"');
    const items = [...html.matchAll(/data-value="(\w+)">.*?<\/svg>([^<]+)<\/div>/g)].map(([, value, label]) => [value, label]);
    expect(items).toEqual(VALUES.map((value, i) => [value, LABELS[i]]));
  });

  it("reflète le choix enregistré et transmet le nouveau", () => {
    state.theme = "system";
    render();
    expect(state.group?.value).toBe("system");
    state.group?.onValueChange("dark");
    expect(state.setTheme).toHaveBeenCalledWith("dark");
  });

  it("n'annonce aucun choix avant l'hydratation", () => {
    state.hydrated = false;
    render();
    expect(state.group?.value).toBeUndefined();
  });
});

describe("ThemeToggle segmenté", () => {
  const radios = (html: string) => [...html.matchAll(/<input[^>]*>/g)].map(([tag]) => tag);
  const checked = (html: string) => radios(html).filter((tag) => tag.includes("checked")).map((tag) => /value="(\w+)"/.exec(tag)?.[1]);

  it("trois boutons radio d'un même groupe, légendés et libellés", () => {
    const html = render("segmented");
    expect(html).toContain(">Thème</legend>");
    expect(radios(html).map((tag) => /value="(\w+)"/.exec(tag)?.[1])).toEqual(VALUES);
    expect(radios(html).every((tag) => tag.includes('type="radio"'))).toBe(true);
    expect(new Set(radios(html).map((tag) => /name="([^"]+)"/.exec(tag)?.[1])).size).toBe(1);
    for (const label of LABELS) expect(html).toContain(`>${label}</span></label>`);
  });

  it.each(VALUES)("coche uniquement le choix enregistré (%s)", (theme) => {
    state.theme = theme;
    expect(checked(render("segmented"))).toEqual([theme]);
  });

  it("ne coche rien avant l'hydratation", () => {
    state.hydrated = false;
    expect(checked(render("segmented"))).toEqual([]);
  });

  it("chaque bouton radio enregistre sa valeur", () => {
    const handlers: (() => void)[] = [];
    const collect = (node: ReactNode) => {
      if (Array.isArray(node)) node.forEach(collect);
      else if (isValidElement<{ onChange?: () => void; children?: ReactNode }>(node)) {
        if (node.type === "input" && node.props.onChange) handlers.push(node.props.onChange);
        collect(node.props.children);
      }
    };
    // ThemeToggle rend <SegmentedToggle> : on appelle ce composant dans un rendu pour lire ses éléments.
    function Probe() {
      const element = ThemeToggle({ variant: "segmented" }) as ReactElement<object>;
      collect((element.type as (props: object) => ReactNode)(element.props));
      return null;
    }
    renderToStaticMarkup(h(Probe));
    expect(handlers).toHaveLength(3);
    handlers.forEach((onChange) => onChange());
    expect(state.setTheme.mock.calls).toEqual(VALUES.map((value) => [value]));
  });
});
