import "dotenv/config";
import { db, ensureDbReady, closeLocalDb, schema } from "./index";
import { hashPassword } from "../auth";
import { computeAuditHash, GENESIS_HASH } from "../audit/hasher";
import { computeRiskScore } from "../risk/scorer";
import { eq } from "drizzle-orm";

interface SeedFindingSpec {
  assetIndex: number; // 0..4 within the assessment's 5 assets
  source: string;
  sourceId: string;
  title: string;
  description: string;
  cwe?: string;
  cve?: string;
  cvss: number;
  severity: "info" | "low" | "medium" | "high" | "critical";
  evidence: Record<string, any>;
  status: "open" | "false_positive" | "accepted" | "remediating" | "resolved" | "reopened";
  fpProbability: number;
  aiConfidence: number;
  duplicateOfIndex?: number; // index within same assessment findings
  remediation?: {
    title: string;
    actionType: "patch" | "config" | "disable_service" | "other";
    isSensitive: boolean;
    status: "proposed" | "pending_approval" | "approved" | "rejected" | "in_progress" | "done" | "verified";
    steps: string[];
    approvalDecision?: "approved" | "rejected" | null;
    approvalReason?: string;
  };
}

export interface SeedResult {
  seeded: boolean;
  alreadyPopulated?: boolean;
  counts?: {
    assessments: number;
    assets: number;
    findings: number;
    pendingApprovals: number;
    rejectedApprovals: number;
    auditEntries: number;
  };
}

export async function runSeed(options: { reset?: boolean; actorEmail?: string } = {}): Promise<SeedResult> {
  const { reset = false } = options;
  await ensureDbReady();

  // 1. Ensure core users exist with current configured credentials
  const adminEmail = (process.env.ADMIN_EMAIL || "admin@aeha.local").toLowerCase().trim();
  const adminPassword = process.env.ADMIN_PASSWORD || "Admin@12345";
  const analystEmail = (process.env.ANALYST_EMAIL || "analyst@aeha.local").toLowerCase().trim();
  const analystPassword = process.env.ANALYST_PASSWORD || "Analyst@12345";

  const adminHash = hashPassword(adminPassword);
  const analystHash = hashPassword(analystPassword);

  const ensureUser = async (name: string, email: string, passwordHash: string, role: string, status: string) => {
    const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
    if (existing.length > 0) {
      await db
        .update(schema.users)
        .set({ name, passwordHash, role, status })
        .where(eq(schema.users.id, existing[0].id));
      return existing[0].id;
    }
    const [inserted] = await db
      .insert(schema.users)
      .values({ name, email, passwordHash, role, status })
      .returning({ id: schema.users.id });
    return inserted.id;
  };

  const adminId = await ensureUser("Lead Security Administrator", adminEmail, adminHash, "ADMIN", "ACTIVE");
  const analystId = await ensureUser("SOC Senior Analyst", analystEmail, analystHash, "ANALYST", "ACTIVE");
  await ensureUser("Security Intern Candidate", "intern@aeha.local", hashPassword("Intern@12345"), "VIEWER", "PENDING_APPROVAL");

  // 2. Check idempotency unless reset=true
  const existingAssessments = await db.select({ id: schema.assessments.id }).from(schema.assessments).limit(1);
  if (!reset && existingAssessments.length > 0) {
    return { seeded: false, alreadyPopulated: true };
  }

  if (reset) {
    await db.delete(schema.alerts);
    await db.delete(schema.approvals);
    await db.delete(schema.remediations);
    await db.delete(schema.riskScores);
    await db.delete(schema.findings);
    await db.delete(schema.services);
    await db.delete(schema.assets);
    await db.delete(schema.scopeTargets);
    await db.delete(schema.jobs);
    await db.delete(schema.reports);
    await db.delete(schema.assessments);
    await db.delete(schema.auditLogs);
  }

  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 24 * 3600 * 1000);
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000);

  const assessmentsPlan: Array<{
    name: string;
    ownerId: string;
    status: string;
    mode: "demo" | "passive" | "worker";
    roe: string;
    authNote: string;
    startedAt: Date;
    finishedAt: Date | null;
    createdAt: Date;
    targets: Array<{ type: string; value: string; criticality: number; excluded?: boolean }>;
    assets: Array<{
      hostname: string;
      ip: string;
      osGuess: string;
      criticality: number;
      exposure: "internet" | "internal";
      services: Array<{ port: number; protocol: string; name: string; product: string; version: string }>;
    }>;
    findings: SeedFindingSpec[];
  }> = [
    // ASSESSMENT 1 (Completed 14 days ago) — 11 findings
    {
      name: "Q1 FinTech Core Banking Perimeter Audit",
      ownerId: adminId,
      status: "COMPLETED",
      mode: "demo",
      roe: "Authorized non-destructive penetration test of core banking APIs and DMZ gateways.",
      authNote: "Executive sign-off by CISO per memo SEC-2026-081.",
      startedAt: daysAgo(15),
      finishedAt: daysAgo(14),
      createdAt: daysAgo(16),
      targets: [
        { type: "domain", value: "ebank-fintech.internal", criticality: 5 },
        { type: "cidr", value: "10.20.1.0/24", criticality: 4 },
      ],
      assets: [
        {
          hostname: "api.ebank-fintech.internal",
          ip: "10.20.1.15",
          osGuess: "Ubuntu 22.04 LTS",
          criticality: 5,
          exposure: "internet",
          services: [
            { port: 443, protocol: "tcp", name: "https", product: "nginx", version: "1.22.1" },
            { port: 8080, protocol: "tcp", name: "http-alt", product: "Apache Tomcat", version: "9.0.58" },
          ],
        },
        {
          hostname: "auth.ebank-fintech.internal",
          ip: "10.20.1.22",
          osGuess: "Debian 11",
          criticality: 5,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "Envoy", version: "1.24" }],
        },
        {
          hostname: "db-primary.ebank-fintech.internal",
          ip: "10.20.1.30",
          osGuess: "Ubuntu 20.04 LTS",
          criticality: 5,
          exposure: "internal",
          services: [{ port: 3306, protocol: "tcp", name: "mysql", product: "MySQL", version: "8.0.28" }],
        },
        {
          hostname: "files.ebank-fintech.internal",
          ip: "10.20.1.40",
          osGuess: "Windows Server 2016",
          criticality: 4,
          exposure: "internal",
          services: [{ port: 445, protocol: "tcp", name: "microsoft-ds", product: "Windows SMB", version: "SMBv1" }],
        },
        {
          hostname: "legacy-gw.ebank-fintech.internal",
          ip: "10.20.1.50",
          osGuess: "Linux 4.19",
          criticality: 3,
          exposure: "internal",
          services: [{ port: 23, protocol: "tcp", name: "telnet", product: "Linux telnetd", version: "0.17" }],
        },
      ],
      findings: [
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "FIN-LOG4J-01",
          title: "Apache Log4j2 Remote Code Execution (Log4Shell)",
          description: "JNDI lookup injection in X-Api-Version header allows arbitrary remote code execution.",
          cwe: "CWE-917",
          cve: "CVE-2021-44228",
          cvss: 10.0,
          severity: "critical",
          evidence: { header: "X-Api-Version", payload: "${jndi:ldap://canary.aeha.local/a}", status: 200 },
          status: "resolved",
          fpProbability: 0.01,
          aiConfidence: 0.99,
          remediation: {
            title: "Upgrade Log4j2 to 2.17.1+ and Set formatMsgNoLookups=true",
            actionType: "patch",
            isSensitive: true,
            status: "verified",
            steps: ["Upgrade log4j-core to 2.17.1+.", "Remove JndiLookup.class from classpath.", "Restart Tomcat."],
            approvalDecision: "approved",
            approvalReason: "Emergency CISO change window approved for Log4Shell mitigation.",
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "FIN-LOG4J-01-DUP",
          title: "Log4j JNDI Injection RCE (Secondary Probe)",
          description: "Duplicate detection of CVE-2021-44228 on User-Agent parameter.",
          cwe: "CWE-917",
          cve: "CVE-2021-44228",
          cvss: 10.0,
          severity: "critical",
          evidence: { header: "User-Agent", duplicate: true },
          status: "false_positive",
          fpProbability: 0.03,
          aiConfidence: 0.97,
          duplicateOfIndex: 0,
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "FIN-SPRING-02",
          title: "Spring Framework Remote Code Execution (Spring4Shell)",
          description: "Spring MVC DataBinder parameter binding exposes ClassLoader manipulation.",
          cwe: "CWE-94",
          cve: "CVE-2022-22965",
          cvss: 9.8,
          severity: "critical",
          evidence: { endpoint: "/api/v1/greeting", responseCode: 200 },
          status: "resolved",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Upgrade Spring Framework to 5.3.18+ and OpenJDK 17",
            actionType: "patch",
            isSensitive: true,
            status: "verified",
            steps: ["Bump spring-webmvc to 5.3.18+.", "Rebuild WAR and redeploy."],
            approvalDecision: "approved",
            approvalReason: "Verified in staging before production rollout.",
          },
        },
        {
          assetIndex: 3,
          source: "demo",
          sourceId: "FIN-SMB-03",
          title: "SMBv1 Protocol Enabled (EternalBlue Exposure)",
          description: "Legacy SMBv1 dialect negotiated on port 445 exposing host to MS17-010 RCE.",
          cwe: "CWE-327",
          cve: "CVE-2017-0144",
          cvss: 9.3,
          severity: "critical",
          evidence: { port: 445, dialect: "NT LM 0.12 (SMBv1)" },
          status: "resolved",
          fpProbability: 0.02,
          aiConfidence: 0.97,
          remediation: {
            title: "Disable SMBv1 Protocol and Apply MS17-010 Security Update",
            actionType: "disable_service",
            isSensitive: true,
            status: "done",
            steps: ["Run Disable-WindowsOptionalFeature -Online -FeatureName SMB1Protocol.", "Restrict port 445 via host firewall."],
            approvalDecision: "approved",
            approvalReason: "Approved after verifying no legacy NAS dependency.",
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "FIN-TELNET-04",
          title: "Unencrypted Telnet Service Open on Port 23",
          description: "Telnet daemon accepts cleartext authentication sessions on internal gateway.",
          cwe: "CWE-319",
          cvss: 7.5,
          severity: "high",
          evidence: { port: 23, banner: "Ubuntu 20.04 LTS login:" },
          status: "resolved",
          fpProbability: 0.01,
          aiConfidence: 0.99,
          remediation: {
            title: "Disable Telnet Daemon and Enforce SSHv2 Key Auth",
            actionType: "disable_service",
            isSensitive: true,
            status: "verified",
            steps: ["Stop and mask telnet.socket.", "Allow only SSH on port 22."],
            approvalDecision: "approved",
            approvalReason: "Legacy console access replaced by jump host SSH.",
          },
        },
        {
          assetIndex: 2,
          source: "demo",
          sourceId: "FIN-MYSQL-05",
          title: "MySQL Version Banner Disclosure on Port 3306",
          description: "MySQL handshake greeting discloses exact minor version 8.0.28 to unauthenticated clients.",
          cwe: "CWE-200",
          cvss: 5.3,
          severity: "medium",
          evidence: { port: 3306, greeting: "8.0.28-0ubuntu0.20.04.3" },
          status: "resolved",
          fpProbability: 0.05,
          aiConfidence: 0.93,
          remediation: {
            title: "Bind MySQL to Internal Subnet and Restrict Network ACLs",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Restrict port 3306 via security group to app tier only.", "Require TLS client certificates."],
          },
        },
        {
          assetIndex: 1,
          source: "demo",
          sourceId: "FIN-TLS-06",
          title: "Weak TLS 1.0/1.1 Cipher Suites Enabled",
          description: "Gateway negotiates deprecated TLS 1.0 and CBC cipher suites.",
          cwe: "CWE-326",
          cve: "CVE-2011-3389",
          cvss: 5.9,
          severity: "medium",
          evidence: { protocol: "TLSv1.0", cipher: "TLS_RSA_WITH_AES_128_CBC_SHA" },
          status: "resolved",
          fpProbability: 0.04,
          aiConfidence: 0.95,
          remediation: {
            title: "Enforce TLS 1.2+ with AEAD Ciphers Only",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Set ssl_protocols TLSv1.2 TLSv1.3 in reverse proxy."],
          },
        },
        {
          assetIndex: 1,
          source: "demo",
          sourceId: "FIN-COOKIE-07",
          title: "Insecure Session Cookie Flags (Missing HttpOnly & SameSite)",
          description: "Authentication session cookie issued without HttpOnly or SameSite=Strict attributes.",
          cwe: "CWE-614",
          cvss: 4.8,
          severity: "medium",
          evidence: { setCookie: "SESSIONID=[redacted]; Path=/" },
          status: "resolved",
          fpProbability: 0.05,
          aiConfidence: 0.94,
          remediation: {
            title: "Set Secure, HttpOnly, and SameSite=Lax on All Auth Cookies",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Update cookie serialization middleware to include Secure; HttpOnly; SameSite=Lax."],
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "FIN-HDR-08",
          title: "Missing Security Headers (CSP & HSTS)",
          description: "Content-Security-Policy and Strict-Transport-Security headers absent on API gateway.",
          cwe: "CWE-1021",
          cvss: 4.3,
          severity: "medium",
          evidence: { missingHeaders: ["content-security-policy", "strict-transport-security"] },
          status: "open",
          fpProbability: 0.03,
          aiConfidence: 0.96,
          remediation: {
            title: "Configure HSTS and Restrictive CSP Headers",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Add Strict-Transport-Security and Content-Security-Policy headers in nginx."],
          },
        },
        {
          assetIndex: 1,
          source: "demo",
          sourceId: "FIN-HDR-08-DUP",
          title: "HSTS Header Not Present on HTTPS Endpoint",
          description: "Secondary passive check reported missing Strict-Transport-Security header.",
          cwe: "CWE-1021",
          cvss: 4.3,
          severity: "medium",
          evidence: { missingHeader: "strict-transport-security" },
          status: "false_positive",
          fpProbability: 0.08,
          aiConfidence: 0.91,
          duplicateOfIndex: 8,
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "FIN-FP-09",
          title: "SQL Injection in Static Resource URL Parameter",
          description: "Scanner flagged potential SQLi on /assets/app.css?v=' OR 1=1-- after 404 response.",
          cwe: "CWE-89",
          cvss: 8.5,
          severity: "high",
          evidence: { url: "/assets/app.css", responseCode: 404, responseSnippet: "Cannot GET /assets/app.css" },
          status: "false_positive",
          fpProbability: 0.94,
          aiConfidence: 0.96,
        },
      ],
    },

    // ASSESSMENT 2 (Completed 7 days ago, Passive Mode) — 11 findings
    {
      name: "Healthcare Patient Portal Passive Audit",
      ownerId: analystId,
      status: "COMPLETED",
      mode: "passive",
      roe: "Strictly non-intrusive passive HTTP header, TLS, and cookie posture inspection.",
      authNote: "Authorized by Hospital Compliance Directorate (HIPAA-2026-04).",
      startedAt: daysAgo(8),
      finishedAt: daysAgo(7),
      createdAt: daysAgo(9),
      targets: [{ type: "domain", value: "portal.health-example.org", criticality: 5 }],
      assets: [
        {
          hostname: "portal.health-example.org",
          ip: "198.51.100.10",
          osGuess: "Nginx Proxy / Linux",
          criticality: 5,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "nginx", version: "1.24.0" }],
        },
        {
          hostname: "records.health-example.org",
          ip: "198.51.100.11",
          osGuess: "Apache HTTPD / Linux",
          criticality: 5,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "Apache", version: "2.4.54" }],
        },
        {
          hostname: "telemed.health-example.org",
          ip: "198.51.100.12",
          osGuess: "Node.js Express",
          criticality: 4,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "Express", version: "4.18" }],
        },
        {
          hostname: "auth.health-example.org",
          ip: "198.51.100.13",
          osGuess: "Keycloak / WildFly",
          criticality: 5,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "Keycloak", version: "21.1" }],
        },
        {
          hostname: "cdn.health-example.org",
          ip: "198.51.100.14",
          osGuess: "Cloudflare Edge",
          criticality: 3,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "cloudflare", version: "edge" }],
        },
      ],
      findings: [
        {
          assetIndex: 0,
          source: "passive",
          sourceId: "PASSIVE-HDR-CSP",
          title: "Missing Content Security Policy (CSP) Header",
          description: "Patient portal does not enforce a Content-Security-Policy header.",
          cwe: "CWE-1021",
          cvss: 5.0,
          severity: "medium",
          evidence: { testedUrl: "https://portal.health-example.org", missingHeader: "content-security-policy" },
          status: "resolved",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Deploy Strict Content-Security-Policy Header",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Add default-src 'self' CSP directive to portal nginx vhost."],
          },
        },
        {
          assetIndex: 0,
          source: "passive",
          sourceId: "PASSIVE-HDR-HSTS",
          title: "Missing HTTP Strict Transport Security (HSTS)",
          description: "Strict-Transport-Security header missing on main login route.",
          cwe: "CWE-319",
          cvss: 4.5,
          severity: "medium",
          evidence: { testedUrl: "https://portal.health-example.org", missingHeader: "strict-transport-security" },
          status: "resolved",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Enable HSTS max-age=31536000; includeSubDomains",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Configure HSTS header on HTTPS ingress."],
          },
        },
        {
          assetIndex: 1,
          source: "passive",
          sourceId: "PASSIVE-TLS-WEAK",
          title: "Weak TLS 1.1 Protocol Negotiated on Records Portal",
          description: "Records endpoint still accepts legacy TLS 1.1 connections.",
          cwe: "CWE-326",
          cvss: 5.3,
          severity: "medium",
          evidence: { handshake: "TLSv1.1 accepted", host: "records.health-example.org" },
          status: "remediating",
          fpProbability: 0.04,
          aiConfidence: 0.95,
          remediation: {
            title: "Disable TLS 1.0/1.1 in Apache SSLProtocol",
            actionType: "config",
            isSensitive: false,
            status: "in_progress",
            steps: ["Set SSLProtocol -all +TLSv1.2 +TLSv1.3 in ssl.conf."],
          },
        },
        {
          assetIndex: 3,
          source: "passive",
          sourceId: "PASSIVE-COOKIE-FLAGS",
          title: "Insecure Cookie Flag Configuration on SSO Endpoint",
          description: "SSO session cookie missing SameSite=Strict and Secure attributes.",
          cwe: "CWE-614",
          cvss: 4.8,
          severity: "medium",
          evidence: { cookie: "KC_RESTART=[redacted]", secure: false, sameSite: false },
          status: "resolved",
          fpProbability: 0.03,
          aiConfidence: 0.96,
          remediation: {
            title: "Enforce Secure and SameSite Flags on Keycloak Cookies",
            actionType: "config",
            isSensitive: false,
            status: "done",
            steps: ["Configure SameSite=Lax and Secure cookie policies in Keycloak realm."],
          },
        },
        {
          assetIndex: 1,
          source: "passive",
          sourceId: "PASSIVE-HDR-XFO",
          title: "Missing Anti-Clickjacking Header (X-Frame-Options)",
          description: "Records portal can be embedded inside third-party iframes.",
          cwe: "CWE-1021",
          cvss: 3.4,
          severity: "low",
          evidence: { missingHeader: "x-frame-options" },
          status: "resolved",
          fpProbability: 0.03,
          aiConfidence: 0.95,
          remediation: {
            title: "Add X-Frame-Options: DENY Header",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Set Header always set X-Frame-Options DENY."],
          },
        },
        {
          assetIndex: 2,
          source: "passive",
          sourceId: "PASSIVE-INFO-BANNER",
          title: "Server Technology Banner Disclosure (X-Powered-By: Express)",
          description: "HTTP responses expose Express framework signature.",
          cwe: "CWE-200",
          cvss: 2.6,
          severity: "low",
          evidence: { xPoweredBy: "Express" },
          status: "resolved",
          fpProbability: 0.04,
          aiConfidence: 0.95,
          remediation: {
            title: "Disable X-Powered-By Header in Express",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Call app.disable('x-powered-by')."],
          },
        },
        {
          assetIndex: 2,
          source: "passive",
          sourceId: "PASSIVE-HDR-NOSNIFF",
          title: "Missing X-Content-Type-Options: nosniff Header",
          description: "Browser MIME-type sniffing is not disabled on telemedicine assets.",
          cwe: "CWE-16",
          cvss: 3.1,
          severity: "low",
          evidence: { missingHeader: "x-content-type-options" },
          status: "open",
          fpProbability: 0.03,
          aiConfidence: 0.96,
          remediation: {
            title: "Add X-Content-Type-Options: nosniff",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Set X-Content-Type-Options: nosniff on all HTTP responses."],
          },
        },
        {
          assetIndex: 0,
          source: "passive",
          sourceId: "PASSIVE-ROBOTS-01",
          title: "Sensitive Administrative Paths Listed in robots.txt",
          description: "robots.txt exposes /admin-ehr and /api/internal paths.",
          cwe: "CWE-200",
          cvss: 3.3,
          severity: "info",
          evidence: { url: "https://portal.health-example.org/robots.txt", disallow: ["/admin-ehr"] },
          status: "accepted",
          fpProbability: 0.1,
          aiConfidence: 0.9,
        },
        {
          assetIndex: 4,
          source: "passive",
          sourceId: "PASSIVE-TLS-CERT",
          title: "TLS Certificate Transparency Metadata Observed",
          description: "Informational notice of wildcard SAN certificate coverage.",
          cwe: "CWE-295",
          cvss: 0.0,
          severity: "info",
          evidence: { san: "*.health-example.org" },
          status: "accepted",
          fpProbability: 0.05,
          aiConfidence: 0.95,
        },
        {
          assetIndex: 2,
          source: "passive",
          sourceId: "PASSIVE-HDR-CSP-DUP",
          title: "Duplicate CSP Absence Detection on Subroute",
          description: "Passive crawler reported missing Content-Security-Policy on /telemed/login.",
          cwe: "CWE-1021",
          cvss: 5.0,
          severity: "medium",
          evidence: { route: "/telemed/login" },
          status: "false_positive",
          fpProbability: 0.08,
          aiConfidence: 0.92,
          duplicateOfIndex: 0,
        },
        {
          assetIndex: 4,
          source: "passive",
          sourceId: "PASSIVE-FP-CACHE",
          title: "Heuristic SQLi Warning on Static CDN Bundle",
          description: "False positive triggered by query cache-buster parameter on JS bundle.",
          cwe: "CWE-89",
          cvss: 7.0,
          severity: "high",
          evidence: { url: "/bundle.js?v=1", responseCode: 404 },
          status: "false_positive",
          fpProbability: 0.91,
          aiConfidence: 0.94,
        },
      ],
    },

    // ASSESSMENT 3 (Completed 2 days ago) — 12 findings, includes 2 rejected approvals & reopened findings
    {
      name: "Enterprise Cloud & Legacy Subnet Audit",
      ownerId: adminId,
      status: "COMPLETED",
      mode: "demo",
      roe: "Full autonomous audit across enterprise cloud ingress and legacy Windows/Linux subnets.",
      authNote: "Authorized by VP Infrastructure (Change Ticket CHG-2026-412).",
      startedAt: daysAgo(3),
      finishedAt: daysAgo(2),
      createdAt: daysAgo(4),
      targets: [
        { type: "domain", value: "corp.enterprise-lab.local", criticality: 5 },
        { type: "cidr", value: "172.16.10.0/24", criticality: 4 },
      ],
      assets: [
        {
          hostname: "ingest.corp.enterprise-lab.local",
          ip: "172.16.10.11",
          osGuess: "Ubuntu 22.04 LTS",
          criticality: 5,
          exposure: "internet",
          services: [{ port: 8080, protocol: "tcp", name: "http-alt", product: "Java Spring", version: "2.6" }],
        },
        {
          hostname: "smb-nas.corp.enterprise-lab.local",
          ip: "172.16.10.25",
          osGuess: "Windows Server 2012 R2",
          criticality: 4,
          exposure: "internal",
          services: [{ port: 445, protocol: "tcp", name: "microsoft-ds", product: "SMBv1", version: "1.0" }],
        },
        {
          hostname: "mysql-bi.corp.enterprise-lab.local",
          ip: "172.16.10.33",
          osGuess: "Debian 11",
          criticality: 4,
          exposure: "internal",
          services: [{ port: 3306, protocol: "tcp", name: "mysql", product: "MySQL", version: "5.7.38" }],
        },
        {
          hostname: "switch-mgmt.corp.enterprise-lab.local",
          ip: "172.16.10.44",
          osGuess: "Embedded Linux",
          criticality: 3,
          exposure: "internal",
          services: [{ port: 23, protocol: "tcp", name: "telnet", product: "BusyBox telnetd", version: "1.31" }],
        },
        {
          hostname: "web-portal.corp.enterprise-lab.local",
          ip: "172.16.10.55",
          osGuess: "Ubuntu 22.04 LTS",
          criticality: 4,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "nginx", version: "1.20" }],
        },
      ],
      findings: [
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "ENT-LOG4J-01",
          title: "Log4Shell JNDI Injection in Telemetry Ingest Service",
          description: "Unpatched Log4j 2.14.1 processes untrusted JNDI lookup strings.",
          cwe: "CWE-917",
          cve: "CVE-2021-44228",
          cvss: 10.0,
          severity: "critical",
          evidence: { endpoint: "/ingest/events", parameter: "clientTag", status: 200 },
          status: "remediating",
          fpProbability: 0.01,
          aiConfidence: 0.99,
          remediation: {
            title: "Upgrade Log4j2 Core Dependency to 2.17.1+",
            actionType: "patch",
            isSensitive: true,
            status: "approved",
            steps: ["Update log4j-core to 2.17.1+ in Maven POM.", "Redeploy ingest container."],
            approvalDecision: "approved",
            approvalReason: "Approved for immediate deployment in tonight's release.",
          },
        },
        {
          assetIndex: 1,
          source: "demo",
          sourceId: "ENT-SMBV1-02",
          title: "SMBv1 Enabled on Legacy Departmental File Share",
          description: "SMBv1 remains active on port 445, exposing host to lateral movement.",
          cwe: "CWE-327",
          cve: "CVE-2017-0144",
          cvss: 9.3,
          severity: "critical",
          evidence: { port: 445, smbv1Negotiated: true },
          status: "reopened",
          fpProbability: 0.02,
          aiConfidence: 0.97,
          remediation: {
            title: "Disable SMBv1 and Migrate Legacy Scanner Share",
            actionType: "disable_service",
            isSensitive: true,
            status: "rejected",
            steps: ["Disable SMBv1 protocol on Windows Server.", "Migrate legacy scanner to SMBv3."],
            approvalDecision: "rejected",
            approvalReason: "Rejected temporarily: warehouse printer fleet requires SMBv3 migration first.",
          },
        },
        {
          assetIndex: 3,
          source: "demo",
          sourceId: "ENT-TELNET-03",
          title: "Telnet Management Port Open on Core Switch Interface",
          description: "Port 23/tcp accepts cleartext management logins on management VLAN.",
          cwe: "CWE-319",
          cvss: 7.5,
          severity: "high",
          evidence: { port: 23, banner: "BusyBox Telnetd" },
          status: "reopened",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Disable Telnet Daemon and Restrict Management Access to SSH",
            actionType: "disable_service",
            isSensitive: true,
            status: "rejected",
            steps: ["Disable telnetd in switch config.", "Enable SSHv2 with TACACS+."],
            approvalDecision: "rejected",
            approvalReason: "Rejected pending out-of-band serial console verification.",
          },
        },
        {
          assetIndex: 2,
          source: "demo",
          sourceId: "ENT-MYSQL-04",
          title: "MySQL Banner Disclosure & Weak Auth Plugin (5.7.38)",
          description: "MySQL server discloses version 5.7.38 and advertises mysql_native_password.",
          cwe: "CWE-200",
          cvss: 5.3,
          severity: "medium",
          evidence: { port: 3306, version: "5.7.38", authPlugin: "mysql_native_password" },
          status: "remediating",
          fpProbability: 0.04,
          aiConfidence: 0.94,
          remediation: {
            title: "Upgrade MySQL to 8.0+ and Restrict Port 3306",
            actionType: "config",
            isSensitive: false,
            status: "in_progress",
            steps: ["Enable caching_sha2_password.", "Restrict 3306 to BI subnet."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "ENT-TLS-05",
          title: "Weak TLS 1.0 Cipher Negotiation on Corporate Portal",
          description: "Portal accepts TLS 1.0 and 3DES/CBC cipher suites.",
          cwe: "CWE-326",
          cvss: 5.9,
          severity: "medium",
          evidence: { acceptedProtocol: "TLSv1.0" },
          status: "resolved",
          fpProbability: 0.03,
          aiConfidence: 0.95,
          remediation: {
            title: "Enforce TLS 1.2/1.3 Only",
            actionType: "config",
            isSensitive: false,
            status: "done",
            steps: ["Remove TLSv1 and TLSv1.1 from ssl_protocols."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "ENT-COOKIE-06",
          title: "Insecure Cookies Without HttpOnly/SameSite Flags",
          description: "Corporate portal session token lacks HttpOnly and SameSite protection.",
          cwe: "CWE-614",
          cvss: 4.8,
          severity: "medium",
          evidence: { cookie: "CORP_SESS=[redacted]" },
          status: "open",
          fpProbability: 0.04,
          aiConfidence: 0.95,
          remediation: {
            title: "Harden Session Cookie Attributes",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Add Secure; HttpOnly; SameSite=Strict."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "ENT-HDR-07",
          title: "Missing Security Headers (X-Frame-Options & HSTS)",
          description: "Corporate web portal omits clickjacking and HSTS defense headers.",
          cwe: "CWE-1021",
          cvss: 4.3,
          severity: "medium",
          evidence: { missingHeaders: ["x-frame-options", "strict-transport-security"] },
          status: "resolved",
          fpProbability: 0.03,
          aiConfidence: 0.96,
          remediation: {
            title: "Add Security Response Headers in Nginx",
            actionType: "config",
            isSensitive: false,
            status: "verified",
            steps: ["Configure add_header X-Frame-Options DENY and HSTS."],
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "ENT-SPRING-08",
          title: "Spring4Shell Vulnerable Dependency Detected",
          description: "Spring Boot 2.6 application exposes vulnerable DataBinder path.",
          cwe: "CWE-94",
          cve: "CVE-2022-22965",
          cvss: 9.8,
          severity: "critical",
          evidence: { banner: "Spring Boot 2.6.0" },
          status: "resolved",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Upgrade Spring Boot to 2.6.6+",
            actionType: "patch",
            isSensitive: true,
            status: "verified",
            steps: ["Bump Spring Boot starter parent to 2.6.6+."],
            approvalDecision: "approved",
            approvalReason: "Approved and rolled out during maintenance window.",
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "ENT-SPRING-08-DUP",
          title: "Duplicate: Spring Core ClassLoader Manipulation",
          description: "Duplicate CVE-2022-22965 signature from secondary scanner.",
          cwe: "CWE-94",
          cve: "CVE-2022-22965",
          cvss: 9.8,
          severity: "critical",
          evidence: { duplicate: true },
          status: "false_positive",
          fpProbability: 0.04,
          aiConfidence: 0.96,
          duplicateOfIndex: 7,
        },
        {
          assetIndex: 2,
          source: "demo",
          sourceId: "ENT-MYSQL-09",
          title: "MySQL Unencrypted Client Connection Allowed",
          description: "MySQL accepts non-TLS connections from internal CIDR.",
          cwe: "CWE-319",
          cvss: 5.5,
          severity: "medium",
          evidence: { require_secure_transport: "OFF" },
          status: "open",
          fpProbability: 0.05,
          aiConfidence: 0.93,
          remediation: {
            title: "Enable require_secure_transport=ON in MySQL",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Set require_secure_transport=ON in my.cnf."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "ENT-FP-10",
          title: "False Positive: SQL Injection on Static Image Endpoint",
          description: "Static PNG handler returned 404 for SQL payload query string.",
          cwe: "CWE-89",
          cvss: 8.2,
          severity: "high",
          evidence: { url: "/logo.png?id='", responseCode: 404 },
          status: "false_positive",
          fpProbability: 0.95,
          aiConfidence: 0.97,
        },
        {
          assetIndex: 1,
          source: "demo",
          sourceId: "ENT-INFO-11",
          title: "NetBIOS Name Service Active on Internal Host",
          description: "UDP port 137 responds with Windows domain workgroup name.",
          cwe: "CWE-200",
          cvss: 2.1,
          severity: "low",
          evidence: { port: 137, workgroup: "CORP" },
          status: "accepted",
          fpProbability: 0.05,
          aiConfidence: 0.92,
        },
      ],
    },

    // ASSESSMENT 4 (In Progress - AWAITING_APPROVAL) — 11 findings, 4 pending approvals!
    {
      name: "Autonomous Infrastructure Threat Modeling & Pentest",
      ownerId: adminId,
      status: "AWAITING_APPROVAL",
      mode: "demo",
      roe: "Full autonomous audit with AI risk prioritization and mandatory human approval gates.",
      authNote: "Signed authorization letter ref: SEC-CAMPUS-ITA1405-AUTH.",
      startedAt: hoursAgo(2),
      finishedAt: null,
      createdAt: hoursAgo(3),
      targets: [
        { type: "domain", value: "demo.authorized-lab.local", criticality: 5 },
        { type: "cidr", value: "10.0.4.0/24", criticality: 4 },
      ],
      assets: [
        {
          hostname: "api.demo.authorized-lab.local",
          ip: "10.0.4.15",
          osGuess: "Ubuntu 22.04 LTS (Linux 5.15)",
          criticality: 5,
          exposure: "internet",
          services: [
            { port: 443, protocol: "tcp", name: "https", product: "nginx", version: "1.18.0" },
            { port: 8080, protocol: "tcp", name: "http-alt", product: "Apache Tomcat / Spring", version: "9.0.58" },
          ],
        },
        {
          hostname: "auth.demo.authorized-lab.local",
          ip: "10.0.4.22",
          osGuess: "Debian 11 (Linux 5.10)",
          criticality: 4,
          exposure: "internet",
          services: [
            { port: 22, protocol: "tcp", name: "ssh", product: "OpenSSH", version: "8.2p1" },
            { port: 5432, protocol: "tcp", name: "postgresql", product: "PostgreSQL", version: "13.4" },
          ],
        },
        {
          hostname: "db.demo.authorized-lab.local",
          ip: "10.0.4.30",
          osGuess: "Ubuntu 22.04 LTS",
          criticality: 4,
          exposure: "internal",
          services: [{ port: 3306, protocol: "tcp", name: "mysql", product: "MySQL", version: "8.0.30" }],
        },
        {
          hostname: "files.demo.authorized-lab.local",
          ip: "10.0.4.40",
          osGuess: "Windows Server 2019",
          criticality: 4,
          exposure: "internal",
          services: [
            { port: 445, protocol: "tcp", name: "microsoft-ds", product: "SMB", version: "SMBv1" },
            { port: 23, protocol: "tcp", name: "telnet", product: "Telnetd", version: "1.0" },
          ],
        },
        {
          hostname: "portal.demo.authorized-lab.local",
          ip: "10.0.4.50",
          osGuess: "Alpine Linux",
          criticality: 3,
          exposure: "internet",
          services: [{ port: 443, protocol: "tcp", name: "https", product: "Node.js Express", version: "18.16.0" }],
        },
      ],
      findings: [
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "DEMO-LOG4J-001",
          title: "Apache Log4j2 Remote Code Execution (Log4Shell)",
          description: "Log4j2 JNDI lookup allows unauthenticated RCE via crafted HTTP header.",
          cwe: "CWE-917",
          cve: "CVE-2021-44228",
          cvss: 10.0,
          severity: "critical",
          evidence: { endpoint: "http://10.0.4.15:8080/api/login", header: "X-Forwarded-For", status: 200 },
          status: "open",
          fpProbability: 0.01,
          aiConfidence: 0.99,
          remediation: {
            title: "Upgrade Log4j2 to 2.17.1+ and Disable JNDI Lookups",
            actionType: "patch",
            isSensitive: true,
            status: "pending_approval",
            steps: ["Upgrade log4j-core to 2.17.1+.", "Restart API gateway service."],
            approvalDecision: null,
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "DEMO-RCE-001",
          title: "Spring Framework Remote Code Execution (Spring4Shell)",
          description: "Spring MVC application on JDK 11 allows RCE via DataBinder parameter binding.",
          cwe: "CWE-94",
          cve: "CVE-2022-22965",
          cvss: 9.8,
          severity: "critical",
          evidence: { endpoint: "http://10.0.4.15:8080/helloworld/greeting", responseCode: 200 },
          status: "open",
          fpProbability: 0.02,
          aiConfidence: 0.98,
          remediation: {
            title: "Upgrade Spring Framework and JDK Runtime",
            actionType: "patch",
            isSensitive: true,
            status: "pending_approval",
            steps: ["Upgrade Spring Framework to 5.3.18+.", "Upgrade JDK to 17.0.3+ and redeploy."],
            approvalDecision: null,
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "DEMO-RCE-001-DUP",
          title: "Spring Core DataBinder Unauthenticated RCE (Duplicate)",
          description: "Duplicate detection of CVE-2022-22965 discovered via secondary fuzzing probe.",
          cwe: "CWE-94",
          cve: "CVE-2022-22965",
          cvss: 9.8,
          severity: "critical",
          evidence: { endpoint: "http://10.0.4.15:8080/api/v1/auth", duplicate: true },
          status: "false_positive",
          fpProbability: 0.05,
          aiConfidence: 0.95,
          duplicateOfIndex: 1,
        },
        {
          assetIndex: 3,
          source: "demo",
          sourceId: "DEMO-SMB-002",
          title: "SMBv1 Protocol Enabled on File Server (CVE-2017-0144)",
          description: "File server negotiates legacy SMBv1 dialect, exposing host to EternalBlue RCE.",
          cwe: "CWE-327",
          cve: "CVE-2017-0144",
          cvss: 9.3,
          severity: "critical",
          evidence: { port: 445, dialect: "SMBv1" },
          status: "open",
          fpProbability: 0.02,
          aiConfidence: 0.97,
          remediation: {
            title: "Disable SMBv1 Service and Enforce SMBv3 Signing",
            actionType: "disable_service",
            isSensitive: true,
            status: "pending_approval",
            steps: ["Disable SMB1Protocol feature.", "Restart LanmanServer service."],
            approvalDecision: null,
          },
        },
        {
          assetIndex: 3,
          source: "demo",
          sourceId: "DEMO-TELNET-003",
          title: "Telnet Open on Port 23 with Cleartext Login",
          description: "Legacy Telnet service listening on 10.0.4.40:23 transmits credentials in plaintext.",
          cwe: "CWE-319",
          cvss: 7.5,
          severity: "high",
          evidence: { port: 23, banner: "Welcome to Lab Telnet Server" },
          status: "open",
          fpProbability: 0.01,
          aiConfidence: 0.99,
          remediation: {
            title: "Disable Telnet Daemon and Enforce SSH Access",
            actionType: "disable_service",
            isSensitive: true,
            status: "pending_approval",
            steps: ["Stop and disable telnet service.", "Block TCP port 23 at host firewall."],
            approvalDecision: null,
          },
        },
        {
          assetIndex: 2,
          source: "demo",
          sourceId: "DEMO-MYSQL-004",
          title: "MySQL Banner Disclosure on Internal Database Host",
          description: "MySQL 8.0.30 handshake leaks exact engine version and platform metadata.",
          cwe: "CWE-200",
          cvss: 5.3,
          severity: "medium",
          evidence: { port: 3306, banner: "8.0.30-0ubuntu0.22.04.1" },
          status: "open",
          fpProbability: 0.04,
          aiConfidence: 0.94,
          remediation: {
            title: "Restrict MySQL Port 3306 and Enable TLS Transport",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Bind MySQL to internal app VLAN.", "Enforce require_secure_transport=ON."],
          },
        },
        {
          assetIndex: 0,
          source: "demo",
          sourceId: "DEMO-TLS-005",
          title: "Weak TLS 1.0/1.1 Protocols Enabled on API Gateway",
          description: "Nginx edge proxy negotiates deprecated TLS 1.0/1.1 CBC cipher suites.",
          cwe: "CWE-326",
          cve: "CVE-2011-3389",
          cvss: 5.9,
          severity: "medium",
          evidence: { port: 443, handshake: "TLSv1.0 accepted" },
          status: "open",
          fpProbability: 0.03,
          aiConfidence: 0.95,
          remediation: {
            title: "Disable TLS 1.0/1.1 and Enforce TLS 1.2+ AEAD",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Set ssl_protocols TLSv1.2 TLSv1.3 in nginx.conf."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "DEMO-COOKIE-006",
          title: "Insecure Cookies Missing Secure and HttpOnly Flags",
          description: "Portal session cookie is transmitted without Secure, HttpOnly, or SameSite flags.",
          cwe: "CWE-614",
          cvss: 4.8,
          severity: "medium",
          evidence: { setCookie: "aeha_portal_sid=[redacted]; Path=/" },
          status: "open",
          fpProbability: 0.04,
          aiConfidence: 0.95,
          remediation: {
            title: "Configure Secure, HttpOnly, and SameSite Cookie Flags",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Update Express session middleware cookie options."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "DEMO-HDR-007",
          title: "Missing Security Headers (HSTS, CSP, X-Frame-Options)",
          description: "Portal web responses omit HSTS, CSP, and anti-clickjacking headers.",
          cwe: "CWE-1021",
          cvss: 4.3,
          severity: "medium",
          evidence: { missingHeaders: ["strict-transport-security", "content-security-policy", "x-frame-options"] },
          status: "open",
          fpProbability: 0.03,
          aiConfidence: 0.96,
          remediation: {
            title: "Add Security Headers via Helmet / Reverse Proxy",
            actionType: "config",
            isSensitive: false,
            status: "proposed",
            steps: ["Enable helmet() middleware and HSTS header."],
          },
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "DEMO-HDR-007-DUP",
          title: "Duplicate: HSTS Header Not Present on Portal Root",
          description: "Passive crawler reported missing Strict-Transport-Security on /.",
          cwe: "CWE-1021",
          cvss: 4.3,
          severity: "medium",
          evidence: { route: "/", missingHeader: "Strict-Transport-Security" },
          status: "false_positive",
          fpProbability: 0.06,
          aiConfidence: 0.94,
          duplicateOfIndex: 8,
        },
        {
          assetIndex: 4,
          source: "demo",
          sourceId: "DEMO-FP-008",
          title: "SQL Injection in Static Stylesheet URL Parameter",
          description: "Scanner flagged potential SQLi on /assets/main.css?theme=' OR 1=1-- based on 404 text.",
          cwe: "CWE-89",
          cvss: 8.5,
          severity: "high",
          evidence: { url: "/assets/main.css", responseCode: 404, responseSnippet: "Cannot GET /assets/main.css" },
          status: "false_positive",
          fpProbability: 0.94,
          aiConfidence: 0.96,
        },
      ],
    },
  ];

  let totalAssets = 0;
  let totalFindings = 0;
  let totalPendingApprovals = 0;
  let totalRejectedApprovals = 0;

  const createdAssessments: Array<{ id: string; name: string; mode: string; status: string }> = [];
  const auditEventsToLog: Array<{
    action: string;
    entityType: string;
    entityId: string;
    actorType: "user" | "system" | "ai";
    actorId: string | null;
    details: Record<string, any>;
  }> = [
    {
      action: "USER_LOGIN_SUCCESS",
      entityType: "user",
      entityId: adminId,
      actorType: "user",
      actorId: adminId,
      details: { email: adminEmail, role: "ADMIN" },
    },
  ];

  for (const plan of assessmentsPlan) {
    const [ass] = await db
      .insert(schema.assessments)
      .values({
        name: plan.name,
        ownerId: plan.ownerId,
        status: plan.status,
        mode: plan.mode,
        rulesOfEngagement: plan.roe,
        authorizationConfirmed: true,
        authorizationNote: plan.authNote,
        startedAt: plan.startedAt,
        finishedAt: plan.finishedAt,
        createdAt: plan.createdAt,
      })
      .returning();

    createdAssessments.push({ id: ass.id, name: ass.name, mode: ass.mode, status: ass.status });

    for (const t of plan.targets) {
      await db.insert(schema.scopeTargets).values({
        assessmentId: ass.id,
        type: t.type,
        value: t.value,
        criticality: t.criticality,
        excluded: Boolean(t.excluded),
        verified: true,
      });
    }

    const insertedAssets: Array<{ id: string; criticality: number; exposure: string }> = [];
    for (const ast of plan.assets) {
      const [savedAst] = await db
        .insert(schema.assets)
        .values({
          assessmentId: ass.id,
          hostname: ast.hostname,
          ip: ast.ip,
          osGuess: ast.osGuess,
          criticality: ast.criticality,
          exposure: ast.exposure,
        })
        .returning();
      insertedAssets.push({ id: savedAst.id, criticality: ast.criticality, exposure: ast.exposure });
      totalAssets++;

      for (const svc of ast.services) {
        await db.insert(schema.services).values({
          assetId: savedAst.id,
          port: svc.port,
          protocol: svc.protocol,
          name: svc.name,
          product: svc.product,
          version: svc.version,
        });
      }
    }

    const insertedFindingIds: string[] = [];
    for (let fIdx = 0; fIdx < plan.findings.length; fIdx++) {
      const f = plan.findings[fIdx];
      const ast = insertedAssets[f.assetIndex] || insertedAssets[0];
      const dupTargetId =
        typeof f.duplicateOfIndex === "number" ? insertedFindingIds[f.duplicateOfIndex] || null : null;

      const [savedFinding] = await db
        .insert(schema.findings)
        .values({
          assessmentId: ass.id,
          assetId: ast.id,
          source: f.source,
          sourceId: f.sourceId,
          title: f.title,
          description: f.description,
          cwe: f.cwe || null,
          cve: f.cve || null,
          cvss: f.cvss,
          severity: f.severity,
          evidence: f.evidence,
          status: f.status,
          duplicateOf: dupTargetId,
          fpProbability: f.fpProbability,
          aiConfidence: f.aiConfidence,
        })
        .returning();

      insertedFindingIds.push(savedFinding.id);
      totalFindings++;

      if (f.status !== "false_positive") {
        const risk = computeRiskScore({
          cvss: f.cvss,
          severity: f.severity,
          exposure: ast.exposure,
          assetCriticality: ast.criticality,
        });

        await db.insert(schema.riskScores).values({
          findingId: savedFinding.id,
          score: risk.score,
          severityComponent: risk.severityComponent,
          exposureComponent: risk.exposureComponent,
          criticalityComponent: risk.criticalityComponent,
          rank: fIdx + 1,
          explanation: risk.explanation,
        });
      }

      if (f.remediation) {
        const [savedRem] = await db
          .insert(schema.remediations)
          .values({
            findingId: savedFinding.id,
            title: f.remediation.title,
            actionType: f.remediation.actionType,
            isSensitive: f.remediation.isSensitive,
            status: f.remediation.status,
            steps: f.remediation.steps,
          })
          .returning();

        if (f.remediation.isSensitive) {
          const decision = f.remediation.approvalDecision ?? null;
          await db.insert(schema.approvals).values({
            remediationId: savedRem.id,
            decidedBy: decision ? adminId : null,
            decision,
            reason: f.remediation.approvalReason || null,
            decidedAt: decision ? daysAgo(1) : null,
          });

          if (decision === null) totalPendingApprovals++;
          if (decision === "rejected") {
            totalRejectedApprovals++;
            auditEventsToLog.push({
              action: "REMEDIATION_REJECTED",
              entityType: "remediation",
              entityId: savedRem.id,
              actorType: "user",
              actorId: adminId,
              details: { decision: "rejected", reason: f.remediation.approvalReason, assessmentId: ass.id },
            });
          } else if (decision === "approved") {
            auditEventsToLog.push({
              action: "REMEDIATION_APPROVED",
              entityType: "remediation",
              entityId: savedRem.id,
              actorType: "user",
              actorId: adminId,
              details: { decision: "approved", reason: f.remediation.approvalReason, assessmentId: ass.id },
            });
          } else {
            auditEventsToLog.push({
              action: "APPROVAL_REQUESTED",
              entityType: "remediation",
              entityId: savedRem.id,
              actorType: "system",
              actorId: null,
              details: { title: savedRem.title, assessmentId: ass.id },
            });
          }
        }
      }
    }

    // Lifecycle audit events per assessment (6 events * 4 assessments = 24 + approvals + login = 30+!)
    auditEventsToLog.push(
      {
        action: "CREATE_ASSESSMENT",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "user",
        actorId: plan.ownerId,
        details: { name: ass.name, mode: ass.mode },
      },
      {
        action: "VALIDATE_SCOPE",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "system",
        actorId: null,
        details: { targetsCount: plan.targets.length, mode: ass.mode },
      },
      {
        action: "RECON_DISCOVERY",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "system",
        actorId: null,
        details: { discoveredAssetsCount: plan.assets.length },
      },
      {
        action: "VULNERABILITY_SCAN",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "system",
        actorId: null,
        details: { findingsCount: plan.findings.length },
      },
      {
        action: "AI_TRIAGE_AND_RISK_SCORING",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "ai",
        actorId: null,
        details: { assessmentId: ass.id, findingsAnalyzed: plan.findings.length },
      }
    );

    if (ass.status === "COMPLETED") {
      auditEventsToLog.push({
        action: "REASSESSMENT_VERIFY",
        entityType: "assessment",
        entityId: ass.id,
        actorType: "system",
        actorId: null,
        details: { assessmentId: ass.id, status: "COMPLETED" },
      });
    }
  }

  // Add a sample Scope Violation blocked event and final seed event
  auditEventsToLog.push(
    {
      action: "SCOPE_VIOLATION_BLOCKED",
      entityType: "assessment",
      entityId: "launch-rejected",
      actorType: "user",
      actorId: adminId,
      details: { mode: "passive", target: "169.254.169.254", code: "PROHIBITED_RESERVED_IP" },
    },
    {
      action: reset ? "DEMO_DATA_RESET" : "DEMO_DATA_LOADED",
      entityType: "system",
      entityId: "demo-dataset",
      actorType: "user",
      actorId: adminId,
      details: {
        assessmentsCount: createdAssessments.length,
        assetsCount: totalAssets,
        findingsCount: totalFindings,
        pendingApprovals: totalPendingApprovals,
        rejectedApprovals: totalRejectedApprovals,
      },
    }
  );

  // Write valid cryptographic SHA-256 hash chain with strictly increasing timestamps
  let lastHash = GENESIS_HASH;
  const baseTs = now - auditEventsToLog.length * 60 * 1000;

  for (let i = 0; i < auditEventsToLog.length; i++) {
    const evt = auditEventsToLog[i];
    const ts = new Date(baseTs + i * 60 * 1000);
    const hash = computeAuditHash(
      {
        ts,
        actorId: evt.actorId,
        actorType: evt.actorType,
        action: evt.action,
        entityType: evt.entityType,
        entityId: evt.entityId,
        details: evt.details,
        ip: "127.0.0.1",
      },
      lastHash
    );

    await db.insert(schema.auditLogs).values({
      ts,
      actorId: evt.actorId,
      actorType: evt.actorType,
      action: evt.action,
      entityType: evt.entityType,
      entityId: evt.entityId,
      details: evt.details,
      ip: "127.0.0.1",
      prevHash: lastHash,
      hash,
    });

    lastHash = hash;
  }

  return {
    seeded: true,
    counts: {
      assessments: createdAssessments.length,
      assets: totalAssets,
      findings: totalFindings,
      pendingApprovals: totalPendingApprovals,
      rejectedApprovals: totalRejectedApprovals,
      auditEntries: auditEventsToLog.length,
    },
  };
}

if (process.argv[1]?.includes("seed.ts")) {
  runSeed({ reset: process.argv.includes("--reset") })
    .then(async (res) => {
      console.log("Seed result:", JSON.stringify(res));
      await closeLocalDb();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error("Seed error:", err);
      await closeLocalDb();
      process.exit(1);
    });
}
