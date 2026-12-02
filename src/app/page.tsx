"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ShieldAlert,
  CheckCircle,
  Clock,
  Server,
  ArrowRight,
  TrendingUp,
  Activity,
  Layers,
  Database,
  RefreshCw,
} from "lucide-react";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
} from "recharts";
import { formatStatus } from "@/lib/utils";

interface DashboardKPIs {
  criticalHighCount: number;
  totalFindings: number;
  totalActionable: number;
  discoveredAssets: number;
  inScopePercent: number;
  assessmentsCount: number;
  completedCount: number;
  resolvedCount: number;
  resolutionRate: number;
  mttrHours: number | null;
}

export default function DashboardPage() {
  const [assessments, setAssessments] = useState<any[]>([]);
  const [userRole, setUserRole] = useState<string>("VIEWER");
  const [kpis, setKpis] = useState<DashboardKPIs>({
    criticalHighCount: 0,
    totalFindings: 0,
    totalActionable: 0,
    discoveredAssets: 0,
    inScopePercent: 0,
    assessmentsCount: 0,
    completedCount: 0,
    resolvedCount: 0,
    resolutionRate: 0,
    mttrHours: null,
  });
  const [severityData, setSeverityData] = useState<Array<{ name: string; value: number; color: string }>>([]);
  const [riskRankingData, setRiskRankingData] = useState<Array<{ name: string; score: number; asset: string }>>([]);
  const [trendData, setTrendData] = useState<Array<{ day: string; findings: number; resolved: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [res, profRes] = await Promise.all([
        fetch("/api/dashboard"),
        fetch("/api/user/profile"),
      ]);
      const json = await res.json();
      const profJson = await profRes.json();

      if (json.success && json.data) {
        setAssessments(json.data.assessments || []);
        if (json.data.kpis) setKpis(json.data.kpis);
        setSeverityData(json.data.severityData || []);
        setRiskRankingData(json.data.riskRankingData || []);
        setTrendData(json.data.trendData || []);
      }
      if (profJson.success && profJson.user) {
        setUserRole(profJson.user.role);
      }
    } catch (err) {
      console.warn("Could not load dashboard metrics:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleLoadDemoData = async () => {
    setSeedingDemo(true);
    setDemoNotice(null);
    try {
      const res = await fetch("/api/admin/demo-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "load" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setDemoNotice(json.error || "Failed to load demo data.");
      } else {
        setDemoNotice(json.message || "Demo data loaded.");
        await loadData();
      }
    } catch (err: any) {
      setDemoNotice(err.message || "Failed to load demo data.");
    } finally {
      setSeedingDemo(false);
    }
  };

  const totalSeverityCount = severityData.reduce((sum, s) => sum + (s.value || 0), 0);
  const nonZeroSeverityData = severityData.filter((s) => s.value > 0);
  const mttrDisplay =
    kpis.mttrHours === null || Number.isNaN(kpis.mttrHours)
      ? "—"
      : kpis.mttrHours < 0.1
      ? `${Math.max(1, Math.round(kpis.mttrHours * 60))}m`
      : `${kpis.mttrHours}h`;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* 1. Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground font-mono flex items-center gap-2.5">
            <Activity className="h-6 w-6 text-primary" />
            <span>OPERATIONAL SECURITY CONSOLE</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Autonomous Vulnerability Assessment, Threat Correlation &amp; Remediation Tracking
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/demo-guide"
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
          >
            Demo Guide
          </Link>
          <Link
            href="/audit"
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
          >
            Verify Audit Chain
          </Link>
          {userRole !== "VIEWER" && (
            <Link
              href="/assessments/new"
              className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 shadow-xs transition-opacity flex items-center gap-1.5"
            >
              <span>+ Launch Assessment</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      {demoNotice && (
        <div className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs font-mono text-primary">
          {demoNotice}
        </div>
      )}

      {/* Empty Dashboard Demo Loader (Admin Only) */}
      {!loading && assessments.length === 0 && userRole === "ADMIN" && (
        <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-foreground font-mono">Dashboard is Empty</div>
            <p className="text-xs text-muted-foreground mt-1">
              Populate 4 realistic assessments, 20 assets, ~45 findings (Log4Shell, Spring4Shell, SMBv1, Telnet, weak TLS), approvals, and SHA-256 audit logs for examiner demo.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLoadDemoData}
            disabled={seedingDemo}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 shrink-0"
          >
            {seedingDemo ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Loading Demo Data...</span>
              </>
            ) : (
              <>
                <Database className="h-3.5 w-3.5" />
                <span>Load demo data</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* 2. Key Performance Indicators (KPI Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Critical &amp; High Threats</span>
            <ShieldAlert className="h-4 w-4 text-red-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-red-600 dark:text-red-400 font-mono">
              {loading ? "—" : kpis.criticalHighCount}
            </span>
            <span className="text-xs text-muted-foreground">
              of {kpis.totalActionable} actionable
            </span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            {kpis.totalFindings} total raw findings (incl. triaged FPs)
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Discovered Assets</span>
            <Server className="h-4 w-4 text-cyan-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-cyan-600 dark:text-cyan-400 font-mono">
              {loading ? "—" : kpis.discoveredAssets}
            </span>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              {kpis.inScopePercent}% in scope
            </span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            Across {kpis.assessmentsCount} configured assessment(s)
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Resolution Rate</span>
            <CheckCircle className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 font-mono">
              {loading ? "—" : `${kpis.resolutionRate.toFixed(1)}%`}
            </span>
            <span className="text-xs text-muted-foreground font-medium">
              {kpis.resolvedCount} resolved
            </span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            Verified via reassessment workflow
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Mean Time to Complete</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-amber-600 dark:text-amber-400 font-mono">
              {loading ? "—" : mttrDisplay}
            </span>
            <span className="text-xs text-muted-foreground">
              {kpis.completedCount} completed
            </span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            From scope validation to verified completion
          </div>
        </div>
      </div>

      {/* 3. Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Severity Donut */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <span>Finding Severity Distribution</span>
          </h2>
          <p className="text-xs text-muted-foreground mb-4">Normalized vulnerabilities by CVSS severity tier</p>
          <div className="h-52 w-full flex items-center justify-center">
            {totalSeverityCount > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={nonZeroSeverityData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={80}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {nonZeroSeverityData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "hsl(var(--foreground))",
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-xs text-muted-foreground font-mono">
                {loading ? "Loading chart..." : "No findings recorded yet."}
              </div>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-3 mt-2 text-xs">
            {severityData.map((s) => (
              <span key={s.name} className="flex items-center gap-1.5 text-foreground">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                <span>{s.name} ({s.value})</span>
              </span>
            ))}
          </div>
        </div>

        {/* Risk Prioritization Bar Chart */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-cyan-500" />
            <span>Top Prioritized Vulnerabilities</span>
          </h2>
          <p className="text-xs text-muted-foreground mb-4">Risk score = f(severity, exposure, asset criticality)</p>
          <div className="h-52 w-full flex items-center justify-center">
            {riskRankingData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={riskRankingData} layout="vertical" margin={{ top: 5, right: 10, left: 20, bottom: 5 }}>
                  <XAxis type="number" domain={[0, 100]} stroke="currentColor" className="text-muted-foreground" fontSize={10} />
                  <YAxis dataKey="name" type="category" stroke="currentColor" className="text-foreground" fontSize={10} width={100} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "hsl(var(--foreground))",
                    }}
                  />
                  <Bar dataKey="score" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-xs text-muted-foreground font-mono">
                {loading ? "Loading chart..." : "No risk-scored vulnerabilities yet."}
              </div>
            )}
          </div>
        </div>

        {/* Trend Over Assessments */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            <span>Findings vs. Remediations Trend</span>
          </h2>
          <p className="text-xs text-muted-foreground mb-4">Actionable findings vs. resolved across assessments</p>
          <div className="h-52 w-full flex items-center justify-center">
            {trendData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trendData} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
                  <XAxis dataKey="day" stroke="currentColor" className="text-muted-foreground" fontSize={10} />
                  <YAxis stroke="currentColor" className="text-muted-foreground" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "hsl(var(--foreground))",
                    }}
                  />
                  <Line type="monotone" dataKey="findings" stroke="#ef4444" strokeWidth={2} name="Actionable Findings" />
                  <Line type="monotone" dataKey="resolved" stroke="#10b981" strokeWidth={2} name="Resolved" />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-xs text-muted-foreground font-mono">
                {loading ? "Loading chart..." : "Launch an assessment or load demo data."}
              </div>
            )}
          </div>
          <div className="flex justify-center gap-6 mt-2 text-xs">
            <span className="flex items-center gap-1.5 text-foreground">
              <span className="h-2 w-2 rounded-full bg-red-500" />
              <span>Total Actionable</span>
            </span>
            <span className="flex items-center gap-1.5 text-foreground">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>Verified Resolved</span>
            </span>
          </div>
        </div>
      </div>

      {/* 4. Active Assessments & Workflows */}
      <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              <span>Security Assessments &amp; Workflow State</span>
            </h2>
            <p className="text-xs text-muted-foreground">Current assessments with live state machine progress</p>
          </div>
          <Link
            href="/assessments"
            className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
          >
            <span>View All ({assessments.length})</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase font-mono">
              <tr>
                <th className="py-2.5 px-3">Assessment Name</th>
                <th className="py-2.5 px-3">Mode</th>
                <th className="py-2.5 px-3">Workflow State</th>
                <th className="py-2.5 px-3">Authorization Note</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-sans">
              {assessments.map((a) => {
                const statusFmt = formatStatus(a.status);
                return (
                  <tr key={a.id} className="hover:bg-muted/50 transition-colors">
                    <td className="py-3 px-3">
                      <Link href={`/assessments/${a.id}`} className="font-semibold text-foreground hover:text-primary">
                        {a.name}
                      </Link>
                      <div className="text-[11px] text-muted-foreground font-mono mt-0.5">ID: {String(a.id).slice(0, 18)}...</div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-mono text-[11px] uppercase rounded border border-border bg-muted px-1.5 py-0.5 text-foreground">
                        {a.mode}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-mono font-bold ${statusFmt.class}`}>
                        {statusFmt.label}
                      </span>
                    </td>
                    <td className="py-3 px-3 max-w-xs truncate text-muted-foreground text-[11px]">
                      {a.authorizationNote || "Authorized pentest"}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Link
                        href={`/assessments/${a.id}`}
                        className="inline-flex items-center gap-1 rounded border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-muted transition-colors"
                      >
                        <span>Open Console</span>
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {!loading && assessments.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                    No assessments created yet. Launch an assessment or click Load demo data above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
