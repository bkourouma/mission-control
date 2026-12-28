import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { elementActions } from "@/components/element-actions";
import { parseRecipients } from "@/lib/email/reply-text";
import type { EmailDetail } from "@/lib/types";
import { invalidRecipient, ReplyComposer } from "./reply-composer";

// Sans DOM : on appelle le composant pendant un vrai rendu et on lit les props qu'il pose sur son <form>,
// pour éprouver le gestionnaire réellement branché (et non la seule table de vérité).
const draft = vi.hoisted(() => ({ text: "" }));
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Sans DOM : le rendu serveur ignore l'état du verrou et aucun effet ne démonte. Les deux sont branchés à la main.
const mounted = vi.hoisted(() => ({ current: true }));
vi.mock("@/components/use-element-actions", async () => {
  const { elementActions } = await import("@/components/element-actions");
  return { useElementBusy: (key: string) => elementActions.isRunning(key), useMounted: () => mounted };
});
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

// Le verrou d'envoi est un singleton de module : les requêtes encore en cours sont terminées après chaque test.
const pending: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
const tick = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  draft.text = "";
  mounted.current = true;
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  // requête qui reste en cours
  api.mockReset().mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
});

afterEach(async () => {
  pending.splice(0).forEach((request) => request.resolve({ simulated: false }));
  await tick();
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

/** Clique « Envoyer » pendant le rendu, puis rend le HTML du nouvel état (champ fautif, message). */
function afterSend(overrides: Partial<EmailDetail>, mode: "reply" | "replyAll" = "reply") {
  let clicked = false;
  return render(() => {
    const tree = ReplyComposer({ email: { ...email, ...overrides }, mode, onClose: () => {} });
    if (!clicked) {
      clicked = true;
      (find(tree, (e) => "loading" in e.props)!.props as unknown as SendProps).onClick();
    }
    return tree;
  });
}

describe("ReplyComposer : confirmation à plus de 3 destinataires", () => {
  it("garde le nombre pendant la fermeture du dialogue", () => {
    draft.text = "Bonjour";
    const many = { ...email, to: ["b@exemple.test", "c@exemple.test", "d@exemple.test"] };
    const seen: { open: boolean; title: string }[] = [];
    let step = 0;
    render(() => {
      const tree = ReplyComposer({ email: many, mode: "replyAll", onClose: () => {} });
      const dialog = find(tree, (e) => (e.props as { confirmLabel?: string }).confirmLabel === "Envoyer")!.props as unknown as {
        open: boolean;
        title: string;
        onOpenChange: (open: boolean) => void;
      };
      seen.push({ open: dialog.open, title: dialog.title });
      if (step === 0) (find(tree, (e) => "loading" in e.props)!.props as unknown as SendProps).onClick();
      else if (step === 1) dialog.onOpenChange(false);
      step += 1;
      return null;
    });
    expect(seen.slice(1)).toEqual([
      { open: true, title: "Envoyer cette réponse à 4 personnes ?" },
      { open: false, title: "Envoyer cette réponse à 4 personnes ?" },
    ]);
    expect(api).not.toHaveBeenCalled();
  });
});

describe("ReplyComposer : adresses mal écrites", () => {
  it.each([
    ["jean", "jean"],
    ["jean, a@b.fr", "jean"],
    ["a@b.fr jean.dupont@", "jean.dupont@"],
    ["paul, Marie <m@x.fr>", "paul"],
    ["a@b.fr, Nom <>", "Nom <>"],
    ["jean.dupont@gmail Marie <m@x.fr>", "jean.dupont@gmail"],
    ["Nom <pas-une-adresse>", "Nom <pas-une-adresse>"],
    ["a@b", "a@b"],
    ["Marie <m@x.fr> paul", "paul"],
    ["a@b.fr\njean", "jean"],
    ['"paul, a@b.fr', "paul"],
    ["<a@b.fr c@d.fr>", "<a@b.fr c@d.fr>"],
    ["Marie <m@x.fr", "Marie"],
  ])("« %s » : nomme « %s »", (input, element) => {
    expect(invalidRecipient(input)).toBe(element);
  });

  it.each([
    "",
    "a@b.fr",
    "A@B.fr, c@d.fr;e@f.fr g@h.fr\ni@j.fr",
    "Nom <a@b.fr>",
    "Jean Dupont <a@b.fr>; c@d.fr",
    '"Dupont, Jean" <a@b.fr>',
    "<a@b.fr>",
    "a@b.fr.",
    "Nom <a@b.fr>.",
    "Jean d'Arc <a@b.fr>, 'Marie' <m@x.fr>",
    '"a@b.fr" <a@b.fr>',
    "c@d.fr Marie <m@x.fr>,",
  ])("« %s » est acceptée, sans rien ignorer", (input) => {
    expect(invalidRecipient(input)).toBeNull();
    // Concordance : toute adresse de la saisie est reprise par la règle d'extraction, et elle seule.
    const written = input.toLowerCase().match(/[a-z]@[a-z]\.fr/g) ?? [];
    expect(parseRecipients(input)).toEqual([...new Set(written)]);
  });

  beforeEach(() => {
    draft.text = "Bonjour";
  });

  it("bloque l'envoi et place le message sous « À », relié au champ", () => {
    const html = afterSend({ fromAddress: "jean, a@b.fr" });
    expect(api).not.toHaveBeenCalled();
    expect(html).toContain("Cette adresse n&#x27;est pas valide : « jean ».");
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="r-error"[^>]*data-field="to"|<input[^>]*data-field="to"[^>]*aria-invalid="true"/);
    expect(html.match(/id="r-error"/g)).toHaveLength(1);
    expect(html.indexOf('id="r-error"')).toBeLessThan(html.indexOf('data-field="subject"'));
  });

  it("nomme l'élément fautif sous « Cc », avant la confirmation à plus de 3", () => {
    const html = afterSend({ to: ["b@exemple.test", "c@exemple.test", "d@exemple.test", "paul"] }, "replyAll");
    expect(api).not.toHaveBeenCalled();
    expect(html).toContain("Cette adresse n&#x27;est pas valide : « paul ».");
    expect(html.indexOf('id="r-error"')).toBeGreaterThan(html.indexOf('data-field="cc"'));
    expect(html.indexOf('id="r-error"')).toBeLessThan(html.indexOf('data-field="subject"'));
  });

  it("le message dit quoi faire en nommant l'élément", () => {
    expect(afterSend({ fromAddress: "jean, a@b.fr" })).toContain(
      "Cette adresse n&#x27;est pas valide : « jean ». Gardez seulement l&#x27;adresse, ou mettez le nom entre guillemets.",
    );
  });

  /** Envoi refusé, puis saisie dans un champ : renvoie ce que le champ fautif et le message sont devenus. */
  function editAfterRefusal(address: Partial<EmailDetail>, edited: "to" | "cc") {
    type Field = { "data-field"?: string; "aria-invalid"?: boolean; value: string; onChange: (e: unknown) => void };
    let step = 0;
    let state = { invalid: false, message: false, value: "" };
    render(() => {
      const tree = ReplyComposer({ email: { ...email, ...address }, mode: "replyAll", onClose: () => {} });
      const input = (name: string) => find(tree, (e) => (e.props as Field)["data-field"] === name)!.props as unknown as Field;
      const flagged = ["to", "cc"].find((name) => find(tree, (e) => (e.props as Field)["data-field"] === name) && input(name)["aria-invalid"]);
      state = { invalid: flagged !== undefined, message: find(tree, (e) => (e.props as { id?: string }).id === "r-error") !== null, value: input(edited).value };
      if (step === 0) (find(tree, (e) => "loading" in e.props)!.props as unknown as SendProps).onClick();
      else if (step === 1) input(edited).onChange({ target: { value: "corrige@exemple.test" } });
      step += 1;
      return null;
    });
    expect(api).not.toHaveBeenCalled();
    return state;
  }

  it.each([
    ["to", { fromAddress: "jean" }],
    ["cc", { to: ["paul"] }],
  ] as ["to" | "cc", Partial<EmailDetail>][])("corriger le champ « %s » efface son erreur", (field, address) => {
    expect(editAfterRefusal(address, field)).toEqual({ invalid: false, message: false, value: "corrige@exemple.test" });
  });

  it("modifier l'autre champ laisse l'erreur affichée", () => {
    expect(editAfterRefusal({ fromAddress: "jean", to: ["b@exemple.test"] }, "cc")).toMatchObject({ invalid: true, message: true });
  });

  it("une saisie vide garde le message du schéma", () => {
    expect(afterSend({ fromAddress: "" })).toContain("Indiquez au moins un destinataire");
  });

  it("le corps envoyé pour une saisie valide est inchangé", () => {
    afterSend({ fromAddress: "jean dupont <a@b.fr>; c@d.fr." });
    expect(api).toHaveBeenCalledWith("/api/emails/e1/reply", {
      method: "POST",
      body: { to: ["a@b.fr", "c@d.fr"], cc: [], subject: "Re: Devis", text: "Bonjour", includeQuote: true, markWaiting: false },
    });
  });
});

describe("ReplyComposer : un seul envoi par message, même formulaire fermé puis rouvert", () => {
  beforeEach(() => {
    draft.text = "Bonjour";
  });

  it("le formulaire rouvert est en attente et n'émet rien, sans erreur", () => {
    composer().button.onClick();
    const reopened = composer();
    expect(reopened.button.loading).toBe(true);
    expect(render(() => createElement(ReplyComposer, { email, mode: "reply", onClose: () => {} }))).toContain("Envoi en cours…");
    reopened.button.onClick();
    enter(reopened.form, "text", { ctrlKey: true });
    void reopened.confirmSend.onConfirm();
    expect(api).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("chaque message a son verrou", () => {
    composer().button.onClick();
    const other = composer({ email: { ...email, id: "e2" } });
    expect(other.button.loading).toBe(false);
    other.button.onClick();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it.each(["succès", "échec"])("libère le verrou après un %s", async (outcome) => {
    composer().button.onClick();
    if (outcome === "succès") pending[0].resolve({ simulated: false });
    else pending[0].reject(new Error("Serveur indisponible"));
    await tick();
    expect(elementActions.isRunning("reply:e1")).toBe(false);
    composer().button.onClick();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("libère le verrou si l'appel lève une exception", async () => {
    api.mockImplementationOnce(() => {
      throw new Error("panne");
    });
    composer().button.onClick();
    await tick();
    expect(elementActions.isRunning("reply:e1")).toBe(false);
  });

  it("un succès tardif ne ferme rien, mais le toast reste", async () => {
    const onClose = vi.fn();
    composer({ onClose }).button.onClick();
    mounted.current = false;
    pending[0].resolve({ simulated: false });
    await tick();
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Réponse envoyée");
  });

  it("un échec tardif ne prétend pas que le texte est conservé", async () => {
    composer().button.onClick();
    mounted.current = false;
    pending[0].reject(new Error("Serveur indisponible"));
    await tick();
    expect(toast.error).toHaveBeenCalledWith("L'envoi de la réponse « Re: Devis » a échoué. Vérifiez les messages envoyés avant de la réécrire.", {
      duration: Infinity,
      cancel: { label: "Fermer", onClick: expect.any(Function) },
    });
  });

  it("un échec avec le formulaire encore affiché garde la durée habituelle", async () => {
    composer().button.onClick();
    pending[0].reject(new Error("Serveur indisponible"));
    await tick();
    expect(vi.mocked(toast.error).mock.calls).toEqual([["L'envoi a échoué : votre texte est conservé, vous pouvez réessayer."]]);
  });
});
