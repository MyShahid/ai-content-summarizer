import { describe, expect, it } from "vitest";
import { assertPublicUrl, isBlockedIp } from "@/lib/ssrf";

describe("isBlockedIp", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback range"],
    ["10.0.0.1", "private 10/8"],
    ["172.16.0.1", "private 172.16/12 start"],
    ["172.31.255.255", "private 172.16/12 end"],
    ["192.168.1.1", "private 192.168/16"],
    ["169.254.169.254", "cloud metadata"],
    ["169.254.0.1", "link-local"],
    ["0.0.0.0", "unspecified"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["::1", "IPv6 loopback"],
    ["::", "IPv6 unspecified"],
    ["fc00::1", "IPv6 unique local fc00"],
    ["fd00:ec2::254", "AWS IPv6 metadata"],
    ["fe80::1", "IPv6 link-local"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:7f00:1", "IPv4-mapped loopback (hex)"],
    ["::ffff:169.254.169.254", "IPv4-mapped metadata"],
    ["[::1]", "bracketed IPv6"],
    ["not-an-ip", "non-IP input"],
  ])("blocks %s (%s)", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows public address %s",
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false);
    },
  );
});

describe("assertPublicUrl", () => {
  const resolveTo = (addresses: string[]) => async () => addresses;

  it("blocks localhost by name without resolving", async () => {
    await expect(assertPublicUrl(new URL("http://localhost:3000"), resolveTo(["8.8.8.8"]))).rejects.toThrow(
      /blocked/,
    );
    await expect(assertPublicUrl(new URL("http://app.localhost"), resolveTo(["8.8.8.8"]))).rejects.toThrow(
      /blocked/,
    );
  });

  it("blocks IP literals in the URL", async () => {
    await expect(assertPublicUrl(new URL("http://127.0.0.1"))).rejects.toThrow(/blocked/);
    await expect(assertPublicUrl(new URL("http://[::1]/"))).rejects.toThrow(/blocked/);
    await expect(assertPublicUrl(new URL("http://169.254.169.254/latest/meta-data"))).rejects.toThrow(/blocked/);
    // Decimal / hex forms are normalised by the URL parser to dotted IPv4.
    await expect(assertPublicUrl(new URL("http://2130706433/"))).rejects.toThrow(/blocked/);
    await expect(assertPublicUrl(new URL("http://0x7f.1/"))).rejects.toThrow(/blocked/);
  });

  it("blocks hostnames that resolve to private addresses", async () => {
    await expect(assertPublicUrl(new URL("https://evil.example"), resolveTo(["10.1.2.3"]))).rejects.toThrow(
      /blocked/,
    );
  });

  it("blocks when any resolved address is private", async () => {
    await expect(
      assertPublicUrl(new URL("https://mixed.example"), resolveTo(["8.8.8.8", "::1"])),
    ).rejects.toThrow(/blocked/);
  });

  it("allows hostnames that resolve to public addresses", async () => {
    await expect(
      assertPublicUrl(new URL("https://good.example"), resolveTo(["93.184.216.34"])),
    ).resolves.toBeUndefined();
  });

  it("reports DNS failures clearly", async () => {
    const failing = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(assertPublicUrl(new URL("https://nope.example"), failing)).rejects.toThrow(/resolve/);
  });
});
