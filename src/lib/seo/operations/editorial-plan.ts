import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import {
  hasReturnedPageLink,
  hasLiteralMdxLink,
  hasPinnedImmoBlogLink,
  postContentIsLocaleAccessor,
  IMMO_LINK_RENDERERS,
  isDedicatedPermanentRedirect,
} from "./editorial-links";
import { prisma } from "@/lib/db";
import type { SeoEditorialPlan } from "@/generated/prisma/client";
import type {
  PreparedBlogTopic,
  SiteBlogProfile,
} from "../superviseur/blog/types";
import { findSiteRepo } from "../autopilote/depot-site";
import {
  readDefaultSourceTree,
  readRepositoryTextAtSha,
  type GithubDeps,
} from "../superviseur/github";
import { getEditorialDecision } from "./editorial";
import { getValidatedBusinessFacts } from "./connaissances";
import { blogRoutePrefix } from "../superviseur/blog/routes";

const DAY = 86_400_000;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
type Decision = Awaited<ReturnType<typeof getEditorialDecision>>;
interface PlanEvidence {
  repo: string;
  baseSha: string;
  observedAt: string;
  source: string;
  reason: string;
  facts: string[];
  factSnapshots: { id: string; hash: string }[];
  sourceEvidence: Decision["evidence"];
  mappings: {
    url: string;
    path: string;
    kind: "PAGE" | "MDX" | "BLOG_ARRAY";
    hash: string | null;
  }[];
  mergeFactId: string | null;
  linkRendererProof?: { path: string; hash: string }[];
  /** Plan créé par la cadence garantie : la preuve est la cadence elle-même, pas une observation sur une page (voir `isGuaranteedPlan`). */
  guaranteed?: boolean;
}
export interface EditorialPlanDeps {
  decision?: typeof getEditorialDecision;
  tree?: typeof readDefaultSourceTree;
  read?: typeof readRepositoryTextAtSha;
  repo?: typeof findSiteRepo;
  github?: GithubDeps;
  /**
   * Cadence garantie (un article par site toutes les 48 h) : quand la décision éditoriale n'est pas une création (page existante sur
   * l'intention, correspondance ambiguë, observations périmées…), on crée tout de même un NOUVEL article sous un angle différent, avec un
   * slug inédit, au lieu d'attendre. Ne lève ni les faits métier validés, ni l'inventaire du dépôt, ni le contrôle du chemin et du slug.
   */
  guaranteed?: boolean;
}
export const editorialManifest = (plan: SeoEditorialPlan) => ({
  version: 1,
  planId: plan.id,
  action: plan.action,
  keyword: plan.keyword,
  targetUrl: plan.targetUrl,
  sourceUrls: JSON.parse(plan.sourceUrls),
  redirects: JSON.parse(plan.redirects),
});
const factHash = (fact: {
  kind: string;
  statement: string;
  source: string;
  validatedAt: Date | null;
  reviewAt: Date;
}) =>
  digest(
    JSON.stringify({
      kind: fact.kind,
      statement: fact.statement,
      source: fact.source,
      validatedAt: fact.validatedAt,
      reviewAt: fact.reviewAt,
    }),
  );
function parseSource(text: string, path: string) {
  return ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}
function staticString(node: ts.Node): string | null {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : null;
}
export function blogSlugRecords(text: string, path = "src/lib/blog.ts") {
  const records = new Map<string, ts.ObjectLiteralExpression>();
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const property = node.properties.find(
        (p) => ts.isPropertyAssignment(p) && p.name.getText() === "slug",
      );
      if (property && ts.isPropertyAssignment(property)) {
        const slug = staticString(property.initializer);
        if (slug) {
          if (records.has(slug))
            throw new Error("Slug ambigu dans le module éditorial.");
          records.set(slug, node);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parseSource(text, path));
  return records;
}
const slugOf = (url: string) =>
  decodeURIComponent(
    new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "",
  );
function moduleOutsideEntries(
  text: string,
  path: string,
  permitted: Set<string>,
) {
  const file = parseSource(text, path);
  const transformed = ts.transform(file, [
    (context) => (root) => {
      const visit = (node: ts.Node): ts.VisitResult<ts.Node> => {
        if (ts.isObjectLiteralExpression(node)) {
          const property = node.properties.find(
            (p) =>
              ts.isPropertyAssignment(p) && p.name.getText(file) === "slug",
          );
          if (property && ts.isPropertyAssignment(property)) {
            const slug = staticString(property.initializer);
            if (slug && permitted.has(slug))
              return ts.factory.createObjectLiteralExpression([
                ts.factory.createPropertyAssignment(
                  "editorialSlot",
                  ts.factory.createStringLiteral(slug),
                ),
              ]);
          }
        }
        return ts.visitEachChild(node, visit, context);
      };
      return ts.visitNode(root, visit) as ts.SourceFile;
    },
  ]);
  try {
    return ts
      .createPrinter({ removeComments: true })
      .printFile(transformed.transformed[0]);
  } finally {
    transformed.dispose();
  }
}
function pagePath(url: string, paths: string[]) {
  const wanted = new URL(url).pathname.replace(/\/$/, "") || "/";
  const matches = paths
    .filter(
      (path) =>
        /^(?:src\/)?app\/.+page\.[jt]sx?$/.test(path) ||
        /^(?:src\/)?app\/page\.[jt]sx?$/.test(path),
    )
    .filter((path) => {
      const route =
        "/" +
        path
          .replace(/^(?:src\/)?app\//, "")
          .replace(/\/page\.[jt]sx?$/, "")
          .replace(/^page\.[jt]sx?$/, "")
          .split("/")
          .filter((part) => !/^\([^/]+\)$/.test(part))
          .join("/");
      return (
        !/[\[\]@]/.test(route) && (route.replace(/\/$/, "") || "/") === wanted
      );
    });
  return matches.length === 1 ? matches[0] : null;
}
async function resolveMapping(
  url: string,
  profile: SiteBlogProfile,
  tree: { sha: string; paths: string[] },
  repo: string,
  read: typeof readRepositoryTextAtSha,
  github: GithubDeps,
) {
  const direct = pagePath(url, tree.paths);
  if (direct) {
    const text = await read(repo, direct, tree.sha, github);
    return text
      ? { url, path: direct, kind: "PAGE" as const, hash: digest(text) }
      : null;
  }
  const slug = slugOf(url);
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const route = new URL(url).pathname.replace(/\/$/, "");
  const supported = [`${blogRoutePrefix(profile)}/${slug}`];
  if (!supported.includes(route)) return null;
  const path = profile.targetFilePath.replace("{slug}", slug);
  if (!tree.paths.includes(path)) return null;
  const text = await read(repo, path, tree.sha, github);
  if (!text) return null;
  if (profile.formatKind === "MDX") {
    // Only this repository's simple, literal frontmatter convention is understood.
    const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    const value = front?.match(/^slug:\s*["']?([a-z0-9-]+)["']?\s*$/m)?.[1];
    return value === slug
      ? { url, path, kind: "MDX" as const, hash: digest(text) }
      : null;
  }
  return blogSlugRecords(text, path).has(slug)
    ? { url, path, kind: "BLOG_ARRAY" as const, hash: digest(text) }
    : null;
}

/** Raison écrite dans les plans créés par la cadence garantie (les plans d'avant l'indicateur `guaranteed` sont reconnus par elle). */
export const GUARANTEED_REASON_PREFIX = "Cadence éditoriale garantie";

/** Vrai pour un plan CREATE issu de la cadence garantie : sa preuve est celle consignée dans le plan, la décision courante n'a pas à la répéter. */
export function isGuaranteedPlan(plan: { action: string; evidence: string }): boolean {
  if (plan.action !== "CREATE") return false;
  try {
    const evidence = JSON.parse(plan.evidence) as Partial<PlanEvidence>;
    return evidence.guaranteed === true || String(evidence.reason ?? "").startsWith(GUARANTEED_REASON_PREFIX);
  } catch {
    return false;
  }
}

/**
 * Transforme une décision « ne pas créer » en création d'un nouvel article (cadence garantie). Les observations absentes ou périmées sont
 * remplacées par l'instant du passage : c'est la cadence, et non une page, qui motive cet article. Les faits métier restent exigés plus loin.
 */
function guaranteedCreation(raw: Decision, now: Date): Decision {
  return {
    ...raw,
    action: "CREATE",
    reason: `${GUARANTEED_REASON_PREFIX} : nouvel article sous un angle inédit. ${raw.reason}`,
    // La cadence, constatée à cet instant, est la preuve : une observation plus ancienne ferait expirer la preuve avant l'exécution.
    observedAt: now.toISOString(),
    source: raw.source ?? "BLOG_CADENCE",
    targetUrl: null,
    sourceUrls: [],
    mergeIntent: null,
  };
}

/** Every entry point (keyword, news and manual) uses the same evidence-backed plan. */
export async function prepareEditorialTopic(
  site: { id: string; domain: string },
  topic: PreparedBlogTopic,
  profile: SiteBlogProfile,
  now = new Date(),
  deps: EditorialPlanDeps = {},
): Promise<PreparedBlogTopic | null> {
  const rawDecision = await (deps.decision ?? getEditorialDecision)(
    site.id,
    topic.targetKeyword,
    now,
    { blogCreation: true },
  );
  const decision: Decision =
    deps.guaranteed && rawDecision.action !== "CREATE"
      ? guaranteedCreation(rawDecision, now)
      : rawDecision;
  const wait = async (reason: string) => {
    const fingerprint = digest(
      JSON.stringify({
        action: "WAIT",
        keyword: topic.targetKeyword.toLocaleLowerCase().trim(),
        reason,
        observedAt: decision.observedAt,
        pages: decision.pages,
      }),
    );
    await prisma.seoEditorialPlan.upsert({
      where: { siteId_fingerprint: { siteId: site.id, fingerprint } },
      create: {
        siteId: site.id,
        fingerprint,
        action: "WAIT",
        keyword: topic.targetKeyword.toLocaleLowerCase().trim(),
        targetUrl: decision.targetUrl,
        sourceUrls: JSON.stringify(decision.sourceUrls),
        evidence: JSON.stringify({
          status: "NOT_EXECUTABLE",
          reason,
          source: decision.source,
          observedAt: decision.observedAt,
          sourceEvidence: decision.evidence,
        }),
        manifestPath: "",
        createdAt: now,
        expiresAt: new Date(now.getTime() + DAY),
      },
      update: {},
    });
    return null;
  };
  if (decision.action === "WAIT" || !decision.observedAt || !decision.source)
    return wait(decision.reason);
  const observedAt = new Date(decision.observedAt);
  if (
    !Number.isFinite(observedAt.getTime()) ||
    observedAt > now ||
    now.getTime() - observedAt.getTime() > 14 * DAY
  )
    return wait("Observations absentes, futures ou périmées.");
  const info = await (deps.repo ?? findSiteRepo)(site.id);
  if (!info || info.repo !== profile.repoFullName)
    return wait("Dépôt du site non confirmé.");
  const tree = await (deps.tree ?? readDefaultSourceTree)(
    info.repo,
    deps.github ?? {},
  );
  const read = deps.read ?? readRepositoryTextAtSha;
  const action = decision.action;
  const targetUrl =
    action === "CREATE"
      ? new URL(
          `${blogRoutePrefix(profile)}/${topic.slug}`,
          `https://${site.domain}`,
        ).href
      : decision.targetUrl;
  if (!targetUrl) return wait("URL cible non prouvée.");
  const sourceUrls = decision.sourceUrls;
  const mappings: PlanEvidence["mappings"] = [];
  if (action === "CREATE") {
    if (decision.pages.length && !deps.guaranteed)
      return wait(
        "Une page existante couvre déjà l'intention : création refusée.",
      );
    const path = profile.targetFilePath.replace("{slug}", topic.slug);
    const before = tree.paths.includes(path)
      ? await read(info.repo, path, tree.sha, deps.github ?? {})
      : null;
    if (
      profile.formatKind === "MDX"
        ? before !== null
        : !before || blogSlugRecords(before, path).has(topic.slug)
    )
      return wait(
        "Chemin ou slug de création déjà occupé, ou module non analysable.",
      );
    mappings.push({
      url: targetUrl,
      path,
      kind: profile.formatKind === "MDX" ? "MDX" : "BLOG_ARRAY",
      hash: before ? digest(before) : null,
    });
  } else {
    for (const url of [...new Set([targetUrl, ...sourceUrls])]) {
      const mapping = await resolveMapping(
        url,
        profile,
        tree,
        info.repo,
        read,
        deps.github ?? {},
      );
      if (!mapping)
        return wait(
          "Correspondance URL et fichier source ambiguë : analyse agent nécessaire avant toute écriture.",
        );
      mappings.push(mapping);
    }
  }
  // A permanent redirect can be proven locally only for a dedicated static page.
  // Dynamic content needs a separately reviewed routing adapter, never a guessed next.config edit.
  if (
    action === "MERGE" &&
    (!decision.mergeIntent ||
      !sourceUrls.length ||
      mappings.some(
        (mapping) =>
          sourceUrls.includes(mapping.url) && mapping.kind !== "PAGE",
      ))
  )
    return wait(
      "Fusion à analyser : intention validée et pages sources dédiées avec redirection démontrable requises.",
    );
  if (action === "INTERNAL_LINKS" && !sourceUrls.length)
    return wait("Aucune page source de lien prouvée.");
  const linkRendererProof: { path: string; hash: string }[] = [];
  if (
    action === "INTERNAL_LINKS" &&
    mappings.some(
      (mapping) =>
        mapping.kind === "BLOG_ARRAY" && sourceUrls.includes(mapping.url),
    )
  ) {
    if (
      info.repo !== "bkourouma/immotopia_website_v2" ||
      sourceUrls.some((url) =>
        /^\/(?:en|fr)(?:\/|$)/.test(new URL(url).pathname),
      )
    )
      return wait(
        "Module éditorial dynamique : adaptateur de liens et de langue à qualifier avant écriture.",
      );
    const blogSource = await read(
      info.repo,
      profile.targetFilePath,
      tree.sha,
      deps.github ?? {},
    );
    if (!blogSource || !postContentIsLocaleAccessor(blogSource))
      return wait("Sélection du contenu rendu non analysable.");
    for (const [path, expected] of Object.entries(IMMO_LINK_RENDERERS)) {
      const source = await read(info.repo, path, tree.sha, deps.github ?? {});
      if (!source || digest(source) !== expected)
        return wait(
          "Rendu des liens éditoriaux différent de l'adaptateur relu ; analyse agent requise.",
        );
      linkRendererProof.push({ path, hash: expected });
    }
  }
  const facts = await getValidatedBusinessFacts(site.id, now);
  const factSnapshots = decision.evidence.businessFactIds
    .map((id) => facts.find((fact) => fact.id === id))
    .filter((fact): fact is (typeof facts)[number] => Boolean(fact))
    .map((fact) => ({ id: fact.id, hash: factHash(fact) }));
  if (
    !factSnapshots.length ||
    factSnapshots.length !== decision.evidence.businessFactIds.length
  )
    return wait("Faits métier absents, révoqués ou périmés.");
  if (action === "MERGE") {
    const fact = facts.find(
      (item) =>
        item.id === decision.mergeIntent?.factId && item.kind === "REFERENCE",
    );
    try {
      const intent = fact ? JSON.parse(fact.statement)?.editorialMerge : null;
      if (
        !intent ||
        intent.targetUrl !== targetUrl ||
        intent.status !== 308 ||
        JSON.stringify(intent.sourceUrls) !== JSON.stringify(sourceUrls)
      )
        return wait(
          "Intention de consolidation différente de sa référence validée.",
        );
    } catch {
      return wait("Intention de consolidation non structurée.");
    }
  }
  const id = randomUUID();
  const manifestPath = `docs/seo/rapports/editorial-${id}.json`;
  const evidence: PlanEvidence = {
    repo: info.repo,
    baseSha: tree.sha,
    observedAt: decision.observedAt,
    source: decision.source,
    reason: decision.reason,
    facts: decision.evidence.businessFactIds,
    factSnapshots,
    sourceEvidence: decision.evidence,
    mappings,
    mergeFactId: decision.mergeIntent?.factId ?? null,
    linkRendererProof,
    ...(deps.guaranteed && rawDecision.action !== "CREATE" ? { guaranteed: true } : {}),
  };
  const fingerprint = digest(
    JSON.stringify({
      action,
      keyword: topic.targetKeyword.toLocaleLowerCase().trim(),
      targetUrl,
      sourceUrls,
      evidence,
    }),
  );
  const otherPlans = await prisma.seoEditorialPlan.findMany({
    where: {
      siteId: site.id,
      action: { not: "WAIT" },
      fingerprint: { not: fingerprint },
      expiresAt: { gt: now },
      OR: [
        { keyword: topic.targetKeyword.toLocaleLowerCase().trim() },
        { targetUrl },
      ],
    },
    select: { id: true },
    take: 100,
  });
  if (
    otherPlans.length &&
    (await prisma.seoRecommendation.findFirst({
      where: {
        siteId: site.id,
        sourceRef: { in: otherPlans.map((plan) => `blog-plan-${plan.id}`) },
        status: {
          in: [
            "PROPOSED",
            "APPROVED",
            "IN_PROGRESS",
            "PR_OPEN",
            "INTEGRATED",
            "READY_TO_MERGE",
            "VERIFYING",
            "MERGED",
            "DEPLOYING",
          ],
        },
      },
      select: { id: true },
    }))
  )
    return wait(
      "Un plan actif traite déjà cette intention ou cette page : éviter des modifications concurrentes et la cannibalisation.",
    );
  const plan = await prisma.seoEditorialPlan.upsert({
    where: { siteId_fingerprint: { siteId: site.id, fingerprint } },
    update: {},
    create: {
      id,
      siteId: site.id,
      fingerprint,
      action,
      keyword: topic.targetKeyword.toLocaleLowerCase().trim(),
      targetUrl,
      sourceUrls: JSON.stringify(sourceUrls),
      redirects: JSON.stringify(
        action === "MERGE"
          ? sourceUrls.map((from) => ({ from, to: targetUrl, status: 308 }))
          : [],
      ),
      evidence: JSON.stringify(evidence),
      contentFiles: JSON.stringify([
        ...new Set(mappings.map((mapping) => mapping.path)),
      ]),
      targetFile: mappings.find((mapping) => mapping.url === targetUrl)!.path,
      manifestPath,
      createdAt: now,
      expiresAt: new Date(
        Math.min(now.getTime() + 3 * DAY, observedAt.getTime() + 14 * DAY),
      ),
    },
  });
  const label =
    action === "CREATE"
      ? "Créer"
      : action === "ENRICH"
        ? "Enrichir"
        : action === "MERGE"
          ? "Consolider"
          : "Mailler";
  const instructions = [
    `Plan éditorial ${plan.id} (${action}), valable jusqu'au ${plan.expiresAt.toISOString()}.`,
    `URL cible : ${targetUrl}. Pages sources : ${sourceUrls.join(", ") || "aucune"}.`,
    `Fichiers prouvés au SHA ${tree.sha} : ${plan.contentFiles}.`,
    action === "CREATE"
      ? [
          topic.codeInstruction,
          ...(deps.guaranteed && rawDecision.pages.length
            ? [
                `Pages du site qui traitent déjà ce thème : ${rawDecision.pages.slice(0, 5).join(", ")}. Le nouvel article doit couvrir un angle DIFFÉRENT (ne pas dupliquer leur contenu ni viser exactement la même requête) et y renvoyer par un lien contextuel.`,
              ]
            : []),
        ].join("\n")
      : action === "ENRICH"
        ? "Enrichir uniquement le contenu existant de l'URL cible. Conserver son URL et les autres entrées ; ne créer aucun nouvel article ni nouveau slug."
        : action === "INTERNAL_LINKS"
          ? "Ajouter dans les pages sources prouvées des liens contextuels vers l'URL cible existante ; préserver leur URL et leur contenu métier. Sur une page dédiée : a ou Link importé de next/link, href littéral dans le JSX retourné. En MDX : ancre HTML littérale hors code/commentaire. Pour le module ImmoTopia validé : [texte](/chemin) dans fr.intro ou entrée fr.productLinks avec href/label littéraux, sans modifier le moteur de rendu. Ne créer aucun article ni nouvelle route."
          : "Consolider le contenu utile dans la cible existante. Remplacer chaque page source dédiée par un Server Component export default appelant permanentRedirect vers le chemin cible (import next/navigation). Ne modifier aucun fichier de configuration protégé. Supprimer les liens vers les anciennes URLs au profit de la cible. Ne créer aucune nouvelle URL.",
    `Créer exactement ${plan.manifestPath} avec ce JSON (plan, pas preuve de réussite) :\n${JSON.stringify(editorialManifest(plan), null, 2)}`,
    "Contrôler la portée, la CI, le rendu des pages et l'absence de cannibalisation. Le manifeste seul ne suffit pas : les fichiers modifiés seront contrôlés au SHA exact puis relus indépendamment.",
  ].join("\n");
  return {
    ...topic,
    title:
      action === "CREATE" ? topic.title : `${label} : ${topic.targetKeyword}`,
    rationale: decision.reason,
    targetFilePath: plan.targetFile!,
    bodyOutline:
      action === "CREATE"
        ? topic.bodyOutline
        : `Action ${action} sur les fichiers et URLs existants décrits par le plan. ${decision.reason}`,
    suggestedFaq: action === "CREATE" ? topic.suggestedFaq : [],
    codeInstruction: instructions,
    editorialPlanId: plan.id,
    editorialAction: action,
    targetUrl,
    sourceUrls,
    manifestPath: plan.manifestPath,
  };
}

export async function editorialPlanStateProblem(
  rec: { siteId: string; sourceRef: string | null },
  now = new Date(),
) {
  if (!rec.sourceRef?.startsWith("blog-plan-")) return null;
  const plan = await prisma.seoEditorialPlan.findFirst({
    where: { id: rec.sourceRef.slice("blog-plan-".length), siteId: rec.siteId },
  });
  if (!plan || plan.expiresAt <= now)
    return "Plan éditorial absent ou périmé : requalification nécessaire.";
  if (plan.action === "WAIT")
    return "Plan éditorial en attente : aucune écriture ni publication autorisée.";
  const evidence = JSON.parse(plan.evidence) as PlanEvidence;
  const facts = await getValidatedBusinessFacts(rec.siteId, now);
  const ids = new Set(
    facts.filter((fact) => fact.kind !== "FORBIDDEN").map((fact) => fact.id),
  );
  if (
    !evidence.facts.length ||
    evidence.facts.some((id) => !ids.has(id)) ||
    (evidence.mergeFactId && !ids.has(evidence.mergeFactId))
  )
    return "Sources métier du plan éditorial révoquées ou périmées.";
  if (
    !evidence.factSnapshots?.length ||
    evidence.factSnapshots.some((snapshot) => {
      const fact = facts.find((item) => item.id === snapshot.id);
      return !fact || factHash(fact) !== snapshot.hash;
    })
  )
    return "Une source métier du plan éditorial a changé : requalification nécessaire.";
  return null;
}

export const hasStaticEditorialLink = hasReturnedPageLink;
export const isStaticPermanentRedirect = isDedicatedPermanentRedirect;

/** Runs before independent review and again immediately before automatic merge, at the immutable PR head. */
export async function editorialPullRequestProblem(
  rec: { siteId: string; sourceRef: string | null },
  repo: string,
  live: {
    headSha: string;
    files: (string | { path: string; previousPath?: string | null })[];
    filesTruncated?: boolean;
  },
  now = new Date(),
  deps: {
    read?: typeof readRepositoryTextAtSha;
    tree?: typeof readDefaultSourceTree;
    github?: GithubDeps;
  } = {},
) {
  if (!rec.sourceRef?.startsWith("blog-plan-")) return null;
  try {
    const state = await editorialPlanStateProblem(rec, now);
    if (state) return state;
    const plan = await prisma.seoEditorialPlan.findUniqueOrThrow({
      where: { id: rec.sourceRef.slice("blog-plan-".length) },
    });
    const evidence = JSON.parse(plan.evidence) as PlanEvidence;
    if (
      evidence.repo !== repo ||
      !/^[a-f0-9]{40}$/.test(live.headSha) ||
      live.filesTruncated
    )
      return "Version ou dépôt du plan éditorial non vérifiable.";
    const read = deps.read ?? readRepositoryTextAtSha;
    const published = await (deps.tree ?? readDefaultSourceTree)(
      repo,
      deps.github ?? {},
    );
    for (const proof of evidence.linkRendererProof ?? []) {
      const renderer = await read(
        repo,
        proof.path,
        live.headSha,
        deps.github ?? {},
      );
      if (!renderer || digest(renderer) !== proof.hash)
        return "Le moteur de rendu des liens a changé depuis la preuve du plan.";
      const currentRenderer = await read(
        repo,
        proof.path,
        published.sha,
        deps.github ?? {},
      );
      if (!currentRenderer || digest(currentRenderer) !== proof.hash)
        return "Le moteur de rendu publié a changé : requalification nécessaire.";
    }
    const manifest = await read(
      repo,
      plan.manifestPath,
      live.headSha,
      deps.github ?? {},
    );
    if (
      !manifest ||
      !isDeepStrictEqual(JSON.parse(manifest), editorialManifest(plan))
    )
      return "Manifeste éditorial absent ou différent du plan approuvé.";
    const files = live.files.flatMap((file) =>
      typeof file === "string"
        ? [file]
        : [file.path, ...(file.previousPath ? [file.previousPath] : [])],
    );
    const allowed = new Set([
      ...(JSON.parse(plan.contentFiles) as string[]),
      plan.manifestPath,
    ]);
    if (files.some((path) => !allowed.has(path)))
      return "La PR éditoriale touche des fichiers hors du plan prouvé.";
    const domain = new URL(plan.targetUrl!).hostname;
    const sourceUrls = JSON.parse(plan.sourceUrls) as string[];
    const loaded = new Map<string, { before: string | null; after: string }>();
    for (const mapping of evidence.mappings) {
      if (loaded.has(mapping.path)) continue;
      const before = await read(
        repo,
        mapping.path,
        evidence.baseSha,
        deps.github ?? {},
      );
      const after = await read(
        repo,
        mapping.path,
        live.headSha,
        deps.github ?? {},
      );
      const current = await read(
        repo,
        mapping.path,
        published.sha,
        deps.github ?? {},
      );
      if ((current ? digest(current) : null) !== mapping.hash)
        return "Le fichier éditorial publié a changé depuis la preuve : requalification nécessaire.";
      if (!after || (before ? digest(before) : null) !== mapping.hash)
        return "Source éditoriale absente ou différente du snapshot prouvé.";
      loaded.set(mapping.path, { before, after });
    }
    if (!files.some((path) => path !== plan.manifestPath))
      return "Le manifeste ne remplace pas une modification éditoriale réelle.";
    for (const mapping of evidence.mappings) {
      const { before, after } = loaded.get(mapping.path)!;
      if (mapping.kind === "BLOG_ARRAY") {
        const original = blogSlugRecords(before ?? "", mapping.path);
        const changed = blogSlugRecords(after, mapping.path);
        const expected = new Set(original.keys());
        if (plan.action === "CREATE") expected.add(slugOf(plan.targetUrl!));
        if (
          JSON.stringify([...expected].sort()) !==
          JSON.stringify([...changed.keys()].sort())
        )
          return "La PR ajoute ou retire des articles hors de la décision éditoriale.";
        const permitted = new Set(
          [
            ...(plan.action === "INTERNAL_LINKS"
              ? sourceUrls
              : [plan.targetUrl!]),
          ].map(slugOf),
        );
        if (
          plan.action !== "CREATE" &&
          moduleOutsideEntries(before!, mapping.path, permitted) !==
            moduleOutsideEntries(after, mapping.path, permitted)
        )
          return "Le module éditorial change hors des entrées autorisées (moteur de rendu ou routage).";
        const printer = ts.createPrinter({ removeComments: true });
        for (const [slug, node] of original)
          if (
            !permitted.has(slug) &&
            printer.printNode(
              ts.EmitHint.Expression,
              node,
              parseSource(before!, mapping.path),
            ) !==
              printer.printNode(
                ts.EmitHint.Expression,
                changed.get(slug)!,
                parseSource(after, mapping.path),
              )
          )
            return "Une entrée éditoriale non ciblée a changé.";
      }
    }
    if (plan.action === "INTERNAL_LINKS")
      for (const url of sourceUrls) {
        const mapping = evidence.mappings.find((item) => item.url === url)!;
        const { before, after } = loaded.get(mapping.path)!;
        const relevant =
          mapping.kind === "BLOG_ARRAY"
            ? (blogSlugRecords(after, mapping.path)
                .get(slugOf(url))
                ?.getText(parseSource(after, mapping.path)) ?? "")
            : after;
        if (
          !files.includes(mapping.path) ||
          before === after ||
          !(mapping.kind === "PAGE"
            ? hasReturnedPageLink(relevant, plan.targetUrl!, domain)
            : mapping.kind === "MDX"
              ? hasLiteralMdxLink(relevant, plan.targetUrl!, domain)
              : Boolean(evidence.linkRendererProof?.length) &&
                hasPinnedImmoBlogLink(relevant, plan.targetUrl!, domain))
        )
          return "Le lien contextuel vers la cible existante n'est pas démontré dans chaque source.";
      }
    if (["ENRICH", "MERGE", "CREATE"].includes(plan.action)) {
      const target = loaded.get(plan.targetFile!)!;
      if (!files.includes(plan.targetFile!) || target.before === target.after)
        return "Le contenu cible prévu par le plan n'a pas été modifié.";
    }
    if (plan.action === "MERGE")
      for (const url of sourceUrls) {
        const mapping = evidence.mappings.find((item) => item.url === url)!;
        if (
          !files.includes(mapping.path) ||
          !isStaticPermanentRedirect(
            loaded.get(mapping.path)!.after,
            new URL(plan.targetUrl!).pathname,
          )
        )
          return "La redirection permanente prévue par le plan n'est pas prouvée.";
      }
    return null;
  } catch {
    return "Contrôle éditorial au SHA exact indisponible : aucune fusion automatique.";
  }
}
