import { JWT } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { parseCredentials } from "@/lib/gsc";
import { listGscPropertyOptions, listUmamiWebsiteOptions } from "../sites-sources";

export interface AnalyticsDiscovery {
  gsc: { value: string; permission: string | null }[];
  ga4: { value: string; uri: string; measurementId: string | null }[];
  umami: { value: string; domain: string; linkedSiteId: string | null }[];
  limitations: string[];
}

/** Free, read-only inventory. No event, conversion or paid report is generated. */
export async function discoverAccessibleAnalytics(): Promise<AnalyticsDiscovery> {
  const result: AnalyticsDiscovery = { gsc: [], ga4: [], umami: [], limitations: [] };
  const [gsc, umami] = await Promise.allSettled([listGscPropertyOptions(), listUmamiWebsiteOptions()]);
  if (gsc.status === "fulfilled") {
    result.gsc = gsc.value.properties.map(p => ({ value: p.siteUrl, permission: p.permissionLevel }));
    if (!gsc.value.configured) result.limitations.push("GSC_ACCOUNT_NOT_CONFIGURED");
    else if (gsc.value.error) result.limitations.push("GSC_INVENTORY_UNAVAILABLE");
  } else result.limitations.push("GSC_INVENTORY_UNAVAILABLE");
  if (umami.status === "fulfilled") {
    result.umami = umami.value.websites.flatMap(w => w.domain ? [{ value: w.id, domain: w.domain, linkedSiteId: w.linkedSiteId }] : []);
    if (!umami.value.configured) result.limitations.push("UMAMI_ACCOUNT_NOT_CONFIGURED");
    else if (umami.value.error) result.limitations.push("UMAMI_INVENTORY_UNAVAILABLE");
  } else result.limitations.push("UMAMI_INVENTORY_UNAVAILABLE");

  try {
    const credentials = parseCredentials(getEnv().GSC_CREDENTIALS);
    if (!credentials) { result.limitations.push("GA4_ADMIN_ACCOUNT_NOT_CONFIGURED"); return result; }
    const client = new JWT({ email: credentials.clientEmail, key: credentials.privateKey, scopes: ["https://www.googleapis.com/auth/analytics.readonly"] });
    // Official Admin API. Property display names are deliberately not used for matching.
    const response = await client.request<{ accountSummaries?: { propertySummaries?: { property?: string }[] }[]; nextPageToken?: string }>({
      url: "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", timeout: 15_000,
    });
    const properties = [...new Set((response.data.accountSummaries ?? []).flatMap(a => a.propertySummaries ?? []).flatMap(p => /^properties\/\d+$/.test(p.property ?? "") ? [p.property!] : []))];
    if (response.data.nextPageToken || properties.length > 30) {
      // Incomplete inventory cannot establish an unambiguous association.
      result.limitations.push("GA4_ADMIN_INVENTORY_EXCEEDS_BOUNDED_SCAN");
      return result;
    }
    for (const property of properties) {
      const streams = await client.request<{ dataStreams?: { type?: string; webStreamData?: { defaultUri?: string; measurementId?: string } }[]; nextPageToken?: string }>({
        url: `https://analyticsadmin.googleapis.com/v1beta/${property}/dataStreams?pageSize=200`, timeout: 15_000,
      });
      if (streams.data.nextPageToken) { result.limitations.push("GA4_STREAM_INVENTORY_INCOMPLETE"); continue; }
      for (const stream of streams.data.dataStreams ?? []) {
        if (stream.type !== "WEB_DATA_STREAM" || !stream.webStreamData?.defaultUri) continue;
        result.ga4.push({ value: property.slice("properties/".length), uri: stream.webStreamData.defaultUri, measurementId: stream.webStreamData.measurementId ?? null });
      }
    }
  } catch {
    // Never persist Google's raw error, service-account email, token or credential material.
    result.limitations.push("GA4_ADMIN_INVENTORY_UNAVAILABLE_CHECK_ACCESS_AND_API");
  }
  return result;
}
