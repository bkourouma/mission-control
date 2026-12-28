import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailDetail } from "@/lib/types";
import { ReplyComposer } from "./reply-composer";

// Sans DOM : on appelle le composant pendant un vrai rendu et on lit les props qu'il pose sur son <form>,
// pour éprouver le gestionnaire réellement branché (et non la seule table de vérité).
const draft = vi.hoisted(() => ({ text: "" }));
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/email/reply-text", async (original) => ({
  ...(await original<typeof import("@/lib/email/reply-text")>()),
  withSignature: () => draft.text,
}));

const email = {
  id: "e1",
  subject: "Devis",
  fromAddress: "a@exemple.test",
  to: ["moi@exemple.test"],
  workflow: "NONE",
  reply: { accountEmail: "moi@exemple.test", senderName: null, signature: "", canReply: true },
} as unknown as EmailDetail;

type FormProps = { "data-reply-draft"?: boolean; onKeyDown: (e: unknown) => void; onSubmit: (e: unknown) => void };
type SendProps = { loading: boolean; onClick: () => void; onKeyDown: (e: unknown) => void };
type AnyProps = { children?: ReactNode };

function find(node: ReactNode, match: (element: ReactElement<AnyProps>) => boolean): ReactElement<AnyProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as ReactElement<AnyProps>;
  return match(element) ? element : find(element.props.children, match);
}

function render(component: () => ReactNode) {
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(component)));
}

/** Gestionnaires du <form> et du bouton « Envoyer » d'un même rendu (ils partagent le verrou d'envoi). */
function composer(props: Partial<Parameters<typeof ReplyComposer>[0]> = {}) {
  let tree: ReactNode = null;
  render(() => {
    tree = ReplyComposer({ email, mode: "reply", onClose: () => {}, ...props });
    return null;
  });
  return {
    form: find(tree, (e) => e.type === "form")!.props as unknown as FormProps,
    button: find(tree, (e) => "loading" in e.props)!.props as unknown as SendProps,
    confirmSend: find(tree, (e) => (e.props as { confirmLabel?: string }).confirmLabel === "Envoyer")!.props as unknown as { onConfirm: () => unknown },
  };
}

const formProps = () => composer().form;

/** Entrée sur un élément : `field` = valeur de `data-field`, ou null (case à cocher, bouton). */
function enter(form: FormProps, field: string | null, { ctrlKey = false, metaKey = false, repeat = false } = {}) {
  form.onKeyDown({
    ctrlKey,
    metaKey,
    repeat,
    key: "Enter",
    target: { hasAttribute: (name: string) => field !== null && name === "data-field" },
    currentTarget: { contains: () => true },
    preventDefault: vi.fn(),
  });
}

/** Frappe Ctrl+Entrée sur un élément du formulaire ; vrai si le composant déclenche l'envoi. */
function sends(isField: boolean, inForm = true): boolean {
  const preventDefault = vi.fn();
  formProps().onKeyDown({
    ctrlKey: true,
    metaKey: false,
    key: "Enter",
    target: { hasAttribute: (name: string) => isField && name === "data-field" },
    currentTarget: { contains: () => inForm },
    preventDefault,
  });
  return preventDefault.mock.calls.length > 0;
}

beforeEach(() => {
  draft.text = "";
  api.mockReset().mockReturnValue(new Promise(() => {})); // requête qui reste en cours
});

describe("ReplyComposer : Ctrl+Entrée", () => {
  it("envoie depuis un champ de saisie", () => {
    expect(sends(true)).toBe(true);
  });

  it("n'envoie jamais depuis un bouton, ni depuis l'extérieur du formulaire", () => {
    expect(sends(false)).toBe(false);
    expect(sends(true, false)).toBe(false);
  });
});

describe("ReplyComposer : brouillon", () => {
  it("se signale seulement quand du texte est saisi (raccourcis de la boîte muets)", () => {
    expect(formProps()["data-reply-draft"]).toBeUndefined();
    draft.text = "Bonjour";
    expect(formProps()["data-reply-draft"]).toBe(true);
  });
});

describe("ReplyComposer : déclenchement de l'envoi", () => {
  beforeEach(() => {
    draft.text = "Bonjour";
  });

  it("n'a aucun bouton de soumission : Base UI (Entrée sur une case) et le navigateur n'ont rien à cliquer", () => {
    const html = render(() => createElement(ReplyComposer, { email, mode: "reply", onClose: () => {} }));
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(html).toContain('role="checkbox"');
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.filter((b) => !b.includes('type="button"'))).toEqual([]);
    expect(html).not.toMatch(/type="(submit|image)"/);
  });

  it("une soumission du formulaire, quelle qu'en soit l'origine, n'envoie rien", () => {
    const preventDefault = vi.fn();
    formProps().onSubmit({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("Entrée et Ctrl/Cmd+Entrée sur une case à cocher n'envoient rien", () => {
    const form = formProps();
    enter(form, null);
    enter(form, null, { ctrlKey: true });
    enter(form, null, { metaKey: true });
    expect(api).not.toHaveBeenCalled();
  });

  it("Entrée seule n'envoie rien depuis « À », Cc, l'objet ou le texte", () => {
    const form = formProps();
    for (const field of ["to", "cc", "subject", "text"]) enter(form, field);
    expect(api).not.toHaveBeenCalled();
  });

  it("« Envoyer » activé deux fois de suite n'envoie qu'une fois", () => {
    const { button } = composer();
    button.onClick();
    button.onClick();
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith("/api/emails/e1/reply", expect.objectContaining({ method: "POST" }));
  });

  it("Ctrl+Entrée dans le texte, répété, n'envoie qu'une fois", () => {
    const { form, button } = composer();
    enter(form, "text", { ctrlKey: true });
    enter(form, "text", { ctrlKey: true, repeat: true });
    enter(form, "text", { ctrlKey: true });
    button.onClick();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("une touche maintenue n'envoie pas : ni Ctrl+Entrée répété, ni Entrée répétée sur « Envoyer »", () => {
    const { form, button } = composer();
    enter(form, "text", { ctrlKey: true, repeat: true });
    const preventDefault = vi.fn();
    button.onKeyDown({ repeat: true, preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("Ctrl/Cmd+Entrée sur « Envoyer » envoie une seule fois, sans laisser le navigateur cliquer en plus", () => {
    const { button } = composer();
    const preventDefault = vi.fn();
    const press = button.onKeyDown as (e: object) => void;
    press({ key: "Enter", ctrlKey: true, metaKey: false, repeat: false, preventDefault });
    press({ key: "Enter", ctrlKey: false, metaKey: true, repeat: false, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("à plus de 3 destinataires, n'envoie qu'après la confirmation, et une seule fois", () => {
    const many = { ...email, to: ["b@exemple.test", "c@exemple.test", "d@exemple.test"] };
    const { form, button, confirmSend } = composer({ email: many, mode: "replyAll" });
    button.onClick();
    enter(form, "text", { ctrlKey: true });
    expect(api).not.toHaveBeenCalled();
    void confirmSend.onConfirm();
    void confirmSend.onConfirm();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("libère le verrou après un échec : on peut réessayer", async () => {
    api.mockReset().mockRejectedValue(new Error("Serveur indisponible"));
    const { button } = composer();
    button.onClick();
    await new Promise((resolve) => setTimeout(resolve));
    button.onClick();
    expect(api).toHaveBeenCalledTimes(2);
  });
});
