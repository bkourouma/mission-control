import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BotsScreen } from "@/components/seo/bots/bots-screen";
import { IndexNowPanel } from "@/components/seo/indexnow";
import { prisma } from "@/lib/db";
import { parseBotPeriod, readBots } from "@/lib/seo/bots/read";

export const metadata: Metadata = { title: "Robots" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ siteId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SeoRobotsPage({ params, searchParams }: Props) {
  const { siteId } = await params;
  const raw = (await searchParams).jours;
  let days;
  try {
    days = parseBotPeriod(Array.isArray(raw) ? raw[0] : raw);
  } catch {
    days = parseBotPeriod(null); // paramètre inconnu dans l'adresse : période par défaut
  }
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true } });
  if (!site) notFound();
  const data = await readBots(siteId, days);
  return (
    <BotsScreen siteId={siteId} domain={site.domain} data={data}>
      <IndexNowPanel siteId={siteId} />
    </BotsScreen>
  );
}
