import { lookup } from "node:dns/promises";

import ipaddr from "ipaddr.js";

import { RadarError } from "./errors.js";

const sensitiveQueryParameter =
  /^(access_?token|api_?key|auth|authorization|client_?secret|code|credential|email|jwt|key|password|phone|secret|session|sig|signature|token|x-amz-.+)$/i;
const trackingQueryParameter = /^(fbclid|gclid|mc_[ce]id|utm_.+)$/i;

export type AddressResolver = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export const defaultAddressResolver: AddressResolver = async (hostname) => {
  try {
    return await lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new RadarError(
      "DNS_RESOLUTION_FAILED",
      `Could not resolve ${hostname}.`,
      { retryable: true, cause: error },
    );
  }
};

function parseWebsiteUrl(raw: string, base?: string): URL {
  const value = raw.trim();
  const withScheme =
    base || /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  let parsed: URL;
  try {
    parsed = base ? new URL(withScheme, base) : new URL(withScheme);
  } catch (error) {
    throw new RadarError("INVALID_URL", `Invalid URL: ${raw}`, { cause: error });
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new RadarError(
      "INVALID_URL",
      "Only public HTTP and HTTPS URLs can be audited.",
    );
  }
  if (parsed.username || parsed.password) {
    throw new RadarError(
      "INVALID_URL",
      "URLs containing credentials are not accepted.",
    );
  }
  return parsed;
}

export function normalizeUrl(raw: string, base?: string): string {
  const url = parseWebsiteUrl(raw, base);
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if (
    (url.protocol === "https:" && url.port === "443") ||
    (url.protocol === "http:" && url.port === "80")
  ) {
    url.port = "";
  }
  for (const key of [...url.searchParams.keys()]) {
    if (trackingQueryParameter.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}

export function canonicalWebsiteUrl(raw: string): string {
  const url = new URL(normalizeUrl(raw));
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname === "/" ? "/" : url.pathname;
  return url.toString();
}

export function redactUrl(raw: string): string {
  const url = parseWebsiteUrl(raw);
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (sensitiveQueryParameter.test(key)) {
      url.searchParams.set(key, "[REDACTED]");
    }
  }
  return url.toString();
}

export function isPublicAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed instanceof ipaddr.IPv6 && parsed.isIPv4MappedAddress()) {
    parsed = parsed.toIPv4Address();
  }
  return parsed.range() === "unicast";
}

export async function resolveAndValidateUrl(
  raw: string,
  options: {
    allowPrivateNetwork: boolean;
    resolver?: AddressResolver;
  },
): Promise<{ url: URL; addresses: Array<{ address: string; family: number }> }> {
  const url = parseWebsiteUrl(raw);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (
    !options.allowPrivateNetwork &&
    (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local"))
  ) {
    throw new RadarError(
      "PRIVATE_NETWORK_BLOCKED",
      `Private or local host ${hostname} is blocked.`,
      { suggestions: ["Use a public website URL"] },
    );
  }
  const resolver = options.resolver ?? defaultAddressResolver;
  const addresses = await resolver(hostname);
  if (addresses.length === 0) {
    throw new RadarError(
      "DNS_RESOLUTION_FAILED",
      `No addresses were returned for ${hostname}.`,
      { retryable: true },
    );
  }
  if (
    !options.allowPrivateNetwork &&
    addresses.some(({ address }) => !isPublicAddress(address))
  ) {
    throw new RadarError(
      "PRIVATE_NETWORK_BLOCKED",
      `The host ${hostname} resolves to a non-public address.`,
      { suggestions: ["Use a public website URL"] },
    );
  }
  return { url, addresses };
}

export function sameSite(first: string, second: string): boolean {
  const a = new URL(first);
  const b = new URL(second);
  return a.protocol === b.protocol && a.host === b.host;
}
