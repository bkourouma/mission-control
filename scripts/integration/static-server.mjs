#!/usr/bin/env node
/**
 * Serveur HTTP statique minimal, pour sonder un site déjà construit (dist, build, out, public, _site…).
 *
 *   node static-server.mjs <dossier|auto> <port>
 *
 * Écoute TOUJOURS sur 127.0.0.1 (aucune option pour changer). `auto` = premier dossier existant parmi
 * dist, build, out, public, _site qui contient un index.html ; sinon le dossier courant.
 * GET et HEAD seulement. Les chemins sortant du dossier servi (`..`, `%2e%2e`, octets nuls, antislash,
 * liens symboliques vers l'extérieur) sont refusés.
 * Code de sortie : 2 = mauvais usage (port ou dossier invalide), 1 = écoute impossible.
 * Node >= 20, aucune dépendance.
 */
import { createServer } from "node:http";
import { existsSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOST = "127.0.0.1";
const AUTO_DIRS = ["dist", "build", "out", "public", "_site"];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

/** Dossier à servir : `auto` ou un chemin (relatif au dossier courant `cwd`). */
export function resolveRoot(cwd, arg) {
  if (arg && arg !== "auto") return resolve(cwd, arg);
  for (const dir of AUTO_DIRS) {
    if (existsSync(join(cwd, dir, "index.html"))) return resolve(cwd, dir);
  }
  return resolve(cwd);
}

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isDirectory = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Vrai si `target` est `root` ou se trouve dessous (chemins réels). */
function isInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Crée le serveur (non démarré).
 * @param {string} root dossier servi
 * @returns {import("node:http").Server}
 */
export function createStaticServer(root) {
  const rootPath = resolve(root);
  let realRoot;
  try {
    realRoot = realpathSync(rootPath);
  } catch {
    realRoot = rootPath;
  }

  /** Chemin réel d'un fichier à servir, ou null s'il n'existe pas / sort du dossier. */
  const safeFile = (path) => {
    if (!isFile(path)) return null;
    try {
      const real = realpathSync(path);
      return isInside(realRoot, real) ? real : null;
    } catch {
      return null;
    }
  };

  /** Trouve le fichier correspondant aux segments décodés de l'URL. */
  const locate = (segments, trailingSlash) => {
    const base = join(rootPath, ...segments);
    if (trailingSlash || segments.length === 0) return safeFile(join(base, "index.html"));
    return (
      safeFile(base) ?? safeFile(`${base}.html`) ?? (isDirectory(base) ? safeFile(join(base, "index.html")) : null)
    );
  };

  const send = (req, res, status, type, body, extra = {}) => {
    res.writeHead(status, {
      "Content-Type": type,
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  };

  return createServer(async (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        send(req, res, 405, "text/plain; charset=utf-8", "405 Method Not Allowed", { Allow: "GET, HEAD" });
        return;
      }

      const rawPath = (req.url ?? "/").split(/[?#]/)[0];
      if (/%00|%5c|\\|\0/i.test(rawPath)) {
        send(req, res, 403, "text/plain; charset=utf-8", "403 Forbidden");
        return;
      }
      let decoded;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch {
        send(req, res, 400, "text/plain; charset=utf-8", "400 Bad Request");
        return;
      }
      if (!decoded.startsWith("/") || decoded.includes("\0") || decoded.includes("\\")) {
        send(req, res, 403, "text/plain; charset=utf-8", "403 Forbidden");
        return;
      }
      const parts = decoded.split("/").filter((s) => s !== "");
      if (parts.some((s) => s === ".." || s === ".")) {
        send(req, res, 403, "text/plain; charset=utf-8", "403 Forbidden");
        return;
      }
      // Fichiers cachés (.env, .git…) jamais servis, sauf .well-known.
      if (parts.some((s) => s.startsWith(".") && s !== ".well-known")) {
        send(req, res, 404, "text/plain; charset=utf-8", "404 Not Found");
        return;
      }

      const file = locate(parts, decoded.endsWith("/"));
      if (file) {
        const body = await readFile(file);
        const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
        res.writeHead(200, {
          "Content-Type": type,
          "Content-Length": body.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : body);
        return;
      }

      const notFound = safeFile(join(rootPath, "404.html"));
      if (notFound) {
        send(req, res, 404, TYPES[".html"], (await readFile(notFound)).toString("utf8"));
        return;
      }
      send(req, res, 404, "text/plain; charset=utf-8", "404 Not Found");
    } catch {
      if (!res.headersSent) send(req, res, 500, "text/plain; charset=utf-8", "500 Internal Server Error");
      else res.end();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Ligne de commande
// ---------------------------------------------------------------------------------------------

function main(argv) {
  const [rootArg, portArg] = argv;
  if (rootArg === undefined || portArg === undefined || !/^\d{1,5}$/.test(portArg) || Number(portArg) > 65535) {
    console.error("Usage : node static-server.mjs <dossier|auto> <port>   (port 0-65535, écoute sur 127.0.0.1)");
    process.exit(2);
  }
  const root = resolveRoot(process.cwd(), rootArg);
  if (!isDirectory(root)) {
    console.error(`Dossier introuvable : ${root}`);
    process.exit(2);
  }

  const server = createStaticServer(root);
  server.on("error", (err) => {
    console.error(`Écoute impossible sur ${HOST}:${portArg} : ${err.message}`);
    process.exit(1);
  });
  server.listen(Number(portArg), HOST, () => {
    console.log(`Serveur statique : http://${HOST}:${server.address().port} (dossier ${root})`);
  });

  const stop = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

const normalizePath = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
const isMain =
  process.argv[1] !== undefined &&
  (import.meta.url === pathToFileURL(resolve(process.argv[1])).href ||
    normalizePath(fileURLToPath(import.meta.url)) === normalizePath(process.argv[1]));

if (isMain) main(process.argv.slice(2));

