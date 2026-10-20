import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";

/** Ancien lien /sites/<id Umami> (ex. depuis une exécution Claude) : renvoie vers le projet SEO correspondant. */
export default async function SitePage(props: PageProps<"/sites/[id]">) {
  const { id } = await props.params;
  const site = await prisma.site.findUnique({ where: { umamiWebsiteId: safeDecode(id) }, select: { id: true } });
  redirect(site ? `/seo/${encodeURIComponent(site.id)}` : "/seo");
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
