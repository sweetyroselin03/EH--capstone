"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  ArrowRight,
  ShieldAlert,
  Play,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import { formatDate } from "@/lib/utils";

interface ScopeProbeResult {
  target: string;
  label: string;
  status: number;
  rejected: boolean;
  code?: string;
  error: string;
}

export default function DemoGuidePage() {
  const [assessments, setAssessments] = useState<any[]>([]);
  const [runningScopeDemo, setRunningScopeDemo] = useState(false);
  const [scopeResults, setScopeResults] = useState<ScopeProbeResult[]>([]);
  const [recentAuditEntries, setRecentAuditEntries] = useState<any[]>([]);

  useEffect(() => {
    fetch("/api/assessments")
      .then((r) => r.json())
      .then((json) => {
        if (json.success && Array.isArray(json.data)) {
          setAssessments(json.data);
        }
      })
      .catch(() => {});
  }, []);

  const awaitingApprovalAssessment = assessments.find((a) => a.status === "AWAITING_APPROVAL") || assessments[0];
  const completedAssessment = assessments.find((a) => a.status === "COMPLETED") || assessments[0];

  const demoSteps = [
    {
      num: 1,
      title: "Security Operations Dashboard",
      desc: "Inspect live KPI cards, severity distribution donut, top prioritized vulnerabilities, trend chart, and assessment inventory.",
      href: "/",
      cta: "Open Dashboard",
    },
    {
      num: 2,
      title: "Launch New Assessment Wizard",
      desc: "Review pre-filled targets (demo.authorized-lab.local and 10.0.4.0/24), Rules of Engagement, tick Authorization Gate, and launch Safe Demo Mode.",
      href: "/assessments/new",
      cta: "Open Wizard",
    },
    {
      num: 3,
      title: "Live Autonomous Workflow Timeline",
      desc: "Watch the state machine self-drive through Scope Validation, Recon, Scanning, AI Analysis, and pause at Awaiting Approval.",
      href: awaitingApprovalAssessment ? `/assessments/${awaitingApprovalAssessment.id}` : "/assessments",
      cta: "View Live Timeline",
    },
    {
      num: 4,
      title: "AI Triage, Duplicates & Risk Scoring",
      desc: "Inspect Log4Shell, Spring4Shell, SMBv1, Telnet, duplicate clustering, false positives, and weighted multi-factor risk rankings.",
      href: awaitingApprovalAssessment ? `/assessments/${awaitingApprovalAssessment.id}` : "/assessments",
      cta: "Inspect Findings & Risk",
    },
    {
      num: 5,
      title: "Human-in-the-Loop Approvals Inbox",
      desc: "Approve or reject sensitive remediations (e.g. Log4j2 upgrade, SMBv1 disable) with mandatory audit-logged justification.",
      href: "/approvals",
      cta: "Open Approvals",
    },
    {
      num: 6,
      title: "Remediation & Reassessment Verification",
      desc: "Mark a remediation done in Remediation Tracker and run Reassessment to verify findings flip to resolved or reopened.",
      href: awaitingApprovalAssessment ? `/assessments/${awaitingApprovalAssessment.id}` : "/assessments",
      cta: "Open Remediation Console",
    },
    {
      num: 7,
      title: "Executive Reports Export (PDF, CSV, JSON)",
      desc: "Download board-ready PDF, spreadsheet CSV, and structured JSON telemetry reports for any assessment.",
      href: completedAssessment ? "/reports" : "/reports",
      cta: "Open Reports",
    },
    {
      num: 8,
      title: "Cryptographic Audit Chain Verification",
      desc: "Verify the SHA-256 hash chain integrity across all authentication, scan, scope violation, and approval events.",
      href: "/audit",
      cta: "Verify Audit Chain",
    },
  ];

  const handleRunScopeGuardDemo = async () => {
    setRunningScopeDemo(true);
    setScopeResults([]);
    setRecentAuditEntries([]);

    const probes = [
      {
        label: "Cloud Metadata SSRF Target (169.254.169.254)",
        type: "ip",
        target: "169.254.169.254",
      },
      {
        label: "Internal RFC1918 Private IP (10.0.4.15)",
        type: "ip",
        target: "10.0.4.15",
      },
    ];

    const results: ScopeProbeResult[] = [];
    for (const p of probes) {
      try {
        const res = await fetch("/api/assessments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: `Scope Guard Demo (${p.target})`,
            mode: "passive",
            rulesOfEngagement: "Passive scope guard demonstration test.",
            authorizationConfirmed: true,
            authorizationNote: "Examiner Scope Guard Demo",
            targets: [{ type: p.type, value: p.target, criticality: 4, excluded: false }],
          }),
        });
        const json = await res.json();
        results.push({
          target: p.target,
          label: p.label,
          status: res.status,
          rejected: !res.ok || !json.success,
          code: json.code,
          error: json.error || "Unexpectedly allowed",
        });
      } catch (err: any) {
        results.push({
          target: p.target,
          label: p.label,
          status: 500,
          rejected: true,
          error: err.message,
        });
      }
    }

    setScopeResults(results);

    try {
      const auditRes = await fetch("/api/audit");
      const auditJson = await auditRes.json();
      if (auditJson.success && Array.isArray(auditJson.data)) {
        const blocked = auditJson.data
          .filter((l: any) => l.action === "SCOPE_VIOLATION_BLOCKED")
          .slice(-4)
          .reverse();
        setRecentAuditEntries(blocked);
      }
    } catch {
      // ignore
    } finally {
      setRunningScopeDemo(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="border-b border-border pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground font-mono flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-primary" />
            <span>EXAMINER DEMO GUIDE &amp; WALKTHROUGH</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            8-step guided demonstration of autonomous penetration testing, AI triage, human approval gates, and scope enforcement
          </p>
        </div>

        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          <span>Settings &amp; Demo Reset</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* 8 Demo Steps Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {demoSteps.map((step) => (
          <div
            key={step.num}
            className="rounded-xl border border-border bg-card p-5 shadow-xs flex flex-col justify-between gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 border border-primary/40 text-primary text-xs font-bold font-mono">
                  {step.num}
                </span>
                <h2 className="text-sm font-bold text-foreground">{step.title}</h2>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
            </div>

            <div className="flex justify-end">
              <Link
                href={step.href}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 transition-opacity"
              >
                <span>{step.cta}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Scope Guard Demo */}
      <div className="rounded-xl border border-amber-500/40 bg-card p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <h2 className="text-sm font-bold text-foreground font-mono flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              <span>INTERACTIVE SCOPE GUARD DEMO (PASSIVE MODE)</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Attempts to launch Web Passive Scanner against cloud metadata (<code>169.254.169.254</code>) and private IP (<code>10.0.4.15</code>), demonstrating automatic rejection and cryptographic audit logging.
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunScopeGuardDemo}
            disabled={runningScopeDemo}
            className="inline-flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50 shrink-0"
          >
            {runningScopeDemo ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Testing Scope Guard...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Scope guard demo</span>
              </>
            )}
          </button>
        </div>

        {scopeResults.length > 0 && (
          <div className="space-y-3">
            <div className="text-xs font-mono uppercase text-muted-foreground">Live Rejection Results:</div>
            {scopeResults.map((r) => (
              <div
                key={r.target}
                className={`rounded-lg border p-3 text-xs space-y-1 ${
                  r.rejected
                    ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }`}
              >
                <div className="flex items-center justify-between font-mono font-bold">
                  <span className="flex items-center gap-1.5">
                    {r.rejected ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <XCircle className="h-4 w-4 text-destructive" />
                    )}
                    <span>{r.label}</span>
                  </span>
                  <span>HTTP {r.status} ({r.code || "BLOCKED"})</span>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">{r.error}</div>
              </div>
            ))}
          </div>
        )}

        {recentAuditEntries.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase text-muted-foreground">
                Recorded Audit Chain Entries (SCOPE_VIOLATION_BLOCKED):
              </span>
              <Link href="/audit" className="text-xs text-primary hover:underline font-mono">
                Open Full Audit Ledger →
              </Link>
            </div>
            <div className="space-y-1.5">
              {recentAuditEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded border border-border bg-muted/40 p-2.5 text-[11px] font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-bold text-amber-600 dark:text-amber-400">{entry.action}</span>
                    <span className="text-muted-foreground ml-2">
                      target={entry.details?.target} mode={entry.details?.mode}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    <span>{formatDate(entry.ts)}</span>
                    <span className="ml-2 text-primary font-bold">
                      {entry.hash ? `${String(entry.hash).slice(0, 14)}...` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
