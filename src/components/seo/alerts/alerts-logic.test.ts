import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_ALERT_SETTINGS, type SeoAlertDto } from "@/lib/seo/alerts/types";
import { parseRankSettingsInput } from "@/lib/seo/rank-settings";
import {
  DEFAULT_FILTER_STATE,
  KIND_FILTER_OPTIONS,
  absoluteDateLabel,
  alertActions,
  alertObjectLink,
  batchKeywordsPreview,
  beforeAfterText,
  countByStatus,
  countsLabel,
  currentDetailText,
  emptyMessage,
  formatDetailValue,
  hasDetail,
  kindFilterOptions,
  matchesStatusFilter,
  pickChoice,
  relativeDateLabel,
  tasksLink,
  toAlertsFilter,
  upsertAlert,
  weekDateLabel,
  withOptimisticStatus,
} from "./alerts-logic";

const NOW = new Date("2026-10-22T12:00:00.000Z");
const nbsp = (s: string) => s.replace(/[  ]/g, " ");

function alert(over: Partial<SeoAlertDto> = {}): SeoAlertDto {
  return {
    id: "a1", siteId: "s1", kind: "position_drop", subject: "velo route", title: "t", detail: {}, severity: "warning", status: "OPEN",
    firstSeenAt: NOW.toISOString(), lastSeenAt: NOW.toISOString(), resolvedAt: null, notifiedAt: null, autoResolved: false, ruleId: null, ...over,
  };
}

describe("filtres", () => {
  it("défaut : ouvertes, 30 jours", () => {
    expect(toAlertsFilter(DEFAULT_FILTER_STATE)).toEqual({ status: "OPEN", sinceDays: 30 });
  });
  it("« tout » ne filtre pas ; toute la période = null", () => {
    expect(toAlertsFilter({ status: "all", kind: "all", severity: "all", period: "all" })).toEqual({ sinceDays: null });
    expect(toAlertsFilter({ status: "RESOLVED", kind: "traffic_drop", severity: "critical", period: "7" })).toEqual({
      status: "RESOLVED", kind: "traffic_drop", severity: "critical", sinceDays: 7,
    });
  });
  it("le type propose Tous + les 13 libellés et marque « (désactivée) » selon les réglages", () => {
    expect(KIND_FILTER_OPTIONS).toHaveLength(14);
    expect(KIND_FILTER_OPTIONS[0]).toEqual({ value: "all", label: "Tous" });
    expect(KIND_FILTER_OPTIONS.find((o) => o.value === "position_drop_batch")?.label).toBe("Chute groupée de positions");
    expect(kindFilterOptions(null)).toBe(KIND_FILTER_OPTIONS);
    const opts = kindFilterOptions({ ...DEFAULT_SITE_ALERT_SETTINGS, leaveTop10: false, pageError: false, positionDrop: false });
    expect(opts.find((o) => o.value === "leave_top10")?.label).toBe("Sortie du top 10 (désactivée)");
    expect(opts.find((o) => o.value === "page_error")?.label).toBe("Page importante en erreur (désactivée)");
    expect(opts.find((o) => o.value === "page_not_indexed")?.label).toBe("Page importante non indexée (désactivée)");
    expect(opts.find((o) => o.value === "position_drop")?.label).toBe("Chute de position (désactivée)");
    expect(opts.find((o) => o.value === "position_drop_batch")?.label).toBe("Chute groupée de positions (désactivée)");
  });
  it("includeDisabled est transmis seulement quand coché", () => {
    expect(toAlertsFilter({ ...DEFAULT_FILTER_STATE, includeDisabled: true })).toEqual({ status: "OPEN", sinceDays: 30, includeDisabled: true });
    expect(toAlertsFilter({ ...DEFAULT_FILTER_STATE, includeDisabled: false })).toEqual({ status: "OPEN", sinceDays: 30 });
  });
  it("pickChoice refuse une valeur inconnue", () => {
    expect(pickChoice("zzz", KIND_FILTER_OPTIONS, "all")).toBe("all");
    expect(pickChoice("digest", KIND_FILTER_OPTIONS, "all")).toBe("digest");
  });
  it("liste vide adaptée au filtre", () => {
    expect(emptyMessage(DEFAULT_FILTER_STATE)).toBe("Aucune alerte ouverte. Tout va bien.");
    expect(emptyMessage({ ...DEFAULT_FILTER_STATE, status: "RESOLVED" })).toMatch(/correspond/);
    expect(emptyMessage({ ...DEFAULT_FILTER_STATE, kind: "digest" })).not.toBe("Aucune alerte ouverte. Tout va bien.");
  });
  it("correspondance au filtre de statut", () => {
    expect(matchesStatusFilter(alert({ status: "SEEN" }), "OPEN")).toBe(false);
    expect(matchesStatusFilter(alert({ status: "SEEN" }), "all")).toBe(true);
  });
});

describe("compteurs", () => {
  const list = [alert({ status: "OPEN" }), alert({ status: "OPEN" }), alert({ status: "SEEN" }), alert({ status: "RESOLVED" })];
  it("compte par statut", () => expect(countByStatus(list)).toEqual({ OPEN: 2, SEEN: 1, RESOLVED: 1 }));
  it("phrase avec accords", () => expect(countsLabel(list)).toBe("2 ouvertes · 1 vue · 1 résolue"));
  it("liste vide", () => expect(countsLabel([])).toBe("Aucune alerte"));
});

describe("actions par statut", () => {
  it("ordre et cibles", () => {
    expect(alertActions("OPEN").map((a) => a.label)).toEqual(["Marquer comme vue", "Résoudre"]);
    expect(alertActions("SEEN").map((a) => [a.label, a.target])).toEqual([["Résoudre", "RESOLVED"], ["Rouvrir", "OPEN"]]);
    expect(alertActions("RESOLVED").map((a) => a.label)).toEqual(["Rouvrir"]);
  });
});

describe("alertObjectLink", () => {
  const link = (kind: SeoAlertDto["kind"], page?: string) => alertObjectLink({ kind, detail: page ? { page } : {} }, "s1");
  it("liens internes", () => {
    for (const k of ["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "custom", "digest"] as const) {
      expect(link(k)).toEqual({ href: "/seo/s1/positions/vue-ensemble", label: "Voir les positions", external: false });
    }
    expect(link("cannibalisation")).toEqual({ href: "/seo/s1/positions/cannibalisation", label: "Voir la cannibalisation", external: false });
    expect(link("new_keywords").href).toBe("/seo/s1/search-console");
    expect(link("traffic_drop").href).toBe("/seo/s1/trafic");
    expect(link("traffic_anomaly")).toEqual({ href: "/seo/s1/trafic", label: "Voir le trafic", external: false });
    expect(link("new_blocking_issue").href).toBe("/seo/s1/audit/problemes");
  });
  it("liens Positions : ajoute ?appareil=ordinateur|mobile (compatible avec parseRankSettingsInput) dès que detail.device est défini", () => {
    const posDesktop = alertObjectLink({ kind: "position_drop", detail: { device: "desktop" } }, "s1");
    const posMobile = alertObjectLink({ kind: "leave_top10", detail: { device: "mobile" } }, "s1");
    const canniDesktop = alertObjectLink({ kind: "cannibalisation", detail: { device: "desktop" } }, "s1");
    const canniMobile = alertObjectLink({ kind: "cannibalisation", detail: { device: "mobile" } }, "s1");
    expect(posDesktop.href).toBe("/seo/s1/positions/vue-ensemble?appareil=ordinateur");
    expect(posMobile.href).toBe("/seo/s1/positions/vue-ensemble?appareil=mobile");
    expect(canniDesktop.href).toBe("/seo/s1/positions/cannibalisation?appareil=ordinateur");
    expect(canniMobile.href).toBe("/seo/s1/positions/cannibalisation?appareil=mobile");
    // Vérification aller-retour avec le parseur réel des écrans Positions.
    expect(parseRankSettingsInput(new URLSearchParams(posDesktop.href.split("?")[1])).device).toBe("desktop");
    expect(parseRankSettingsInput(new URLSearchParams(posMobile.href.split("?")[1])).device).toBe("mobile");
    // Les liens hors Positions ne reçoivent pas ?appareil=.
    expect(alertObjectLink({ kind: "traffic_drop", detail: { device: "desktop" } }, "s1").href).toBe("/seo/s1/trafic");
  });
  it("page non indexée : bandeau de la vue d'ensemble pour l'accueil, détail de l'écran Opérations pour une autre page", () => {
    const home = { href: "/seo/s1#indexation", label: "Voir pourquoi et que faire", external: false };
    const detail = { href: "/seo/operations?site=s1#indexation", label: "Voir pourquoi et que faire", external: false };
    expect(link("page_not_indexed", "https://exemple.example/")).toEqual(home);
    expect(link("page_not_indexed", "https://www.exemple.example")).toEqual(home);
    expect(link("page_not_indexed", "https://exemple.example/formations")).toEqual(detail);
    // Détail absent ou illisible : l'écran Opérations, dont l'ancre existe toujours.
    expect(link("page_not_indexed")).toEqual(detail);
    expect(link("page_not_indexed", "pas une adresse")).toEqual(detail);
  });
  it("page en erreur : page elle-même si l'adresse est sûre", () => {
    expect(link("page_error", "https://exemple.example/panier")).toEqual({ href: "https://exemple.example/panier", label: "Ouvrir la page", external: true });
  });
  it("page en erreur : audit sinon", () => {
    expect(link("page_error", "javascript:alert(1)").href).toBe("/seo/s1/audit");
    expect(link("page_error").external).toBe(false);
  });
  it("lien du plan d'actions", () => expect(tasksLink("s1")).toBe("/seo/s1/actions?onglet=taches"));
});

describe("dates", () => {
  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  const H = 3_600_000;
  it("libellés relatifs", () => {
    expect(relativeDateLabel(ago(10_000), NOW)).toBe("à l'instant");
    expect(relativeDateLabel(ago(5 * 60_000), NOW)).toBe("il y a 5 minutes");
    expect(relativeDateLabel(ago(H), NOW)).toBe("il y a 1 heure");
    expect(relativeDateLabel(ago(5 * H), NOW)).toBe("il y a 5 heures");
    expect(relativeDateLabel(ago(30 * H), NOW)).toBe("hier");
    expect(relativeDateLabel(ago(72 * H), NOW)).toBe("il y a 3 jours");
    expect(relativeDateLabel(ago(21 * 24 * H), NOW)).toBe("il y a 3 semaines");
    expect(relativeDateLabel(ago(90 * 24 * H), NOW)).toBe("il y a 3 mois");
    expect(relativeDateLabel("n'importe quoi", NOW)).toBe("date inconnue");
  });
  it("date absolue et semaine de référence", () => {
    expect(absoluteDateLabel("2026-10-12T08:00:00.000Z")).toBe("12 octobre 2026");
    expect(absoluteDateLabel("x")).toBe("—");
    expect(weekDateLabel("2026-10-12")).toBe("12 octobre 2026");
    expect(weekDateLabel("autre")).toBe("autre");
  });
});

describe("avant / après", () => {
  it("formate nombres, unités et textes", () => {
    expect(nbsp(formatDetailValue(320, "clic"))).toBe("320 clics");
    expect(nbsp(formatDetailValue(1, "place"))).toBe("1re place"); // un rang, pas une quantité
    expect(nbsp(formatDetailValue(8, "place"))).toBe("8e place");
    expect(nbsp(formatDetailValue(44, "%"))).toBe("44 %");
    expect(formatDetailValue("503")).toBe("503");
    expect(formatDetailValue(null)).toBe("—");
    expect(formatDetailValue(undefined)).toBe("—");
    expect(formatDetailValue(true)).toBe("oui");
    expect(nbsp(formatDetailValue(2140))).toBe("2 140");
  });
  it("beforeAfterText et currentDetailText", () => {
    expect(beforeAfterText({})).toBeNull();
    expect(beforeAfterText({ before: 4, after: 12 })).toEqual({ before: "4", after: "12" });
    expect(beforeAfterText({ after: 8 })).toEqual({ before: "—", after: "8" });
    expect(beforeAfterText({ before: 5, after: null, unit: "place" })?.after).toBe("Hors top 100");
    expect(currentDetailText({ after: 12 })).toBeNull();
    expect(currentDetailText({ after: 12, current: 12 })).toBeNull();
    expect(nbsp(currentDetailText({ after: 12, current: 18, unit: "place" }) ?? "")).toBe("18e place");
    expect(currentDetailText({ after: 12, current: null, unit: "place" })).toBe("Hors top 100");
  });
  it("batchKeywordsPreview", () => {
    expect(batchKeywordsPreview([])).toBeNull();
    expect(
      batchKeywordsPreview([
        { label: "a", query: "a" },
        { label: "b", query: "b" },
        { label: "c", query: "c" },
      ], 2),
    ).toBe("a, b +1 autre");
  });
  it("hasDetail", () => {
    expect(hasDetail({ detail: {} })).toBe(false);
    expect(hasDetail({ detail: { note: "x" } })).toBe(true);
    // Les semaines sont déjà dans la carte : seules, elles ne donnent rien à déplier.
    expect(hasDetail({ detail: { beforeWeek: "2026-10-12", weekStart: "2026-10-19" } })).toBe(false);
    expect(hasDetail({ detail: { current: 15 } })).toBe(true);
    expect(hasDetail({ detail: { items: [{ label: "a" }] } })).toBe(true);
  });
});

describe("liste locale", () => {
  const older = alert({ id: "old", lastSeenAt: "2026-10-01T00:00:00.000Z" });
  const newer = alert({ id: "new", lastSeenAt: "2026-10-20T00:00:00.000Z" });
  it("upsertAlert remplace ou réinsère dans l'ordre", () => {
    expect(upsertAlert([older], { ...older, title: "z" })[0].title).toBe("z");
    expect(upsertAlert([older], newer).map((a) => a.id)).toEqual(["new", "old"]);
  });
  it("upsertAlert suit l'ordre du serveur : statut, gravité, puis date", () => {
    const resolved = alert({ id: "r", status: "RESOLVED", severity: "critical", lastSeenAt: "2026-10-22T00:00:00.000Z" });
    const infoOpen = alert({ id: "i", status: "OPEN", severity: "info", lastSeenAt: "2026-10-22T00:00:00.000Z" });
    const critOpen = alert({ id: "c", status: "OPEN", severity: "critical", lastSeenAt: "2026-10-01T00:00:00.000Z" });
    expect(upsertAlert([resolved, infoOpen], critOpen).map((a) => a.id)).toEqual(["c", "i", "r"]);
  });
  it("alertObjectLink encode l'identifiant du site", () => {
    expect(alertObjectLink({ kind: "traffic_drop", detail: {} }, "a/b c").href).toBe("/seo/a%2Fb%20c/trafic");
  });
  it("statut optimiste : resolvedAt posé puis effacé, autoResolved remis à faux", () => {
    const r = withOptimisticStatus(alert({ autoResolved: true }), "RESOLVED", NOW);
    expect(r).toMatchObject({ status: "RESOLVED", resolvedAt: NOW.toISOString(), autoResolved: false });
    expect(withOptimisticStatus(r, "OPEN", NOW).resolvedAt).toBeNull();
  });
});
