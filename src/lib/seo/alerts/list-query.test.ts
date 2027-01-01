import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { parseAlertListQuery } from "./list-query";

const parse = (qs: string) => parseAlertListQuery(new URLSearchParams(qs));

describe("parseAlertListQuery", () => {
  it("applique les défauts : page 1, 50 par page, aucun filtre", () => {
    expect(parse("")).toEqual({ page: 1, limit: 50 });
  });

  it("lit les filtres, la période, includeDisabled et la pagination", () => {
    expect(parse("status=OPEN&kind=custom&severity=critical&from=2026-10-01&to=2026-10-31&includeDisabled=true&page=2&limit=10")).toEqual({
      status: "OPEN",
      kind: "custom",
      severity: "critical",
      from: "2026-10-01",
      to: "2026-10-31",
      includeDisabled: true,
      page: 2,
      limit: 10,
    });
    expect(parse("includeDisabled=false")).toEqual({ includeDisabled: false, page: 1, limit: 50 });
    expect(parse("includeDisabled=1")).toEqual({ includeDisabled: true, page: 1, limit: 50 });
    expect(parse("includeDisabled=0")).toEqual({ includeDisabled: false, page: 1, limit: 50 });
  });

  it("ignore un paramètre vide", () => {
    expect(parse("status=&page=&includeDisabled=")).toEqual({ page: 1, limit: 50 });
  });

  it.each(["foo=1", "status=OPEN&status=SEEN", "status=AUTRE", "page=0", "limit=201", "from=2026-13-40", "from=2026-10-31&to=2026-10-01", "page=abc", "includeDisabled=oui"])("refuse %s (400)", (qs) => {
    let error: unknown;
    try {
      parse(qs);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(400);
  });

  it("nomme le paramètre inconnu", () => {
    expect(() => parse("zzz=1")).toThrow(/zzz/);
  });
});
