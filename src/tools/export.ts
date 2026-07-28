import fs from "node:fs/promises";
import path from "node:path";

import type { OpportunityReport } from "../domain/opportunity.js";
import { RadarError } from "../shared/errors.js";

function csvCell(value: string | number): string {
  const raw = String(value);
  const text = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(reports: OpportunityReport[]): string {
  const headers = [
    "opportunity_id",
    "candidate",
    "website",
    "audited_at",
    "overall",
    "need",
    "agency_fit",
    "doability",
    "likely_impact",
    "confidence",
    "signal_count",
    "top_signals",
    "limitations",
  ];
  const rows = reports.map((report) => [
    report.id,
    report.candidate.name,
    report.candidate.canonicalUrl,
    report.auditedAt,
    report.score.overall,
    report.score.need,
    report.score.agencyFit,
    report.score.doability,
    report.score.likelyImpact,
    report.score.confidence,
    report.signals.length,
    report.signals
      .slice()
      .sort((a, b) => b.severity - a.severity)
      .slice(0, 5)
      .map((signal) => signal.title)
      .join("; "),
    report.limitations.join("; "),
  ]);
  return [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ].join("\n");
}

function safeExportPath(
  exportRoot: string,
  filename: string,
  extension: "json" | "csv",
): string {
  if (
    path.isAbsolute(filename) ||
    filename.includes("\0") ||
    path.basename(filename) !== filename
  ) {
    throw new RadarError(
      "EXPORT_PATH_BLOCKED",
      "Export filename must be a plain filename inside the configured export directory.",
    );
  }
  const expectedSuffix = `.${extension}`;
  const normalizedFilename = filename.toLowerCase().endsWith(expectedSuffix)
    ? filename
    : `${filename}${expectedSuffix}`;
  const destination = path.resolve(exportRoot, normalizedFilename);
  const relative = path.relative(exportRoot, destination);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new RadarError(
      "EXPORT_PATH_BLOCKED",
      "Export path escapes the configured export directory.",
    );
  }
  return destination;
}

export async function exportOpportunities(input: {
  reports: OpportunityReport[];
  format: "json" | "csv";
  exportRoot: string;
  filename?: string;
  now: Date;
}): Promise<{ path: string; format: "json" | "csv"; records: number }> {
  const timestamp = input.now.toISOString().replaceAll(/[:.]/g, "-");
  const filename =
    input.filename ?? `agency-opportunities-${timestamp}.${input.format}`;
  const destination = safeExportPath(
    input.exportRoot,
    filename,
    input.format,
  );
  await fs.mkdir(input.exportRoot, { recursive: true });
  const contents =
    input.format === "json"
      ? `${JSON.stringify(input.reports, null, 2)}\n`
      : `${toCsv(input.reports)}\n`;
  try {
    await fs.writeFile(destination, contents, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "EEXIST"
    ) {
      throw new RadarError(
        "INVALID_INPUT",
        `Export file already exists: ${destination}`,
        { suggestions: ["Choose a new filename"] },
      );
    }
    throw error;
  }
  return { path: destination, format: input.format, records: input.reports.length };
}
