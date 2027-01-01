import { describe, expect, it } from "vitest";
import type { AccountDto } from "@/lib/types";
import { accountAttention, calmMessage, emailAttention, sortAttention, systemAttention, type AttentionSources } from "./attention";

const now = new Date("2026-12-28T10:00:00Z");
const calm: AttentionSources = { health: { state: "BUSY", message: null, lastSeen: null }, errorCount24h: 0, tasks: [], projects: [] };
const project = (over: Partial<AttentionSources["projects"][number]> = {}): AttentionSources["projects"][number] => ({
  id: "p1",
  name: "Site",
  status: "ACTIVE",
  overdue: 0,
  blockers: [],
  ...over,
});
const blocker = { id: "c1", title: "Bloquée", blocker: "attend le client" };
const account = (over: Partial<AccountDto> = {}): AccountDto => ({
  id: "a1",
  label: "Contact",
  email: "contact@exemple.test",
  provider: "IMAP",
  color: "#000000",
  enabled: true,
  status: "ACTIVE",
  lastError: null,
  lastSyncAt: "2026-12-28T09:59:00Z",
  unreadCount: 0,
  demo: false,
  senderName: null,
  signature: null,
  canSend: false,
  ...over,
});
const at = (iso: string) => account({ lastSyncAt: iso });

describe("bloc « À traiter »", () => {
  it("ne signale rien quand tout va bien (serveur non configuré compris)", () => {
    expect(systemAttention(calm, now)).toEqual([]);
    expect(systemAttention({ ...calm, health: { state: "UNKNOWN", message: null, lastSeen: null } }, now)).toEqual([]);
    expect(emailAttention({ urgentUnread: 0, needsAction: 0 })).toEqual([]);
  });

  it("ne nomme que les échecs des 24 dernières heures", () => {
    const [item] = systemAttention(
      {
        ...calm,
        errorCount24h: 1,
        tasks: [
          { name: "Relance", status: "ERROR", createdAt: new Date("2026-12-28T08:00:00Z") },
          { name: "Ancienne", status: "ERROR", createdAt: new Date("2026-10-01T08:00:00Z") },
        ],
      },
      now,
    );
    expect(item.title).toBe("1 action automatique en échec depuis 24 h");
    expect(item.detail).toBe("Relance");
  });

  it("reprend les retards et blocages de chaque projet non terminé (en pause compris)", () => {
    const items = systemAttention(
      {
        ...calm,
        projects: [
          project({ overdue: 7, blockers: [blocker] }),
          project({ id: "p2", name: "Pause", status: "PAUSED", overdue: 1 }),
          project({ id: "p3", status: "DONE", overdue: 3, blockers: [blocker] }),
          project({ id: "p4" }),
        ],
      },
      now,
    );
    expect(items.map((i) => i.title)).toEqual(["Site : 1 tâche bloquée", "Site : 7 tâches en retard", "Pause : 1 tâche en retard"]);
    expect(items[0].detail).toBe("Bloquée (attend le client)");
  });

  it("place la panne, puis les échecs, les urgences, les blocages, les retards et les actions à faire", () => {
    const items = sortAttention([
      ...emailAttention({ urgentUnread: 2, needsAction: 1 }),
      ...systemAttention(
        {
          health: { state: "OFFLINE", message: null, lastSeen: "il y a 1 h" },
          errorCount24h: 1,
          tasks: [],
          projects: [project({ overdue: 1, blockers: [blocker] })],
        },
        now,
      ),
    ]);
    expect(items.map((i) => i.tag)).toEqual(["Panne", "Échec", "Urgent", "Bloqué", "En retard", "À faire"]);
  });
});

describe("comptes email", () => {
  const keys = (accounts: AccountDto[]) => accountAttention(accounts, now.getTime()).map((i) => i.key);

  it("signale les comptes à reconnecter et en erreur, vers la page des comptes", () => {
    const items = accountAttention(
      [account(), account({ id: "a2", label: "Perso", status: "NEEDS_REAUTH" }), account({ id: "a3", label: "Support", status: "ERROR" })],
      now.getTime(),
    );
    expect(items.map((i) => [i.title, i.detail, i.href])).toEqual([
      ["1 compte email à reconnecter", "Perso", "/accounts"],
      ["1 compte email en erreur de synchronisation", "Support", "/accounts"],
    ]);
  });

  it("déclare la synchronisation arrêtée au-delà de 5 minutes, sur les comptes actifs hors démo", () => {
    expect(keys([at("2026-12-28T09:55:00Z")])).toEqual([]);
    expect(keys([at("2026-12-28T09:54:59Z")])).toEqual(["sync-stopped"]);
    expect(keys([account({ lastSyncAt: null })])).toEqual(["sync-stopped"]);
    // La synchro la plus récente fait foi, comme dans la coquille d'origine.
    expect(keys([at("2026-12-01T00:00:00Z"), account()])).toEqual([]);
    expect(keys([account({ demo: true, lastSyncAt: null })])).toEqual([]);
    expect(keys([account({ enabled: false, status: "ERROR", lastSyncAt: null })])).toEqual([]);
    expect(keys([])).toEqual([]);
  });
});

describe("message « Rien d'urgent »", () => {
  const base = { items: [], statsLoaded: true, serverState: "ONLINE" };

  it("n'est permis que sans aucun point et une fois les comptes vérifiés", () => {
    expect(calmMessage(base)).toBe("Aucune panne, aucun email urgent, aucune tâche bloquée ou en retard.");
    expect(calmMessage({ ...base, statsLoaded: false })).toBeNull();
    for (const items of [
      accountAttention([account({ status: "NEEDS_REAUTH" })], now.getTime()),
      accountAttention([account({ lastSyncAt: null })], now.getTime()),
      emailAttention({ urgentUnread: 0, needsAction: 1 }),
    ]) {
      expect(calmMessage({ ...base, items })).toBeNull();
    }
  });

  it("n'affirme rien sur un serveur dont aucun signal n'a été reçu", () => {
    const message = calmMessage({ ...base, serverState: "UNKNOWN" });
    expect(message).toContain("État du serveur inconnu");
    expect(message).not.toContain("Aucune panne");
  });

  it("annonce les urgents sans promettre une liste filtrée", () => {
    expect(emailAttention({ urgentUnread: 2, needsAction: 0 })[0]).toMatchObject({ title: "Emails non lus : dont 2 urgents", href: "/inbox?status=unread" });
  });
});
