import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Vitesse" };

export default function SeoAuditSpeedPage() {
  return <UnderConstruction description="Les Core Web Vitals du site, sur mobile et sur ordinateur, et leur évolution dans le temps." />;
}
