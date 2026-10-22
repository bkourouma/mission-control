import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Optimiser une page" };

export default function SeoWritingOptimizePage() {
  return <UnderConstruction description="Lecture d'une page déjà publiée de votre site, puis corrections proposées pour mieux la positionner dans Google." />;
}
