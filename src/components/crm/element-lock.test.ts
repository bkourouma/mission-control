import { createElement as h, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, type ConfirmDialogProps } from "@/components/ui/confirm-dialog";
import { CampaignsListView } from "./campaigns-list-view";
import { ContactDetailView } from "./contact-detail-view";
import { EventDetailView } from "./event-detail-view";
import { EventGuestList } from "./event-guest-list";
import { ProductsListView } from "./products-list-view";

// Rendu statique sans DOM : l'état du composant est conservé d'un rendu à l'autre par un `useState` de test, les effets
// sont exécutés à la main (nettoyés avant le rendu suivant et au démontage) et les gestes sont lus dans l'arbre rendu.
const seen = vi.hoisted(() => ({
  instance: undefined as undefined | { states: unknown[]; index: number; effects: (() => unknown)[] },
  push: undefined as unknown as (path: string) => void,
  api: undefined as unknown as (...args: unknown[]) => Promise<unknown>,
  contact: {} as Record<string, unknown>,
}));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useState = (initial?: unknown) => {
    const instance = seen.instance!;
    const index = instance.index++;
    if (index >= instance.states.length) instance.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    const set = (next: unknown) => {
      instance.states[index] = typeof next === "function" ? (next as (previous: unknown) => unknown)(instance.states[index]) : next;
    };
    return [instance.states[index], set];
  };
  return {
    ...react,
    default: react,
    useState,
    useEffect: (effect: () => unknown) => void seen.instance!.effects.push(effect),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: seen.push }), usePathname: () => "/crm", useSearchParams: () => new URLSearchParams() }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));
vi.mock("@/lib/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/api-client")>()),
  api: (...args: unknown[]) => seen.api(...args),
}));
vi.mock("@/lib/crm-hooks", () => {
  const query = (data: unknown) => ({ data, isPending: false, isError: false, isFetching: false, error: null, refetch: () => {} });
  const counts = { total: 0, accepted: 0, attended: 0, headcount: 0, present: 0, acceptanceRate: 0 };
  return {
    useInvalidateCrm: () => () => {},
    useContactDetail: (id: string) => query({ contact: { ...seen.contact, id }, activities: [], participations: [], messages: [] }),
    useEventDetail: (id: string) => query({ event: { id, title: "Salon", status: "OPEN", startsAt: "2026-12-01T10:00:00Z", venueName: "Salle", counts, invitationsSent: 0 }, guests: [] }),
    useCampaigns: () => query({ campaigns: ["a", "b"].map((id) => ({ id, name: `Campagne ${id}`, status: "ACTIVE", eventCount: 0, counts })) }),
    useProducts: () => query({ sites: [], products: ["a", "b"].map((id) => ({ id, name: `Produit ${id}`, kind: "PRODUCT", archived: false, eventCount: 0, interestedCount: 0 })) }),
  };
});
vi.mock("@/components/ui/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("@/components/crm/contact-form", () => ({ ContactFormDialog: () => null }));
vi.mock("@/components/crm/campaign-form", () => ({ CampaignFormDialog: () => null }));
vi.mock("@/components/crm/product-form", () => ({ ProductFormDialog: () => null }));
vi.mock("@/components/crm/event-form", () => ({ EventFormDialog: () => null }));
vi.mock("@/components/crm/event-add-guests-dialog", () => ({ AddGuestsDialog: () => null }));
vi.mock("@/components/crm/send-dialog", () => ({ SendDialog: () => null }));

type Props = Record<string, unknown>;

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

const mounted: { unmount: () => void }[] = [];

function mount<P extends object>(Component: (props: P) => ReactNode, props: P) {
  const instance = { states: [] as unknown[], index: 0, effects: [] as (() => unknown)[] };
  let cleanups: unknown[] = [];
  let tree: ReactNode = null;
  const cleanup = () => {
    cleanups.forEach((run) => typeof run === "function" && run());
    cleanups = [];
  };
  function Probe() {
    tree = Component(props);
    return tree;
  }
  const view = {
    render() {
      cleanup();
      seen.instance = instance;
      instance.index = 0;
      instance.effects = [];
      renderToStaticMarkup(h(Probe));
      cleanups = instance.effects.map((effect) => effect());
    },
    unmount: cleanup,
    all: () => elements(tree),
    /** La boîte de confirmation dont le titre commence ainsi : sa clé et ses propriétés au dernier rendu. */
    dialog(title: string) {
      const found = elements(tree).find((e) => e.type === ConfirmDialog && String(e.props.title).startsWith(title));
      return { key: found!.key, ...(found!.props as unknown as ConfirmDialogProps) };
    },
    click(match: (props: Props) => boolean) {
      const found = elements(tree).find((e) => typeof e.props.onClick === "function" && match(e.props));
      (found!.props.onClick as () => void)();
      view.render();
    },
  };
  view.render();
  mounted.push(view);
  return view;
}

const requests: { resolve: () => void; reject: (error: Error) => void }[] = [];
const api = vi.fn((...args: unknown[]) => {
  void args;
  return new Promise<void>((resolve, reject) => requests.push({ resolve, reject }));
});
const push = vi.fn();

beforeEach(() => {
  seen.api = api;
  seen.push = push;
  seen.contact = { firstName: "Awa", lastName: null, status: "NEW", source: "MANUAL", tags: [], productIds: [], optOutAt: null };
  api.mockClear();
  push.mockClear();
  requests.length = 0;
});

// Le registre des verrous est partagé par tout le module : aucune requête ne reste en cours après un test.
afterEach(async () => {
  requests.forEach((request) => request.resolve());
  await new Promise((done) => setTimeout(done));
  mounted.splice(0).forEach((view) => view.unmount());
});

describe.each([
  { name: "prospect", view: ContactDetailView, title: "Supprimer ce prospect", path: "/crm/contacts" },
  { name: "événement", view: EventDetailView, title: "Supprimer cet événement", path: "/events" },
])("suppression d'une fiche $name", ({ view, title, path }) => {
  const confirm = (sheet: ReturnType<typeof mount>) => sheet.dialog(title).onConfirm() as Promise<void>;

  it("pas de second appel, même fiche fermée puis rouverte ; seule la fiche affichée est quittée", async () => {
    const first = mount(view, { id: "1" });
    const done = confirm(first);
    await expect(confirm(first)).rejects.toThrow("déjà en cours");
    first.unmount();
    const second = mount(view, { id: "1" });
    expect(second.dialog(title).confirmDisabled).toBe(true);
    await expect(confirm(second)).rejects.toThrow("déjà en cours");
    expect(api).toHaveBeenCalledTimes(1);
    requests[0].resolve();
    await done;
    expect(push.mock.calls).toEqual([[path]]);
  });

  it("réponse tardive : une autre fiche n'est ni fermée ni redirigée", async () => {
    const first = mount(view, { id: "1" });
    const done = confirm(first);
    first.unmount();
    const other = mount(view, { id: "2" });
    expect(other.dialog(title).confirmDisabled).toBe(false);
    requests[0].resolve();
    await done;
    expect(push).not.toHaveBeenCalled();
  });

  it("le verrou est rendu après un échec", async () => {
    const sheet = mount(view, { id: "1" });
    const failed = confirm(sheet);
    requests[0].reject(new Error("refus"));
    await expect(failed).rejects.toThrow("refus");
    const retry = confirm(sheet);
    expect(api).toHaveBeenCalledTimes(2);
    requests[1].resolve();
    await retry;
  });
});

describe("désinscription d'un prospect", () => {
  const button = (props: Props) => String(props["aria-label"]).includes("ce prospect aux messages") || String(props["aria-label"]).includes("ce prospect des messages");

  it.each([
    { before: null, after: "2026-12-01", title: "Désinscrire", optOut: true },
    { before: "2026-12-01", after: null, title: "Réabonner", optOut: false },
  ])("$title : action figée à l'ouverture, boîte fermée à la réussite", async ({ before, after, title, optOut }) => {
    seen.contact.optOutAt = before;
    const sheet = mount(ContactDetailView, { id: "1" });
    sheet.click(button);
    const opened = sheet.dialog(title);
    expect(opened.open).toBe(true);

    seen.contact.optOutAt = after; // les données sont rechargées pendant que la boîte est affichée
    sheet.render();
    const shown = sheet.dialog(title);
    expect([shown.title, shown.description, shown.confirmLabel]).toEqual([opened.title, opened.description, opened.confirmLabel]);
    const failure = shown.errorMessage as (error: unknown) => string;
    expect(failure(new Error())).toBe((opened.errorMessage as typeof failure)(new Error()));

    const done = shown.onConfirm() as Promise<void>;
    expect(api.mock.calls[0]).toEqual(["/api/crm/contacts/1", { method: "PATCH", body: { optOut } }]);
    requests[0].resolve();
    await done;
    sheet.render();
    expect(sheet.dialog(title).open).toBe(false);
    expect(sheet.dialog(title).confirmLabel).toBe(title);
  });
});

function guests() {
  const list = ["a", "b"].map((id) => ({ id, contactId: id, name: `Invité ${id}`, status: "INVITED", companions: 0, rsvpUrl: "https://exemple.test" }));
  return mount(EventGuestList, { eventId: "e1", guests: list as never, onAdd: () => {} });
}

/** Ouvre le retrait de l'invité : l'entrée de menu qui suit le lien de copie de cet invité. */
function openGuest(view: ReturnType<typeof mount>, id: string) {
  const all = view.all();
  const from = all.findIndex((e) => e.props["aria-label"] === `Copier le lien de réponse de Invité ${id}`);
  const item = all.slice(from).find((e) => e.props.variant === "destructive" && typeof e.props.onClick === "function");
  (item!.props.onClick as () => void)();
  view.render();
}

const openBy = (label: string) => (view: ReturnType<typeof mount>, id: string) => view.click((props) => props["aria-label"] === `${label} ${id}`);

describe.each([
  { name: "campagnes", list: () => mount(CampaignsListView, {}), open: openBy("Supprimer la campagne Campagne"), title: "Supprimer la campagne", url: "/api/campaigns/a" },
  { name: "produits", list: () => mount(ProductsListView, {}), open: openBy("Supprimer Produit"), title: "Supprimer « Produit", url: "/api/products/a" },
  { name: "invités", list: guests, open: openGuest, title: "Retirer cet invité", url: "/api/events/e1/guests/a" },
])("boîte partagée : $name", ({ list, open, title, url }) => {
  it("clé par élément et verrou par élément : A ne bloque pas B, A reste verrouillé", async () => {
    const view = list();
    open(view, "a");
    const done = view.dialog(title).onConfirm() as Promise<void>;
    view.render();
    expect(view.dialog(title)).toMatchObject({ key: "a", confirmDisabled: true });

    open(view, "b");
    expect(view.dialog(title)).toMatchObject({ key: "b", open: true, confirmDisabled: false });

    open(view, "a");
    expect(view.dialog(title)).toMatchObject({ key: "a", confirmDisabled: true });
    await expect(view.dialog(title).onConfirm()).rejects.toThrow("déjà en cours");
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]).toEqual([url, { method: "DELETE" }]);

    requests[0].resolve();
    await done;
    view.render();
    expect(view.dialog(title)).toMatchObject({ key: "a", open: false, confirmDisabled: false });
  });

  it("la réussite tardive de A ne ferme pas la boîte de B", async () => {
    const view = list();
    open(view, "a");
    const done = view.dialog(title).onConfirm() as Promise<void>;
    open(view, "b");
    requests[0].resolve();
    await done;
    view.render();
    expect(view.dialog(title)).toMatchObject({ key: "b", open: true });
  });

  it("titre et texte inchangés à la fermeture ; verrou rendu après un échec", async () => {
    const view = list();
    open(view, "a");
    const before = view.dialog(title);
    before.onOpenChange!(false);
    view.render();
    expect(view.dialog(title)).toMatchObject({ key: "a", open: false, title: before.title, description: before.description });

    const failed = view.dialog(title).onConfirm() as Promise<void>;
    requests[0].reject(new Error("refus"));
    await expect(failed).rejects.toThrow("refus");
    view.render();
    expect(view.dialog(title).confirmDisabled).toBe(false);
  });
});
