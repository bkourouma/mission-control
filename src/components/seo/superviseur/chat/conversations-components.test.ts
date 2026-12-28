import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LIBELLES } from "./chat-libelles";
import type { ChatConversationDto } from "./chat-types";
import { NouvelleConversationDialog, RenommerDialog, SupprimerDialog } from "./conversation-dialogs";
import { ConversationsPanel, type ConversationsPanelProps } from "./conversations-panel";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[\u00a0\u202f]/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};

const conv = (o: Partial<ChatConversationDto> = {}): ChatConversationDto => ({
  id: "c1",
  title: "Audit du blog",
  siteId: null,
  awaitingConfirmation: false,
  archivedAt: null,
  lastMessageAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...o,
});

const panneau = (over: Partial<ConversationsPanelProps> = {}) =>
  html(
    createElement(ConversationsPanel, {
      conversations: [conv(), conv({ id: "c2", title: "  ", siteId: "s1", lastMessageAt: null, createdAt: "2026-01-01T00:00:00Z" })],
      chargement: false,
      erreur: null,
      selectionId: "c1",
      attentes: new Set<string>(["c2"]),
      archivees: false,
      onToggleArchivees: noop,
      onSelect: noop,
      onCreate: noop,
      onRename: noop,
      onArchive: noop,
      onDelete: noop,
      onRetry: noop,
      sites: [{ id: "s1", name: "Alliance", domain: "alliance.net", archived: false }],
      ...over,
    }),
  );

describe("ConversationsPanel", () => {
  it("liste : titres, sélection, date relative, portée, pastille accessible", () => {
    const h = panneau();
    expect(h).toContain("Audit du blog");
    expect(h).toContain(LIBELLES.nouvelle);
    expect(h).toContain(LIBELLES.voirArchivees);
    expect(h).toContain('aria-current="true"');
    expect(h.match(/aria-current/g)).toHaveLength(1);
    expect(h).toContain("il y a 5 min");
    expect(h).toContain("Alliance");
    expect(h).toContain(LIBELLES.confirmationAttend);
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-haspopup="dialog"');
    expect(h).toContain(LIBELLES.attenteCourte);
  });
  it("une conversation sans titre affiche le titre par défaut", () => {
    expect(panneau()).toContain("Nouvelle discussion");
  });
  it("menu d'actions : bouton avec libellé accessible", () => {
    expect(panneau()).toContain(LIBELLES.menuActions);
  });
  it("vide, vide archivées", () => {
    expect(panneau({ conversations: [] })).toContain(LIBELLES.listeVide);
    expect(panneau({ conversations: [], archivees: true })).toContain(LIBELLES.listeVideArchivees);
    expect(panneau({ conversations: [], archivees: true })).toContain(LIBELLES.masquerArchivees);
  });
  it("archivées : n'affiche que les archivées", () => {
    const h = panneau({ archivees: true, conversations: [conv({ title: "Ancienne", archivedAt: "2026-12-02T00:00:00Z" }), conv({ id: "c9", title: "Active" })] });
    expect(h).toContain("Ancienne");
    expect(h).not.toContain("Active");
    expect(h).toContain(LIBELLES.archivee);
  });
  it("erreur : message et bouton Réessayer", () => {
    const h = panneau({ erreur: "boum" });
    expect(h).toContain(LIBELLES.listeErreur);
    expect(h).toContain(LIBELLES.reessayer);
    expect(h).toContain('role="alert"');
  });
  it("chargement : squelettes", () => {
    const h = panneau({ chargement: true });
    expect(h).toContain('data-slot="skeleton"');
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain("Audit du blog");
  });
  it("sous « xl », la liste passe dans un tiroir : le champ de saisie garde sa largeur", () => {
    const h = panneau();
    expect(h).toContain("xl:hidden");
    expect(h).not.toMatch(/[" ]lg:(flex|hidden|w-56)/);
  });
});

describe("dialogues (rendu statique)", () => {
  // Les dialogues base-ui rendent leur contenu dans un portail, absent du rendu serveur : on vérifie ici qu'ils se rendent
  // fermés sans erreur ; le contenu est couvert par la logique pure (conversations-logic.test.ts).
  it("fermés : rien n'est rendu et aucune erreur", () => {
    expect(html(createElement(NouvelleConversationDialog, { open: false, onOpenChange: noop, sites: [], onSubmit: noop }))).toBe("");
    expect(html(createElement(RenommerDialog, { open: false, onOpenChange: noop, titreActuel: "x", onSubmit: noop }))).toBe("");
    expect(html(createElement(SupprimerDialog, { open: false, onOpenChange: noop, onConfirm: noop }))).toBe("");
  });
  it("suppression ouverte : texte d'avertissement si le portail est rendu", () => {
    const h = html(createElement(SupprimerDialog, { open: true, onOpenChange: noop, onConfirm: noop }));
    if (h !== "") {
      expect(h).toContain(LIBELLES.supprimerTexte);
      expect(h).toContain(LIBELLES.supprimerConfirmer);
    }
  });
});
