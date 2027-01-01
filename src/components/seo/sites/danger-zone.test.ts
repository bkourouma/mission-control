import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { SiteArchiveSection, SiteDeleteSection } from "./danger-zone";

// Rendu statique : on appelle le composant pendant un vrai rendu et on lit le `onSubmit` de son <form>.
// Les effets sont exécutés à la main (montage), leur nettoyage joue le démontage.
const seen = vi.hoisted(() => ({
  effects: [] as (() => unknown)[],
  sets: [] as unknown[],
  typed: undefined as string | undefined,
  api: undefined as unknown,
  push: undefined as unknown,
  toastError: undefined as unknown,
}));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    default: react,
    useEffect: (effect: () => unknown) => void seen.effects.push(effect),
    // Le rendu statique ne rejoue pas : on relève les valeurs demandées à l'état (dont le message d'échec).
    useState: (initial: unknown) => {
      const [value, set] = react.useState(initial);
      return [value, (next: unknown) => (seen.sets.push(next), set(next))];
    },
  };
});
// La saisie du domaine est simulée ; la comparaison reste la vraie.
vi.mock("./site-form-logic", async (original) => {
  const logic = await original<typeof import("./site-form-logic")>();
  return { ...logic, isDeleteConfirmed: (typed: string, domain: string) => logic.isDeleteConfirmed(seen.typed ?? typed, domain) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: seen.push, refresh: () => {} }) }));
vi.mock("@/lib/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/api-client")>()),
  api: (...args: unknown[]) => (seen.api as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: (m: string) => (seen.toastError as (m: string) => void)(m) } }));

const siteA = { id: "s1", name: "Alpha", domain: "alpha.test", archived: false };
const siteB = { id: "s2", name: "Bêta", domain: "beta.test", archived: false };

let resolve: () => void = () => {};
let reject: (error: Error) => void = () => {};
const api = vi.fn(() => new Promise<void>((done, fail) => ((resolve = done), (reject = fail))));
const push = vi.fn();
const toastError = vi.fn();
const settle = () => new Promise((done) => setTimeout(done));

type AnyProps = { children?: ReactNode; onSubmit?: (e: unknown) => void; onClick?: () => void; loading?: boolean };

function findForm(node: ReactNode): ReactElement<AnyProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findForm(child);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as ReactElement<AnyProps>;
  return element.type === "form" ? element : findForm(element.props.children);
}

/** `typed` : ce que l'utilisateur a saisi dans le champ de confirmation (absent = rien). */
function mount(site = siteA, typed: string | undefined = site.domain) {
  seen.effects = [];
  seen.typed = typed;
  let tree: ReactNode = null;
  renderToStaticMarkup(
    h(() => {
      tree = SiteDeleteSection({ site });
      return null;
    }),
  );
  const cleanups = seen.effects.map((effect) => effect());
  const unmount = () => cleanups.forEach((cleanup) => typeof cleanup === "function" && cleanup());
  const submit = () => findForm(tree)!.props.onSubmit!({ preventDefault: () => {} });
  return { submit, unmount };
}

const failures = () => seen.sets.filter((value) => typeof value === "string" && value.startsWith("La suppression"));

beforeEach(() => {
  seen.api = api;
  seen.push = push;
  seen.toastError = toastError;
  seen.sets = [];
  api.mockClear();
  push.mockClear();
  toastError.mockClear();
});

function findButton(node: ReactNode): ReactElement<AnyProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as ReactElement<AnyProps>;
  return "loading" in element.props ? element : findButton(element.props.children);
}

describe("SiteArchiveSection : désarchivage", () => {
  it("échec : le message nomme l'action", async () => {
    let tree: ReactNode = null;
    renderToStaticMarkup(
      h(() => {
        tree = SiteArchiveSection({ site: { ...siteA, archived: true } });
        return null;
      }),
    );
    findButton(tree)!.props.onClick!();
    expect(api.mock.calls).toEqual([["/api/seo/sites/s1/archive", { method: "POST", body: { archived: false } }]]);
    reject(new ApiError(503, "Base indisponible"));
    await settle();
    expect(seen.sets).toContain("Le désarchivage du site a échoué. Base indisponible.");
  });
});

describe("SiteDeleteSection : confirmation par le domaine", () => {
  it.each([undefined, "alpha", "beta.test"])("saisie %s : aucun appel ne part", async (typed) => {
    const page = mount(siteA, typed ?? "");
    page.submit();
    await settle();
    expect(api).not.toHaveBeenCalled();
    page.unmount();
  });
});

describe("SiteDeleteSection : verrou par site", () => {
  it("domaine saisi : un seul DELETE, puis retour à la liste", async () => {
    const page = mount();
    page.submit();
    page.submit();
    expect(api.mock.calls).toEqual([["/api/seo/sites/s1", { method: "DELETE" }]]);
    resolve();
    await settle();
    expect(push.mock.calls).toEqual([["/seo"]]);
    // Le second déclenchement est refusé en silence : aucun faux message d'échec.
    expect(failures()).toEqual([]);
    expect(toastError).not.toHaveBeenCalled();
    page.unmount();
  });

  it("page rouverte pendant la requête : pas de second DELETE ni de message, puis la page affichée est quittée", async () => {
    const first = mount();
    first.submit();
    first.unmount();
    const second = mount();
    second.submit();
    await settle();
    expect(api).toHaveBeenCalledTimes(1);
    expect(failures()).toEqual([]);
    resolve();
    await settle();
    expect(push.mock.calls).toEqual([["/seo"]]);
    second.unmount();
  });

  it("page d'un autre site affichée entre-temps : la réponse tardive ne redirige pas", async () => {
    const first = mount();
    first.submit();
    first.unmount();
    const other = mount(siteB);
    resolve();
    await settle();
    expect(push).not.toHaveBeenCalled();
    other.unmount();
  });

  it("échec : le message nomme l'action, et le verrou est rendu", async () => {
    const page = mount();
    page.submit();
    reject(new ApiError(503, "Base indisponible"));
    await settle();
    expect(failures()).toEqual(["La suppression du site a échoué. Base indisponible."]);
    expect(toastError).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    page.submit();
    expect(api).toHaveBeenCalledTimes(2);
    resolve();
    await settle();
    page.unmount();
  });

  it("échec après avoir quitté la page : signalé par un toast qui nomme l'action", async () => {
    const page = mount();
    page.submit();
    page.unmount();
    reject(new ApiError(503, "Base indisponible"));
    await settle();
    expect(toastError.mock.calls).toEqual([["La suppression du site a échoué. Base indisponible."]]);
  });
});
