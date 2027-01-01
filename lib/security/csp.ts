export type CspOptions = {
  isDev: boolean;
  isHttps: boolean;
};

/**
 * Create a fresh, unpredictable nonce for one page response.
 * Web Crypto works in both Node.js and Cloudflare Workers.
 */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const GOOGLE_TAG_SOURCES =
  "https://www.googletagmanager.com https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com";
const DATASITE_SOURCE = "https://app.datasite.sh";
const TRUSTPILOT_SOURCE = "https://widget.trustpilot.com";
const FOOTER_BADGE_SOURCES = "https://twelve.tools https://cdn.openhunts.com https://launchbuck.com";

export function buildCsp(nonce: string, options: CspOptions): string {
  const styleSource = options.isDev
    ? "'self' 'unsafe-inline'"
    : `'self' 'nonce-${nonce}'`;

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${TRUSTPILOT_SOURCE}${options.isDev ? " 'unsafe-eval'" : ""}`,
    `style-src ${styleSource}`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org ${GOOGLE_TAG_SOURCES} ${FOOTER_BADGE_SOURCES}`,
    "font-src 'self'",
    `connect-src 'self' ${GOOGLE_TAG_SOURCES} ${DATASITE_SOURCE}${options.isDev ? " ws: wss:" : ""}`,
    "worker-src 'self'",
    `frame-src ${TRUSTPILOT_SOURCE}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];

  if (options.isHttps && !options.isDev) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}
