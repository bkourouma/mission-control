import type { Metadata } from "next";
import { ChannelDetail } from "@/components/youtube/channel-detail";
import { parseYtRange } from "@/lib/youtube/core";

export const metadata: Metadata = { title: "Chaîne YouTube" };

export default async function YoutubeChannelPage(props: PageProps<"/youtube/[id]">) {
  const [{ id }, search] = await Promise.all([props.params, props.searchParams]);
  return <ChannelDetail id={id} range={parseYtRange(search.range)} />;
}
