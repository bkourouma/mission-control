import { describe, expect, it, vi } from "vitest";
import {
  businessAvailability,
  businessEventSchema,
  businessSourceSchema,
  fetchBusinessReport,
  sumMeasuredValues,
  confirmDeclaredGa4Domain,
  normalizeCrmCountry,
} from "./business-core";

describe("business measurements retain their actual meaning", () => {
  it("normalizes only exact declared CRM countries without guessing a city or ambiguous label", () => {
    for (const value of ["CI", "civ", " Côte d’Ivoire ", "Cote d'Ivoire"])
      expect(normalizeCrmCountry(value)).toBe("ci");
    expect(normalizeCrmCountry("FRA")).toBe("fr");
    expect(normalizeCrmCountry("France")).toBe("fr");
    for (const value of [
      undefined,
      null,
      "",
      "Congo",
      "Abidjan",
      "Afrique",
      "CI / France",
      "ZZ",
    ])
      expect(normalizeCrmCountry(value)).toBe("");
  });
  it("never adds measured values across currencies", () => {
    expect(
      sumMeasuredValues([
        { value: 10, currency: "EUR" },
        { value: 10, currency: "USD" },
      ]),
    ).toEqual({
      value: null,
      currency: null,
      limitations: ["BUSINESS_CURRENCY_MIXED"],
    });
    expect(
      sumMeasuredValues([
        { value: 10, currency: "EUR" },
        { value: 2, currency: "EUR" },
      ]),
    ).toEqual({ value: 12, currency: "EUR", limitations: [] });
  });
  it("requires positive events at the exact domain to confirm a declared GA4 property", async () => {
    const request = vi.fn().mockResolvedValue({
      rows: [
        {
          dimensionValues: [{ value: "example.com" }],
          metricValues: [{ value: "0" }],
        },
      ],
    });
    expect(
      await confirmDeclaredGa4Domain(
        { serviceAccount: "test", request },
        "123",
        "example.com",
        "2026-11-01",
        "2026-11-17",
      ),
    ).toBeNull();
    request.mockResolvedValue({
      rows: [
        {
          dimensionValues: [{ value: "wrong.example.com" }],
          metricValues: [{ value: "12" }],
        },
      ],
    });
    expect(
      await confirmDeclaredGa4Domain(
        { serviceAccount: "test", request },
        "123",
        "example.com",
        "2026-11-01",
        "2026-11-17",
      ),
    ).toBeNull();
    request.mockResolvedValue({
      rows: [
        {
          dimensionValues: [{ value: "example.com" }],
          metricValues: [{ value: "12" }],
        },
      ],
    });
    expect(
      await confirmDeclaredGa4Domain(
        { serviceAccount: "test", request },
        "123",
        "example.com",
        "2026-11-01",
        "2026-11-17",
      ),
    ).toMatchObject({ domain: "example.com", eventCount: 12 });
  });
  it("distinguishes no connector, no coverage, measured zero and test", () => {
    expect(
      businessAvailability({ configured: false, covered: false, rows: [] }),
    ).toBe("NOT_CONFIGURED");
    expect(
      businessAvailability({ configured: true, covered: false, rows: [] }),
    ).toBe("MISSING");
    expect(
      businessAvailability({ configured: true, covered: true, rows: [] }),
    ).toBe("ZERO_OBSERVED");
    expect(
      businessAvailability({
        configured: true,
        covered: true,
        rows: [{ count: 0 }],
      }),
    ).toBe("ZERO_OBSERVED");
    expect(
      businessAvailability({
        configured: true,
        covered: true,
        rows: [{ count: 2 }],
      }),
    ).toBe("OBSERVED");
    expect(
      businessAvailability({
        configured: true,
        covered: true,
        rows: [{ count: 2 }],
        isTest: true,
      }),
    ).toBe("TEST");
  });
  it("minimises event payloads and requires a source for qualification", () => {
    expect(
      businessEventSchema.safeParse({
        eventId: "x",
        at: new Date(),
        email: "personal@example.com",
      }).success,
    ).toBe(false);
    expect(
      businessEventSchema.safeParse({
        eventId: "x",
        at: new Date(),
        pagePath: "/contact?email=secret",
      }).success,
    ).toBe(false);
    expect(
      businessEventSchema.safeParse({ eventId: "x", at: new Date(), value: 40 })
        .success,
    ).toBe(false);
    expect(
      businessSourceSchema.safeParse({
        kind: "GA4",
        metric: "QUALIFIED_LEADS",
        eventName: "generate_lead",
        definition: "form",
        provenanceUrl: "https://example.com",
        reviewAt: new Date(),
      }).success,
    ).toBe(false);
  });
  it("imports actual country, browser language and device, only from the site's organic sessions", async () => {
    const request = vi.fn().mockResolvedValue({
      rowCount: 1,
      rows: [
        {
          dimensionValues: [
            { value: "20261117" },
            { value: "/contact?foo=private" },
            { value: "CI" },
            { value: "fr-CI" },
            { value: "mobile" },
          ],
          metricValues: [{ value: "3" }],
        },
      ],
    });
    const rows = await fetchBusinessReport(
      { serviceAccount: "test", request },
      "123",
      "qualified_by_sales",
      "2026-11-01",
      "2026-11-17",
      "example.com",
    );
    expect(rows).toEqual([
      {
        date: "2026-11-17",
        pagePath: "/contact",
        country: "ci",
        language: "fr-ci",
        device: "MOBILE",
        count: 3,
        value: null,
        currency: null,
      },
    ]);
    expect(request.mock.calls[0][1]).toMatchObject({
      dimensions: [
        { name: "date" },
        { name: "landingPage" },
        { name: "countryId" },
        { name: "languageCode" },
        { name: "deviceCategory" },
      ],
      metrics: [{ name: "eventCount" }],
    });
    expect(JSON.stringify(request.mock.calls[0][1])).toContain(
      "Organic Search",
    );
    expect(JSON.stringify(request.mock.calls[0][1])).toContain("hostName");
    expect(JSON.stringify(request.mock.calls[0][1])).toContain(
      "qualified_by_sales",
    );
  });
  it("does not import a thresholded report as a complete zero", async () => {
    await expect(
      fetchBusinessReport(
        {
          serviceAccount: "test",
          request: vi.fn().mockResolvedValue({
            metadata: { subjectToThresholding: true },
            rows: [],
          }),
        },
        "123",
        "*",
        "2026-11-01",
        "2026-11-17",
        "example.com",
      ),
    ).rejects.toThrow("incomplet");
  });
  it("rejects rowCount claiming omitted rows even when the response is empty", async () => {
    await expect(
      fetchBusinessReport(
        {
          serviceAccount: "test",
          request: vi.fn().mockResolvedValue({ rowCount: 5, rows: [] }),
        },
        "123",
        "*",
        "2026-11-01",
        "2026-11-17",
        "example.com",
      ),
    ).rejects.toThrow("incohérent");
  });
  it("refuses a truncated report instead of storing a partial period", async () => {
    const row = {
      dimensionValues: [
        { value: "20261117" },
        { value: "/" },
        { value: "CI" },
        { value: "fr" },
        { value: "desktop" },
      ],
      metricValues: [{ value: "0" }],
    };
    const request = vi
      .fn()
      .mockResolvedValue({ rowCount: 6000, rows: Array(1000).fill(row) });
    await expect(
      fetchBusinessReport(
        { serviceAccount: "test", request },
        "123",
        "*",
        "2026-11-01",
        "2026-11-17",
        "example.com",
      ),
    ).rejects.toThrow("volumineux");
    expect(request).toHaveBeenCalledTimes(5);
  });
});
