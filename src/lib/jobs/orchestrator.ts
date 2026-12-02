import { db, schema } from "../db";
import { getMemoryStore } from "../db/memory-store";
import { eq, inArray } from "drizzle-orm";
import { assertInScope, ScopeViolationError } from "../scope/guard";
import { AssessmentMode } from "../scope/constants";
import { DemoScanner } from "../scanners/demo";
import { WebPassiveScanner } from "../scanners/passive";
import { WorkerScanner } from "../scanners/worker";
import { ScannerAdapter, NormalizedAsset } from "../scanners/types";
import { analyzeFinding, clusterDuplicates } from "../ai/analyzer";
import { computeRiskScore } from "../risk/scorer";
import { logAuditEvent } from "../audit/logger";

function getScannerForMode(mode: string): ScannerAdapter {
  switch (mode) {
    case "passive":
      return new WebPassiveScanner();
    case "worker":
      return new WorkerScanner();
    case "demo":
    default:
      return new DemoScanner();
  }
}

export interface JobExecutionResult {
  success: boolean;
  nextStep?: string;
  assessmentStatus: string;
  message: string;
  data?: any;
}

/**
 * Loads assessment and scope targets from Postgres or in-memory fallback store.
 */
async function loadAssessmentAndTargets(assessmentId: string) {
  if (process.env.DATABASE_URL) {
    const res = await db
      .select()
      .from(schema.assessments)
      .where(eq(schema.assessments.id, assessmentId));
    if (res.length === 0) return null;

    const targets = await db
      .select()
      .from(schema.scopeTargets)
      .where(eq(schema.scopeTargets.assessmentId, assessmentId));

    return { assessment: res[0], targets };
  }

  const store = getMemoryStore();
  const assessment = store.assessments.find((a) => a.id === assessmentId);
  if (!assessment) return null;
  const targets = store.scopeTargets.filter((t) => t.assessmentId === assessmentId);
  return { assessment, targets };
}

async function updateAssessmentStatus(
  assessmentId: string,
  status: string,
  extra: { startedAt?: Date; finishedAt?: Date } = {}
) {
  if (process.env.DATABASE_URL) {
    await db
      .update(schema.assessments)
      .set({ status, ...extra })
      .where(eq(schema.assessments.id, assessmentId));
    return;
  }

  const store = getMemoryStore();
  const assessment = store.assessments.find((a) => a.id === assessmentId);
  if (assessment) {
    assessment.status = status;
    if (extra.startedAt) assessment.startedAt = extra.startedAt;
    if (extra.finishedAt) assessment.finishedAt = extra.finishedAt;
  }
}

/**
 * Checks whether all sensitive approvals for an assessment have a decision.
 */
async function getAssessmentApprovalSummary(assessmentId: string) {
  if (process.env.DATABASE_URL) {
    const assessmentFindings = await db
      .select({ id: schema.findings.id })
      .from(schema.findings)
      .where(eq(schema.findings.assessmentId, assessmentId));

    const findingIds = assessmentFindings.map((f) => f.id);
    if (findingIds.length === 0) {
      return { totalSensitive: 0, pendingCount: 0 };
    }

    const assessmentRems = await db
      .select()
      .from(schema.remediations)
      .where(inArray(schema.remediations.findingId, findingIds));

    const sensitiveRemIds = assessmentRems.filter((r) => r.isSensitive).map((r) => r.id);
    if (sensitiveRemIds.length === 0) {
      return { totalSensitive: 0, pendingCount: 0 };
    }

    const approvalRows = await db
      .select()
      .from(schema.approvals)
      .where(inArray(schema.approvals.remediationId, sensitiveRemIds));

    const pendingCount = approvalRows.filter((a) => !a.decision).length;
    return { totalSensitive: sensitiveRemIds.length, pendingCount };
  }

  const store = getMemoryStore();
  const findingIds = new Set(
    store.findings.filter((f) => f.assessmentId === assessmentId).map((f) => f.id)
  );
  const sensitiveRemIds = store.remediations
    .filter((r) => findingIds.has(r.findingId) && r.isSensitive)
    .map((r) => r.id);
  const approvalRows = store.approvals.filter((a) => sensitiveRemIds.includes(a.remediationId));
  const pendingCount = approvalRows.filter((a) => !a.decision).length;
  return { totalSensitive: sensitiveRemIds.length, pendingCount };
}

/**
 * Runs reassessment verification for a given assessment:
 * - Findings with remediations marked "done" or "verified" become "resolved" (and remediation "verified")
 * - Findings with rejected or undone remediations (when previously remediating/resolved/rejected) become "reopened"
 */
export async function runReassessment(assessmentId: string): Promise<JobExecutionResult> {
  const loaded = await loadAssessmentAndTargets(assessmentId);
  if (!loaded) {
    return {
      success: false,
      assessmentStatus: "FAILED",
      message: `Assessment ${assessmentId} not found.`,
    };
  }

  await updateAssessmentStatus(assessmentId, "REASSESSING");

  let resolvedCount = 0;
  let reopenedCount = 0;

  if (process.env.DATABASE_URL) {
    const assessmentFindings = await db
      .select()
      .from(schema.findings)
      .where(eq(schema.findings.assessmentId, assessmentId));

    const findingIds = assessmentFindings.map((f) => f.id);
    if (findingIds.length > 0) {
      const assessmentRems = await db
        .select()
        .from(schema.remediations)
        .where(inArray(schema.remediations.findingId, findingIds));

      const remByFinding = new Map(assessmentRems.map((r) => [r.findingId, r]));

      for (const finding of assessmentFindings) {
        if (finding.status === "false_positive" || finding.status === "accepted") continue;
        const rem = remByFinding.get(finding.id);
        if (!rem) continue;

        if (rem.status === "done" || rem.status === "verified") {
          await db
            .update(schema.findings)
            .set({ status: "resolved" })
            .where(eq(schema.findings.id, finding.id));
          await db
            .update(schema.remediations)
            .set({ status: "verified" })
            .where(eq(schema.remediations.id, rem.id));
          resolvedCount++;
        } else if (
          rem.status === "rejected" ||
          finding.status === "resolved" ||
          finding.status === "remediating"
        ) {
          await db
            .update(schema.findings)
            .set({ status: "reopened" })
            .where(eq(schema.findings.id, finding.id));
          reopenedCount++;
        }
      }
    }
  } else {
    const store = getMemoryStore();
    const assessmentFindings = store.findings.filter((f) => f.assessmentId === assessmentId);

    for (const finding of assessmentFindings) {
      if (finding.status === "false_positive" || finding.status === "accepted") continue;
      const rem = store.remediations.find((r) => r.findingId === finding.id);
      if (!rem) continue;

      if (rem.status === "done" || rem.status === "verified") {
        finding.status = "resolved";
        rem.status = "verified";
        resolvedCount++;
      } else if (
        rem.status === "rejected" ||
        finding.status === "resolved" ||
        finding.status === "remediating"
      ) {
        finding.status = "reopened";
        reopenedCount++;
      }
    }
  }

  await logAuditEvent({
    actorType: "system",
    action: "REASSESSMENT_VERIFY",
    entityType: "assessment",
    entityId: assessmentId,
    details: {
      resolvedCount,
      reopenedCount,
      note: `Reassessment verified ${resolvedCount} resolved and ${reopenedCount} reopened finding(s).`,
    },
  });

  await updateAssessmentStatus(assessmentId, "COMPLETED", { finishedAt: new Date() });

  return {
    success: true,
    assessmentStatus: "COMPLETED",
    message: `Reassessment complete (${resolvedCount} resolved, ${reopenedCount} reopened). Executive report ready.`,
    data: { resolvedCount, reopenedCount },
  };
}

/**
 * Advances an assessment state machine by one step (<10 seconds execution).
 */
export async function advanceAssessmentJob(assessmentId: string): Promise<JobExecutionResult> {
  const loaded = await loadAssessmentAndTargets(assessmentId);

  if (!loaded) {
    return {
      success: false,
      assessmentStatus: "FAILED",
      message: `Assessment ${assessmentId} not found.`,
    };
  }

  const { assessment, targets } = loaded;
  const currentStatus = assessment.status;
  const mode = (assessment.mode || "demo") as AssessmentMode;
  const scanner = getScannerForMode(mode);

  try {
    // 1. DRAFT -> SCOPE_VALIDATED
    if (currentStatus === "DRAFT") {
      if (!assessment.authorizationConfirmed) {
        throw new Error("Authorization gate error: User must confirm authorization to test scope.");
      }

      if (targets.length === 0 || !targets.some((t) => !t.excluded)) {
        throw new ScopeViolationError(
          "No scope targets saved for this assessment",
          assessmentId,
          "NO_SCOPE_DEFINED"
        );
      }

      for (const t of targets) {
        if (!t.excluded) {
          await assertInScope(t.value, targets, mode);
        }
      }

      await updateAssessmentStatus(assessmentId, "SCOPE_VALIDATED", { startedAt: new Date() });
      await logAuditEvent({
        actorType: "system",
        action: "VALIDATE_SCOPE",
        entityType: "assessment",
        entityId: assessmentId,
        details: { targetsCount: targets.length, mode },
      });

      return {
        success: true,
        nextStep: "RECON",
        assessmentStatus: "SCOPE_VALIDATED",
        message: "Scope successfully validated against authorization rules.",
      };
    }

    // 2. SCOPE_VALIDATED -> RECON -> SCANNING
    if (currentStatus === "SCOPE_VALIDATED" || currentStatus === "RECON") {
      await updateAssessmentStatus(assessmentId, "RECON");
      const discoveredAssets = await scanner.discover(targets);

      if (process.env.DATABASE_URL) {
        for (const ast of discoveredAssets) {
          const [savedAsset] = await db
            .insert(schema.assets)
            .values({
              assessmentId,
              hostname: ast.hostname,
              ip: ast.ip,
              osGuess: ast.osGuess,
              criticality: ast.criticality,
              exposure: ast.exposure,
            })
            .returning();

          if (ast.services && ast.services.length > 0) {
            for (const s of ast.services) {
              await db.insert(schema.services).values({
                assetId: savedAsset.id,
                port: s.port,
                protocol: s.protocol,
                name: s.name,
                product: s.product,
                version: s.version,
              });
            }
          }
        }
      } else {
        const store = getMemoryStore();
        for (const ast of discoveredAssets) {
          const assetId = crypto.randomUUID();
          store.assets.push({
            id: assetId,
            assessmentId,
            hostname: ast.hostname || null,
            ip: ast.ip,
            osGuess: ast.osGuess || null,
            criticality: ast.criticality,
            exposure: ast.exposure,
          });
          if (ast.services && ast.services.length > 0) {
            for (const s of ast.services) {
              store.services.push({
                id: crypto.randomUUID(),
                assetId,
                port: s.port,
                protocol: s.protocol,
                name: s.name,
                product: s.product || null,
                version: s.version || null,
              });
            }
          }
        }
      }

      await logAuditEvent({
        actorType: "system",
        action: "RECON_DISCOVERY",
        entityType: "assessment",
        entityId: assessmentId,
        details: { discoveredAssetsCount: discoveredAssets.length },
      });

      await updateAssessmentStatus(assessmentId, "SCANNING");
      return {
        success: true,
        nextStep: "SCANNING",
        assessmentStatus: "SCANNING",
        message: `Asset discovery completed. Discovered ${discoveredAssets.length} assets and services.`,
      };
    }

    // 3. SCANNING -> ANALYZING
    if (currentStatus === "SCANNING") {
      let currentAssets: NormalizedAsset[] = [];

      if (process.env.DATABASE_URL) {
        const dbAssets = await db
          .select()
          .from(schema.assets)
          .where(eq(schema.assets.assessmentId, assessmentId));

        currentAssets = await Promise.all(
          dbAssets.map(async (a) => {
            const svcs = await db
              .select()
              .from(schema.services)
              .where(eq(schema.services.assetId, a.id));
            return {
              id: a.id,
              hostname: a.hostname || undefined,
              ip: a.ip,
              criticality: a.criticality,
              exposure: a.exposure as any,
              services: svcs.map((s) => ({
                id: s.id,
                port: s.port,
                protocol: s.protocol,
                name: s.name,
                product: s.product || undefined,
                version: s.version || undefined,
              })),
            };
          })
        );
      } else {
        const store = getMemoryStore();
        const memAssets = store.assets.filter((a) => a.assessmentId === assessmentId);
        currentAssets = memAssets.map((a) => ({
          id: a.id,
          hostname: a.hostname || undefined,
          ip: a.ip,
          criticality: a.criticality,
          exposure: a.exposure as any,
          services: store.services
            .filter((s) => s.assetId === a.id)
            .map((s) => ({
              id: s.id,
              port: s.port,
              protocol: s.protocol,
              name: s.name,
              product: s.product || undefined,
              version: s.version || undefined,
            })),
        }));
      }

      if (currentAssets.length === 0) {
        currentAssets = await scanner.discover(targets);
      }

      const scanFindings = await scanner.scan(currentAssets, targets);

      if (process.env.DATABASE_URL) {
        const dbAssets = await db
          .select()
          .from(schema.assets)
          .where(eq(schema.assets.assessmentId, assessmentId));
        const assetMap = new Map(dbAssets.map((a) => [a.ip, a.id]));

        for (const f of scanFindings) {
          const matchedAssetId = assetMap.get(f.assetIp) || dbAssets[0]?.id;
          if (matchedAssetId) {
            await db.insert(schema.findings).values({
              assessmentId,
              assetId: matchedAssetId,
              source: f.source,
              sourceId: f.sourceId,
              title: f.title,
              description: f.description,
              cwe: f.cwe,
              cve: f.cve,
              cvss: f.cvss,
              severity: f.severity,
              evidence: f.evidence,
              status: "open",
            });
          }
        }
      } else {
        const store = getMemoryStore();
        const memAssets = store.assets.filter((a) => a.assessmentId === assessmentId);
        const assetMap = new Map(memAssets.map((a) => [a.ip, a.id]));

        for (const f of scanFindings) {
          const matchedAssetId = assetMap.get(f.assetIp) || memAssets[0]?.id;
          if (matchedAssetId) {
            store.findings.push({
              id: crypto.randomUUID(),
              assessmentId,
              assetId: matchedAssetId,
              serviceId: null,
              source: f.source,
              sourceId: f.sourceId || null,
              title: f.title,
              description: f.description,
              cwe: f.cwe || null,
              cve: f.cve || null,
              cvss: f.cvss ?? 0,
              severity: f.severity,
              evidence: f.evidence || {},
              status: "open",
              duplicateOf: null,
              fpProbability: 0,
              aiConfidence: 0,
              createdAt: new Date(),
            });
          }
        }
      }

      await logAuditEvent({
        actorType: "system",
        action: "VULNERABILITY_SCAN",
        entityType: "assessment",
        entityId: assessmentId,
        details: { findingsCount: scanFindings.length },
      });

      await updateAssessmentStatus(assessmentId, "ANALYZING");
      return {
        success: true,
        nextStep: "ANALYZING",
        assessmentStatus: "ANALYZING",
        message: `Vulnerability scan identified ${scanFindings.length} raw findings. Proceeding to AI normalization.`,
      };
    }

    // 4. ANALYZING -> AWAITING_APPROVAL | REMEDIATING
    if (currentStatus === "ANALYZING") {
      const store = getMemoryStore();
      const rawFindings = process.env.DATABASE_URL
        ? await db.select().from(schema.findings).where(eq(schema.findings.assessmentId, assessmentId))
        : store.findings.filter((f) => f.assessmentId === assessmentId);

      const rawAssets = process.env.DATABASE_URL
        ? await db.select().from(schema.assets).where(eq(schema.assets.assessmentId, assessmentId))
        : store.assets.filter((a) => a.assessmentId === assessmentId);

      const assetMap = new Map(rawAssets.map((a) => [a.id, a]));

      const analysisInputs = rawFindings.map((f) => {
        const ast = assetMap.get(f.assetId);
        return {
          id: f.id,
          assetId: f.assetId,
          serviceId: f.serviceId,
          assetIp: ast?.ip || "unknown",
          servicePort: null,
          title: f.title,
          description: f.description,
          cwe: f.cwe,
          cve: f.cve,
          cvss: f.cvss,
          severity: f.severity,
          evidence: f.evidence,
        };
      });

      const duplicateClusters = clusterDuplicates(analysisInputs);
      const duplicateIds = new Set(duplicateClusters.flatMap((c) => c.duplicateFindingIds));

      let hasSensitiveRemediation = false;
      const computedScores: Array<{ findingId: string; score: number }> = [];

      const evalResults = await Promise.all(
        analysisInputs.map((finding) => analyzeFinding(finding))
      );

      for (let idx = 0; idx < analysisInputs.length; idx++) {
        const finding = analysisInputs[idx];
        const isDup = duplicateIds.has(finding.id);
        const evalResult = evalResults[idx];

        const ast = assetMap.get(finding.assetId);
        const assetCriticality = ast?.criticality || 3;
        const assetExposure = ast?.exposure || "internet";

        const riskResult = computeRiskScore({
          cvss: finding.cvss,
          severity: finding.severity,
          exposure: assetExposure,
          assetCriticality,
        });

        const status = isDup
          ? "false_positive"
          : evalResult.classification.isFalsePositive
          ? "false_positive"
          : "open";

        const dupPrimaryId = isDup
          ? duplicateClusters.find((c) => c.duplicateFindingIds.includes(finding.id))?.primaryFindingId || null
          : null;

        computedScores.push({ findingId: finding.id, score: riskResult.score });

        if (process.env.DATABASE_URL) {
          await db
            .update(schema.findings)
            .set({
              status,
              fpProbability: evalResult.classification.fpProbability,
              aiConfidence: evalResult.classification.confidence,
              duplicateOf: dupPrimaryId,
            })
            .where(eq(schema.findings.id, finding.id));

          await db
            .insert(schema.riskScores)
            .values({
              findingId: finding.id,
              score: riskResult.score,
              severityComponent: riskResult.severityComponent,
              exposureComponent: riskResult.exposureComponent,
              criticalityComponent: riskResult.criticalityComponent,
              rank: 1,
              explanation: riskResult.explanation,
            })
            .onConflictDoUpdate({
              target: schema.riskScores.findingId,
              set: {
                score: riskResult.score,
                severityComponent: riskResult.severityComponent,
                exposureComponent: riskResult.exposureComponent,
                criticalityComponent: riskResult.criticalityComponent,
                explanation: riskResult.explanation,
              },
            });

          if (!evalResult.classification.isFalsePositive && !isDup) {
            const [savedRemediation] = await db
              .insert(schema.remediations)
              .values({
                findingId: finding.id,
                title: evalResult.remediation.title,
                steps: evalResult.remediation.steps,
                actionType: evalResult.remediation.actionType,
                isSensitive: evalResult.remediation.isSensitive,
                status: evalResult.remediation.isSensitive ? "pending_approval" : "proposed",
              })
              .returning();

            if (evalResult.remediation.isSensitive) {
              hasSensitiveRemediation = true;
              await db.insert(schema.approvals).values({
                remediationId: savedRemediation.id,
              });
            }
          }
        } else {
          const memFinding = store.findings.find((f) => f.id === finding.id);
          if (memFinding) {
            memFinding.status = status;
            memFinding.fpProbability = evalResult.classification.fpProbability;
            memFinding.aiConfidence = evalResult.classification.confidence;
            memFinding.duplicateOf = dupPrimaryId;
          }

          const existingRisk = store.riskScores.find((r) => r.findingId === finding.id);
          if (existingRisk) {
            existingRisk.score = riskResult.score;
            existingRisk.severityComponent = riskResult.severityComponent;
            existingRisk.exposureComponent = riskResult.exposureComponent;
            existingRisk.criticalityComponent = riskResult.criticalityComponent;
            existingRisk.explanation = riskResult.explanation;
          } else {
            store.riskScores.push({
              id: crypto.randomUUID(),
              findingId: finding.id,
              score: riskResult.score,
              severityComponent: riskResult.severityComponent,
              exposureComponent: riskResult.exposureComponent,
              criticalityComponent: riskResult.criticalityComponent,
              rank: 1,
              explanation: riskResult.explanation,
            });
          }

          if (!evalResult.classification.isFalsePositive && !isDup) {
            const remId = crypto.randomUUID();
            store.remediations.push({
              id: remId,
              findingId: finding.id,
              title: evalResult.remediation.title,
              steps: evalResult.remediation.steps,
              actionType: evalResult.remediation.actionType,
              isSensitive: evalResult.remediation.isSensitive,
              status: evalResult.remediation.isSensitive ? "pending_approval" : "proposed",
              assignedTo: null,
            });

            if (evalResult.remediation.isSensitive) {
              hasSensitiveRemediation = true;
              store.approvals.push({
                id: crypto.randomUUID(),
                remediationId: remId,
                requestedAt: new Date(),
                decidedBy: null,
                decision: null,
                reason: null,
                decidedAt: null,
              });
            }
          }
        }
      }

      // Update numeric rank based on descending score
      computedScores.sort((a, b) => b.score - a.score);
      for (let i = 0; i < computedScores.length; i++) {
        const { findingId } = computedScores[i];
        if (process.env.DATABASE_URL) {
          await db
            .update(schema.riskScores)
            .set({ rank: i + 1 })
            .where(eq(schema.riskScores.findingId, findingId));
        } else {
          const r = store.riskScores.find((rs) => rs.findingId === findingId);
          if (r) r.rank = i + 1;
        }
      }

      await logAuditEvent({
        actorType: "ai",
        action: "AI_TRIAGE_AND_RISK_SCORING",
        entityType: "assessment",
        entityId: assessmentId,
        details: {
          duplicatesCount: duplicateIds.size,
          hasSensitiveRemediation,
        },
      });

      const nextState = hasSensitiveRemediation ? "AWAITING_APPROVAL" : "REMEDIATING";
      await updateAssessmentStatus(assessmentId, nextState);

      return {
        success: true,
        nextStep: nextState,
        assessmentStatus: nextState,
        message: hasSensitiveRemediation
          ? "AI triage identified sensitive remediation actions requiring human authorization."
          : "AI analysis and risk prioritization complete.",
      };
    }

    // 5. AWAITING_APPROVAL: Do NOT skip until all sensitive approvals are decided
    if (currentStatus === "AWAITING_APPROVAL") {
      const summary = await getAssessmentApprovalSummary(assessmentId);
      if (summary.pendingCount > 0) {
        return {
          success: true,
          assessmentStatus: "AWAITING_APPROVAL",
          message: `Awaiting human decision on ${summary.pendingCount} sensitive remediation action(s).`,
        };
      }

      await updateAssessmentStatus(assessmentId, "REMEDIATING");
      await logAuditEvent({
        actorType: "system",
        action: "APPROVAL_GATE_CLEARED",
        entityType: "assessment",
        entityId: assessmentId,
        details: { totalSensitive: summary.totalSensitive },
      });

      return {
        success: true,
        nextStep: "REMEDIATING",
        assessmentStatus: "REMEDIATING",
        message: "All sensitive remediation approvals resolved. Ready for remediation and reassessment.",
      };
    }

    // 6. REMEDIATING / REASSESSING -> COMPLETED
    if (currentStatus === "REMEDIATING" || currentStatus === "REASSESSING") {
      return await runReassessment(assessmentId);
    }

    return {
      success: true,
      assessmentStatus: currentStatus,
      message: `Assessment is currently in state ${currentStatus}.`,
    };
  } catch (err: any) {
    console.error(`Error advancing assessment ${assessmentId}:`, err);
    await updateAssessmentStatus(assessmentId, "FAILED");
    await logAuditEvent({
      actorType: "system",
      action: "JOB_FAILED",
      entityType: "assessment",
      entityId: assessmentId,
      details: { error: err.message },
    });

    return {
      success: false,
      assessmentStatus: "FAILED",
      message: err.message,
    };
  }
}
