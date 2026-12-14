#!/usr/bin/env node
/**
 * Serve a build under /uml-editor-app/, the way GitHub Pages serves a project
 * site, so tests cover relative paths and the service worker scope.
 * Usage: node e2e/serve-dist.mjs [port] [root]   (root defaults to dist/)
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

export const PREFIX = "/uml-editor-app/";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

/** Start a static server for `root` on `port`; resolves with the server once listening. */
export function startServer(root, port) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/" || url.pathname === "/uml-editor-app") {
      res.writeHead(302, { Location: PREFIX });
      res.end();
      return;
    }
    if (!url.pathname.startsWith(PREFIX)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname.slice(PREFIX.length)));
    if (path.startsWith("..")) {
      res.writeHead(400);
      res.end();
      return;
    }
    if (path === "." || path === "") path = "index.html";
    const file = join(root, path);
    if (!existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4174);
  const root = process.argv[3] ?? fileURLToPath(new URL("../dist/", import.meta.url));
  await startServer(root, port);
  console.log(`Serving ${root} at http://localhost:${port}${PREFIX}`);
}
