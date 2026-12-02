"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Sparkles, RefreshCw } from "lucide-react";
import { formatSeverity, formatStatus } from "@/lib/utils";

export default function FindingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [finding, setFinding] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadFinding() {
      try {
        const res = await fetch(`/api/findings/${id}`);
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Finding not found");
        }
        setFinding(json.data);
      } catch (err: any) {
        setError(err.message || "Could not load finding details");
      } finally {
        setLoading(false);
      }
    }
    loadFinding();
  }, [id]);

  if (loading) {
    return (
      <div className="flex h-[50vh] items-center justify-center p-6 text-xs font-mono text-muted-foreground">
        <RefreshCw className="h-5 w-5 animate-spin mr-2 text-primary" />
        Loading finding details...
      </div>
    );
  }

  if (error || !finding) {
    return (
      <div className="p-6 max-w-4xl mx-auto space-y-4">
        <Link
          href="/assessments"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary font-mono"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Assessments</span>
        </Link>
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-6 text-xs text-destructive">
          {error || "Finding not found."}
        </div>
      </div>
    );
  }

  const sevFmt = formatSeverity(finding.severity);
  const statusFmt = formatStatus(finding.status || "open");

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <Link
        href={finding.assessmentId ? `/assessments/${finding.assessmentId}` : "/assessments"}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors font-mono"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Back to Assessment</span>
      </Link>

      <div className="rounded-xl border border-border bg-card p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${sevFmt.badgeClass}`}>
                {sevFmt.label}
              </span>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-mono font-bold ${statusFmt.class}`}>
                {statusFmt.label}
              </span>
              <span className="font-mono text-xs text-muted-foreground">CVSS: {finding.cvss ?? "N/A"}</span>
              {finding.cve && (
                <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400 font-bold">{finding.cve}</span>
              )}
            </div>
            <h1 className="text-lg font-bold text-foreground">{finding.title}</h1>
            {finding.asset && (
              <div className="text-xs font-mono text-muted-foreground mt-1">
                Asset: {finding.asset.hostname || finding.asset.ip} ({finding.asset.ip})
              </div>
            )}
          </div>

          <div className="text-right">
            <span className="text-xs font-mono text-muted-foreground">Priority Score:</span>
            <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
              {finding.riskScore?.score ?? "N/A"}/100
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-bold text-foreground uppercase font-mono">Vulnerability Description</h3>
          <p className="text-xs text-foreground/90 leading-relaxed font-sans">{finding.description}</p>
          {finding.cwe && <div className="text-[11px] font-mono text-muted-foreground">{finding.cwe}</div>}
        </div>

        {finding.riskScore?.explanation && (
          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-xs font-bold text-foreground uppercase font-mono flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-500" />
              <span>AI Risk Explanation &amp; Impact Rationale</span>
            </h3>
            <div className="rounded border border-border bg-muted/50 p-3 text-xs text-foreground">
              {finding.riskScore.explanation}
            </div>
          </div>
        )}

        <div className="space-y-2 border-t border-border pt-4">
          <h3 className="text-xs font-bold text-foreground uppercase font-mono">Sanitized Evidence Payload</h3>
          <pre className="rounded border border-border bg-muted/50 p-3 font-mono text-[11px] text-emerald-700 dark:text-emerald-300 overflow-x-auto">
            {JSON.stringify(finding.evidence || {}, null, 2)}
          </pre>
        </div>

        {finding.remediation && (
          <div className="space-y-2 border-t border-border pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-foreground uppercase font-mono">Actionable Remediation Plan</h3>
              {finding.remediation.isSensitive && (
                <span className="rounded bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 text-[10px] font-mono text-amber-600 dark:text-amber-400 font-bold">
                  HUMAN APPROVAL MANDATORY
                </span>
              )}
            </div>
            <div className="rounded border border-border bg-muted/50 p-4 space-y-2">
              <div className="text-xs font-bold text-foreground">{finding.remediation.title}</div>
              <ol className="list-decimal list-inside space-y-1 font-mono text-[11px] text-muted-foreground">
                {(Array.isArray(finding.remediation.steps) ? finding.remediation.steps : []).map((st: string, i: number) => (
                  <li key={i}>{st}</li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
