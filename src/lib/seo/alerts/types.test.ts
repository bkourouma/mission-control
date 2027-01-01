import { describe, expect, it } from "vitest";
import {
  ALERT_KINDS,
  ALERT_KIND_LABELS,
  ALERT_KIND_SWITCH,
  ALERT_SWITCH_KEYS,
  ALERT_SWITCH_TEXTS,
  DEFAULT_ALERT_KINDS,
  DEFAULT_SITE_ALERT_SETTINGS,
  MAX_ALERT_RULES_PER_SITE,
  alertDetailSchema,
  alertListQuerySchema,
  alertRuleCreateSchema,
  alertRuleUpdateSchema,
  alertStatusUpdateSchema,
  canAddAlertRule,
  cannibalisationKey,
  competitorAheadKey,
  countsAsOpen,
  customAlertKey,
  describeAlertRule,
  digestKey,
  disabledAlertKinds,
  isAlertKind,
  isAlertKindDisabled,
  isSilentAlert,
  SILENT_ALERT_WHERE,
  isDefaultAlertKind,
  keyPart,
  leaveTop10Key,
  newBlockingIssueKey,
  newKeywordsKey,
  pageErrorKey,
  parseAlertDetail,
  positionDropBatchKey,
  positionDropKey,
  serializeAlertDetail,
  siteAlertSettingsSchema,
  siteAlertSettingsUpdateSchema,
  taskReminderKey,
  trafficDropKey,
} from "./types";

describe("alertes jamais poussées (ni WhatsApp ni e-mail)", () => {
  it("seule la hausse inhabituelle du trafic (variation en information) est concernée", () => {
    expect(SILENT_ALERT_WHERE).toEqual({ kind: "traffic_anomaly", severity: "info" });
    expect(isSilentAlert({ kind: "traffic_anomaly", severity: "info" })).toBe(true);
    for (const severity of ["warning", "critical"]) expect(isSilentAlert({ kind: "traffic_anomaly", severity })).toBe(false);
    for (const kind of ALERT_KINDS.filter((k) => k !== "traffic_anomaly")) expect(isSilentAlert({ kind, severity: "info" })).toBe(false);
  });
  it("le libellé de l'interrupteur dit ce qui est envoyé", () => {
    expect(ALERT_SWITCH_TEXTS.trafficDrop.description).toContain("Seules les baisses sont envoyées par WhatsApp et par e-mail");
  });
});

describe("constantes des alertes", () => {
  it("compte 11 types par défaut, plus custom et digest", () => {
    expect(DEFAULT_ALERT_KINDS).toHaveLength(11);
    expect([...ALERT_KINDS]).toEqual([...DEFAULT_ALERT_KINDS, "custom", "digest"]);
    expect(DEFAULT_ALERT_KINDS).toContain("position_drop_batch");
  });

  it("donne un libellé français non vide à chaque type", () => {
    for (const kind of ALERT_KINDS) expect(ALERT_KIND_LABELS[kind].length).toBeGreaterThan(0);
    expect(Object.keys(ALERT_KIND_LABELS).sort()).toEqual([...ALERT_KINDS].sort());
  });

  it("associe chaque type (sauf custom) à un interrupteur existant", () => {
    expect(Object.keys(ALERT_KIND_SWITCH).sort()).toEqual(ALERT_KINDS.filter((k) => k !== "custom").sort());
    for (const sw of Object.values(ALERT_KIND_SWITCH)) expect(ALERT_SWITCH_KEYS).toContain(sw);
  });

  it("n'associe pas deux types au même interrupteur", () => {
    // Exceptions voulues (schéma figé) : la variation inhabituelle partage l'interrupteur de la baisse de trafic, la page
    // non indexée celui de la page en erreur, et la chute groupée celui de la chute de position.
    const values = Object.entries(ALERT_KIND_SWITCH)
      .filter(([k]) => k !== "traffic_anomaly" && k !== "page_not_indexed" && k !== "position_drop_batch")
      .map(([, v]) => v);
    expect(new Set(values).size).toBe(values.length);
    expect(ALERT_KIND_SWITCH.traffic_anomaly).toBe(ALERT_KIND_SWITCH.traffic_drop);
    expect(ALERT_KIND_SWITCH.page_not_indexed).toBe(ALERT_KIND_SWITCH.page_error);
    expect(ALERT_KIND_SWITCH.position_drop_batch).toBe(ALERT_KIND_SWITCH.position_drop);
  });

  it("fournit un libellé et une description pour chaque interrupteur", () => {
    expect(Object.keys(ALERT_SWITCH_TEXTS).sort()).toEqual([...ALERT_SWITCH_KEYS].sort());
    for (const key of ALERT_SWITCH_KEYS) {
      expect(ALERT_SWITCH_TEXTS[key].label.length).toBeGreaterThan(0);
      expect(ALERT_SWITCH_TEXTS[key].description.length).toBeGreaterThan(0);
    }
  });

  it("les réglages par défaut passent le schéma complet", () => {
    expect(siteAlertSettingsSchema.safeParse(DEFAULT_SITE_ALERT_SETTINGS).success).toBe(true);
  });

  it("les réglages par défaut suivent le cahier des charges", () => {
    expect(DEFAULT_SITE_ALERT_SETTINGS).toMatchObject({
      positionDropPlaces: 5,
      cannibalisation: true,
      cannibalisationPlaces: 10,
      trafficDropPct: 30,
      trafficMinClicks: 20,
      newKeywordMinImpressions: 10,
      priorityTag: "prioritaire",
      enabled: true,
    });
    for (const key of ALERT_SWITCH_KEYS) expect(DEFAULT_SITE_ALERT_SETTINGS[key]).toBe(true);
  });

  it("isAlertKind reconnaît les types connus seulement", () => {
    for (const kind of ALERT_KINDS) expect(isAlertKind(kind)).toBe(true);
    expect(isAlertKind("inconnu")).toBe(false);
    expect(isAlertKind(42)).toBe(false);
    expect(isAlertKind(null)).toBe(false);
    expect(isAlertKind(undefined)).toBe(false);
  });

  it("isDefaultAlertKind exclut custom et digest", () => {
    for (const kind of DEFAULT_ALERT_KINDS) expect(isDefaultAlertKind(kind)).toBe(true);
    expect(isDefaultAlertKind("custom")).toBe(false);
    expect(isDefaultAlertKind("digest")).toBe(false);
    expect(isDefaultAlertKind("autre")).toBe(false);
  });

  it("disabledAlertKinds et isAlertKindDisabled reflètent les réglages (dont interrupteur global et partagés)", () => {
    expect(disabledAlertKinds(DEFAULT_SITE_ALERT_SETTINGS)).toEqual([]);
    const noLeave = { ...DEFAULT_SITE_ALERT_SETTINGS, leaveTop10: false };
    expect(disabledAlertKinds(noLeave)).toEqual(["leave_top10"]);
    expect(isAlertKindDisabled("leave_top10", noLeave)).toBe(true);
    expect(isAlertKindDisabled("position_drop", noLeave)).toBe(false);
    expect(isAlertKindDisabled("custom", noLeave)).toBe(false);

    const sharedOff = { ...DEFAULT_SITE_ALERT_SETTINGS, pageError: false, trafficDrop: false, positionDrop: false };
    expect(disabledAlertKinds(sharedOff).sort()).toEqual([
      "page_error",
      "page_not_indexed",
      "position_drop",
      "position_drop_batch",
      "traffic_anomaly",
      "traffic_drop",
    ]);

    const allOff = { ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false };
    expect(disabledAlertKinds(allOff)).toEqual([...ALERT_KINDS]);
    expect(isAlertKindDisabled("custom", allOff)).toBe(true);
  });
});

describe("siteAlertSettingsUpdateSchema", () => {
  it("accepte une mise à jour partielle", () => {
    const r = siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 8 });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toEqual({ positionDropPlaces: 8 });
  });

  it("refuse un objet vide", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("refuse un champ inconnu", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 5, truc: 1 }).success).toBe(false);
  });

  it("borne les places de la cannibalisation de 1 à 100", () => {
    for (const [v, ok] of [[0, false], [1, true], [10, true], [100, true], [101, false], [2.5, false]] as const) {
      expect(siteAlertSettingsUpdateSchema.safeParse({ cannibalisationPlaces: v }).success).toBe(ok);
    }
    expect(siteAlertSettingsUpdateSchema.safeParse({ cannibalisation: false }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ cannibalisation: "oui" }).success).toBe(false);
  });

  it("borne les places de 1 à 100", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 0 }).success).toBe(false);
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 1 }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 100 }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 101 }).success).toBe(false);
  });

  it("borne le pourcentage de 1 à 100", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ trafficDropPct: 0 }).success).toBe(false);
    expect(siteAlertSettingsUpdateSchema.safeParse({ trafficDropPct: 1 }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ trafficDropPct: 100 }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ trafficDropPct: 101 }).success).toBe(false);
  });

  it("borne les clics et les impressions de 0 à 1 000 000", () => {
    for (const field of ["trafficMinClicks", "newKeywordMinImpressions"] as const) {
      expect(siteAlertSettingsUpdateSchema.safeParse({ [field]: -1 }).success).toBe(false);
      expect(siteAlertSettingsUpdateSchema.safeParse({ [field]: 0 }).success).toBe(true);
      expect(siteAlertSettingsUpdateSchema.safeParse({ [field]: 1_000_000 }).success).toBe(true);
      expect(siteAlertSettingsUpdateSchema.safeParse({ [field]: 1_000_001 }).success).toBe(false);
    }
  });

  it("refuse les nombres non entiers", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ positionDropPlaces: 2.5 }).success).toBe(false);
    expect(siteAlertSettingsUpdateSchema.safeParse({ trafficMinClicks: 10.1 }).success).toBe(false);
  });

  it("rogne l'étiquette et la met en minuscules", () => {
    const r = siteAlertSettingsUpdateSchema.safeParse({ priorityTag: "  Prioritaire  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.priorityTag).toBe("prioritaire");
  });

  it("refuse une étiquette vide, blanche ou de plus de 40 caractères", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ priorityTag: "" }).success).toBe(false);
    expect(siteAlertSettingsUpdateSchema.safeParse({ priorityTag: "   " }).success).toBe(false);
    expect(siteAlertSettingsUpdateSchema.safeParse({ priorityTag: "a".repeat(40) }).success).toBe(true);
    expect(siteAlertSettingsUpdateSchema.safeParse({ priorityTag: "a".repeat(41) }).success).toBe(false);
  });

  it("refuse un interrupteur qui n'est pas un booléen", () => {
    expect(siteAlertSettingsUpdateSchema.safeParse({ pageError: "oui" }).success).toBe(false);
  });
});

describe("règles personnalisées", () => {
  it("limite à 10 règles par site", () => {
    expect(MAX_ALERT_RULES_PER_SITE).toBe(10);
  });

  it("canAddAlertRule accepte de 0 à 9 règles existantes", () => {
    for (let n = 0; n <= 9; n++) expect(canAddAlertRule(n)).toBe(true);
  });

  it("canAddAlertRule refuse 10 et plus, les négatifs et les non entiers", () => {
    expect(canAddAlertRule(10)).toBe(false);
    expect(canAddAlertRule(11)).toBe(false);
    expect(canAddAlertRule(-1)).toBe(false);
    expect(canAddAlertRule(2.5)).toBe(false);
    expect(canAddAlertRule(Number.NaN)).toBe(false);
    expect(canAddAlertRule(Number.POSITIVE_INFINITY)).toBe(false);
  });

  const base = { name: "Ma règle", condition: "drop", threshold: 5 } as const;

  describe("alertRuleCreateSchema", () => {
    it("accepte une cible mot-clé avec keywordId", () => {
      const r = alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "kw1" });
      expect(r.success).toBe(true);
    });

    it("refuse une cible mot-clé sans keywordId", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "keyword" }).success).toBe(false);
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: null }).success).toBe(false);
    });

    it("refuse une cible mot-clé qui porte aussi une étiquette", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "kw1", tag: "vip" }).success).toBe(false);
    });

    it("accepte une cible étiquette et la met en minuscules", () => {
      const r = alertRuleCreateSchema.safeParse({ ...base, target: "tag", tag: " VIP " });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.tag).toBe("vip");
    });

    it("refuse une cible étiquette sans étiquette", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "tag" }).success).toBe(false);
    });

    it("refuse une cible étiquette qui porte aussi un keywordId", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "tag", tag: "vip", keywordId: "kw1" }).success).toBe(false);
    });

    it("refuse une cible inconnue", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "page", keywordId: "kw1" }).success).toBe(false);
    });

    it("accepte les 4 conditions et refuse les autres", () => {
      for (const condition of ["drop", "gain", "enter_top", "leave_top"]) {
        expect(alertRuleCreateSchema.safeParse({ ...base, condition, target: "keyword", keywordId: "k" }).success).toBe(true);
      }
      expect(alertRuleCreateSchema.safeParse({ ...base, condition: "stable", target: "keyword", keywordId: "k" }).success).toBe(false);
    });

    it("borne le seuil de 1 à 100 et refuse les non entiers", () => {
      const ok = (threshold: number) => alertRuleCreateSchema.safeParse({ ...base, threshold, target: "keyword", keywordId: "k" }).success;
      expect(ok(0)).toBe(false);
      expect(ok(1)).toBe(true);
      expect(ok(100)).toBe(true);
      expect(ok(101)).toBe(false);
      expect(ok(1.5)).toBe(false);
    });

    it("accepte l'appareil desktop, mobile, null ou absent", () => {
      const parse = (extra: object) => alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "k", ...extra });
      expect(parse({ device: "desktop" }).success).toBe(true);
      expect(parse({ device: "mobile" }).success).toBe(true);
      expect(parse({ device: null }).success).toBe(true);
      expect(parse({}).success).toBe(true);
      expect(parse({ device: "tablet" }).success).toBe(false);
    });

    it("refuse un nom vide, blanc ou de plus de 80 caractères", () => {
      const parse = (name: string) => alertRuleCreateSchema.safeParse({ ...base, name, target: "keyword", keywordId: "k" }).success;
      expect(parse("")).toBe(false);
      expect(parse("   ")).toBe(false);
      expect(parse("a".repeat(80))).toBe(true);
      expect(parse("a".repeat(81))).toBe(false);
    });

    it("active la règle par défaut", () => {
      const r = alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "k" });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.enabled).toBe(true);
    });

    it("garde enabled=false quand il est fourni", () => {
      const r = alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "k", enabled: false });
      expect(r.success && r.data.enabled).toBe(false);
    });

    it("refuse un champ inconnu", () => {
      expect(alertRuleCreateSchema.safeParse({ ...base, target: "keyword", keywordId: "k", truc: 1 }).success).toBe(false);
    });
  });

  describe("alertRuleUpdateSchema", () => {
    it("accepte une mise à jour partielle", () => {
      expect(alertRuleUpdateSchema.safeParse({ threshold: 7 }).success).toBe(true);
      expect(alertRuleUpdateSchema.safeParse({ enabled: false }).success).toBe(true);
    });

    it("refuse un objet vide", () => {
      expect(alertRuleUpdateSchema.safeParse({}).success).toBe(false);
    });

    it("refuse un changement de cible sans le champ associé", () => {
      expect(alertRuleUpdateSchema.safeParse({ target: "keyword" }).success).toBe(false);
      expect(alertRuleUpdateSchema.safeParse({ target: "tag" }).success).toBe(false);
    });

    it("accepte un changement de cible cohérent", () => {
      expect(alertRuleUpdateSchema.safeParse({ target: "keyword", keywordId: "kw2", tag: null }).success).toBe(true);
      expect(alertRuleUpdateSchema.safeParse({ target: "tag", tag: "Vip", keywordId: null }).success).toBe(true);
    });

    it("refuse un changement de cible incohérent", () => {
      expect(alertRuleUpdateSchema.safeParse({ target: "tag", keywordId: "kw1" }).success).toBe(false);
      expect(alertRuleUpdateSchema.safeParse({ target: "keyword", tag: "vip" }).success).toBe(false);
    });

    it("refuse un champ inconnu", () => {
      expect(alertRuleUpdateSchema.safeParse({ truc: 1 }).success).toBe(false);
    });
  });

  describe("describeAlertRule", () => {
    it("accorde « place » au singulier et au pluriel", () => {
      expect(describeAlertRule({ condition: "drop", threshold: 1, device: null })).toBe("Perd 1 place ou plus");
      expect(describeAlertRule({ condition: "drop", threshold: 5, device: null })).toBe("Perd 5 places ou plus");
      expect(describeAlertRule({ condition: "gain", threshold: 1, device: null })).toBe("Gagne 1 place ou plus");
      expect(describeAlertRule({ condition: "gain", threshold: 3, device: null })).toBe("Gagne 3 places ou plus");
    });

    it("décrit les conditions de top N", () => {
      expect(describeAlertRule({ condition: "enter_top", threshold: 10, device: null })).toBe("Entre dans le top 10");
      expect(describeAlertRule({ condition: "leave_top", threshold: 3, device: null })).toBe("Sort du top 3");
    });

    it("ajoute l'appareil entre parenthèses", () => {
      expect(describeAlertRule({ condition: "drop", threshold: 5, device: "mobile" })).toBe("Perd 5 places ou plus (mobile)");
      expect(describeAlertRule({ condition: "enter_top", threshold: 10, device: "desktop" })).toBe("Entre dans le top 10 (ordinateur)");
    });
  });
});

describe("détail d'une alerte", () => {
  it("alertDetailSchema accepte un cas nominal", () => {
    const r = alertDetailSchema.safeParse({
      before: 4,
      after: 12,
      beforeWeek: "2026-10-12",
      weekStart: "2026-10-19",
      unit: "place",
      device: "mobile",
      page: "/a",
      keyword: "seo",
      note: "x",
    });
    expect(r.success).toBe(true);
    expect(alertDetailSchema.safeParse({ beforeWeek: "pas-une-date" }).success).toBe(false);
    expect(alertDetailSchema.safeParse({ weekStart: "2026/10/19" }).success).toBe(false);
  });

  it("alertDetailSchema accepte un objet vide et des valeurs null", () => {
    expect(alertDetailSchema.safeParse({}).success).toBe(true);
    expect(alertDetailSchema.safeParse({ before: null, after: null }).success).toBe(true);
  });

  it("alertDetailSchema accepte des items avec avant / après", () => {
    const r = alertDetailSchema.safeParse({ items: [{ label: "mot", before: null, after: 3 }, { label: "autre" }] });
    expect(r.success).toBe(true);
  });

  it("alertDetailSchema refuse un champ inconnu, au premier niveau et dans un item", () => {
    expect(alertDetailSchema.safeParse({ truc: 1 }).success).toBe(false);
    expect(alertDetailSchema.safeParse({ items: [{ label: "a", truc: 1 }] }).success).toBe(false);
  });

  it("alertDetailSchema refuse plus de 50 items, un appareil inconnu et un nombre infini", () => {
    expect(alertDetailSchema.safeParse({ items: Array.from({ length: 51 }, () => ({ label: "a" })) }).success).toBe(false);
    expect(alertDetailSchema.safeParse({ device: "tablet" }).success).toBe(false);
    expect(alertDetailSchema.safeParse({ before: Number.POSITIVE_INFINITY }).success).toBe(false);
  });

  it("parseAlertDetail renvoie {} pour null, undefined et texte vide", () => {
    expect(parseAlertDetail(null)).toEqual({});
    expect(parseAlertDetail(undefined)).toEqual({});
    expect(parseAlertDetail("")).toEqual({});
  });

  it("parseAlertDetail renvoie {} pour un JSON invalide ou hors format, sans lever", () => {
    expect(() => parseAlertDetail("{pas du json")).not.toThrow();
    expect(parseAlertDetail("{pas du json")).toEqual({});
    expect(parseAlertDetail('{"truc":1}')).toEqual({});
    expect(parseAlertDetail("[1,2]")).toEqual({});
    expect(parseAlertDetail("42")).toEqual({});
    expect(parseAlertDetail("null")).toEqual({});
  });

  it("parseAlertDetail lit un détail valide", () => {
    expect(parseAlertDetail('{"before":4,"after":12,"unit":"place"}')).toEqual({ before: 4, after: 12, unit: "place" });
  });

  it("serializeAlertDetail fait un aller-retour", () => {
    const detail = { before: 320, after: 180, unit: "clic", items: [{ label: "a", before: 1, after: null }] };
    expect(parseAlertDetail(serializeAlertDetail(detail))).toEqual(detail);
  });

  it("serializeAlertDetail lève si le détail est hors format", () => {
    expect(() => serializeAlertDetail({ truc: 1 } as never)).toThrow();
    expect(() => serializeAlertDetail({ unit: "x".repeat(21) })).toThrow();
  });

  it("alertStatusUpdateSchema accepte les 3 statuts et refuse le reste", () => {
    for (const status of ["OPEN", "SEEN", "RESOLVED"]) expect(alertStatusUpdateSchema.safeParse({ status }).success).toBe(true);
    expect(alertStatusUpdateSchema.safeParse({ status: "open" }).success).toBe(false);
    expect(alertStatusUpdateSchema.safeParse({}).success).toBe(false);
    expect(alertStatusUpdateSchema.safeParse({ status: "OPEN", truc: 1 }).success).toBe(false);
  });

  describe("alertListQuerySchema", () => {
    it("applique limit=100 par défaut", () => {
      const r = alertListQuerySchema.safeParse({});
      expect(r.success && r.data.limit).toBe(100);
    });

    it("convertit « 50 » en 50", () => {
      const r = alertListQuerySchema.safeParse({ limit: "50" });
      expect(r.success && r.data.limit).toBe(50);
    });

    it("refuse limit 0 et 201, accepte 1 et 200", () => {
      expect(alertListQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
      expect(alertListQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
      expect(alertListQuerySchema.safeParse({ limit: 1 }).success).toBe(true);
      expect(alertListQuerySchema.safeParse({ limit: 200 }).success).toBe(true);
    });

    it("refuse les valeurs inconnues", () => {
      expect(alertListQuerySchema.safeParse({ status: "CLOSED" }).success).toBe(false);
      expect(alertListQuerySchema.safeParse({ kind: "inconnu" }).success).toBe(false);
      expect(alertListQuerySchema.safeParse({ severity: "grave" }).success).toBe(false);
      expect(alertListQuerySchema.safeParse({ truc: 1 }).success).toBe(false);
    });

    it("accepte des filtres valides", () => {
      expect(alertListQuerySchema.safeParse({ status: "OPEN", kind: "custom", severity: "critical" }).success).toBe(true);
    });
  });

  it("countsAsOpen ne compte que les alertes ouvertes", () => {
    expect(countsAsOpen("OPEN")).toBe(true);
    expect(countsAsOpen("SEEN")).toBe(false);
    expect(countsAsOpen("RESOLVED")).toBe(false);
  });
});

describe("clés de dédoublonnage", () => {
  describe("keyPart", () => {
    it("encode « : », « / » et les espaces", () => {
      expect(keyPart("a:b/c d")).toBe("a%3Ab%2Fc%20d");
    });

    it("met en minuscules et rogne les bords", () => {
      expect(keyPart("  ABC  ")).toBe("abc");
    });

    it("ne laisse jamais de « : »", () => {
      for (const v of [":", "::", "http://x.fr:8080/a:b", "a:b:c", " : ", "%3A", "é:è", "x:\n:y"]) {
        expect(keyPart(v)).not.toContain(":");
      }
    });

    it("encode aussi les caractères que encodeURIComponent laisse passer", () => {
      expect(keyPart("a!b'c(d)e*f")).toBe("a%21b%27c%28d%29e%2Af");
    });

    it("donne la même sortie pour deux URL qui ne diffèrent que par la casse ou les bords", () => {
      expect(keyPart("https://Exemple.fr/Page")).toBe(keyPart("  https://exemple.fr/page "));
    });

    it("donne des sorties différentes pour des valeurs différentes", () => {
      expect(keyPart("https://exemple.fr/a")).not.toBe(keyPart("https://exemple.fr/b"));
      expect(keyPart("a b")).not.toBe(keyPart("a%20b"));
    });
  });

  const w = "2026-10-19";

  describe("pageErrorKey", () => {
    const o = { siteId: "s1", url: "https://Exemple.fr/Page", since: "2026-10-20" };
    it("donne la clé attendue", () => {
      expect(pageErrorKey(o)).toBe("seo:page_error:s1:https%3A%2F%2Fexemple.fr%2Fpage:2026-10-20");
    });
    it("est déterministe et change avec chaque paramètre", () => {
      expect(pageErrorKey({ ...o })).toBe(pageErrorKey(o));
      expect(pageErrorKey({ ...o, siteId: "s2" })).not.toBe(pageErrorKey(o));
      expect(pageErrorKey({ ...o, url: "https://exemple.fr/autre" })).not.toBe(pageErrorKey(o));
      expect(pageErrorKey({ ...o, since: "2026-10-21" })).not.toBe(pageErrorKey(o));
    });
    it("ignore la casse et les espaces aux bords de l'URL", () => {
      expect(pageErrorKey({ ...o, url: "  HTTPS://EXEMPLE.FR/PAGE " })).toBe(pageErrorKey(o));
    });
    it("ne contient que 4 « : » de structure, même avec une URL piégée", () => {
      const key = pageErrorKey({ ...o, url: "x:2026-10-20:y" });
      expect(key.split(":")).toHaveLength(5);
    });
    it("une URL contenant « : » ne fabrique pas la clé d'une autre page", () => {
      const piege = pageErrorKey({ siteId: "s1", url: "a:2026-10-20", since: "2026-10-21" });
      expect(piege).not.toBe(pageErrorKey({ siteId: "s1", url: "a", since: "2026-10-20" }));
      expect(piege.startsWith("seo:page_error:s1:")).toBe(true);
    });
  });

  describe("positionDropKey", () => {
    const o = { siteId: "s1", keywordId: "k1", device: "mobile" as const, weekStart: w };
    it("donne la clé attendue", () => {
      expect(positionDropKey(o)).toBe("seo:position_drop:s1:k1:mobile:2026-10-19");
    });
    it("est déterministe et change avec chaque paramètre", () => {
      expect(positionDropKey({ ...o })).toBe(positionDropKey(o));
      expect(positionDropKey({ ...o, siteId: "s2" })).not.toBe(positionDropKey(o));
      expect(positionDropKey({ ...o, keywordId: "k2" })).not.toBe(positionDropKey(o));
      expect(positionDropKey({ ...o, device: "desktop" })).not.toBe(positionDropKey(o));
      expect(positionDropKey({ ...o, weekStart: "2026-10-26" })).not.toBe(positionDropKey(o));
    });
  });

  describe("positionDropBatchKey", () => {
    const o = { siteId: "s1", device: "mobile" as const, weekStart: w };
    it("donne la clé attendue et change avec chaque paramètre", () => {
      expect(positionDropBatchKey(o)).toBe("seo:position_drop_batch:s1:mobile:2026-10-19");
      expect(positionDropBatchKey({ ...o, siteId: "s2" })).not.toBe(positionDropBatchKey(o));
      expect(positionDropBatchKey({ ...o, device: "desktop" })).not.toBe(positionDropBatchKey(o));
      expect(positionDropBatchKey({ ...o, weekStart: "2026-10-26" })).not.toBe(positionDropBatchKey(o));
    });
  });

  describe("leaveTop10Key", () => {
    const o = { siteId: "s1", keywordId: "k1", device: "desktop" as const, weekStart: w };
    it("donne la clé attendue", () => {
      expect(leaveTop10Key(o)).toBe("seo:leave_top10:s1:k1:desktop:2026-10-19");
    });
    it("change avec chaque paramètre et diffère de la chute de position", () => {
      expect(leaveTop10Key({ ...o })).toBe(leaveTop10Key(o));
      expect(leaveTop10Key({ ...o, siteId: "s2" })).not.toBe(leaveTop10Key(o));
      expect(leaveTop10Key({ ...o, keywordId: "k2" })).not.toBe(leaveTop10Key(o));
      expect(leaveTop10Key({ ...o, device: "mobile" })).not.toBe(leaveTop10Key(o));
      expect(leaveTop10Key({ ...o, weekStart: "2026-10-26" })).not.toBe(leaveTop10Key(o));
      expect(leaveTop10Key(o)).not.toBe(positionDropKey(o));
    });
  });

  describe("cannibalisationKey", () => {
    const o = { siteId: "s1", keywordId: "k1", device: "mobile" as const, changeDate: "2026-11-30" };
    it("donne la clé attendue, sans « : » dans les morceaux variables", () => {
      expect(cannibalisationKey(o)).toBe("seo:cannibalisation:s1:k1:mobile:2026-11-30");
      expect(cannibalisationKey(o).split(":")).toHaveLength(6);
    });
    it("est stable et change avec chaque paramètre", () => {
      expect(cannibalisationKey({ ...o })).toBe(cannibalisationKey(o));
      expect(cannibalisationKey({ ...o, siteId: "s2" })).not.toBe(cannibalisationKey(o));
      expect(cannibalisationKey({ ...o, keywordId: "k2" })).not.toBe(cannibalisationKey(o));
      expect(cannibalisationKey({ ...o, device: "desktop" })).not.toBe(cannibalisationKey(o));
      expect(cannibalisationKey({ ...o, changeDate: "2026-12-07" })).not.toBe(cannibalisationKey(o));
    });
  });

  describe("competitorAheadKey", () => {
    const o = { siteId: "s1", keywordId: "k1", device: "mobile" as const, domain: "Concurrent.COM", weekStart: w };
    it("donne la clé attendue", () => {
      expect(competitorAheadKey(o)).toBe("seo:competitor_ahead:s1:k1:mobile:concurrent.com:2026-10-19");
    });
    it("change avec chaque paramètre", () => {
      expect(competitorAheadKey({ ...o })).toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, siteId: "s2" })).not.toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, keywordId: "k2" })).not.toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, device: "desktop" })).not.toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, domain: "autre.com" })).not.toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, weekStart: "2026-10-26" })).not.toBe(competitorAheadKey(o));
    });
    it("ignore la casse du domaine et encode un « : » (port)", () => {
      expect(competitorAheadKey({ ...o, domain: " concurrent.com " })).toBe(competitorAheadKey(o));
      expect(competitorAheadKey({ ...o, domain: "x.com:8080" }).split(":")).toHaveLength(7);
    });
  });

  describe("clés par site et par semaine", () => {
    it("newKeywordsKey", () => {
      expect(newKeywordsKey({ siteId: "s1", weekStart: w })).toBe("seo:new_keywords:s1:2026-10-19");
      expect(newKeywordsKey({ siteId: "s2", weekStart: w })).not.toBe(newKeywordsKey({ siteId: "s1", weekStart: w }));
      expect(newKeywordsKey({ siteId: "s1", weekStart: "2026-10-26" })).not.toBe(newKeywordsKey({ siteId: "s1", weekStart: w }));
    });
    it("trafficDropKey", () => {
      expect(trafficDropKey({ siteId: "s1", weekStart: w })).toBe("seo:traffic_drop:s1:2026-10-19");
      expect(trafficDropKey({ siteId: "s2", weekStart: w })).not.toBe(trafficDropKey({ siteId: "s1", weekStart: w }));
      expect(trafficDropKey({ siteId: "s1", weekStart: "2026-10-26" })).not.toBe(trafficDropKey({ siteId: "s1", weekStart: w }));
    });
    it("digestKey", () => {
      expect(digestKey({ siteId: "s1", weekStart: w })).toBe("seo:digest:s1:2026-10-19");
      expect(digestKey({ siteId: "s2", weekStart: w })).not.toBe(digestKey({ siteId: "s1", weekStart: w }));
      expect(digestKey({ siteId: "s1", weekStart: "2026-10-26" })).not.toBe(digestKey({ siteId: "s1", weekStart: w }));
    });
    it("trois clés distinctes pour un même site et une même semaine", () => {
      const o = { siteId: "s1", weekStart: w };
      expect(new Set([newKeywordsKey(o), trafficDropKey(o), digestKey(o)]).size).toBe(3);
    });
  });

  describe("newBlockingIssueKey", () => {
    const o = { siteId: "s1", auditId: "a1", checkId: "Missing:Title" };
    it("donne la clé attendue", () => {
      expect(newBlockingIssueKey(o)).toBe("seo:new_blocking_issue:s1:a1:missing%3Atitle");
    });
    it("change avec chaque paramètre", () => {
      expect(newBlockingIssueKey({ ...o })).toBe(newBlockingIssueKey(o));
      expect(newBlockingIssueKey({ ...o, siteId: "s2" })).not.toBe(newBlockingIssueKey(o));
      expect(newBlockingIssueKey({ ...o, auditId: "a2" })).not.toBe(newBlockingIssueKey(o));
      expect(newBlockingIssueKey({ ...o, checkId: "autre" })).not.toBe(newBlockingIssueKey(o));
    });
    it("un contrôle contenant « : » ne fabrique pas la clé d'un autre audit", () => {
      const piege = newBlockingIssueKey({ siteId: "s1", auditId: "a1", checkId: "x:a2:y" });
      expect(piege.split(":")).toHaveLength(5);
    });
  });

  describe("customAlertKey", () => {
    const o = { siteId: "s1", ruleId: "r1", keywordId: "k1", device: "desktop" as const, weekStart: w };
    it("donne la clé attendue", () => {
      expect(customAlertKey(o)).toBe("seo:custom:s1:r1:k1:desktop:2026-10-19");
    });
    it("change avec chaque paramètre", () => {
      expect(customAlertKey({ ...o })).toBe(customAlertKey(o));
      expect(customAlertKey({ ...o, siteId: "s2" })).not.toBe(customAlertKey(o));
      expect(customAlertKey({ ...o, ruleId: "r2" })).not.toBe(customAlertKey(o));
      expect(customAlertKey({ ...o, keywordId: "k2" })).not.toBe(customAlertKey(o));
      expect(customAlertKey({ ...o, device: "mobile" })).not.toBe(customAlertKey(o));
      expect(customAlertKey({ ...o, weekStart: "2026-10-26" })).not.toBe(customAlertKey(o));
    });
  });

  describe("taskReminderKey", () => {
    const o = { taskId: "t1", dueDate: "2026-10-30", phase: "due-soon" as const };
    it("donne les clés attendues", () => {
      expect(taskReminderKey(o)).toBe("seo:task_due_soon:t1:2026-10-30");
      expect(taskReminderKey({ ...o, phase: "overdue" })).toBe("seo:task_overdue:t1:2026-10-30");
    });
    it("diffère entre « due-soon » et « overdue »", () => {
      expect(taskReminderKey(o)).not.toBe(taskReminderKey({ ...o, phase: "overdue" }));
    });
    it("change si l'échéance ou la tâche change, identique sinon", () => {
      expect(taskReminderKey({ ...o })).toBe(taskReminderKey(o));
      expect(taskReminderKey({ ...o, dueDate: "2026-11-02" })).not.toBe(taskReminderKey(o));
      expect(taskReminderKey({ ...o, taskId: "t2" })).not.toBe(taskReminderKey(o));
    });
  });

  it("toutes les clés commencent par « seo: » et sont distinctes", () => {
    const keys = [
      pageErrorKey({ siteId: "s", url: "u", since: w }),
      positionDropKey({ siteId: "s", keywordId: "k", device: "mobile", weekStart: w }),
      positionDropBatchKey({ siteId: "s", device: "mobile", weekStart: w }),
      leaveTop10Key({ siteId: "s", keywordId: "k", device: "mobile", weekStart: w }),
      competitorAheadKey({ siteId: "s", keywordId: "k", device: "mobile", domain: "d", weekStart: w }),
      newKeywordsKey({ siteId: "s", weekStart: w }),
      trafficDropKey({ siteId: "s", weekStart: w }),
      newBlockingIssueKey({ siteId: "s", auditId: "a", checkId: "c" }),
      customAlertKey({ siteId: "s", ruleId: "r", keywordId: "k", device: "mobile", weekStart: w }),
      digestKey({ siteId: "s", weekStart: w }),
      taskReminderKey({ taskId: "t", dueDate: w, phase: "overdue" }),
    ];
    for (const k of keys) expect(k.startsWith("seo:")).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
