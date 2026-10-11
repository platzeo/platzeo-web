/**
 * The largest request body the app reads: Next buffers a body for proxy.ts
 * up to this size and hands the route no more than that. next.config.ts
 * sets it as `proxyClientMaxBodySize`, proxy.ts refuses a larger body with
 * 413 (S2CJ-1). No imports: both of them load this file.
 */
export const PROXY_BODY_LIMIT_BYTES = 10 * 1024 * 1024;
