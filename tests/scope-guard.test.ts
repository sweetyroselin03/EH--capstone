import { describe, it, expect } from "vitest";
import {
  isPrivateOrReservedIP,
  ipMatchesCidr,
  extractHost,
  validateTargetAgainstScope,
  assertInScope,
  normalizeScopeTargetInput,
  ScopeViolationError,
} from "@/lib/scope/guard";

describe("Scope Guard & Network Security Unit Tests", () => {
  describe("isPrivateOrReservedIP", () => {
    it("flags 127.0.0.1 loopback as private/reserved", () => {
      expect(isPrivateOrReservedIP("127.0.0.1")).toBe(true);
      expect(isPrivateOrReservedIP("127.0.4.15")).toBe(true);
    });

    it("flags 169.254.169.254 cloud metadata as private/reserved", () => {
      expect(isPrivateOrReservedIP("169.254.169.254")).toBe(true);
      expect(isPrivateOrReservedIP("169.254.1.1")).toBe(true);
    });

    it("flags RFC1918 private ranges as private", () => {
      expect(isPrivateOrReservedIP("10.0.0.1")).toBe(true);
      expect(isPrivateOrReservedIP("172.16.5.2")).toBe(true);
      expect(isPrivateOrReservedIP("172.31.255.255")).toBe(true);
      expect(isPrivateOrReservedIP("192.168.1.1")).toBe(true);
    });

    it("allows public internet IP addresses", () => {
      expect(isPrivateOrReservedIP("8.8.8.8")).toBe(false);
      expect(isPrivateOrReservedIP("1.1.1.1")).toBe(false);
      expect(isPrivateOrReservedIP("93.184.216.34")).toBe(false);
    });
  });

  describe("ipMatchesCidr", () => {
    it("matches IPs inside a /24 subnet", () => {
      expect(ipMatchesCidr("192.168.1.50", "192.168.1.0/24")).toBe(true);
      expect(ipMatchesCidr("192.168.1.254", "192.168.1.0/24")).toBe(true);
      expect(ipMatchesCidr("192.168.2.1", "192.168.1.0/24")).toBe(false);
    });

    it("matches IPs inside a /16 subnet", () => {
      expect(ipMatchesCidr("10.0.4.15", "10.0.0.0/16")).toBe(true);
      expect(ipMatchesCidr("10.1.4.15", "10.0.0.0/16")).toBe(false);
    });
  });

  describe("extractHost", () => {
    it("extracts hostname from URLs", () => {
      expect(extractHost("https://example.com/api/v1")).toBe("example.com");
      expect(extractHost("http://api.test.org:8080/")).toBe("api.test.org");
      expect(extractHost("test.com/")).toBe("test.com");
      expect(extractHost("  DEMO.Authorized-Lab.LOCAL.  ")).toBe("demo.authorized-lab.local");
    });
  });

  describe("normalizeScopeTargetInput", () => {
    it("trims whitespace, lowercases hostnames, strips trailing dots, and canonicalizes IP/CIDR", () => {
      expect(normalizeScopeTargetInput("domain", "  Demo.Authorized-Lab.LOCAL. ")).toEqual({
        type: "domain",
        value: "demo.authorized-lab.local",
        allowSubdomains: undefined,
      });
      expect(normalizeScopeTargetInput("cidr", " 10.0.4.15/24 ")).toEqual({
        type: "cidr",
        value: "10.0.4.0/24",
      });
      expect(normalizeScopeTargetInput("ip", " 10.0.4.15 ")).toEqual({
        type: "ip",
        value: "10.0.4.15",
      });
    });
  });

  describe("validateTargetAgainstScope", () => {
    const scope = [
      { type: "domain", value: "authorized.lab.local", excluded: false },
      { type: "domain", value: "forbidden.authorized.lab.local", excluded: true },
      { type: "cidr", value: "10.0.4.0/24", excluded: false },
    ];

    it("permits authorized in-scope targets in demo mode", async () => {
      const res = await validateTargetAgainstScope("https://authorized.lab.local/login", scope, "demo");
      expect(res.allowed).toBe(true);
      expect(res.host).toBe("authorized.lab.local");
    });

    it("rejects explicitly excluded sub-scopes", async () => {
      await expect(
        validateTargetAgainstScope("forbidden.authorized.lab.local", scope, "demo")
      ).rejects.toThrow(ScopeViolationError);
    });

    it("rejects out-of-scope targets", async () => {
      await expect(
        validateTargetAgainstScope("malicious-external-target.com", scope, "demo")
      ).rejects.toThrow(ScopeViolationError);
    });

    it("strictly blocks private/cloud metadata in passive mode", async () => {
      const passiveScope = [{ type: "ip", value: "169.254.169.254", excluded: false }];
      await expect(
        validateTargetAgainstScope("169.254.169.254", passiveScope, "passive")
      ).rejects.toThrow(/prohibited private\/internal\/cloud-metadata/);
    });
  });

  describe("assertInScope comprehensive rules", () => {
    it("accepts exact domain match and rejects unpermitted subdomains", async () => {
      const scope = [{ type: "domain", value: "example.com", excluded: false }];
      await expect(assertInScope("example.com", scope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("sub.example.com", scope, "demo")).rejects.toThrow(
        /Target not in scope list/
      );
    });

    it("accepts subdomain match only when listed target explicitly allows it", async () => {
      const wildcardScope = [{ type: "domain", value: "*.example.com", excluded: false }];
      await expect(assertInScope("api.example.com", wildcardScope, "demo")).resolves.toBeUndefined();

      const flagScope = [
        { type: "domain", value: "example.com", excluded: false, allowSubdomains: true },
      ];
      await expect(assertInScope("example.com", flagScope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("api.example.com", flagScope, "demo")).resolves.toBeUndefined();
    });

    it("normalizes case and trailing dots", async () => {
      const scope = [{ type: "domain", value: "demo.authorized-lab.local", excluded: false }];
      await expect(
        assertInScope("  DEMO.Authorized-Lab.LOCAL. ", scope, "demo")
      ).resolves.toBeUndefined();
    });

    it("accepts the same CIDR in scope", async () => {
      const scope = [{ type: "cidr", value: "10.0.4.0/24", excluded: false }];
      await expect(assertInScope("10.0.4.0/24", scope, "demo")).resolves.toBeUndefined();
    });

    it("accepts an IP inside a listed CIDR", async () => {
      const scope = [{ type: "cidr", value: "10.0.4.0/24", excluded: false }];
      await expect(assertInScope("10.0.4.42", scope, "demo")).resolves.toBeUndefined();
    });

    it("accepts a smaller CIDR fully contained inside a larger listed CIDR", async () => {
      const scope = [{ type: "cidr", value: "10.0.4.0/24", excluded: false }];
      await expect(assertInScope("10.0.4.128/25", scope, "demo")).resolves.toBeUndefined();
    });

    it("rejects a CIDR outside or larger than the listed CIDR", async () => {
      const scope = [{ type: "cidr", value: "10.0.4.0/24", excluded: false }];
      await expect(assertInScope("10.0.5.0/24", scope, "demo")).rejects.toThrow(
        /Target not in scope list/
      );
      await expect(assertInScope("10.0.0.0/16", scope, "demo")).rejects.toThrow(
        /Target not in scope list/
      );
    });

    it("rejects an excluded target inside an included CIDR (exclusion wins over inclusion)", async () => {
      const scope = [
        { type: "cidr", value: "10.0.4.0/24", excluded: false },
        { type: "ip", value: "10.0.4.99", excluded: true },
        { type: "cidr", value: "10.0.4.128/25", excluded: true },
      ];
      await expect(assertInScope("10.0.4.10", scope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("10.0.4.99", scope, "demo")).rejects.toThrow(/Target is excluded/);
      await expect(assertInScope("10.0.4.200", scope, "demo")).rejects.toThrow(/Target is excluded/);
      await expect(assertInScope("10.0.4.192/26", scope, "demo")).rejects.toThrow(/Target is excluded/);
    });

    it("blocks loopback and cloud-metadata IPs in ALL modes (demo, passive, worker)", async () => {
      const allScope = [
        { type: "ip", value: "127.0.0.1", excluded: false },
        { type: "ip", value: "169.254.169.254", excluded: false },
        { type: "cidr", value: "127.0.0.0/8", excluded: false },
      ];
      for (const mode of ["demo", "passive", "worker"] as const) {
        await expect(assertInScope("127.0.0.1", allScope, mode)).rejects.toThrow(
          ScopeViolationError
        );
        await expect(assertInScope("169.254.169.254", allScope, mode)).rejects.toThrow(
          ScopeViolationError
        );
        await expect(assertInScope("127.0.4.0/24", allScope, mode)).rejects.toThrow(
          ScopeViolationError
        );
      }
    });

    it("rejects private IP in Passive mode and accepts it in Demo and Worker modes", async () => {
      const scope = [
        { type: "ip", value: "10.0.4.15", excluded: false },
        { type: "cidr", value: "10.0.4.0/24", excluded: false },
        { type: "domain", value: "demo.authorized-lab.local", excluded: false },
      ];
      await expect(assertInScope("10.0.4.15", scope, "passive")).rejects.toThrow(
        /Private address blocked in Passive mode/
      );
      await expect(assertInScope("demo.authorized-lab.local", scope, "passive")).rejects.toThrow(
        /Private address blocked in Passive mode/
      );
      await expect(assertInScope("10.0.4.15", scope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("10.0.4.0/24", scope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("demo.authorized-lab.local", scope, "demo")).resolves.toBeUndefined();
      await expect(assertInScope("10.0.4.15", scope, "worker")).resolves.toBeUndefined();
    });

    it("rejects with specific message on an empty scope list", async () => {
      await expect(assertInScope("example.com", [], "demo")).rejects.toThrow(
        /No scope targets saved for this assessment/
      );
    });
  });
});
