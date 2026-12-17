/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Enterprise SIEM Audit Log Exporter (Common Event Format [CEF], Syslog RFC 5424, and NDJSON)
 * Formats and streams Tattva AI security events directly to enterprise SIEMs (Splunk, Datadog, QRadar, Sentinel).
 */

import { enterpriseSecurityGateway, type EnterpriseAuditEntry } from './enterpriseSecurityGateway.ts';

export interface SiemExportFilter {
  minRiskScore?: number;
  category?: string;
  action?: string;
  since?: string;
  limit?: number;
}

export class SiemAuditExporter {
  private static instance: SiemAuditExporter;

  public static getInstance(): SiemAuditExporter {
    if (!SiemAuditExporter.instance) {
      SiemAuditExporter.instance = new SiemAuditExporter();
    }
    return SiemAuditExporter.instance;
  }

  /**
   * Filters raw audit ledger entries by criteria
   */
  public getFilteredEntries(filter: SiemExportFilter = {}): EnterpriseAuditEntry[] {
    const summary = enterpriseSecurityGateway.getAuditSummary();
    let entries = summary.recentAudits;

    if (typeof filter.minRiskScore === 'number') {
      entries = entries.filter((e) => e.riskScore >= filter.minRiskScore!);
    }

    if (filter.action) {
      entries = entries.filter((e) => e.action.toUpperCase() === filter.action!.toUpperCase());
    }

    if (filter.since) {
      const sinceTime = new Date(filter.since).getTime();
      if (!isNaN(sinceTime)) {
        entries = entries.filter((e) => new Date(e.timestamp).getTime() >= sinceTime);
      }
    }

    if (typeof filter.limit === 'number' && filter.limit > 0) {
      entries = entries.slice(0, filter.limit);
    }

    return entries;
  }

  /**
   * Formats audit entries into Common Event Format (CEF) standard (ArcSight, Splunk, Sentinel)
   * Format: CEF:Version|Device Vendor|Device Product|Device Version|Device Event Class ID|Name|Severity|Extension
   */
  public exportCef(filter: SiemExportFilter = {}): string {
    const entries = this.getFilteredEntries(filter);
    const lines: string[] = [];

    for (const entry of entries) {
      const severity = Math.min(10, Math.max(1, Math.round(entry.riskScore * 10)));
      const eventClassId = `AI_THREAT_${entry.action}`;
      const name = `AI Prompt Threat Inspection - ${entry.action}`;

      // CEF Extensions: act=action, cs1=promptHash, rt=timestamp, externalId=auditId
      const ext = [
        `act=${this.escapeCef(entry.action)}`,
        `cs1=${this.escapeCef(entry.promptHash)}`,
        `cs1Label=PromptHash`,
        `rt=${new Date(entry.timestamp).getTime()}`,
        `externalId=${this.escapeCef(entry.auditId)}`,
      ].join(' ');

      lines.push(`CEF:0|TattvaAI|OmniAgent|14.0|${eventClassId}|${name}|${severity}|${ext}`);
    }

    return lines.join('\n');
  }

  /**
   * Formats audit entries into Syslog RFC 5424 standard
   */
  public exportSyslog(filter: SiemExportFilter = {}): string {
    const entries = this.getFilteredEntries(filter);
    const lines: string[] = [];

    for (const entry of entries) {
      const pri = entry.riskScore >= 0.8 ? 131 : 134; // Notice or Alert
      const time = entry.timestamp;
      const hostname = 'tattva-ai.gateway';
      const appName = 'OmniAgent-WAF';
      const msgId = entry.auditId;
      const msg = JSON.stringify({
        promptHash: entry.promptHash,
        riskScore: entry.riskScore,
        action: entry.action,
      });

      lines.push(`<${pri}>1 ${time} ${hostname} ${appName} - ${msgId} [threatAudit@544ae598 risk="${entry.riskScore}"] ${msg}`);
    }

    return lines.join('\n');
  }

  /**
   * Formats audit entries as Newline-Delimited JSON (NDJSON)
   */
  public exportNdjson(filter: SiemExportFilter = {}): string {
    const entries = this.getFilteredEntries(filter);
    return entries.map((e) => JSON.stringify(e)).join('\n');
  }

  private escapeCef(val: string): string {
    return String(val).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/=/g, '\\=');
  }
}

export const siemAuditExporter = SiemAuditExporter.getInstance();
