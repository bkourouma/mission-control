import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { contentHashOfHtml } from "../originality/fingerprint";
import { loadWordPressPublicationClient } from "../wordpress/service";
import { assertSiteCapability } from "./capacites";
import { getValidatedBusinessFacts } from "./connaissances";
import { buildPostPayload, htmlToPlainText } from "../wordpress/article";
import { isAutopilotCycleEnabled } from "../autopilote/config";
import { loadEffectivePolicy } from "../autopilote/politique";
import { isSupervisorEnabled } from "../superviseur/config";

const TRAILING_JSON_LD =
  /<script\s+type=["']application\/ld\+json["'][^>]*>[\s\S]*<\/script>$/i;

class PublicationGateError extends HttpError {
  constructor(message: string) {
    super(409, message);
  }
}

async function assertAutonomousPublication(siteId: string) {
  if (!isAutopilotCycleEnabled() || !isSupervisorEnabled())
    throw new PublicationGateError(
      "Publication automatique suspendue par l'environnement",
    );
  const policy = await loadEffectivePolicy(siteId);
  // Un CMS vérifié n'a pas besoin d'un dépôt GitHub pour publier.
  if (
    policy.paused ||
    (!policy.active && policy.inactiveReason !== "REPO_NOT_LINKED")
  )
    throw new PublicationGateError(
      "Publication automatique suspendue par la politique du site ou le coupe-circuit global",
    );
}

export function publicationHash(post: {
  title: string;
  content: string;
  excerpt: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        post.title.trim(),
        post.content.trim(),
        post.excerpt.trim(),
      ]),
    )
    .digest("hex");
}

/** Publie uniquement un brouillon déjà envoyé, validé et contrôlé. Chaque reprise relit le contenu distant. */
export async function publishValidatedWordPress(
  siteId: string,
  documentId: string,
  now = new Date(),
  options: { autonomous?: boolean } = {},
) {
  const startedAt = Date.now();
  const pending = options.autonomous
    ? await prisma.seoPublication.findUnique({ where: { documentId } })
    : null;
  // Une reprise déjà envoyée peut encore être contrôlée et annulée pendant une pause.
  if (
    options.autonomous &&
    (!pending || !["PUBLISHING", "RETRY"].includes(pending.status))
  )
    await assertAutonomousPublication(siteId);
  await assertSiteCapability(siteId, "WORDPRESS_PUBLISH", now);
  const document = await prisma.seoWritingDocument.findFirst({
    where: { siteId, id: documentId },
  });
  if (
    !document ||
    document.status !== "VALIDATED" ||
    !document.wpPostId ||
    !document.wpPostUrl
  )
    throw new HttpError(409, "Brouillon WordPress validé requis");
  const originality = await prisma.seoOriginalityRun.findFirst({
    where: { documentId },
    orderBy: { createdAt: "desc" },
  });
  if (
    !originality ||
    originality.level !== "good" ||
    originality.contentHash !== contentHashOfHtml(document.content) ||
    now.getTime() - originality.createdAt.getTime() > 7 * 86400_000
  )
    throw new HttpError(
      409,
      "Contrôle d'originalité favorable et récent requis sur ce texte exact",
    );
  const facts = await getValidatedBusinessFacts(siteId, now);
  if (!facts.some((fact) => fact.kind !== "FORBIDDEN"))
    throw new HttpError(409, "Base métier validée requise avant publication");
  if (
    facts.some(
      (fact) =>
        fact.kind === "FORBIDDEN" &&
        document.content
          .toLocaleLowerCase()
          .includes(fact.statement.toLocaleLowerCase()),
    )
  )
    throw new HttpError(
      409,
      "Le texte contient une affirmation métier interdite",
    );
  const { client, siteUrl } = await loadWordPressPublicationClient(siteId);
  await client.assertCanPublish();
  if (!document.wpPostUrl.startsWith(`${siteUrl}/wp-admin/`))
    throw new HttpError(409, "Ce brouillon appartient à un autre WordPress");
  const post = await client.getPublicationPost(document.wpPostId);
  if (
    htmlToPlainText(post.title) !==
    htmlToPlainText(document.title || document.keyword)
  )
    throw new HttpError(409, "Le titre WordPress diffère du document validé");
  const existing =
    pending ??
    (await prisma.seoPublication.findUnique({
      where: { documentId },
    }));
  const hash = publicationHash(post);
  if (
    existing &&
    (existing.siteId !== siteId ||
      existing.contentHash !== hash ||
      existing.postId !== post.id)
  )
    throw new HttpError(
      409,
      "Le contenu WordPress a changé depuis la préparation de publication",
    );
  if (!existing && post.status !== "draft" && post.status !== "pending")
    throw new HttpError(
      409,
      "Seul un brouillon peut entrer dans le circuit automatique",
    );
  const expected = buildPostPayload({
    title: document.title,
    keyword: document.keyword,
    contentHtml: document.content,
    excerpt: "",
    categoryIds: [],
    tagIds: [],
  });
  if (
    post.content.trim() !== expected.contentHtml ||
    post.title.trim() !== expected.title
  ) {
    // Même refus (409) qu'avant ; seul le message est plus clair quand le brouillon se termine par un bloc JSON-LD,
    // dont le texte n'est jamais relu par le contrôle des affirmations interdites. Seulement si le titre est identique (seul le
    // contenu diffère) : un titre changé garde le message habituel.
    if (post.title.trim() === expected.title && TRAILING_JSON_LD.test(post.content.trim()))
      throw new HttpError(
        409,
        "Ce brouillon contient des données structurées : la publication automatique le refuse. Publiez-le à la main, ou renvoyez-le sans données structurées.",
      );
    throw new HttpError(
      409,
      "Le balisage ou le titre WordPress a changé depuis le document validé",
    );
  }
  const excerpt = htmlToPlainText(post.excerpt);
  if (excerpt && !htmlToPlainText(document.content).includes(excerpt))
    throw new HttpError(
      409,
      "L'extrait WordPress ne provient pas du document validé",
    );
  const visible = htmlToPlainText(
    [post.title, post.content, post.excerpt].join(" "),
  ).toLocaleLowerCase();
  if (
    facts.some(
      (fact) =>
        fact.kind === "FORBIDDEN" &&
        visible.includes(htmlToPlainText(fact.statement).toLocaleLowerCase()),
    )
  )
    throw new HttpError(
      409,
      "Le contenu WordPress contient une affirmation métier interdite",
    );
  // Le contrôle d'originalité porte sur le texte réellement publié.
  if (contentHashOfHtml(post.content) !== originality.contentHash)
    throw new HttpError(409, "Le texte WordPress diffère du document contrôlé");
  const row =
    existing ??
    (await prisma.seoPublication.create({
      data: {
        siteId,
        documentId,
        postId: post.id,
        contentHash: hash,
        previousStatus: post.status,
      },
    }));
  if (row.status === "VERIFIED" && post.status === "publish") return row;
  if (row.status === "ROLLED_BACK")
    throw new HttpError(
      409,
      "Publication annulée : nouvelle validation requise",
    );
  if (row.status === "NEEDS_REVIEW")
    throw new HttpError(
      409,
      "Le contenu distant a changé : nouvelle revue requise",
    );
  if (
    row.status === "PUBLISHING" &&
    now.getTime() - row.updatedAt.getTime() < 120_000
  )
    throw new HttpError(409, "Publication déjà en cours");
  const owner = `lease:${randomUUID()}`;
  const lease = await prisma.seoPublication.updateMany({
    where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
    data: { status: "PUBLISHING", error: owner },
  });
  if (!lease.count)
    throw new HttpError(409, "Publication déjà prise en charge");
  try {
    const currentDocument = await prisma.seoWritingDocument.findFirst({
      where: { siteId, id: documentId, status: "VALIDATED" },
    });
    if (
      !currentDocument ||
      currentDocument.content !== document.content ||
      currentDocument.title !== document.title ||
      currentDocument.wpPostId !== document.wpPostId
    )
      throw new Error("Document modifié pendant la préparation");
    // Si le processus précédent a disparu après l'envoi, le statut publish est déjà le résultat attendu.
    if (post.status !== "publish") {
      // Relecture des autorisations et des sources au dernier point avant l'écriture distante.
      const beforePostAt = new Date(
        now.getTime() + Math.max(0, Date.now() - startedAt),
      );
      try {
        await assertSiteCapability(siteId, "WORDPRESS_PUBLISH", beforePostAt);
      } catch (error) {
        throw new PublicationGateError(
          error instanceof HttpError
            ? error.message
            : "Capacité de publication illisible",
        );
      }
      const currentFacts = await getValidatedBusinessFacts(
        siteId,
        beforePostAt,
      );
      const revoked = facts
        .filter((fact) => fact.kind !== "FORBIDDEN")
        .some(
          (fact) =>
            !currentFacts.some(
              (current) =>
                current.id === fact.id &&
                current.kind === fact.kind &&
                current.statement === fact.statement &&
                current.source === fact.source,
            ),
        );
      if (revoked)
        throw new PublicationGateError(
          "Un fait métier a été révoqué ou modifié pendant la préparation",
        );
      if (
        currentFacts.some(
          (fact) =>
            fact.kind === "FORBIDDEN" &&
            visible.includes(
              htmlToPlainText(fact.statement).toLocaleLowerCase(),
            ),
        )
      )
        throw new PublicationGateError(
          "Une nouvelle affirmation métier interdite bloque la publication",
        );
      const currentOriginality = await prisma.seoOriginalityRun.findFirst({
        where: { documentId },
        orderBy: { createdAt: "desc" },
      });
      if (
        !currentOriginality ||
        currentOriginality.level !== "good" ||
        currentOriginality.contentHash !== originality.contentHash ||
        beforePostAt.getTime() - currentOriginality.createdAt.getTime() >
          7 * 86400_000
      )
        throw new PublicationGateError(
          "Le contrôle d'originalité a changé ou a expiré pendant la préparation",
        );
      if (options.autonomous) await assertAutonomousPublication(siteId);
      await client.setPublicationStatus(post.id, "publish");
    }
    const verified = await client.getPublicationPost(post.id);
    if (verified.status !== "publish" || publicationHash(verified) !== hash)
      throw new Error(
        "La relecture WordPress n'a pas confirmé le contenu publié",
      );
    await client.verifyPublishedPage(verified.link);
    await prisma.seoWritingDocument.update({
      where: { id: document.id },
      data: { wpStatus: "publish", wpSentAt: now },
    });
    const publishedAt = row.publishedAt ?? now;
    const done = await prisma.seoPublication.updateMany({
      where: { id: row.id, status: "PUBLISHING", error: owner },
      data: { status: "VERIFIED", publishedAt, verifiedAt: now, error: null },
    });
    if (!done.count)
      throw new HttpError(
        409,
        "Le bail de publication appartient à une autre exécution",
      );
    return {
      ...row,
      status: "VERIFIED",
      publishedAt,
      verifiedAt: now,
      error: null,
    };
  } catch (error) {
    if (error instanceof PublicationGateError) {
      await prisma.seoPublication.updateMany({
        where: { id: row.id, status: "PUBLISHING", error: owner },
        data: { status: "RETRY", error: error.message },
      });
      throw error;
    }
    const stillOwner = await prisma.seoPublication.updateMany({
      where: { id: row.id, status: "PUBLISHING", error: owner },
      data: { status: "PUBLISHING" },
    });
    if (!stillOwner.count)
      throw new HttpError(409, "Publication reprise par une autre exécution");
    let status = "RETRY";
    try {
      const remote = await client.getPublicationPost(post.id);
      if (publicationHash(remote) !== hash) status = "NEEDS_REVIEW";
      else if (remote.status === "publish") {
        await client.setPublicationStatus(post.id, "draft");
        if ((await client.getPostStatus(post.id)).status === "draft")
          status = "ROLLED_BACK";
      }
    } catch {
      /* Réponse inconnue : la reprise relira WordPress avant tout envoi. */
    }
    await prisma.seoPublication.updateMany({
      where: { id: row.id, status: "PUBLISHING", error: owner },
      data: {
        status,
        error:
          "Publication non confirmée : contenu et état distants à recontrôler",
      },
    });
    throw new HttpError(
      502,
      "Publication non confirmée : une reprise vérifiera le statut avant tout nouvel envoi",
    );
  }
}

export async function rollbackWordPressPublication(
  siteId: string,
  publicationId: string,
) {
  const row = await prisma.seoPublication.findFirst({
    where: { siteId, id: publicationId },
  });
  if (!row) throw new HttpError(404, "Publication introuvable");
  if (row.status === "ROLLED_BACK") return row;
  if (row.status !== "VERIFIED" && row.status !== "RETRY")
    throw new HttpError(409, "Publication en cours : attendre sa vérification");
  const { client } = await loadWordPressPublicationClient(siteId);
  const post = await client.getPublicationPost(row.postId);
  if (publicationHash(post) !== row.contentHash)
    throw new HttpError(
      409,
      "L'article a été édité depuis la publication : retour automatique suspendu",
    );
  await client.setPublicationStatus(post.id, "draft");
  const verified = await client.getPostStatus(post.id);
  if (verified.status !== "draft")
    throw new HttpError(502, "Retour au brouillon non confirmé");
  await prisma.seoWritingDocument.updateMany({
    where: { siteId, id: row.documentId },
    data: { wpStatus: "draft" },
  });
  return prisma.seoPublication.update({
    where: { id: row.id },
    data: { status: "ROLLED_BACK" },
  });
}

export async function tickWordPressPublications(now = new Date()) {
  const policies = await prisma.seoCapability.findMany({
    where: { capability: "WORDPRESS_PUBLISH", enabled: true },
    take: 20,
  });
  const result: string[] = [];
  for (const policy of policies) {
    const paused = await prisma.seoPublication.findMany({
      where: {
        siteId: policy.siteId,
        status: { in: ["ROLLED_BACK", "NEEDS_REVIEW"] },
      },
      select: { documentId: true },
    });
    const documents = await prisma.seoWritingDocument.findMany({
      where: {
        siteId: policy.siteId,
        id: { notIn: paused.map((row) => row.documentId) },
        status: "VALIDATED",
        wpPostId: { not: null },
        wpStatus: { in: ["draft", "pending"] },
      },
      orderBy: { updatedAt: "asc" },
      take: 1,
    });
    for (const document of documents) {
      try {
        await publishValidatedWordPress(policy.siteId, document.id, now, {
          autonomous: true,
        });
        result.push(document.id);
      } catch {
        /* État et blocage restent visibles par la route d'opérations. */
      }
    }
  }
  return result;
}
