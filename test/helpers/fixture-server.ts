import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sitesRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/sites",
);

export type FixtureServer = {
  origin: string;
  close(): Promise<void>;
};

function contentType(filename: string): string {
  if (filename.endsWith(".html")) return "text/html; charset=utf-8";
  if (filename.endsWith(".xml")) return "application/xml; charset=utf-8";
  if (filename.endsWith(".js")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const server = http.createServer(async (request, response) => {
    const host = request.headers.host ?? "127.0.0.1";
    const requestUrl = new URL(request.url ?? "/", `http://${host}`);
    if (requestUrl.pathname === "/robots.txt") {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end(
        `User-agent: *\nDisallow: /blocked/\nSitemap: http://${host}/sitemap.xml\n`,
      );
      return;
    }
    if (requestUrl.pathname === "/sitemap.xml") {
      response.writeHead(200, { "content-type": "application/xml" });
      response.end(
        `<?xml version="1.0"?><urlset><url><loc>http://${host}/healthy/</loc></url></urlset>`,
      );
      return;
    }
    if (requestUrl.pathname === "/__redirect") {
      response.writeHead(302, { location: "/healthy/" });
      response.end();
      return;
    }
    if (requestUrl.pathname === "/__large") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("x".repeat(4_096));
      return;
    }
    if (requestUrl.pathname === "/__slow") {
      setTimeout(() => {
        if (!response.destroyed) {
          response.writeHead(200, { "content-type": "text/plain" });
          response.end("eventually");
        }
      }, 200);
      return;
    }

    let relative = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, "");
    if (!relative || relative.endsWith("/")) relative += "index.html";
    const destination = path.resolve(sitesRoot, relative);
    if (
      !destination.startsWith(`${sitesRoot}${path.sep}`) &&
      destination !== sitesRoot
    ) {
      response.writeHead(400, { "content-type": "text/plain" });
      response.end("Invalid path");
      return;
    }
    try {
      const body = await fs.readFile(destination);
      response.writeHead(200, { "content-type": contentType(destination) });
      response.end(body);
    } catch {
      response.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><html><head><title>Not found</title></head><body><h1>Not found</h1></body></html>",
      );
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Fixture server did not bind to a TCP port");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
