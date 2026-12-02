import dns from "dns/promises";
import ipaddr from "ipaddr.js";
import { AssessmentMode, TargetType } from "./constants";

export interface ScopeTargetRecord {
  id?: string;
  type: TargetType | string; // domain | ip | cidr | url
  value: string;
  criticality?: number;
  verified?: boolean;
  excluded?: boolean;
  allowSubdomains?: boolean;
}

export class ScopeViolationError extends Error {
  code: string;
  target: string;

  constructor(message: string, target: string, code = "SCOPE_VIOLATION") {
    super(`Scope Violation [${code}] for target "${target}": ${message}`);
    this.name = "ScopeViolationError";
    this.code = code;
    this.target = target;
  }
}

type ParsedCIDR = [ipaddr.IPv4 | ipaddr.IPv6, number];

type ClassifiedTarget =
  | { kind: "cidr"; raw: string; cidr: ParsedCIDR; canonical: string }
  | { kind: "ip"; raw: string; ip: ipaddr.IPv4 | ipaddr.IPv6; canonical: string }
  | { kind: "domain"; raw: string; host: string; allowSubdomains?: boolean; wildcardOnly?: boolean };

const ALWAYS_BLOCKED_V4_CIDRS: ParsedCIDR[] = [
  ipaddr.parseCIDR("127.0.0.0/8"), // Loopback
  ipaddr.parseCIDR("169.254.0.0/16"), // Link-local & cloud metadata (169.254.169.254)
  ipaddr.parseCIDR("0.0.0.0/8"), // Current network / unspecified
];

const ALWAYS_BLOCKED_V6_CIDRS: ParsedCIDR[] = [
  ipaddr.parseCIDR("::1/128"), // Loopback
  ipaddr.parseCIDR("fe80::/10"), // Link-local
  ipaddr.parseCIDR("::/128"), // Unspecified
];

const PASSIVE_PRIVATE_V4_CIDRS: ParsedCIDR[] = [
  ipaddr.parseCIDR("10.0.0.0/8"),
  ipaddr.parseCIDR("172.16.0.0/12"),
  ipaddr.parseCIDR("192.168.0.0/16"),
  ipaddr.parseCIDR("100.64.0.0/10"), // Carrier-grade NAT
  ipaddr.parseCIDR("224.0.0.0/4"), // Multicast
  ipaddr.parseCIDR("240.0.0.0/4"), // Reserved
];

const PASSIVE_PRIVATE_V6_CIDRS: ParsedCIDR[] = [
  ipaddr.parseCIDR("fc00::/7"), // Unique local addresses
];

const ALWAYS_BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
]);

function unwrapIP(addr: ipaddr.IPv4 | ipaddr.IPv6): ipaddr.IPv4 | ipaddr.IPv6 {
  if (addr.kind() === "ipv6" && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    return (addr as ipaddr.IPv6).toIPv4Address();
  }
  return addr;
}

function canonicalizeCIDR(cidrStr: string): { cidr: ParsedCIDR; canonical: string } {
  const [rawAddr, prefix] = ipaddr.parseCIDR(cidrStr.trim());
  const addr = unwrapIP(rawAddr);
  if (addr.kind() === "ipv4") {
    const netAddr = ipaddr.IPv4.networkAddressFromCIDR(`${addr.toString()}/${prefix}`);
    return { cidr: [netAddr, prefix], canonical: `${netAddr.toString()}/${prefix}` };
  }
  const netAddr = ipaddr.IPv6.networkAddressFromCIDR(`${addr.toString()}/${prefix}`);
  return { cidr: [netAddr, prefix], canonical: `${netAddr.toNormalizedString()}/${prefix}` };
}

export function cidrsOverlap(a: ParsedCIDR, b: ParsedCIDR): boolean {
  const [netA, prefixA] = a;
  const [netB, prefixB] = b;
  if (netA.kind() !== netB.kind()) return false;
  if (prefixA <= prefixB) {
    return netB.match(a);
  }
  return netA.match(b);
}

export function cidrContainsCidr(candidate: ParsedCIDR, container: ParsedCIDR): boolean {
  const [candNet, candPrefix] = candidate;
  const [contNet, contPrefix] = container;
  if (candNet.kind() !== contNet.kind()) return false;
  if (candPrefix < contPrefix) return false;
  return candNet.match(container);
}

function isAlwaysBlockedIP(addr: ipaddr.IPv4 | ipaddr.IPv6): boolean {
  const norm = unwrapIP(addr);
  const range = norm.range();
  if (range === "loopback" || range === "linkLocal" || range === "unspecified") {
    return true;
  }
  const cidrs = norm.kind() === "ipv4" ? ALWAYS_BLOCKED_V4_CIDRS : ALWAYS_BLOCKED_V6_CIDRS;
  return cidrs.some((c) => norm.match(c));
}

function isAlwaysBlockedCidr(cidr: ParsedCIDR): boolean {
  const list = cidr[0].kind() === "ipv4" ? ALWAYS_BLOCKED_V4_CIDRS : ALWAYS_BLOCKED_V6_CIDRS;
  return list.some((blocked) => cidrsOverlap(cidr, blocked));
}

function isPassivePrivateIP(addr: ipaddr.IPv4 | ipaddr.IPv6): boolean {
  const norm = unwrapIP(addr);
  const range = norm.range();
  if (
    range === "private" ||
    range === "uniqueLocal" ||
    range === "carrierGradeNat" ||
    range === "multicast" ||
    range === "reserved"
  ) {
    return true;
  }
  const cidrs = norm.kind() === "ipv4" ? PASSIVE_PRIVATE_V4_CIDRS : PASSIVE_PRIVATE_V6_CIDRS;
  return cidrs.some((c) => norm.match(c));
}

function isPassivePrivateCidr(cidr: ParsedCIDR): boolean {
  const list = cidr[0].kind() === "ipv4" ? PASSIVE_PRIVATE_V4_CIDRS : PASSIVE_PRIVATE_V6_CIDRS;
  return list.some((priv) => cidrsOverlap(cidr, priv));
}

function isAlwaysBlockedHostname(host: string): boolean {
  const h = normalizeDomainString(host);
  return ALWAYS_BLOCKED_HOSTNAMES.has(h) || h.endsWith(".localhost");
}

function isLocalHostname(host: string): boolean {
  const h = normalizeDomainString(host);
  return h === "local" || h.endsWith(".local");
}

function normalizeDomainString(raw: string): string {
  return raw.trim().replace(/\.+$/, "").toLowerCase();
}

const HOSTNAME_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * Normalizes and validates a scope target input record according to its declared type.
 * Throws ScopeViolationError on invalid syntax.
 */
export function normalizeScopeTargetInput(
  type: TargetType,
  rawValue: string
): { type: TargetType; value: string; allowSubdomains?: boolean } {
  const trimmed = (rawValue || "").trim();
  if (!trimmed) {
    throw new ScopeViolationError("Target value cannot be empty.", rawValue, "INVALID_TARGET");
  }

  if (type === "ip") {
    const unbracketed = trimmed.replace(/^\[|\]$/g, "");
    if (unbracketed.includes("/") || !ipaddr.isValid(unbracketed)) {
      throw new ScopeViolationError(`Invalid IP address "${rawValue}".`, rawValue, "INVALID_TARGET");
    }
    const addr = unwrapIP(ipaddr.process(unbracketed));
    return {
      type: "ip",
      value: addr.kind() === "ipv4" ? addr.toString() : addr.toNormalizedString(),
    };
  }

  if (type === "cidr") {
    if (!trimmed.includes("/") || !ipaddr.isValidCIDR(trimmed)) {
      throw new ScopeViolationError(`Invalid CIDR subnet "${rawValue}".`, rawValue, "INVALID_TARGET");
    }
    const { canonical } = canonicalizeCIDR(trimmed);
    return { type: "cidr", value: canonical };
  }

  if (type === "url") {
    let urlObj: URL;
    try {
      urlObj = new URL(trimmed);
    } catch {
      throw new ScopeViolationError(`Invalid URL "${rawValue}". Must include http:// or https://.`, rawValue, "INVALID_TARGET");
    }
    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      throw new ScopeViolationError(`Unsupported URL protocol "${urlObj.protocol}".`, rawValue, "INVALID_TARGET");
    }
    const cleanHost = normalizeDomainString(urlObj.hostname.replace(/^\[|\]$/g, ""));
    if (!cleanHost) {
      throw new ScopeViolationError(`URL "${rawValue}" is missing a valid hostname.`, rawValue, "INVALID_TARGET");
    }
    urlObj.hostname = ipaddr.isValid(cleanHost) && cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost;
    return { type: "url", value: urlObj.toString().replace(/\/$/, trimmed.endsWith("/") ? "/" : "") };
  }

  // type === "domain"
  const candidate = normalizeDomainString(trimmed);
  let allowSubdomains = false;
  let hostPart = candidate;

  if (candidate.startsWith("*.")) {
    allowSubdomains = true;
    hostPart = candidate.slice(2);
  }

  if (!hostPart || hostPart.includes("/") || hostPart.includes(":") || ipaddr.isValid(hostPart) || !HOSTNAME_LABEL_RE.test(hostPart)) {
    throw new ScopeViolationError(
      `Invalid domain/hostname "${rawValue}". Use a valid hostname (e.g. example.com or *.example.com).`,
      rawValue,
      "INVALID_TARGET"
    );
  }

  return {
    type: "domain",
    value: allowSubdomains ? `*.${hostPart}` : hostPart,
    allowSubdomains: allowSubdomains || undefined,
  };
}

/**
 * Checks if an IPv4/IPv6 address is in a private, loopback, link-local, or reserved range.
 */
export function isPrivateOrReservedIP(ip: string): boolean {
  const cleaned = (ip || "").trim().replace(/^\[|\]$/g, "");
  if (!ipaddr.isValid(cleaned)) return false;

  const addr = unwrapIP(ipaddr.process(cleaned));
  return isAlwaysBlockedIP(addr) || isPassivePrivateIP(addr);
}

/**
 * Checks if an IP matches a CIDR (e.g. 192.168.1.0/24 or IPv6 CIDR).
 */
export function ipMatchesCidr(ip: string, cidr: string): boolean {
  try {
    const cleanIp = (ip || "").trim().replace(/^\[|\]$/g, "");
    const cleanCidr = (cidr || "").trim();
    if (!ipaddr.isValid(cleanIp) || !ipaddr.isValidCIDR(cleanCidr)) return false;
    const addr = unwrapIP(ipaddr.process(cleanIp));
    const { cidr: parsedCidr } = canonicalizeCIDR(cleanCidr);
    if (addr.kind() !== parsedCidr[0].kind()) return false;
    return addr.match(parsedCidr);
  } catch {
    return false;
  }
}

/**
 * Normalizes a target (URL, domain, IP) into a clean lowercase host string without trailing dot/port/path.
 */
export function extractHost(target: string): string {
  let cleaned = (target || "").trim();
  if (!cleaned) return "";

  // Preserve valid CIDRs if passed directly
  if (!cleaned.includes("://") && cleaned.includes("/") && ipaddr.isValidCIDR(cleaned)) {
    return canonicalizeCIDR(cleaned).canonical;
  }

  if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) {
    try {
      const u = new URL(cleaned);
      return normalizeDomainString(u.hostname.replace(/^\[|\]$/g, ""));
    } catch {
      // fallback
    }
  }

  // Strip path if any (for domain/path inputs like "test.com/api")
  const slashIdx = cleaned.indexOf("/");
  if (slashIdx !== -1) {
    cleaned = cleaned.slice(0, slashIdx);
  }

  // Strip brackets for IPv6
  if (cleaned.startsWith("[")) {
    const endBracket = cleaned.indexOf("]");
    if (endBracket !== -1) {
      cleaned = cleaned.slice(1, endBracket);
    }
  } else if (!ipaddr.isValid(cleaned) && cleaned.includes(":")) {
    // Strip host:port
    cleaned = cleaned.split(":")[0];
  }

  return normalizeDomainString(cleaned);
}

function classifyCandidateTarget(rawTarget: string): ClassifiedTarget {
  const trimmed = (rawTarget || "").trim();
  if (!trimmed) {
    throw new ScopeViolationError("Empty target supplied", rawTarget, "INVALID_TARGET");
  }

  // 1. Check CIDR first (before URL/host stripping eats "/24")
  if (!trimmed.includes("://") && trimmed.includes("/")) {
    if (ipaddr.isValidCIDR(trimmed)) {
      const { cidr, canonical } = canonicalizeCIDR(trimmed);
      return { kind: "cidr", raw: trimmed, cidr, canonical };
    }
  }

  // 2. Check bare IP (including bracketed IPv6)
  const unbracketed = trimmed.replace(/^\[|\]$/g, "");
  if (!trimmed.includes("://") && !trimmed.includes("/") && ipaddr.isValid(unbracketed)) {
    const ip = unwrapIP(ipaddr.process(unbracketed));
    const canonical = ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString();
    return { kind: "ip", raw: trimmed, ip, canonical };
  }

  // 3. Extract host from URL or host[:port][/path]
  const host = extractHost(trimmed);
  if (!host) {
    throw new ScopeViolationError("Empty target supplied", rawTarget, "INVALID_TARGET");
  }

  if (ipaddr.isValid(host)) {
    const ip = unwrapIP(ipaddr.process(host));
    const canonical = ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString();
    return { kind: "ip", raw: trimmed, ip, canonical };
  }

  return { kind: "domain", raw: trimmed, host };
}

function classifyScopeItem(item: ScopeTargetRecord): ClassifiedTarget | null {
  const val = (item.value || "").trim();
  if (!val) return null;

  const type = String(item.type || "").toLowerCase();

  if (type === "cidr" || (!val.includes("://") && val.includes("/") && ipaddr.isValidCIDR(val))) {
    if (!ipaddr.isValidCIDR(val)) return null;
    const { cidr, canonical } = canonicalizeCIDR(val);
    return { kind: "cidr", raw: val, cidr, canonical };
  }

  if (type === "ip" || (!val.includes("://") && !val.includes("/") && ipaddr.isValid(val.replace(/^\[|\]$/g, "")))) {
    const unb = val.replace(/^\[|\]$/g, "");
    if (!ipaddr.isValid(unb)) return null;
    const ip = unwrapIP(ipaddr.process(unb));
    const canonical = ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString();
    return { kind: "ip", raw: val, ip, canonical };
  }

  let host = extractHost(val);
  let wildcardOnly = false;
  let allowSubdomains = Boolean(item.allowSubdomains);

  if (host.startsWith("*.")) {
    wildcardOnly = !allowSubdomains;
    allowSubdomains = true;
    host = host.slice(2);
  }

  if (!host) return null;

  if (ipaddr.isValid(host)) {
    const ip = unwrapIP(ipaddr.process(host));
    const canonical = ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString();
    return { kind: "ip", raw: val, ip, canonical };
  }

  return { kind: "domain", raw: val, host, allowSubdomains, wildcardOnly };
}

function domainMatchesRule(
  candidateHost: string,
  rule: { host: string; allowSubdomains?: boolean; wildcardOnly?: boolean },
  isExclusion: boolean
): boolean {
  if (candidateHost === rule.host) {
    return !rule.wildcardOnly || isExclusion;
  }
  if (isExclusion || rule.allowSubdomains) {
    return candidateHost.endsWith("." + rule.host);
  }
  return false;
}

/**
 * Resolves a hostname to its IP addresses with DNS lookup.
 */
export async function resolveSafeHost(host: string): Promise<string[]> {
  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(unbracketed)) {
    const ip = unwrapIP(ipaddr.process(unbracketed));
    return [ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString()];
  }

  try {
    const results = await dns.lookup(host, { all: true });
    return results.map((r) => {
      if (ipaddr.isValid(r.address)) {
        const ip = unwrapIP(ipaddr.process(r.address));
        return ip.kind() === "ipv4" ? ip.toString() : ip.toNormalizedString();
      }
      return r.address;
    });
  } catch (err: any) {
    throw new ScopeViolationError(
      `Failed to resolve host ${host}: ${err.message}`,
      host,
      "DNS_RESOLUTION_FAILED"
    );
  }
}

/**
 * Pure scope validation against a list of ScopeTarget records.
 */
export async function validateTargetAgainstScope(
  candidateTarget: string,
  scopeList: ScopeTargetRecord[],
  mode: AssessmentMode = "passive"
): Promise<{ allowed: boolean; host: string; resolvedIps: string[]; reason?: string }> {
  const candidate = classifyCandidateTarget(candidateTarget);
  const hostDisplay =
    candidate.kind === "cidr"
      ? candidate.canonical
      : candidate.kind === "ip"
      ? candidate.canonical
      : candidate.host;

  // 1. Always block loopback, link-local, and cloud metadata in ALL modes
  if (candidate.kind === "ip" && isAlwaysBlockedIP(candidate.ip)) {
    throw new ScopeViolationError(
      `Target "${candidate.canonical}" is a prohibited private/internal/cloud-metadata address (loopback, link-local, or cloud metadata) blocked in all modes.`,
      candidateTarget,
      "PROHIBITED_RESERVED_IP"
    );
  }
  if (candidate.kind === "cidr" && isAlwaysBlockedCidr(candidate.cidr)) {
    throw new ScopeViolationError(
      `Target "${candidate.canonical}" overlaps a prohibited private/internal/cloud-metadata range (loopback, link-local, or cloud metadata) blocked in all modes.`,
      candidateTarget,
      "PROHIBITED_RESERVED_IP"
    );
  }
  if (candidate.kind === "domain" && isAlwaysBlockedHostname(candidate.host)) {
    throw new ScopeViolationError(
      `Hostname "${candidate.host}" is a prohibited private/internal/cloud-metadata host blocked in all modes.`,
      candidateTarget,
      "PROHIBITED_RESERVED_HOST"
    );
  }

  // 2. Block private ranges (10/8, 172.16/12, 192.168/16) and .local hostnames ONLY in Passive mode
  if (mode === "passive") {
    if (candidate.kind === "ip" && isPassivePrivateIP(candidate.ip)) {
      throw new ScopeViolationError(
        `Private address blocked in Passive mode (${candidate.canonical}).`,
        candidateTarget,
        "PROHIBITED_PRIVATE_IP"
      );
    }
    if (candidate.kind === "cidr" && isPassivePrivateCidr(candidate.cidr)) {
      throw new ScopeViolationError(
        `Private address blocked in Passive mode (${candidate.canonical}).`,
        candidateTarget,
        "PROHIBITED_PRIVATE_IP"
      );
    }
    if (candidate.kind === "domain" && isLocalHostname(candidate.host)) {
      throw new ScopeViolationError(
        `Private address blocked in Passive mode: .local hostname "${candidate.host}" is not allowed in Web Passive Scanner mode.`,
        candidateTarget,
        "PROHIBITED_PRIVATE_IP"
      );
    }
  }

  // 3. Resolve DNS for domain targets when needed (Passive mode always; Worker mode best-effort)
  let resolvedIps: string[] = [];
  if (candidate.kind === "ip") {
    resolvedIps = [candidate.canonical];
  } else if (candidate.kind === "domain") {
    if (mode === "passive") {
      resolvedIps = await resolveSafeHost(candidate.host);
    } else if (mode === "worker") {
      try {
        resolvedIps = await resolveSafeHost(candidate.host);
      } catch {
        // Isolated lab domains (e.g., .local) may only resolve inside the worker network
        resolvedIps = [];
      }
    }
  }

  // Validate resolved IPs against always-blocked & passive-blocked ranges
  for (const ipStr of resolvedIps) {
    if (!ipaddr.isValid(ipStr)) continue;
    const parsedIp = unwrapIP(ipaddr.process(ipStr));
    if (isAlwaysBlockedIP(parsedIp)) {
      throw new ScopeViolationError(
        `Target resolves to prohibited private/internal/cloud-metadata address (${ipStr}) blocked in all modes.`,
        candidateTarget,
        "PROHIBITED_RESERVED_IP"
      );
    }
    if (mode === "passive" && isPassivePrivateIP(parsedIp)) {
      throw new ScopeViolationError(
        `Private address blocked in Passive mode: target resolves to ${ipStr}.`,
        candidateTarget,
        "PROHIBITED_PRIVATE_IP"
      );
    }
  }

  // 4. Require saved scope targets
  if (!scopeList || scopeList.length === 0) {
    throw new ScopeViolationError(
      "No scope targets saved for this assessment",
      candidateTarget,
      "NO_SCOPE_DEFINED"
    );
  }

  // 5. Check exclusions FIRST (exclusion always wins over inclusion)
  const exclusions = scopeList.filter((s) => Boolean(s.excluded));
  for (const excl of exclusions) {
    const rule = classifyScopeItem(excl);
    if (!rule) continue;

    if (candidate.kind === "ip") {
      if (rule.kind === "ip" && candidate.ip.kind() === rule.ip.kind() && candidate.canonical === rule.canonical) {
        throw new ScopeViolationError(
          `Target is excluded: matches excluded IP "${excl.value}".`,
          candidateTarget,
          "EXCLUDED_TARGET"
        );
      }
      if (rule.kind === "cidr" && candidate.ip.kind() === rule.cidr[0].kind() && candidate.ip.match(rule.cidr)) {
        throw new ScopeViolationError(
          `Target is excluded: IP falls inside excluded CIDR "${excl.value}".`,
          candidateTarget,
          "EXCLUDED_TARGET"
        );
      }
    } else if (candidate.kind === "cidr") {
      if (rule.kind === "cidr" && cidrsOverlap(candidate.cidr, rule.cidr)) {
        throw new ScopeViolationError(
          `Target is excluded: CIDR overlaps excluded CIDR "${excl.value}".`,
          candidateTarget,
          "EXCLUDED_TARGET"
        );
      }
      if (rule.kind === "ip" && candidate.cidr[0].kind() === rule.ip.kind() && rule.ip.match(candidate.cidr)) {
        throw new ScopeViolationError(
          `Target is excluded: CIDR contains excluded IP "${excl.value}".`,
          candidateTarget,
          "EXCLUDED_TARGET"
        );
      }
    } else if (candidate.kind === "domain") {
      if (rule.kind === "domain" && domainMatchesRule(candidate.host, rule, true)) {
        throw new ScopeViolationError(
          `Target is excluded: matches excluded domain "${excl.value}".`,
          candidateTarget,
          "EXCLUDED_TARGET"
        );
      }
      // Also check if resolved IPs match excluded IP/CIDR
      for (const ipStr of resolvedIps) {
        if (!ipaddr.isValid(ipStr)) continue;
        const parsedIp = unwrapIP(ipaddr.process(ipStr));
        const ipCanonical = parsedIp.kind() === "ipv4" ? parsedIp.toString() : parsedIp.toNormalizedString();
        if (rule.kind === "ip" && ipCanonical === rule.canonical) {
          throw new ScopeViolationError(
            `Target is excluded: resolved IP "${ipCanonical}" matches excluded IP "${excl.value}".`,
            candidateTarget,
            "EXCLUDED_TARGET"
          );
        }
        if (rule.kind === "cidr" && parsedIp.kind() === rule.cidr[0].kind() && parsedIp.match(rule.cidr)) {
          throw new ScopeViolationError(
            `Target is excluded: resolved IP "${ipCanonical}" falls inside excluded CIDR "${excl.value}".`,
            candidateTarget,
            "EXCLUDED_TARGET"
          );
        }
      }
    }
  }

  // 6. Check inclusions
  const inclusions = scopeList.filter((s) => !s.excluded);
  if (inclusions.length === 0) {
    throw new ScopeViolationError(
      "No scope targets saved for this assessment (no non-excluded targets defined)",
      candidateTarget,
      "NO_SCOPE_DEFINED"
    );
  }

  let inScope = false;
  for (const item of inclusions) {
    const rule = classifyScopeItem(item);
    if (!rule) continue;

    if (candidate.kind === "ip") {
      if (rule.kind === "ip" && candidate.ip.kind() === rule.ip.kind() && candidate.canonical === rule.canonical) {
        inScope = true;
        break;
      }
      if (rule.kind === "cidr" && candidate.ip.kind() === rule.cidr[0].kind() && candidate.ip.match(rule.cidr)) {
        inScope = true;
        break;
      }
    } else if (candidate.kind === "cidr") {
      if (rule.kind === "cidr" && cidrContainsCidr(candidate.cidr, rule.cidr)) {
        inScope = true;
        break;
      }
    } else if (candidate.kind === "domain") {
      if (rule.kind === "domain" && domainMatchesRule(candidate.host, rule, false)) {
        inScope = true;
        break;
      }
      // In passive/worker modes, a domain whose DNS resolves inside an included IP/CIDR can also match
      if (mode !== "demo") {
        for (const ipStr of resolvedIps) {
          if (!ipaddr.isValid(ipStr)) continue;
          const parsedIp = unwrapIP(ipaddr.process(ipStr));
          const ipCanonical = parsedIp.kind() === "ipv4" ? parsedIp.toString() : parsedIp.toNormalizedString();
          if (rule.kind === "ip" && ipCanonical === rule.canonical) {
            inScope = true;
            break;
          }
          if (rule.kind === "cidr" && parsedIp.kind() === rule.cidr[0].kind() && parsedIp.match(rule.cidr)) {
            inScope = true;
            break;
          }
        }
        if (inScope) break;
      }
    }
  }

  if (!inScope) {
    const listedSummary = inclusions.map((i) => i.value).join(", ");
    throw new ScopeViolationError(
      `Target not in scope list (listed: ${listedSummary})`,
      candidateTarget,
      "OUT_OF_SCOPE"
    );
  }

  return { allowed: true, host: hostDisplay, resolvedIps };
}

/**
 * Shared function assertInScope used by every scanner call and assessment launch.
 */
export async function assertInScope(
  candidateTarget: string,
  scopeList: ScopeTargetRecord[],
  mode: AssessmentMode = "passive"
): Promise<void> {
  await validateTargetAgainstScope(candidateTarget, scopeList, mode);
}
