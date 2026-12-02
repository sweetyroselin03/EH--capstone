"use client";

import { useEffect, useState } from "react";
import { Settings, Sliders, Cpu, Save, ShieldCheck, RotateCcw, AlertTriangle, RefreshCw } from "lucide-react";

export default function SettingsPage() {
  const [sevWeight, setSevWeight] = useState<number>(50);
  const [expWeight, setExpWeight] = useState<number>(25);
  const [critWeight, setCritWeight] = useState<number>(25);
  const [aiStatus, setAiStatus] = useState<{
    provider: string;
    modelName: string;
    isAvailable: boolean;
  }>({
    provider: "none",
    modelName: "rule-based-deterministic-fallback",
    isAvailable: false,
  });
  const [userRole, setUserRole] = useState<string>("ANALYST");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);

  useEffect(() => {
    async function loadSettings() {
      try {
        const [setRes, profRes] = await Promise.all([
          fetch("/api/settings"),
          fetch("/api/user/profile"),
        ]);
        const setJson = await setRes.json();
        const profJson = await profRes.json();

        if (setJson.success && setJson.data) {
          if (setJson.data.ai) setAiStatus(setJson.data.ai);
          if (setJson.data.riskWeights) {
            setSevWeight(setJson.data.riskWeights.severityWeight ?? 50);
            setExpWeight(setJson.data.riskWeights.exposureWeight ?? 25);
            setCritWeight(setJson.data.riskWeights.criticalityWeight ?? 25);
          }
        }
        if (profJson.success && profJson.user) {
          setUserRole(profJson.user.role);
        }
      } catch (err) {
        console.warn("Could not load settings:", err);
      }
    }
    loadSettings();
  }, []);

  const totalWeight = sevWeight + expWeight + critWeight;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    if (totalWeight !== 100) {
      setError(`Weights currently sum to ${totalWeight}%. Total must equal 100%.`);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          severityWeight: sevWeight,
          exposureWeight: expWeight,
          criticalityWeight: critWeight,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to save settings");
      }
      setMessage("Algorithmic risk formula weights saved and audit-logged.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleResetDemoData = async () => {
    setResetting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/demo-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to reset demo data");
      }
      setMessage(
        `${json.message} (${json.counts?.assessments || 4} assessments, ${json.counts?.findings || 45} findings, ${json.counts?.auditEntries || 25} audit entries).`
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div className="border-b border-border pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground font-mono flex items-center gap-2">
            <Settings className="h-5 w-5 text-emerald-500" />
            <span>SYSTEM &amp; ALGORITHMIC CONFIGURATION</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Configure risk prioritization weight distributions, AI provider mode, and demo dataset controls
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono font-semibold ${
            aiStatus.isAvailable
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
          }`}
        >
          <Cpu className="h-3.5 w-3.5" />
          <span>
            {aiStatus.isAvailable
              ? `AI: ${aiStatus.provider} (${aiStatus.modelName})`
              : "AI: rule-based fallback"}
          </span>
        </span>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2 font-mono">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2 font-mono">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
          <span>{message}</span>
        </div>
      )}

      {/* 1. Risk Formula Weights */}
      <form onSubmit={handleSave} className="rounded-xl border border-border bg-card p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Sliders className="h-4 w-4 text-emerald-500" />
              <span>Risk Prioritization Formula Weighting</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Score (0–100) = (Severity × W_sev) + (Exposure × W_exp) + (Asset Criticality × W_crit). Total sum must equal 100%.
            </p>
          </div>
          <span
            className={`font-mono text-xs font-bold px-2 py-0.5 rounded border ${
              totalWeight === 100
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            }`}
          >
            Sum: {totalWeight}%
          </span>
        </div>

        <div className="space-y-4 font-mono text-xs">
          <div>
            <div className="flex justify-between text-foreground mb-1">
              <span>Severity Component Weight:</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">{sevWeight}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="80"
              value={sevWeight}
              onChange={(e) => setSevWeight(parseInt(e.target.value, 10))}
              className="w-full accent-emerald-500"
            />
          </div>

          <div>
            <div className="flex justify-between text-foreground mb-1">
              <span>Exposure Component Weight (Internet vs Internal):</span>
              <span className="text-cyan-600 dark:text-cyan-400 font-bold">{expWeight}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="60"
              value={expWeight}
              onChange={(e) => setExpWeight(parseInt(e.target.value, 10))}
              className="w-full accent-cyan-500"
            />
          </div>

          <div>
            <div className="flex justify-between text-foreground mb-1">
              <span>Asset Criticality Weight (Tier 1–5):</span>
              <span className="text-amber-600 dark:text-amber-400 font-bold">{critWeight}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="60"
              value={critWeight}
              onChange={(e) => setCritWeight(parseInt(e.target.value, 10))}
              className="w-full accent-amber-500"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-1.5 rounded bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save Formula Weights"}</span>
          </button>
        </div>
      </form>

      {/* 2. AI Engine & Provider Status */}
      <div className="rounded-xl border border-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Cpu className="h-4 w-4 text-emerald-500" />
              <span>AI Reasoning &amp; Classification Engine</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              LLM orchestration status and zero-dependency deterministic rule-based fallback
            </p>
          </div>
          <span className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-mono text-foreground">
            {aiStatus.isAvailable ? "LLM Active" : "AI: rule-based fallback"}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="rounded border border-border bg-muted/60 p-3">
            <div className="text-muted-foreground text-[10px]">Configured AI Provider:</div>
            <div className="text-foreground font-bold mt-0.5">
              {aiStatus.isAvailable ? `${aiStatus.provider.toUpperCase()} (${aiStatus.modelName})` : "No external API key configured"}
            </div>
            <div className="text-emerald-600 dark:text-emerald-400 text-[11px] mt-1">
              {aiStatus.isAvailable ? "● Live LLM Enabled" : "● Offline-Ready Mode"}
            </div>
          </div>

          <div className="rounded border border-border bg-muted/60 p-3">
            <div className="text-muted-foreground text-[10px]">Zero-Failure Fallback:</div>
            <div className="text-foreground font-bold mt-0.5">Deterministic Rule-Based Engine</div>
            <div className="text-cyan-600 dark:text-cyan-400 text-[11px] mt-1">
              ● {aiStatus.isAvailable ? "Standby Fallback" : "Active (No API Key Required)"}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Examiner Demo Dataset Reset (Admin Only) */}
      {userRole === "ADMIN" && (
        <div className="rounded-xl border border-amber-500/30 bg-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-amber-500" />
              <span>Demo Dataset Controls</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Reset and re-seed the 4 demo assessments, 20 assets, 45 findings, approvals, and verified SHA-256 audit chain cleanly.
            </p>
          </div>

          <button
            type="button"
            onClick={handleResetDemoData}
            disabled={resetting}
            className="inline-flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 disabled:opacity-50 shrink-0"
          >
            {resetting ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Resetting...</span>
              </>
            ) : (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset demo data</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
