export const TARGET_TYPES = ["domain", "ip", "cidr", "url"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export const TARGET_TYPE_LABELS: Record<TargetType, string> = {
  domain: "Domain / Host",
  ip: "IPv4 / IPv6 Address",
  cidr: "CIDR Subnet",
  url: "Web URL",
};

export const ASSESSMENT_MODES = ["demo", "passive", "worker"] as const;
export type AssessmentMode = (typeof ASSESSMENT_MODES)[number];
