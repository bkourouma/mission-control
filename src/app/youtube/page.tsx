import type { Metadata } from "next";
import { YoutubeOverview } from "@/components/youtube/youtube-overview";

export const metadata: Metadata = { title: "YouTube" };

export default async function YoutubePage(props: PageProps<"/youtube">) {
  const q = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return <YoutubeOverview connected={one(q.connected)} error={one(q.error)} />;
}
