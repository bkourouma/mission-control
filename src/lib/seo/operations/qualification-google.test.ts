import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ request: vi.fn(), env: vi.fn(), gsc: vi.fn(), umami: vi.fn() }));
vi.mock("google-auth-library", () => ({ JWT: class { request = mocks.request; } }));
vi.mock("@/lib/env", () => ({ getEnv: mocks.env }));
vi.mock("../sites-sources", () => ({ listGscPropertyOptions: mocks.gsc, listUmamiWebsiteOptions: mocks.umami }));
import { discoverAccessibleAnalytics } from "./qualification-google";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.mockReturnValue({ GSC_CREDENTIALS: JSON.stringify({ client_email: "private@example.test", private_key: "private-key-value" }) });
  mocks.gsc.mockResolvedValue({ configured: true, properties: [{ siteUrl: "sc-domain:example.test", permissionLevel: "siteOwner" }], error: null });
  mocks.umami.mockResolvedValue({ configured: true, websites: [{ id: "umami", domain: "example.test", name: "Name is not used", linkedSiteId: null }], error: null });
});
describe("read-only accessible Google properties inventory", () => {
  it("enumerates account property identifiers and exact web stream URIs without using display names", async () => {
    mocks.request.mockResolvedValueOnce({ data: { accountSummaries: [{ propertySummaries: [{ property: "properties/123", displayName: "Irrelevant" }] }] } }).mockResolvedValueOnce({ data: { dataStreams: [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: "https://example.test", measurementId: "G-EXAMPLE123" } }, { type: "ANDROID_APP_DATA_STREAM" }] } });
    const result = await discoverAccessibleAnalytics();
    expect(result.ga4).toEqual([{ value: "123", uri: "https://example.test", measurementId: "G-EXAMPLE123" }]);
    expect(result.gsc).toEqual([{ value: "sc-domain:example.test", permission: "siteOwner" }]);
    expect(mocks.request.mock.calls.map(([r]) => r.url)).toEqual(["https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", "https://analyticsadmin.googleapis.com/v1beta/properties/123/dataStreams?pageSize=200"]);
    expect(JSON.stringify(result)).not.toContain("private-key-value");
  });
  it("does not treat a bounded partial inventory as complete", async () => {
    mocks.request.mockResolvedValueOnce({ data: { accountSummaries: [{ propertySummaries: [{ property: "properties/123" }] }], nextPageToken: "more" } });
    const result = await discoverAccessibleAnalytics();
    expect(result.ga4).toEqual([]); expect(result.limitations).toContain("GA4_ADMIN_INVENTORY_EXCEEDS_BOUNDED_SCAN");
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });
  it("keeps an unavailable Admin API distinct from no properties and never exposes provider errors", async () => {
    mocks.request.mockRejectedValue(new Error("secret-token private@example.test"));
    const result = await discoverAccessibleAnalytics();
    expect(result.limitations).toContain("GA4_ADMIN_INVENTORY_UNAVAILABLE_CHECK_ACCESS_AND_API");
    expect(JSON.stringify(result)).not.toContain("secret-token"); expect(JSON.stringify(result)).not.toContain("private@example.test");
  });
  it("does not request Google when no account credential exists", async () => {
    mocks.env.mockReturnValue({}); const result = await discoverAccessibleAnalytics();
    expect(result.limitations).toContain("GA4_ADMIN_ACCOUNT_NOT_CONFIGURED"); expect(mocks.request).not.toHaveBeenCalled();
  });
});
