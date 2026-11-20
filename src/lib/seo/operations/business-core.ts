import { z } from "zod";
import type { Ga4Client } from "../ga4";
import { organicDimensionFilter } from "../ga4";
import { isIsoDate } from "../period";

export const BUSINESS_METRICS = [
  "QUALIFIED_LEADS",
  "SALES",
  "REGISTRATIONS",
  "ORGANIC_CONVERSIONS",
  "FORM_SUBMISSIONS",
] as const;

/** Exact declared country values only. Cities, regions and ambiguous labels remain unknown. */
export function normalizeCrmCountry(value: string | null | undefined): string {
  if (!value) return "";
  const names: Record<string, [string, string[]]> = {
    ci: ["civ", ["cote d'ivoire", "ivory coast"]],
    fr: ["fra", ["france"]],
    sn: ["sen", ["senegal"]],
    ml: ["mli", ["mali"]],
    bf: ["bfa", ["burkina faso"]],
    tg: ["tgo", ["togo"]],
    bj: ["ben", ["benin"]],
    gn: ["gin", ["guinee", "guinea"]],
    cm: ["cmr", ["cameroun", "cameroon"]],
    ga: ["gab", ["gabon"]],
    cd: [
      "cod",
      ["republique democratique du congo", "democratic republic of the congo"],
    ],
    cg: ["cog", ["republique du congo", "republic of the congo"]],
    gh: ["gha", ["ghana"]],
    ng: ["nga", ["nigeria"]],
    ke: ["ken", ["kenya"]],
    za: ["zaf", ["afrique du sud", "south africa"]],
    mg: ["mdg", ["madagascar"]],
    ma: ["mar", ["maroc", "morocco"]],
    dz: ["dza", ["algerie", "algeria"]],
    tn: ["tun", ["tunisie", "tunisia"]],
    us: ["usa", ["etats-unis", "united states", "united states of america"]],
    gb: ["gbr", ["royaume-uni", "united kingdom"]],
    ca: ["can", ["canada"]],
    be: ["bel", ["belgique", "belgium"]],
    ch: ["che", ["suisse", "switzerland"]],
    de: ["deu", ["allemagne", "germany"]],
    es: ["esp", ["espagne", "spain"]],
    it: ["ita", ["italie", "italy"]],
    pt: ["prt", ["portugal"]],
    jp: ["jpn", ["japon", "japan"]],
    cn: ["chn", ["chine", "china"]],
    in: ["ind", ["inde", "india"]],
    au: ["aus", ["australie", "australia"]],
    br: ["bra", ["bresil", "brazil"]],
    rw: ["rwa", ["rwanda"]],
    lr: ["lbr", ["liberia"]],
    sl: ["sle", ["sierra leone"]],
    ne: ["ner", ["niger"]],
    td: ["tcd", ["tchad", "chad"]],
    mr: ["mrt", ["mauritanie", "mauritania"]],
    mu: ["mus", ["maurice", "mauritius"]],
    sc: ["syc", ["seychelles"]],
    bi: ["bdi", ["burundi"]],
    et: ["eth", ["ethiopie", "ethiopia"]],
    eg: ["egy", ["egypte", "egypt"]],
    cv: ["cpv", ["cap-vert", "cape verde", "cabo verde"]],
    gw: ["gnb", ["guinee-bissau", "guinea-bissau"]],
    gq: ["gnq", ["guinee equatoriale", "equatorial guinea"]],
    cf: ["caf", ["republique centrafricaine", "central african republic"]],
    km: ["com", ["comores", "comoros"]],
    dj: ["dji", ["djibouti"]],
    st: ["stp", ["sao tome-et-principe", "sao tome and principe"]],
    mz: ["moz", ["mozambique"]],
    ao: ["ago", ["angola"]],
    bw: ["bwa", ["botswana"]],
    tz: ["tza", ["tanzanie", "tanzania"]],
    ug: ["uga", ["ouganda", "uganda"]],
    na: ["nam", ["namibie", "namibia"]],
    zm: ["zmb", ["zambie", "zambia"]],
    zw: ["zwe", ["zimbabwe"]],
  };
  const normalized = value
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ");
  for (const [alpha2, [alpha3, labels]] of Object.entries(names))
    if (
      normalized === alpha2 ||
      normalized === alpha3 ||
      labels.includes(normalized)
    )
      return alpha2;
  return "";
}
export const businessSourceSchema = z.object({
  kind: z.enum(["GA4", "WEBHOOK", "CRM"]),
  metric: z.enum(BUSINESS_METRICS),
  eventName: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_:*.-]+$/),
  definition: z.string().trim().min(20).max(2000),
  provenanceUrl: z
    .string()
    .url()
    .max(1000)
    .refine((raw) => {
      const u = new URL(raw);
      return u.protocol === "https:" && !u.username && !u.password && !u.search;
    }, "Source HTTPS sans identifiant ni paramètres requise"),
  reviewAt: z.coerce.date(),
  enabled: z.boolean().default(true),
});
const dimension = z.string().max(30).default("");
export const businessEventSchema = z
  .object({
    eventId: z.string().min(1).max(200),
    at: z.coerce.date(),
    pagePath: z
      .string()
      .max(1000)
      .default("")
      .refine(
        (p) =>
          p === "" ||
          (p.startsWith("/") && !p.startsWith("//") && !/[?#\\]/.test(p)),
      ),
    country: dimension.refine((p) => p === "" || /^[a-zA-Z]{2}$/.test(p)),
    language: dimension.refine(
      (p) => p === "" || /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(p),
    ),
    device: z.enum(["", "MOBILE", "DESKTOP", "TABLET"]).default(""),
    value: z.number().finite().nonnegative().nullable().default(null),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .default(null),
    isTest: z.boolean().default(false),
  })
  .strict()
  .refine(
    (e) => e.value === null || e.currency !== null,
    "Une valeur exige une devise",
  );

export interface BusinessAggregate {
  date: string;
  pagePath: string;
  country: string;
  language: string;
  device: string;
  count: number;
  value: number | null;
  currency: string | null;
}
export function sumMeasuredValues(
  rows: { value: number | null; currency: string | null }[],
) {
  const valued = rows.filter((r) => r.value !== null);
  const currencies = [...new Set(valued.map((r) => r.currency))];
  if (currencies.length !== 1 || !currencies[0])
    return {
      value: null,
      currency: null,
      limitations:
        currencies.length > 1
          ? ["BUSINESS_CURRENCY_MIXED"]
          : valued.length
            ? ["BUSINESS_CURRENCY_UNKNOWN"]
            : [],
    };
  return {
    value: valued.reduce((n, r) => n + (r.value ?? 0), 0),
    currency: currencies[0],
    limitations: [],
  };
}
interface Report {
  rows?: {
    dimensionValues?: { value?: string }[];
    metricValues?: { value?: string }[];
  }[];
  rowCount?: number;
  metadata?: {
    subjectToThresholding?: boolean;
    dataLossFromOtherRow?: boolean;
  };
}
/** A positive event observation may confirm an already-declared property. A filtered zero never does. */
export async function confirmDeclaredGa4Domain(
  client: Ga4Client,
  propertyId: string,
  domain: string,
  from: string,
  to: string,
) {
  if (!/^\d{1,20}$/.test(propertyId))
    throw new Error("Propriété GA4 invalide.");
  const report = await client.request<Report>(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      dateRanges: [{ startDate: from, endDate: to }],
      dimensions: [{ name: "hostName" }],
      metrics: [{ name: "eventCount" }],
      limit: 1000,
    },
  );
  const matching = (report.rows ?? []).filter(
    (r) =>
      r.dimensionValues?.[0]?.value?.toLowerCase() === domain.toLowerCase() &&
      Number(r.metricValues?.[0]?.value) > 0,
  );
  const count = matching.reduce(
    (n, r) => n + Number(r.metricValues?.[0]?.value ?? 0),
    0,
  );
  return Number.isFinite(count) && count > 0
    ? {
        source: "GA4_DATA_API_POSITIVE_HOSTNAME",
        propertyId,
        domain,
        from,
        to,
        eventCount: count,
      }
    : null;
}
/** Bounded report; absence of a row is zero only after a successful complete report. */
export async function fetchBusinessReport(
  client: Ga4Client,
  propertyId: string,
  eventName: string,
  from: string,
  to: string,
  domain: string,
): Promise<BusinessAggregate[]> {
  if (
    !/^\d{1,20}$/.test(propertyId) ||
    !isIsoDate(from) ||
    !isIsoDate(to) ||
    from > to
  )
    throw new Error("Propriété ou fenêtre métier invalide.");
  const all = eventName === "*";
  const host = domain.toLowerCase().replace(/^www\./, "");
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error("Domaine GA4 invalide.");
  const filters = [
    organicDimensionFilter(),
    {
      orGroup: {
        expressions: [host, `www.${host}`].map((value) => ({
          filter: {
            fieldName: "hostName",
            stringFilter: { matchType: "EXACT", value, caseSensitive: false },
          },
        })),
      },
    },
    ...(!all
      ? [
          {
            filter: {
              fieldName: "eventName",
              stringFilter: { matchType: "EXACT", value: eventName },
            },
          },
        ]
      : []),
  ];
  const output: BusinessAggregate[] = [];
  const limit = 1000;
  for (let page = 0, offset = 0; page < 5; page++) {
    const report = await client.request<Report>(
      `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
      {
        dateRanges: [{ startDate: from, endDate: to }],
        dimensions: [
          "date",
          "landingPage",
          "countryId",
          "languageCode",
          "deviceCategory",
        ].map((name) => ({ name })),
        metrics: [{ name: all ? "keyEvents" : "eventCount" }],
        dimensionFilter: { andGroup: { expressions: filters } },
        keepEmptyRows: true,
        limit,
        offset,
      },
    );
    if (
      report.metadata?.subjectToThresholding ||
      report.metadata?.dataLossFromOtherRow
    )
      throw new Error(
        "Rapport métier GA4 incomplet ou soumis aux seuils ; aucune valeur zéro déduite.",
      );
    const rows = report.rows ?? [];
    for (const row of rows) {
      const d = row.dimensionValues?.map((x) => x.value ?? "") ?? [];
      const date = `${d[0]?.slice(0, 4)}-${d[0]?.slice(4, 6)}-${d[0]?.slice(6, 8)}`;
      const count = Number(row.metricValues?.[0]?.value);
      if (
        !isIsoDate(date) ||
        date < from ||
        date > to ||
        !Number.isFinite(count) ||
        count < 0
      )
        throw new Error("Ligne métier GA4 invalide : rapport refusé.");
      const rawPath = d[1] ?? "";
      const pagePath =
        rawPath.startsWith("/") && !rawPath.startsWith("//")
          ? rawPath.split(/[?#]/)[0]
          : "";
      output.push({
        date,
        pagePath,
        country: /^[a-z]{2}$/i.test(d[2] ?? "") ? d[2].toLowerCase() : "",
        language: /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(d[3] ?? "")
          ? d[3].toLowerCase()
          : "",
        device: ["mobile", "desktop", "tablet"].includes(d[4])
          ? d[4].toUpperCase()
          : "",
        count,
        value: null,
        currency: null,
      });
    }
    offset += rows.length;
    if (
      Number.isFinite(report.rowCount) &&
      rows.length < limit &&
      offset < report.rowCount!
    )
      throw new Error(
        "Rapport métier incomplet : nombre de lignes incohérent.",
      );
    if (
      rows.length < limit ||
      (Number.isFinite(report.rowCount) && offset >= report.rowCount!)
    )
      return output;
  }
  throw new Error(
    "Rapport métier trop volumineux ; fenêtre à réduire, aucun résultat partiel enregistré.",
  );
}

export function businessAvailability(input: {
  configured: boolean;
  covered: boolean;
  rows: { count: number }[];
  isTest?: boolean;
}) {
  if (input.isTest) return "TEST";
  if (!input.configured) return "NOT_CONFIGURED";
  if (!input.covered)
    return input.rows.some((r) => r.count > 0) ? "PARTIAL" : "MISSING";
  return input.rows.some((r) => r.count > 0) ? "OBSERVED" : "ZERO_OBSERVED";
}
