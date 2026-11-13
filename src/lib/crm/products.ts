import type { Prisma } from "@/generated/prisma/client";
import type { ProductDto, SiteOptionDto } from "@/lib/crm/dto";
import type { z } from "zod";
import type { productCreateSchema, productPatchSchema } from "@/lib/crm/schemas";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";

const include = { site: { select: { name: true, domain: true } }, _count: { select: { interests: true, events: true } } } satisfies Prisma.ProductInclude;
type Row = Prisma.ProductGetPayload<{ include: typeof include }>;

export const toProductDto = (p: Row): ProductDto => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  tagline: p.tagline,
  description: p.description,
  url: p.url,
  priceNote: p.priceNote,
  siteId: p.siteId,
  siteName: p.site?.name ?? null,
  siteDomain: p.site?.domain ?? null,
  archived: p.archivedAt !== null,
  interestedCount: p._count.interests,
  eventCount: p._count.events,
});

async function assertSite(siteId: string | null | undefined) {
  if (!siteId) return;
  if (!(await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } }))) throw new HttpError(400, "Site introuvable.");
}

export async function listProducts(opts: { includeArchived?: boolean } = {}): Promise<{ products: ProductDto[]; sites: SiteOptionDto[] }> {
  const [rows, sites] = await Promise.all([
    prisma.product.findMany({ where: opts.includeArchived ? {} : { archivedAt: null }, include, orderBy: [{ archivedAt: "asc" }, { name: "asc" }] /* SQLite classe NULL en premier : actifs d'abord */ }),
    prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true, domain: true }, orderBy: { name: "asc" } }),
  ]);
  return { products: rows.map(toProductDto), sites };
}

export async function createProduct(input: z.infer<typeof productCreateSchema>): Promise<ProductDto> {
  const name = input.name?.trim();
  if (!name) throw new HttpError(400, "Le nom du produit ou service est obligatoire.");
  await assertSite(input.siteId);
  const row = await prisma.product.create({
    data: {
      name,
      kind: input.kind ?? "SERVICE",
      tagline: input.tagline ?? null,
      description: input.description ?? null,
      url: input.url ?? null,
      priceNote: input.priceNote ?? null,
      siteId: input.siteId ?? null,
    },
    include,
  });
  return toProductDto(row);
}

export async function updateProduct(id: string, patch: z.infer<typeof productPatchSchema>): Promise<ProductDto> {
  if (patch.siteId !== undefined) await assertSite(patch.siteId);
  const data: Prisma.ProductUncheckedUpdateInput = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.kind !== undefined) data.kind = patch.kind;
  for (const k of ["tagline", "description", "url", "priceNote"] as const) if (patch[k] !== undefined) data[k] = patch[k];
  if (patch.siteId !== undefined) data.siteId = patch.siteId || null;
  if (patch.archived !== undefined) data.archivedAt = patch.archived ? new Date() : null;
  try {
    return toProductDto(await prisma.product.update({ where: { id }, data, include }));
  } catch (err) {
    if ((err as { code?: string }).code === "P2025") throw notFound("Produit");
    throw err;
  }
}

/** Supprime un produit jamais présenté dans un événement ; sinon il faut l'archiver (l'historique des événements reste lisible). */
export async function deleteProduct(id: string): Promise<void> {
  const p = await prisma.product.findUnique({ where: { id }, select: { _count: { select: { events: true } } } });
  if (!p) throw notFound("Produit");
  if (p._count.events > 0) throw new HttpError(409, "Ce produit est lié à des événements : archive-le plutôt que de le supprimer.");
  await prisma.product.delete({ where: { id } });
}
