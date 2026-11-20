import {
  mkdtemp,
  writeFile,
  readFile,
  appendFile,
  rename,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildBatch,
  forwardRobotLogs,
  parseLogLine,
  readConfiguration,
} from "./forward-robot-logs.mjs";

const hosts = { "site.example": "site-id", "other.example": "other-id" };
const line = (extra = {}) =>
  JSON.stringify({
    host: "site.example",
    remote_addr: "66.249.66.1",
    time_iso8601: "2026-11-20T09:00:00Z",
    request_uri: "/article?email=private@example.com",
    status: 200,
    http_user_agent: "Googlebot/2.1",
    ...extra,
  });
const directories = [];
afterEach(async () => {
  for (const dir of directories.splice(0))
    await rm(dir, { recursive: true, force: true });
});
async function setup(content) {
  const dir = await mkdtemp(join(tmpdir(), "robot-forward-"));
  directories.push(dir);
  const file = join(dir, "nginx.jsonl");
  await writeFile(file, content);
  return {
    file,
    rotatedFile: file + ".1",
    cursor: join(dir, "cursor.json"),
    endpoint: "https://dashboard.example/api/ingest/seo-robots",
    token: "secret-in-memory",
    hosts,
  };
}
const acknowledged = () =>
  vi.fn(async (_url, options) => ({
    ok: true,
    status: 200,
    json: async () => ({
      accepted: JSON.parse(options.body).events.length,
      rejected: 0,
    }),
  }));

describe("bounded nginx log adapter", () => {
  it("maps configured hosts and removes query strings before sending", () => {
    expect(parseLogLine(line(), hosts)).toMatchObject({
      siteId: "site-id",
      event: { url: "https://site.example/article", ip: "66.249.66.1" },
    });
    expect(
      parseLogLine(line({ http_user_agent: "Mozilla" }), hosts),
    ).toBeNull();
    expect(parseLogLine(line({ host: "unknown.example" }), hosts)).toBeNull();
    expect(parseLogLine("{bad", hosts)).toBeNull();
    expect(
      parseLogLine(line({ request_uri: "https://attacker.example/" }), hosts),
    ).toBeNull();
  });
  it("limits batches and never consumes an incomplete final line or the next host", () => {
    const source = Buffer.from(
      Array.from({ length: 101 }, () => line()).join("\n") + "\n",
    );
    const batch = buildBatch(source, 10, "identity", hosts);
    expect(batch.body.events).toHaveLength(100);
    expect(batch.offset).toBeLessThan(source.length + 10);
    const mix = buildBatch(
      Buffer.from(line() + "\n" + line({ host: "other.example" }) + "\n"),
      0,
      "identity",
      hosts,
    );
    expect(mix.body.events).toHaveLength(1);
    const partial = buildBatch(
      Buffer.from(line() + "\n" + line()),
      0,
      "identity",
      hosts,
    );
    expect(partial.body.events).toHaveLength(1);
    expect(() =>
      buildBatch(Buffer.alloc(20_000, 65), 0, "identity", hosts),
    ).toThrow("LOG_LINE_TOO_LARGE");
  });
  it("advances the durable cursor only after acknowledgement and persists no event data", async () => {
    const config = await setup(line() + "\n");
    const fetch = acknowledged();
    const result = await forwardRobotLogs(config, fetch);
    expect(result.status).toBe("sent");
    const raw = await readFile(config.cursor, "utf8");
    expect(JSON.parse(raw).offset).toBe(Buffer.byteLength(line() + "\n"));
    expect(raw).not.toContain("66.249");
    expect(raw).not.toContain("secret");
    expect(raw).not.toContain("email");
    expect((await forwardRobotLogs(config, fetch)).status).toBe("idle");
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("replays the identical batch after an ambiguous POST even when more logs arrive", async () => {
    const config = await setup(line() + "\n");
    let original;
    const lost = vi.fn(async (_url, options) => {
      original = options.body;
      throw new Error("response lost");
    });
    expect((await forwardRobotLogs(config, lost)).status).toBe("ambiguous");
    expect(JSON.parse(await readFile(config.cursor, "utf8")).offset).toBe(0);
    await appendFile(config.file, line({ request_uri: "/new" }) + "\n");
    const retry = vi.fn(async (_url, options) => {
      expect(options.body).toBe(original);
      return {
        ok: true,
        status: 200,
        json: async () => ({ accepted: 1, rejected: 0, duplicate: true }),
      };
    });
    expect((await forwardRobotLogs(config, retry)).duplicate).toBe(true);
    const after = JSON.parse(await readFile(config.cursor, "utf8"));
    expect(after.pending).toBeUndefined();
    expect(after.failures).toBe(1);
    const next = acknowledged();
    await forwardRobotLogs(config, next);
    expect(JSON.parse(next.mock.calls[0][1].body).events[0].url).toBe(
      "https://site.example/new",
    );
  });
  it("drains a rotated inode before reading the new file", async () => {
    const config = await setup(line() + "\n");
    const fetch = acknowledged();
    await forwardRobotLogs(config, fetch);
    await appendFile(config.file, line({ request_uri: "/rotated" }) + "\n");
    await rename(config.file, config.rotatedFile);
    await writeFile(config.file, line({ request_uri: "/current" }) + "\n");
    await forwardRobotLogs(config, fetch);
    expect(JSON.parse(fetch.mock.calls[1][1].body).events[0].url).toBe(
      "https://site.example/rotated",
    );
    expect((await forwardRobotLogs(config, fetch)).rotationGap).toBe(false);
    expect(JSON.parse(fetch.mock.calls[2][1].body).events[0].url).toBe(
      "https://site.example/current",
    );
  });
  it("distinguishes copy-truncation from replay using an anchor and generation", async () => {
    const config = await setup(line() + "\n");
    const fetch = acknowledged();
    await forwardRobotLogs(config, fetch);
    const firstId = JSON.parse(fetch.mock.calls[0][1].body).batchId;
    await writeFile(config.file, line({ request_uri: "/other" }) + "\n");
    expect((await forwardRobotLogs(config, fetch)).rotationGap).toBe(true);
    expect(JSON.parse(fetch.mock.calls[1][1].body).batchId).not.toBe(firstId);
  });
  it("requires private configuration and HTTPS", () => {
    expect(() =>
      readConfiguration({
        APP_URL: "http://dashboard.example",
        MC_ROBOTS_LOG_FILE: "log",
        MC_ROBOTS_CURSOR_FILE: "cursor",
        INGEST_TOKEN: "secret",
        MC_ROBOTS_SITE_MAP: JSON.stringify(hosts),
      }),
    ).toThrow();
  });
});
