import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { AppError } from "./errors";

const blockList = new BlockList();

// IPv4
blockList.addSubnet("0.0.0.0", 8, "ipv4"); // "this" network, includes 0.0.0.0
blockList.addSubnet("10.0.0.0", 8, "ipv4"); // private
blockList.addSubnet("100.64.0.0", 10, "ipv4"); // carrier-grade NAT
blockList.addSubnet("127.0.0.0", 8, "ipv4"); // loopback
blockList.addSubnet("169.254.0.0", 16, "ipv4"); // link-local, cloud metadata (169.254.169.254)
blockList.addSubnet("172.16.0.0", 12, "ipv4"); // private
blockList.addSubnet("192.0.0.0", 24, "ipv4"); // IETF protocol assignments
blockList.addSubnet("192.168.0.0", 16, "ipv4"); // private
blockList.addSubnet("198.18.0.0", 15, "ipv4"); // benchmarking
blockList.addSubnet("224.0.0.0", 4, "ipv4"); // multicast
blockList.addSubnet("240.0.0.0", 4, "ipv4"); // reserved + broadcast

// IPv6
blockList.addAddress("::", "ipv6"); // unspecified
blockList.addAddress("::1", "ipv6"); // loopback
blockList.addSubnet("fc00::", 7, "ipv6"); // unique local (includes fd00:ec2::254 metadata)
blockList.addSubnet("fe80::", 10, "ipv6"); // link-local
blockList.addSubnet("ff00::", 8, "ipv6"); // multicast

/** If the address is an IPv4-mapped/compatible IPv6 address, return the embedded IPv4. */
function embeddedIPv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = lower.match(/^::(?:ffff:(?:0:)?)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) return dotted[1];
  const hex = lower.match(/^::(?:ffff:(?:0:)?)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  return null;
}

/** True if the IP must never be fetched (private, loopback, link-local, metadata, etc). */
export function isBlockedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, "").split("%")[0];
  const family = isIP(cleaned);
  if (family === 0) return true; // not an IP at all: refuse
  if (family === 4) return blockList.check(cleaned, "ipv4");
  const v4 = embeddedIPv4(cleaned);
  if (v4) return blockList.check(v4, "ipv4");
  return blockList.check(cleaned, "ipv6");
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "metadata.google.internal"]);

type Resolver = (hostname: string) => Promise<string[]>;

const defaultResolver: Resolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
};

/**
 * Resolves the URL's hostname and throws if it, or any address it resolves to,
 * is not a public internet address.
 */
export async function assertPublicUrl(
  url: URL,
  resolve: Resolver = defaultResolver,
): Promise<void> {
  const blocked = new AppError(
    400,
    "That address points to a private or local network and is blocked.",
  );
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");

  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost")) throw blocked;

  if (isIP(host)) {
    if (isBlockedIp(host)) throw blocked;
    return;
  }

  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new AppError(400, "Could not resolve that hostname. Check the URL.");
  }
  if (addresses.length === 0) {
    throw new AppError(400, "Could not resolve that hostname. Check the URL.");
  }
  if (addresses.some(isBlockedIp)) throw blocked;
}
