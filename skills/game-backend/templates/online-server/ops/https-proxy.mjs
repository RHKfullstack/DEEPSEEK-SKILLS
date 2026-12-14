/** Owns the loopback HTTPS reverse proxy that terminates TLS and forwards sanitized request metadata. */

import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { request as httpRequest } from "node:http";

const DEFAULT_HOST = "127.0.0.1";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const HOP_BY_HOP_HEADERS = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
]);
const STRIPPED_REQUEST_HEADERS = new Set([...HOP_BY_HOP_HEADERS, "x-forwarded-for", "x-forwarded-proto", "forwarded"]);
const HTTP_BAD_GATEWAY = 502;
const BACKEND_TIMEOUT_MS = 15_000;
const HEADERS_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const TLS_MIN_VERSION = "TLSv1.2";
const TLS_MAX_VERSION = "TLSv1.3";

export async function startHttpsProxy({ targetUrl, certPath, keyPath, host = DEFAULT_HOST, port = 0 }) {
  const target = new URL(targetUrl);
  if (target.protocol !== "http:" || !LOOPBACK_HOSTS.has(target.hostname)) {
    throw new Error("HTTPS proxy target must be a loopback http URL.");
  }
  if (host !== DEFAULT_HOST) throw new Error("HTTPS proxy must bind 127.0.0.1.");
  const tlsOptions = {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
    minVersion: TLS_MIN_VERSION,
    maxVersion: TLS_MAX_VERSION,
  };
  const server = createServer(tlsOptions, (request, response) => forwardRequest(request, response, target));
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  return {
    url: `https://${host}:${address.port}`,
    port: address.port,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function forwardRequest(request, response, target) {
  const forwardedHeaders = buildForwardHeaders(request);
  const upstream = httpRequest({
    hostname: target.hostname,
    port: target.port,
    method: request.method,
    path: request.url,
    headers: forwardedHeaders,
    timeout: BACKEND_TIMEOUT_MS,
  }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode ?? HTTP_BAD_GATEWAY, buildResponseHeaders(upstreamResponse.headers));
    upstreamResponse.pipe(response);
  });
  upstream.on("timeout", () => upstream.destroy(new Error("loopback_backend_timeout")));
  upstream.on("error", () => sendBadGateway(response));
  request.on("aborted", () => upstream.destroy());
  request.pipe(upstream);
}

function buildForwardHeaders(request) {
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || STRIPPED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    headers[name] = value;
  }
  headers["x-forwarded-for"] = request.socket.remoteAddress ?? DEFAULT_HOST;
  headers["x-forwarded-proto"] = "https";
  return headers;
}

function buildResponseHeaders(upstreamHeaders) {
  const headers = {};
  for (const [name, value] of Object.entries(upstreamHeaders)) {
    if (value === undefined || HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
    headers[name] = value;
  }
  return headers;
}

function sendBadGateway(response) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(HTTP_BAD_GATEWAY, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify({ ok: false, error: { code: "bad_gateway", message: "Local HTTPS proxy could not reach the API." } }));
}
