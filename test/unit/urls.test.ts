import { describe, expect, it } from "vitest";

import { RadarError } from "../../src/shared/errors.js";
import {
  canonicalWebsiteUrl,
  isPublicAddress,
  normalizeUrl,
  redactUrl,
  resolveAndValidateUrl,
} from "../../src/shared/urls.js";

describe("URL utilities", () => {
  it("normalizes hostnames, default ports, tracking parameters, and fragments", () => {
    expect(
      normalizeUrl(
        "HTTPS://WWW.Example.COM:443/path/?utm_source=test&b=2&a=1#intro",
      ),
    ).toBe("https://www.example.com/path/?a=1&b=2");
  });

  it("adds HTTPS to a bare website and canonicalizes query strings", () => {
    expect(canonicalWebsiteUrl("example.com?campaign=summer")).toBe(
      "https://example.com/",
    );
  });

  it("redacts credentials-like query parameters", () => {
    const redacted = redactUrl(
      "https://example.com/path?token=secret&topic=public#another-secret",
    );
    expect(redacted).not.toContain("secret");
    expect(redacted).toContain("topic=public");
  });

  it("rejects embedded URL credentials", () => {
    expect(() => normalizeUrl("https://user:pass@example.com")).toThrow(
      RadarError,
    );
  });

  it.each([
    ["8.8.8.8", true],
    ["1.1.1.1", true],
    ["127.0.0.1", false],
    ["10.0.0.4", false],
    ["169.254.169.254", false],
    ["192.168.1.1", false],
    ["100.64.0.1", false],
    ["::1", false],
    ["fc00::1", false],
    ["fe80::1", false],
    ["::ffff:127.0.0.1", false],
    ["2606:4700:4700::1111", true],
  ])("classifies %s as public=%s", (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });

  it("blocks a hostname if any resolved address is non-public", async () => {
    await expect(
      resolveAndValidateUrl("https://example.test", {
        allowPrivateNetwork: false,
        resolver: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "127.0.0.1", family: 4 },
        ],
      }),
    ).rejects.toMatchObject({ code: "PRIVATE_NETWORK_BLOCKED" });
  });

  it("permits private fixture hosts only when explicitly enabled", async () => {
    await expect(
      resolveAndValidateUrl("http://localhost:3000", {
        allowPrivateNetwork: true,
        resolver: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    ).resolves.toMatchObject({
      url: expect.objectContaining({ hostname: "localhost" }),
    });
  });
});
