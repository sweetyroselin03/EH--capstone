import React from "react";
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import type { ReportData } from "./generator";

const styles = StyleSheet.create({
  page: { padding: 36, fontSize: 10, fontFamily: "Helvetica", color: "#0f172a" },
  title: { fontSize: 18, fontWeight: "bold", marginBottom: 4, color: "#065f46" },
  subtitle: { fontSize: 11, color: "#475569", marginBottom: 14 },
  metaBox: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 4,
    padding: 10,
    marginBottom: 14,
    backgroundColor: "#f8fafc",
  },
  metaLine: { marginBottom: 3, fontSize: 9 },
  kpiRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  kpiCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 4,
    padding: 8,
    backgroundColor: "#f8fafc",
  },
  kpiLabel: { fontSize: 8, color: "#64748b", marginBottom: 2 },
  kpiValue: { fontSize: 14, fontWeight: "bold", color: "#0f172a" },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "bold",
    marginTop: 12,
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    paddingBottom: 3,
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    paddingVertical: 5,
    gap: 6,
  },
  headerRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#94a3b8",
    backgroundColor: "#f1f5f9",
    paddingVertical: 5,
    paddingHorizontal: 2,
    gap: 6,
    fontWeight: "bold",
  },
  colSm: { width: "14%", fontSize: 8 },
  colMd: { width: "22%", fontSize: 8 },
  colLg: { width: "36%", fontSize: 8 },
  footer: {
    marginTop: 18,
    fontSize: 8,
    color: "#64748b",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 6,
  },
});

export async function generateReportPDFBuffer(data: ReportData): Promise<Buffer> {
  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>Autonomous Ethical Hacking Assistant (AEHA)</Text>
        <Text style={styles.subtitle}>Executive Penetration Testing & Vulnerability Assessment Report</Text>

        <View style={styles.metaBox}>
          <Text style={styles.metaLine}>
            Assessment: {data.assessment.name} ({data.assessment.id})
          </Text>
          <Text style={styles.metaLine}>
            Mode: {data.assessment.mode.toUpperCase()} | Status: {data.assessment.status}
          </Text>
          <Text style={styles.metaLine}>
            Authorization Note: {data.assessment.authorizationNote || "Authorized testing"}
          </Text>
          <Text style={styles.metaLine}>
            Rules of Engagement: {data.assessment.rulesOfEngagement}
          </Text>
        </View>

        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Overall Risk Score</Text>
            <Text style={styles.kpiValue}>{data.summary.overallRiskScore}/100</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Total Findings</Text>
            <Text style={styles.kpiValue}>{data.summary.totalFindings}</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Critical / High</Text>
            <Text style={styles.kpiValue}>{data.summary.critical + data.summary.high}</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Resolved</Text>
            <Text style={styles.kpiValue}>{data.summary.resolved}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>1. Scope & Discovered Assets ({data.assets.length})</Text>
        <View style={styles.headerRow}>
          <Text style={styles.colMd}>IP Address</Text>
          <Text style={styles.colLg}>Hostname</Text>
          <Text style={styles.colMd}>Exposure</Text>
          <Text style={styles.colSm}>Criticality</Text>
          <Text style={styles.colSm}>Services</Text>
        </View>
        {data.assets.map((a, idx) => (
          <View key={idx} style={styles.row}>
            <Text style={styles.colMd}>{a.ip}</Text>
            <Text style={styles.colLg}>{a.hostname || "N/A"}</Text>
            <Text style={styles.colMd}>{a.exposure}</Text>
            <Text style={styles.colSm}>{a.criticality}/5</Text>
            <Text style={styles.colSm}>{a.servicesCount}</Text>
          </View>
        ))}

        <Text style={styles.sectionTitle}>2. Vulnerability Findings ({data.findings.length})</Text>
        <View style={styles.headerRow}>
          <Text style={styles.colSm}>Severity</Text>
          <Text style={styles.colLg}>Finding Title</Text>
          <Text style={styles.colSm}>CVSS</Text>
          <Text style={styles.colSm}>Risk</Text>
          <Text style={styles.colMd}>Status</Text>
        </View>
        {data.findings.map((f, idx) => (
          <View key={idx} style={styles.row}>
            <Text style={styles.colSm}>{f.severity.toUpperCase()}</Text>
            <Text style={styles.colLg}>{f.title}</Text>
            <Text style={styles.colSm}>{f.cvss ?? "N/A"}</Text>
            <Text style={styles.colSm}>{f.riskScore ?? "N/A"}</Text>
            <Text style={styles.colMd}>{f.status}</Text>
          </View>
        ))}

        <Text style={styles.footer}>
          Generated by AEHA (ITA1405 Autonomous Ethical Hacking Assistant). All assessment actions recorded in SHA-256 audit chain.
        </Text>
      </Page>
    </Document>
  );

  return await renderToBuffer(doc);
}
