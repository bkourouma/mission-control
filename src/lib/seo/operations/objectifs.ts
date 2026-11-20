import { z } from "zod";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
export const businessGoalSchema = z.object({
  name: z.string().trim().min(1).max(120),
  metric: z.enum([
    "QUALIFIED_LEADS",
    "SALES",
    "REGISTRATIONS",
    "ORGANIC_CONVERSIONS",
    "FORM_SUBMISSIONS",
  ]),
  targetValue: z.number().finite().nonnegative().nullable().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  country: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2,3}$/)
    .nullable()
    .optional(),
  language: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .nullable()
    .optional(),
  device: z.enum(["MOBILE", "DESKTOP", "TABLET", "ALL"]).nullable().optional(),
  pagePath: z
    .string()
    .max(1000)
    .refine(
      (value) =>
        value.startsWith("/") && !value.startsWith("//") && !/[?#]/.test(value),
      "Chemin local requis",
    )
    .nullable()
    .optional(),
  valuePerResult: z.number().finite().nonnegative().nullable().optional(),
  enabled: z.boolean().optional(),
  sourceId: z.string().max(100).nullable().optional(),
});
export async function saveBusinessGoal(
  siteId: string,
  value: unknown,
  id?: string,
) {
  if (
    !(await prisma.site.findFirst({
      where: { id: siteId, archivedAt: null },
      select: { id: true },
    }))
  )
    throw notFound("Site");
  const data = businessGoalSchema.parse(value);
  if(data.sourceId) {
    const source=await prisma.seoBusinessSource.findFirst({where:{id:data.sourceId,siteId,metric:data.metric,enabled:true,reviewAt:{gt:new Date()}}});
    if(!source) throw notFound("Source métier validée pour cet objectif");
  }
  if (id) {
    const existing = await prisma.seoBusinessGoal.findFirst({
      where: { id, siteId },
    });
    if (!existing) throw notFound("Objectif");
    return prisma.seoBusinessGoal.update({ where: { id }, data });
  }
  return prisma.seoBusinessGoal.create({ data: { siteId, ...data } });
}
export const listBusinessGoals = (siteId: string) =>
  prisma.seoBusinessGoal.findMany({
    where: { siteId },
    orderBy: { createdAt: "asc" },
  });
