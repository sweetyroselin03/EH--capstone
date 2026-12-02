import { computeRiskScore } from "../risk/scorer";

export interface MemoryUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: string;
  status: string;
  createdAt: Date;
}

export interface MemoryInvite {
  id: string;
  email: string;
  role: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
}

export interface MemoryPasswordReset {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface MemoryAssessment {
  id: string;
  name: string;
  ownerId: string | null;
  status: string;
  mode: string;
  rulesOfEngagement: string;
  authorizationConfirmed: boolean;
  authorizationNote: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export interface MemoryScopeTarget {
  id: string;
  assessmentId: string;
  type: string;
  value: string;
  criticality: number;
  verified: boolean;
  excluded: boolean;
}

export interface MemoryAsset {
  id: string;
  assessmentId: string;
  hostname: string | null;
  ip: string;
  osGuess: string | null;
  criticality: number;
  exposure: string;
}

export interface MemoryService {
  id: string;
  assetId: string;
  port: number;
  protocol: string;
  name: string;
  product: string | null;
  version: string | null;
}

export interface MemoryFinding {
  id: string;
  assessmentId: string;
  assetId: string;
  serviceId: string | null;
  source: string;
  sourceId: string | null;
  title: string;
  description: string;
  cwe: string | null;
  cve: string | null;
  cvss: number | null;
  severity: string;
  evidence: Record<string, any>;
  status: string;
  duplicateOf: string | null;
  fpProbability: number | null;
  aiConfidence: number | null;
  createdAt: Date;
}

export interface MemoryRiskScore {
  id: string;
  findingId: string;
  score: number;
  severityComponent: number;
  exposureComponent: number;
  criticalityComponent: number;
  rank: number;
  explanation: string;
}

export interface MemoryRemediation {
  id: string;
  findingId: string;
  title: string;
  steps: string[];
  actionType: string;
  isSensitive: boolean;
  status: string;
  assignedTo: string | null;
}

export interface MemoryApproval {
  id: string;
  remediationId: string;
  requestedAt: Date;
  decidedBy: string | null;
  decision: string | null;
  reason: string | null;
  decidedAt: Date | null;
}

export interface MemoryStore {
  users: MemoryUser[];
  invites: MemoryInvite[];
  passwordResets: MemoryPasswordReset[];
  assessments: MemoryAssessment[];
  scopeTargets: MemoryScopeTarget[];
  assets: MemoryAsset[];
  services: MemoryService[];
  findings: MemoryFinding[];
  riskScores: MemoryRiskScore[];
  remediations: MemoryRemediation[];
  approvals: MemoryApproval[];
}

function createInitialMemoryStore(): MemoryStore {
  const demoId = "demo-assessment-01";
  const asset1Id = "demo-asset-01";
  const asset2Id = "demo-asset-02";
  const f1Id = "demo-finding-01";
  const f2Id = "demo-finding-02";
  const f3Id = "demo-finding-03";
  const rem1Id = "demo-rem-01";
  const rem2Id = "demo-rem-02";

  const risk1 = computeRiskScore({
    cvss: 9.8,
    severity: "critical",
    exposure: "internet",
    assetCriticality: 5,
  });
  const risk2 = computeRiskScore({
    cvss: 7.5,
    severity: "high",
    exposure: "internet",
    assetCriticality: 4,
  });

  return {
    users: [
      {
        id: "00000000-0000-0000-0000-000000000001",
        name: "Lead Security Administrator",
        email: (process.env.ADMIN_EMAIL || "admin@aeha.local").toLowerCase(),
        passwordHash: "", // Env fallback handles default admin login
        role: "ADMIN",
        status: "ACTIVE",
        createdAt: new Date(Date.now() - 86400000),
      },
      {
        id: "00000000-0000-0000-0000-000000000002",
        name: "SOC Senior Analyst",
        email: (process.env.ANALYST_EMAIL || "analyst@aeha.local").toLowerCase(),
        passwordHash: "",
        role: "ANALYST",
        status: "ACTIVE",
        createdAt: new Date(Date.now() - 86400000),
      },
      {
        id: "00000000-0000-0000-0000-000000000003",
        name: "Security Intern Candidate",
        email: "intern@aeha.local",
        passwordHash: "",
        role: "VIEWER",
        status: "PENDING_APPROVAL",
        createdAt: new Date(Date.now() - 3600000),
      },
    ],
    invites: [],
    passwordResets: [],
    assessments: [
      {
        id: demoId,
        name: "Autonomous Infrastructure Threat Modeling & Pentest",
        ownerId: "00000000-0000-0000-0000-000000000001",
        status: "AWAITING_APPROVAL",
        mode: "demo",
        rulesOfEngagement: "Full autonomous audit with AI risk prioritization.",
        authorizationConfirmed: true,
        authorizationNote: "Authorized by Lab Director per ref ITA1405-DEMO.",
        startedAt: new Date(Date.now() - 3600000),
        finishedAt: null,
        createdAt: new Date(Date.now() - 7200000),
      },
    ],
    scopeTargets: [
      {
        id: "demo-target-01",
        assessmentId: demoId,
        type: "domain",
        value: "demo.authorized-lab.local",
        criticality: 5,
        verified: true,
        excluded: false,
      },
      {
        id: "demo-target-02",
        assessmentId: demoId,
        type: "cidr",
        value: "10.0.4.0/24",
        criticality: 4,
        verified: true,
        excluded: false,
      },
    ],
    assets: [
      {
        id: asset1Id,
        assessmentId: demoId,
        hostname: "api.demo.authorized-lab.local",
        ip: "10.0.4.15",
        osGuess: "Ubuntu 22.04 LTS",
        criticality: 5,
        exposure: "internet",
      },
      {
        id: asset2Id,
        assessmentId: demoId,
        hostname: "auth.demo.authorized-lab.local",
        ip: "10.0.4.22",
        osGuess: "Debian 11",
        criticality: 4,
        exposure: "internet",
      },
    ],
    services: [
      {
        id: "demo-srv-01",
        assetId: asset1Id,
        port: 8080,
        protocol: "tcp",
        name: "http-alt",
        product: "Tomcat/Spring",
        version: "9.0.58",
      },
      {
        id: "demo-srv-02",
        assetId: asset2Id,
        port: 5432,
        protocol: "tcp",
        name: "postgresql",
        product: "PostgreSQL",
        version: "13.4",
      },
    ],
    findings: [
      {
        id: f1Id,
        assessmentId: demoId,
        assetId: asset1Id,
        serviceId: "demo-srv-01",
        source: "demo",
        sourceId: "DEMO-RCE-001",
        title: "Spring Framework Remote Code Execution (Spring4Shell)",
        description: "Spring MVC data binder parameter binding vulnerability.",
        cwe: "CWE-94",
        cve: "CVE-2022-22965",
        cvss: 9.8,
        severity: "critical",
        evidence: { endpoint: "http://10.0.4.15:8080/helloworld/greeting", responseCode: 200 },
        status: "open",
        duplicateOf: null,
        fpProbability: 0.02,
        aiConfidence: 0.98,
        createdAt: new Date(Date.now() - 3500000),
      },
      {
        id: f2Id,
        assessmentId: demoId,
        assetId: asset2Id,
        serviceId: "demo-srv-02",
        source: "demo",
        sourceId: "DEMO-DB-003",
        title: "PostgreSQL Database Exposed without Mandatory SSL",
        description: "PostgreSQL listens on port 5432 without requiring SSL transport encryption.",
        cwe: "CWE-319",
        cve: null,
        cvss: 7.5,
        severity: "high",
        evidence: { port: 5432, sslRequired: false },
        status: "open",
        duplicateOf: null,
        fpProbability: 0.04,
        aiConfidence: 0.94,
        createdAt: new Date(Date.now() - 3500000),
      },
      {
        id: f3Id,
        assessmentId: demoId,
        assetId: asset1Id,
        serviceId: null,
        source: "demo",
        sourceId: "DEMO-FP-007",
        title: "SQL Injection in Static Resource URL Parameter",
        description: "Scanner flagged potential SQL injection based on generic 404 response.",
        cwe: "CWE-89",
        cve: null,
        cvss: 8.5,
        severity: "high",
        evidence: { url: "/assets/main.css", responseCode: 404 },
        status: "false_positive",
        duplicateOf: null,
        fpProbability: 0.94,
        aiConfidence: 0.96,
        createdAt: new Date(Date.now() - 3500000),
      },
    ],
    riskScores: [
      {
        id: "demo-risk-01",
        findingId: f1Id,
        score: risk1.score,
        severityComponent: risk1.severityComponent,
        exposureComponent: risk1.exposureComponent,
        criticalityComponent: risk1.criticalityComponent,
        rank: 1,
        explanation: risk1.explanation,
      },
      {
        id: "demo-risk-02",
        findingId: f2Id,
        score: risk2.score,
        severityComponent: risk2.severityComponent,
        exposureComponent: risk2.exposureComponent,
        criticalityComponent: risk2.criticalityComponent,
        rank: 2,
        explanation: risk2.explanation,
      },
    ],
    remediations: [
      {
        id: rem1Id,
        findingId: f1Id,
        title: "Upgrade Spring Framework and JDK Runtime",
        steps: [
          "Upgrade Spring Framework dependency to 5.3.18+ in pom.xml.",
          "Upgrade underlying Java runtime to OpenJDK 17.0.3+.",
          "Verify Tomcat DataBinder disallows disallowedFields binding patterns.",
        ],
        actionType: "patch",
        isSensitive: true,
        status: "pending_approval",
        assignedTo: null,
      },
      {
        id: rem2Id,
        findingId: f2Id,
        title: "Enforce TLS in PostgreSQL and Restrict pg_hba.conf",
        steps: [
          "Enable ssl = on in postgresql.conf.",
          "Modify pg_hba.conf to enforce hostssl for remote connections.",
        ],
        actionType: "config",
        isSensitive: true,
        status: "pending_approval",
        assignedTo: null,
      },
    ],
    approvals: [
      {
        id: "demo-app-01",
        remediationId: rem1Id,
        requestedAt: new Date(Date.now() - 3400000),
        decidedBy: null,
        decision: null,
        reason: null,
        decidedAt: null,
      },
      {
        id: "demo-app-02",
        remediationId: rem2Id,
        requestedAt: new Date(Date.now() - 3400000),
        decidedBy: null,
        decision: null,
        reason: null,
        decidedAt: null,
      },
    ],
  };
}

const globalForMemory = globalThis as unknown as {
  __aehaMemoryStore?: MemoryStore;
};

export function getMemoryStore(): MemoryStore {
  if (!globalForMemory.__aehaMemoryStore) {
    globalForMemory.__aehaMemoryStore = createInitialMemoryStore();
  }
  return globalForMemory.__aehaMemoryStore;
}
