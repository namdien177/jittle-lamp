/// <reference types="bun-types" />

// Run by Bun for each test: the real API on a database of its own, and the built web app behind the
// rewrites production uses. Uploads stay in memory and nothing leaves this machine.

import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { createApp } from "../../../backend/src/app";

const [stackDir, databasePath] = process.argv.slice(2);
if (!stackDir || !databasePath) throw new Error("Usage: bun server.ts <prepared folder> <database file>");

type Rewrite = { source: string; destination: string };
const vercelConfig = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as { rewrites: Rewrite[] };

/** "/api/:path*" as Vercel reads it: the rest of the address, slashes included. */
const matchRewrite = (rewrite: Rewrite, pathname: string): string | null => {
  const pattern = new RegExp(`^${rewrite.source.replace("/:path*", "(?:/(?<path>.*))?")}$`);
  const match = pattern.exec(pathname);
  return match ? rewrite.destination.replace(":path*", match.groups?.path ?? "") : null;
};

const findDestination = (pathname: string): string => {
  for (const rewrite of vercelConfig.rewrites) {
    const destination = matchRewrite(rewrite, pathname);
    if (destination !== null) return destination;
  }
  throw new Error(`vercel.json has no rewrite for ${pathname}`);
};

const findFreePort = (): number => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const { port } = probe;
  probe.stop(true);
  if (!port) throw new Error("No free port");
  return port;
};

const webRoot = join(stackDir, "web");
const apiOrigin = `http://127.0.0.1:${findFreePort()}`;

const web = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 60,
  fetch(request) {
    const url = new URL(request.url);
    const file = join(webRoot, decodeURIComponent(url.pathname));
    if (!url.pathname.includes("..") && existsSync(file) && statSync(file).isFile()) return new Response(Bun.file(file));

    const destination = findDestination(url.pathname);
    if (destination.startsWith("/")) return new Response(Bun.file(join(webRoot, destination)));
    // Production's API address, answered by the API of this test.
    const { pathname } = new URL(destination);
    return fetch(`${apiOrigin}${pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual"
    });
  }
});

const authEnv = parseEnv(readFileSync(join(stackDir, "auth.env"), "utf8"));
copyFileSync(join(stackDir, "start.db"), databasePath);

const { app } = createApp(
  {
    ...authEnv,
    DATABASE_URL: `file:${databasePath}`,
    RUN_DB_MIGRATIONS: "false",
    LOG_LEVEL: "error",
    WEB_APP_ORIGIN: web.url.origin,
    JITTLE_LAMP_WEB_ORIGIN: web.url.origin,
    JITTLE_LAMP_API_ORIGIN: apiOrigin,
    // Made up: enough for the Slack pages to open, never sent to Slack.
    SLACK_CLIENT_ID: "test-client",
    SLACK_CLIENT_SECRET: "test-client-secret",
    SLACK_SIGNING_SECRET: "test-signing-secret"
  },
  // Stands in for ffmpeg: the recording is kept as it was uploaded.
  { videoNormalizer: async ({ payload }) => ({ payload, mimeType: "video/mp4" }) }
);
app.listen({ hostname: "127.0.0.1", port: Number(new URL(apiOrigin).port) });

console.log(`READY ${JSON.stringify({ webOrigin: web.url.origin, apiOrigin })}`);
