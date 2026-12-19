import dns from "node:dns/promises";
import net from "node:net";

/**
 * Checks whether an IPv4 address belongs to a private, loopback, link-local,
 * unspecified, or reserved range that outbound webhooks must never access (SSRF protection).
 */
export function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true;                          // 0.0.0.0/8 (unspecified)
  if (a === 10) return true;                         // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true;                        // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true;           // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true;           // 192.168.0.0/16 (RFC1918)
  if (a >= 224) return true;                         // multicast / reserved
  return false;
}

/**
 * Checks whether an IPv6 address is loopback, link-local, unique-local, unspecified,
 * or an IPv4-mapped private address.
 */
export function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // fc00::/7 ULA
  if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) {
    return true; // fe80::/10 link-local
  }
  if (normalized.startsWith("::ffff:")) {
    const v4 = normalized.slice("::ffff:".length);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

export interface UrlValidationOptions {
  allowPrivateIps?: boolean;
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

/**
 * Validates that an outbound webhook URL uses HTTP/HTTPS and does not resolve
 * to a private, loopback, or cloud-metadata IP address.
 */
export async function assertSafeWebhookUrl(
  rawUrl: string,
  options: UrlValidationOptions = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid webhook URL: '${rawUrl}'`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked webhook URL protocol '${parsed.protocol}'. Only http and https are allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("Webhook URLs with embedded credentials are not allowed.");
  }

  if (options.allowPrivateIps) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error(`SSRF protection blocked hostname '${hostname}'`);
  }

  // Literal IP check
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new Error(`SSRF protection blocked private/reserved IP '${hostname}'`);
    }
    return parsed;
  }

  // DNS resolution check (guards against hostnames pointing to internal IPs)
  const lookupFn = options.dnsLookup ?? ((h: string) => dns.lookup(h, { all: true }));
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookupFn(hostname);
  } catch {
    throw new Error(`Could not resolve webhook hostname '${hostname}'`);
  }

  if (addresses.length === 0) {
    throw new Error(`Webhook hostname '${hostname}' resolved to no addresses`);
  }

  for (const addr of addresses) {
    if (isBlockedIp(addr.address)) {
      throw new Error(
        `SSRF protection blocked hostname '${hostname}' resolving to private IP '${addr.address}'`
      );
    }
  }

  return parsed;
}
