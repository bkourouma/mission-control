/**
 * Règles des données structurées (résultats enrichis Google) sous forme de DONNÉES : types, sous-types, propriétés requises et
 * recommandées, formats de valeur. Aucune logique ici (voir `structured-validate.ts`). Fichier sans dépendance serveur.
 *
 * Notation : « a|b » = au moins une des deux propriétés. Hypothèse documentée : pour les Article, `headline` est REQUISE.
 */

/** Formats de valeur contrôlés. */
export type ValueFormat = "url" | "date" | "duration" | "price" | "currency" | "rating" | "count" | "position" | "availability";

export type TypeRule = {
  required: string[];
  recommended: string[];
  /** Propriété requise sauf si l'autre est présente (ex. priceCurrency non exigée avec priceSpecification). */
  requiredUnless?: Record<string, string>;
  /** Recommandées seulement quand le nœud n'est pas imbriqué dans un autre (ex. itemReviewed d'un Review). */
  recommendedTopLevelOnly?: string[];
};

/** Groupe de règles → types schema.org (le groupe lui-même en fait partie). */
export const TYPE_GROUPS: Record<string, string[]> = {
  Organization: [
    "Organization", "Corporation", "NGO", "EducationalOrganization", "School", "CollegeOrUniversity", "GovernmentOrganization",
    "OnlineStore", "OnlineBusiness", "MedicalOrganization", "SportsOrganization", "NewsMediaOrganization",
  ],
  LocalBusiness: [
    "LocalBusiness", "Restaurant", "Store", "Dentist", "Physician", "MedicalBusiness", "LegalService", "FinancialService",
    "RealEstateAgent", "AutoRepair", "BeautySalon", "HairSalon", "HealthClub", "Hotel", "LodgingBusiness", "FoodEstablishment",
    "CafeOrCoffeeShop", "Bakery", "BarOrPub", "ProfessionalService", "HomeAndConstructionBusiness", "TravelAgency",
    "AccountingService", "InsuranceAgency", "Pharmacy", "Hospital", "MedicalClinic", "SelfStorage",
  ],
  WebSite: ["WebSite"],
  WebPage: ["WebPage", "AboutPage", "ContactPage", "CollectionPage", "ProfilePage"],
  Article: ["Article", "BlogPosting", "NewsArticle", "TechArticle", "Report", "ScholarlyArticle"],
  Product: ["Product", "ProductGroup", "IndividualProduct"],
  Offer: ["Offer"],
  AggregateOffer: ["AggregateOffer"],
  AggregateRating: ["AggregateRating"],
  Rating: ["Rating"],
  Review: ["Review"],
  FAQPage: ["FAQPage"],
  Question: ["Question"],
  Answer: ["Answer"],
  BreadcrumbList: ["BreadcrumbList"],
  ListItem: ["ListItem"],
  Person: ["Person"],
  Event: [
    "Event", "BusinessEvent", "MusicEvent", "SportsEvent", "EducationEvent", "TheaterEvent", "SocialEvent", "Festival",
    "ExhibitionEvent", "ComedyEvent", "DanceEvent", "ScreeningEvent", "SaleEvent", "FoodEvent", "ChildrensEvent",
  ],
  JobPosting: ["JobPosting"],
  Recipe: ["Recipe"],
  VideoObject: ["VideoObject"],
  Service: ["Service"],
  Course: ["Course"],
  PostalAddress: ["PostalAddress"],
};

const LOCAL_BUSINESS_RULE: TypeRule = {
  required: ["name", "address"],
  recommended: ["telephone", "url", "image", "geo", "openingHoursSpecification|openingHours", "priceRange"],
};

export const TYPE_RULES: Record<string, TypeRule> = {
  Organization: { required: [], recommended: [], recommendedTopLevelOnly: ["name", "url", "logo", "sameAs", "contactPoint"] },
  LocalBusiness: LOCAL_BUSINESS_RULE,
  WebSite: { required: [], recommended: ["name", "url"] },
  WebPage: { required: [], recommended: ["name"] },
  Article: { required: ["headline"], recommended: ["image", "datePublished", "dateModified", "author", "publisher"] },
  Product: {
    required: ["name", "offers|review|aggregateRating"],
    recommended: ["image", "description", "sku", "brand", "gtin|gtin8|gtin12|gtin13|gtin14|mpn"],
  },
  Offer: {
    required: ["price|priceSpecification", "priceCurrency"],
    requiredUnless: { priceCurrency: "priceSpecification" },
    recommended: ["availability", "url", "priceValidUntil", "itemCondition"],
  },
  AggregateOffer: { required: ["lowPrice", "priceCurrency"], recommended: ["highPrice", "offerCount"] },
  AggregateRating: { required: ["ratingValue", "ratingCount|reviewCount"], recommended: ["bestRating", "worstRating"] },
  Rating: { required: ["ratingValue"], recommended: ["bestRating", "worstRating"] },
  Review: {
    required: ["author", "reviewRating"],
    recommended: ["datePublished", "reviewBody", "name"],
    recommendedTopLevelOnly: ["itemReviewed"],
  },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  Question: { required: ["name", "acceptedAnswer"], recommended: [] },
  Answer: { required: ["text"], recommended: [] },
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  ListItem: { required: ["position", "name|item"], recommended: [] },
  Person: { required: ["name"], recommended: [], recommendedTopLevelOnly: ["url", "image", "sameAs", "jobTitle"] },
  Event: {
    required: ["name", "startDate", "location"],
    recommended: ["description", "endDate", "image", "offers", "organizer", "performer", "eventStatus", "eventAttendanceMode"],
  },
  // jobLocation (ou applicantLocationRequirements en télétravail) est traitée par le validateur : voir JOB_LOCATION.
  JobPosting: {
    required: ["title", "description", "datePosted", "hiringOrganization"],
    recommended: ["validThrough", "employmentType", "baseSalary", "identifier", "directApply"],
  },
  Recipe: {
    required: ["name", "image"],
    recommended: [
      "author", "datePublished", "description", "prepTime", "cookTime", "totalTime", "recipeYield", "recipeIngredient",
      "recipeInstructions", "aggregateRating", "nutrition", "video", "keywords",
    ],
  },
  VideoObject: { required: ["name", "thumbnailUrl", "uploadDate"], recommended: ["description", "contentUrl|embedUrl", "duration", "expires"] },
  Service: { required: ["name"], recommended: ["description", "provider", "areaServed", "serviceType"] },
  Course: { required: ["name", "description", "provider"], recommended: ["offers", "hasCourseInstance", "courseCode"] },
  PostalAddress: { required: [], recommended: ["streetAddress", "addressLocality", "addressCountry", "postalCode"] },
};

/** JobPosting : lieu requis, sauf en télétravail (jobLocationType = TELECOMMUTE) où l'exigence porte sur la zone de candidature. */
export const JOB_LOCATION = { normal: "jobLocation", telecommute: "applicantLocationRequirements", typeProperty: "jobLocationType", telecommuteValue: "TELECOMMUTE" } as const;

/** Type schema.org → groupe de règles (construit une fois). */
const TYPE_TO_GROUP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [group, types] of Object.entries(TYPE_GROUPS)) for (const t of types) if (!map.has(t)) map.set(t, group);
  return map;
})();

/** Groupe de règles d'un type (null si type inconnu : il n'est pas validé). */
export function groupOf(type: string): string | null {
  return TYPE_TO_GROUP.get(type) ?? null;
}

/** Propriétés alternatives d'une spécification « a|b ». */
export function splitAlternatives(spec: string): string[] {
  return spec.split("|");
}

/** Formats par propriété ; `types` restreint la règle aux groupes listés. */
export const PROPERTY_FORMATS: Record<string, { format: ValueFormat; groups?: string[] }> = {
  url: { format: "url" },
  logo: { format: "url" },
  image: { format: "url" },
  sameAs: { format: "url" },
  thumbnailUrl: { format: "url" },
  contentUrl: { format: "url" },
  embedUrl: { format: "url" },
  mainEntityOfPage: { format: "url" },
  item: { format: "url", groups: ["ListItem"] },
  datePublished: { format: "date" },
  dateModified: { format: "date" },
  dateCreated: { format: "date" },
  startDate: { format: "date" },
  endDate: { format: "date" },
  datePosted: { format: "date" },
  validThrough: { format: "date" },
  uploadDate: { format: "date" },
  expires: { format: "date" },
  priceValidUntil: { format: "date" },
  birthDate: { format: "date" },
  prepTime: { format: "duration" },
  cookTime: { format: "duration" },
  totalTime: { format: "duration" },
  duration: { format: "duration" },
  price: { format: "price" },
  lowPrice: { format: "price" },
  highPrice: { format: "price" },
  priceCurrency: { format: "currency" },
  ratingValue: { format: "rating" },
  ratingCount: { format: "count" },
  reviewCount: { format: "count" },
  offerCount: { format: "count" },
  position: { format: "position", groups: ["ListItem"] },
  availability: { format: "availability" },
};

/** Groupes à instance unique par page (doublon si plusieurs éléments de premier niveau identiques). */
export const SINGLE_INSTANCE_GROUPS: readonly string[] = ["WebSite", "FAQPage", "Organization", "LocalBusiness", "WebPage"];

/** Groupes qui ne doivent pas être déclarés à la fois en JSON-LD et en microdonnées/RDFa. */
export const CROSS_SYNTAX_GROUPS: readonly string[] = ["Product", "Article", "Organization", "LocalBusiness", "Event", "Recipe", "FAQPage", "BreadcrumbList"];

/** Devises ISO 4217 courantes (liste intégrée, sans appel externe). */
export const CURRENCIES: ReadonlySet<string> = new Set([
  "XOF", "XAF", "EUR", "USD", "GBP", "CAD", "CHF", "MAD", "TND", "DZD", "GHS", "NGN", "ZAR", "KES", "EGP", "UGX", "TZS", "RWF",
  "ETB", "MUR", "MGA", "GNF", "CDF", "AOA", "ZMW", "BWP", "NAD", "MZN", "SDG", "LYD", "MRU", "XPF", "KMF", "DJF", "CVE", "GMD",
  "SLE", "LRD", "SCR", "AUD", "NZD", "JPY", "CNY", "HKD", "SGD", "KRW", "INR", "PKR", "BDT", "LKR", "IDR", "MYR", "THB", "VND",
  "PHP", "TWD", "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "JOD", "LBP", "ILS", "TRY", "IRR", "IQD", "RUB", "UAH", "PLN", "CZK",
  "HUF", "RON", "BGN", "HRK", "RSD", "SEK", "NOK", "DKK", "ISK", "BRL", "ARS", "CLP", "COP", "PEN", "UYU", "MXN", "BOB", "PYG",
  "VES", "DOP", "GTQ", "CRC", "JMD", "TTD", "HTG", "CUP", "KZT", "UZS", "GEL", "AMD", "AZN", "BYN", "MDL", "ALL", "MKD", "BAM",
  "AFN", "ANG", "AWG", "BBD", "BIF", "BMD", "BND", "BSD", "BTN", "BZD", "ERN", "FJD", "FKP", "GIP", "GYD", "HNL", "KGS", "KHR", "KPW",
  "KYD", "LAK", "LSL", "MMK", "MNT", "MOP", "MVR", "MWK", "NIO", "NPR", "PAB", "PGK", "SBD", "SHP", "SOS", "SRD", "SSP", "STN", "SVC",
  "SYP", "SZL", "TJS", "TMT", "TOP", "VUV", "WST", "XCD", "YER", "ZWL",
]);

/** Valeurs de l'énumération schema.org ItemAvailability (sans préfixe). */
export const AVAILABILITIES: ReadonlySet<string> = new Set([
  "InStock", "OutOfStock", "PreOrder", "SoldOut", "BackOrder", "Discontinued", "InStoreOnly", "LimitedAvailability", "OnlineOnly",
  "PreSale", "MadeToOrder", "Reserved",
]);
