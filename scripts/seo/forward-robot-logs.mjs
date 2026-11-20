#!/usr/bin/env node
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { open, readFile, mkdir, rename } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_READ_BYTES = 1024 * 1024;
export const MAX_BATCH_BYTES = 480_000;
export const MAX_EVENTS = 100;
const MAX_LINE_BYTES = 16_384;

export function readConfiguration(env = process.env) {
  const file = env.MC_ROBOTS_LOG_FILE;
  const cursor = env.MC_ROBOTS_CURSOR_FILE;
  const endpoint = new URL("/api/ingest/seo-robots", env.APP_URL);
  if (
    !file ||
    !cursor ||
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    !env.INGEST_TOKEN
  )
    throw new Error("CONFIGURATION_INCOMPLETE");
  const hosts = JSON.parse(env.MC_ROBOTS_SITE_MAP ?? "{}");
  if (
    !hosts ||
    typeof hosts !== "object" ||
    Array.isArray(hosts) ||
    !Object.keys(hosts).length ||
    Object.entries(hosts).some(
      ([host, id]) =>
        !/^[a-z0-9.-]+$/.test(host) ||
        typeof id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(id),
    )
  )
    throw new Error("HOST_MAP_INVALID");
  return {
    file: resolve(file),
    cursor: resolve(cursor),
    rotatedFile: resolve(env.MC_ROBOTS_LOG_ROTATED_FILE ?? file + ".1"),
    endpoint: endpoint.href,
    token: env.INGEST_TOKEN,
    hosts,
  };
}

/** Only the nginx JSON fields needed to verify a crawler are retained in this transient object. */
export function parseLogLine(line, hosts) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const host = String(raw.host ?? "")
    .toLowerCase()
    .replace(/:\d+$/, "");
  const siteId = hosts[host];
  const ip = raw.remote_addr ?? raw.ip;
  const userAgent = raw.http_user_agent ?? raw.userAgent;
  const at = raw.time_iso8601 ?? raw.at;
  const rawUrl = raw.request_uri ?? raw.url;
  const status = Number(raw.status);
  if (
    !siteId ||
    typeof rawUrl !== "string" ||
    !rawUrl.length ||
    typeof ip !== "string" ||
    !isIP(ip) ||
    typeof userAgent !== "string" ||
    !/Googlebot\b/i.test(userAgent) ||
    userAgent.length > 500 ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    !Number.isFinite(Date.parse(at))
  )
    return null;
  let url;
  try {
    url = new URL(rawUrl, `https://${host}/`);
    if (
      url.protocol !== "https:" ||
      url.hostname !== host ||
      url.username ||
      url.password
    )
      return null;
  } catch {
    return null;
  }
  // Query strings may carry personal information. They are not needed for crawl coverage.
  return {
    siteId,
    event: {
      ip,
      userAgent,
      at: new Date(at).toISOString(),
      status,
      url: url.origin + url.pathname,
    },
  };
}

export function buildBatch(buffer, startOffset, identity, hosts, options = {}) {
  const maxEvents = options.maxEvents ?? MAX_EVENTS;
  const maxBytes = options.maxBytes ?? MAX_BATCH_BYTES;
  const events = [];
  let siteId = null;
  let consumed = 0;
  let skipped = 0;
  while (consumed < buffer.length) {
    const end = buffer.indexOf(10, consumed);
    if (end < 0) break; // A partially written final line is re-read after it is completed.
    const length = end - consumed;
    if (length > MAX_LINE_BYTES) throw new Error("LOG_LINE_TOO_LARGE");
    const parsed = parseLogLine(
      buffer.subarray(consumed, end).toString("utf8"),
      hosts,
    );
    if (parsed && siteId && parsed.siteId !== siteId) break;
    if (parsed) {
      const proposed = [...events, parsed.event];
      if (
        events.length &&
        (events.length >= maxEvents ||
          Buffer.byteLength(
            JSON.stringify({
              siteId: parsed.siteId,
              batchId: "0".repeat(64),
              events: proposed,
            }),
          ) > maxBytes)
      )
        break;
      siteId = parsed.siteId;
      events.push(parsed.event);
    } else skipped++;
    consumed = end + 1;
    if (events.length >= maxEvents) break;
  }
  if (consumed === 0 && buffer.length >= MAX_LINE_BYTES)
    throw new Error("LOG_LINE_TOO_LARGE");
  const offset = startOffset + consumed;
  const batchId = createHash("sha256")
    .update(`${identity}:${startOffset}:${offset}`)
    .digest("hex");
  return {
    body: siteId ? { siteId, batchId, events } : null,
    offset,
    skipped,
    consumed,
  };
}

async function atomicCursor(path, state) {
  const temporary = path + ".tmp-" + process.pid;
  const handle = await open(temporary, "w", 0o600);
  try {
    await handle.writeFile(JSON.stringify(state));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
  if (process.platform !== "win32") {
    const directory = await open(dirname(path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
}

async function loadCursor(path) {
  try {
    const state = JSON.parse(await readFile(path, "utf8"));
    if (
      !state ||
      typeof state.identity !== "string" ||
      !Number.isSafeInteger(state.offset) ||
      state.offset < 0
    )
      throw new Error("CURSOR_INVALID");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function chooseLog(config, cursor) {
  const current = await open(config.file, "r");
  const stat = await current.stat();
  const identity = `${stat.dev}:${stat.ino}`;
  let prefixChanged = false;
  if (cursor?.identity === identity && cursor.anchor) {
    const prefix = Buffer.alloc(cursor.anchor.length);
    const read = await current.read(prefix, 0, prefix.length, 0);
    prefixChanged =
      read.bytesRead !== prefix.length ||
      createHash("sha256").update(prefix).digest("hex") !==
        cursor.anchor.sha256;
  }
  if (!cursor || cursor.identity === identity) {
    const truncated = Boolean(
      cursor && (cursor.offset > stat.size || prefixChanged),
    );
    return {
      file: current,
      stat,
      identity,
      offset: cursor && !truncated ? cursor.offset : 0,
      generation: (cursor?.generation ?? 0) + (truncated ? 1 : 0),
      rotationGap: truncated,
    };
  }
  let drained = false;
  try {
    const rotated = await open(config.rotatedFile, "r");
    const old = await rotated.stat();
    if (
      `${old.dev}:${old.ino}` === cursor.identity &&
      cursor.offset < old.size
    ) {
      await current.close();
      return {
        file: rotated,
        stat: old,
        identity: cursor.identity,
        offset: cursor.offset,
        generation: cursor.generation ?? 0,
        rotationGap: false,
      };
    }
    drained =
      `${old.dev}:${old.ino}` === cursor.identity && cursor.offset === old.size;
    await rotated.close();
  } catch (error) {
    if (error.code !== "ENOENT") {
      await current.close();
      throw error;
    }
  }
  return {
    file: current,
    stat,
    identity,
    offset: 0,
    generation: 0,
    rotationGap: !drained,
  };
}

/** One bounded batch per invocation. Retries replay the same batch receipt until an acknowledgement is obtained. */
export async function forwardRobotLogs(config, fetcher = fetch) {
  await mkdir(dirname(config.cursor), { recursive: true, mode: 0o700 });
  let selected;
  try {
    const cursor = await loadCursor(config.cursor);
    selected = await chooseLog(config, cursor);
    if (
      cursor?.pending &&
      (cursor.identity !== selected.identity || selected.rotationGap)
    )
      throw new Error("PENDING_LOG_UNAVAILABLE");
    const bytes = cursor?.pending
      ? cursor.pending.endOffset - selected.offset
      : Math.min(
          MAX_READ_BYTES,
          Math.max(0, selected.stat.size - selected.offset),
        );
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_READ_BYTES)
      throw new Error("CURSOR_INVALID");
    if (!bytes) return { status: "idle", rotationGap: selected.rotationGap };
    const buffer = Buffer.alloc(bytes);
    const read = await selected.file.read(buffer, 0, bytes, selected.offset);
    const batch = buildBatch(
      buffer.subarray(0, read.bytesRead),
      selected.offset,
      `${selected.identity}:${selected.generation}`,
      config.hosts,
    );
    if (
      cursor?.pending &&
      (batch.offset !== cursor.pending.endOffset ||
        batch.body?.batchId !== cursor.pending.batchId)
    )
      throw new Error("PENDING_LOG_CHANGED");
    const prefix = Buffer.alloc(Math.min(256, selected.stat.size));
    await selected.file.read(prefix, 0, prefix.length, 0);
    const anchor = {
      length: prefix.length,
      sha256: createHash("sha256").update(prefix).digest("hex"),
    };
    const base = {
      identity: selected.identity,
      generation: selected.generation,
      anchor,
      offset: selected.offset,
      failures: cursor?.failures ?? 0,
    };
    if (!batch.body) {
      await atomicCursor(config.cursor, { ...base, offset: batch.offset });
      return {
        status: "idle",
        skipped: batch.skipped,
        rotationGap: selected.rotationGap,
      };
    }
    const body = JSON.stringify(batch.body);
    if (Buffer.byteLength(body) > MAX_BATCH_BYTES)
      throw new Error("BATCH_TOO_LARGE");
    // Persist only byte bounds and a batch receipt before sending. A retry stays identical even
    // if nginx appends new lines while a response from the previous POST is lost.
    const pending = { endOffset: batch.offset, batchId: batch.body.batchId };
    await atomicCursor(config.cursor, { ...base, pending });
    let response;
    let ack;
    try {
      response = await fetcher(config.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      ack = await response.json();
    } catch {
      await atomicCursor(config.cursor, {
        ...base,
        pending,
        failures: base.failures + 1,
      });
      return {
        status: "ambiguous",
        failures: base.failures + 1,
        cursorAdvanced: false,
      };
    }
    if (
      !response.ok ||
      !Number.isInteger(ack.accepted) ||
      !Number.isInteger(ack.rejected) ||
      ack.accepted + ack.rejected !== batch.body.events.length
    ) {
      await atomicCursor(config.cursor, {
        ...base,
        pending,
        failures: base.failures + 1,
      });
      return {
        status: "refused",
        http: response.status,
        cursorAdvanced: false,
        failures: base.failures + 1,
      };
    }
    await atomicCursor(config.cursor, { ...base, offset: batch.offset });
    return {
      status: "sent",
      accepted: ack.accepted,
      rejected: ack.rejected,
      duplicate: ack.duplicate === true,
      skipped: batch.skipped,
      rotationGap: selected.rotationGap,
    };
  } finally {
    await selected?.file.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const result = await forwardRobotLogs(readConfiguration());
    console.log(JSON.stringify(result));
    if (["ambiguous", "refused"].includes(result.status)) process.exitCode = 1;
  } catch {
    console.error(
      "Robot log forwarding failed. Check configuration, log format and cursor permissions.",
    );
    process.exitCode = 1;
  }
}
