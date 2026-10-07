/**
 * HTTP client for API tests. Talks to the test server only.
 *
 * Built on node:http instead of fetch for two reasons: the Host header must
 * be set freely (Node cannot resolve `<slug>.localhost`, so tenant requests go
 * to localhost with a tenant Host header), and redirects are never followed
 * off the test server (the app redirects to https://*.platzeo.de in places).
 */
import http from "node:http";
import { TEST_HOST, TEST_PORT, tenantHost } from "./env";

/**
 * Minimal cookie jar. It keeps name=value pairs and ignores Domain, Path and
 * Secure: the production build sets its session cookies for `.platzeo.de`
 * with Secure, which no real client would send back to http://localhost.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(setCookieHeaders: readonly string[]): void {
    for (const header of setCookieHeaders) {
      const [pair, ...attributes] = header.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attributes.some((a) => {
        const [key, val = ""] = a.trim().split("=");
        if (key.toLowerCase() === "max-age") return Number(val) <= 0;
        if (key.toLowerCase() === "expires") return new Date(val).getTime() <= Date.now();
        return false;
      });
      if (expired || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  /** First cookie whose name matches, e.g. `find(/session-token$/)`. */
  find(pattern: RegExp): { name: string; value: string } | undefined {
    for (const [name, value] of this.cookies) {
      if (pattern.test(name)) return { name, value };
    }
    return undefined;
  }

  names(): string[] {
    return [...this.cookies.keys()];
  }

  clear(): void {
    this.cookies.clear();
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** Sent as a JSON body with the matching Content-Type. */
  json?: unknown;
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, string>;
  body?: string | Buffer;
  /** Cookies are sent from and stored into this jar. */
  jar?: CookieJar;
  /** Host header; default is the root host of the test server. */
  host?: string;
  /** Staff app token, sent as `Authorization: Bearer …`. */
  bearer?: string;
  /** Public API key, sent as `X-API-Key`. */
  apiKey?: string;
  /**
   * Client address (X-Forwarded-For). Every request gets a fresh random one
   * by default so the in-memory rate limiter never gets in the way; pin it to
   * test the limiter itself.
   */
  ip?: string;
  /** Follow redirects that stay on the test server. Default: do not follow. */
  followRedirects?: boolean;
  timeoutMs?: number;
}

export interface TestResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  /** Response body as text. */
  body: string;
  buffer: Buffer;
  /** Parsed JSON body; throws with the body text when it is not JSON. */
  json<T = unknown>(): T;
  /** Location header of a redirect, or null. */
  location: string | null;
  setCookies: string[];
  /** Host and path that produced this response (after followed redirects). */
  host: string;
  path: string;
}

export function randomIp(): string {
  const octet = () => 1 + Math.floor(Math.random() * 253);
  return `10.${octet()}.${octet()}.${octet()}`;
}

function isTestServerHost(host: string): boolean {
  return host === TEST_HOST || host.endsWith(`.${TEST_HOST}`);
}

function send(path: string, host: string, options: RequestOptions): Promise<TestResponse> {
  const headers: Record<string, string> = {
    host,
    accept: "*/*",
    "x-forwarded-for": options.ip ?? randomIp(),
  };
  let payload: string | Buffer | undefined = options.body;
  if (options.json !== undefined) {
    payload = JSON.stringify(options.json);
    headers["content-type"] = "application/json";
  } else if (options.form) {
    payload = new URLSearchParams(options.form).toString();
    headers["content-type"] = "application/x-www-form-urlencoded";
  }
  if (payload !== undefined) headers["content-length"] = String(Buffer.byteLength(payload));
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
  if (options.apiKey) headers["x-api-key"] = options.apiKey;
  const cookie = options.jar?.header();
  if (cookie) headers.cookie = cookie;
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers[name.toLowerCase()] = value;
  }

  const method = options.method ?? (payload !== undefined ? "POST" : "GET");

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "localhost",
        port: TEST_PORT,
        path,
        method,
        headers,
        timeout: options.timeoutMs ?? 30_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          const body = buffer.toString("utf8");
          const setCookies = res.headers["set-cookie"] ?? [];
          options.jar?.store(setCookies);
          const location = res.headers.location ?? null;
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            buffer,
            json<T>() {
              try {
                return JSON.parse(body) as T;
              } catch {
                throw new Error(
                  `${method} ${host}${path} answered ${res.statusCode} with a non-JSON body: ${body.slice(0, 300)}`,
                );
              }
            },
            location,
            setCookies,
            host,
            path,
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`${method} ${host}${path} timed out`)));
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/**
 * Request a path on the test server.
 *
 *   const res = await request("/api/health");
 *   const res = await request("/api/admin/tables", { jar });          // logged in
 *   const res = await request("/api/signup", { json: { … } });        // POST JSON
 */
export async function request(path: string, options: RequestOptions = {}): Promise<TestResponse> {
  let host = options.host ?? TEST_HOST;
  let currentPath = path;
  let currentOptions = options;
  for (let hop = 0; hop < 10; hop++) {
    const res = await send(currentPath, host, currentOptions);
    const redirected = res.status >= 300 && res.status < 400 && res.location;
    if (!options.followRedirects || !redirected) return res;
    const target = new URL(res.location!, `http://${host}`);
    // A redirect that leaves the test server is returned, never followed.
    if (!isTestServerHost(target.host)) return res;
    host = target.host;
    currentPath = `${target.pathname}${target.search}`;
    if (res.status !== 307 && res.status !== 308) {
      currentOptions = { ...options, method: "GET", json: undefined, form: undefined, body: undefined };
    }
  }
  throw new Error(`Too many redirects starting at ${path}`);
}

/**
 * Request a path on a restaurant's own site: same server, with the Host
 * header `<slug>.localhost:<port>` that proxy.ts uses to pick the tenant.
 */
export function tenantRequest(
  slug: string,
  path: string,
  options: RequestOptions = {},
): Promise<TestResponse> {
  return request(path, { ...options, host: tenantHost(slug) });
}

/**
 * Request an absolute URL that points at the test server, root or tenant
 * host, e.g. a link taken from a mail (after `toTestUrl`).
 */
export function requestUrl(url: string, options: RequestOptions = {}): Promise<TestResponse> {
  const target = new URL(url);
  if (!isTestServerHost(target.host)) {
    throw new Error(`${url} is not on the test server (${TEST_HOST}); refusing to request it.`);
  }
  return request(`${target.pathname}${target.search}`, { ...options, host: target.host });
}
