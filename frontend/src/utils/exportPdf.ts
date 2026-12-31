import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { AnalyticsSummary, SensorReading, TankConfig } from "../types/aquasense";

export function exportAnalyticsPdfReport(
  tank: TankConfig,
  analytics: AnalyticsSummary,
  readings: SensorReading[]
): void {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header band
  doc.setFillColor(2, 132, 199);
  doc.rect(0, 0, pageWidth, 28, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text("AquaSense Water Level Report", 14, 14);
  doc.setFontSize(10);
  doc.text(
    `${tank.tank_name} (${tank.device_id})  |  Range: ${analytics.range_label}  |  Generated: ${new Date().toLocaleString()}`,
    14,
    22
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.text("Tank & Sensor Specifications", 14, 38);

  autoTable(doc, {
    startY: 42,
    head: [["Parameter", "Value", "Parameter", "Value"]],
    body: [
      ["Sensor Model", tank.sensor_type, "Tank Shape", tank.tank_shape],
      ["Total Capacity", `${tank.total_capacity_liters} L`, "Tank Height", `${tank.tank_height_cm} cm`],
      ["Empty Distance", `${tank.empty_distance_cm} cm`, "Full Distance", `${tank.full_distance_cm} cm`],
      ["Blind Zone", `${tank.blind_zone_cm} cm`, "Valid Coverage", `${analytics.reliable_coverage_pct}%`],
    ],
    theme: "grid",
    headStyles: { fillColor: [14, 165, 233] },
  });

  const afterSpecsY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setFontSize(11);
  doc.text("Water Usage & Analytics Summary", 14, afterSpecsY);

  autoTable(doc, {
    startY: afterSpecsY + 4,
    head: [["Metric", "Value"]],
    body: [
      ["Average Water Level", analytics.avg_percentage !== null ? `${analytics.avg_percentage}%` : "N/A"],
      ["Minimum / Maximum", analytics.min_percentage !== null ? `${analytics.min_percentage}% / ${analytics.max_percentage}%` : "N/A"],
      ["Estimated Water Consumption*", `${analytics.estimated_consumption_liters} L`],
      ["Estimated Refill Volume*", `${analytics.estimated_refill_liters} L`],
      ["Estimated Fill Speed*", analytics.estimated_fill_rate_lph ? `${analytics.estimated_fill_rate_lph} L/hr` : "N/A"],
      ["Estimated Drain Speed*", analytics.estimated_drain_rate_lph ? `${analytics.estimated_drain_rate_lph} L/hr` : "N/A"],
      ["Valid / Invalid Samples", `${analytics.valid_samples} valid / ${analytics.invalid_samples} invalid (${analytics.gap_count} gaps)`],
    ],
    theme: "striped",
    headStyles: { fillColor: [2, 132, 199] },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`*Note: ${analytics.uncertainty_note}`, 14, afterSummaryY, { maxWidth: pageWidth - 28 });

  const recentRows = readings.slice(-40).reverse();
  if (recentRows.length > 0) {
    autoTable(doc, {
      startY: afterSummaryY + 12,
      head: [["Timestamp", "Level %", "Volume (L)", "Distance (cm)", "Status"]],
      body: recentRows.map((r) => [
        new Date(r.timestamp).toLocaleString(),
        r.water_percentage !== null ? `${r.water_percentage.toFixed(1)}%` : "—",
        r.water_volume_liters !== null ? `${r.water_volume_liters.toFixed(1)} L` : "—",
        r.distance_cm !== null ? `${r.distance_cm.toFixed(1)} cm` : "—",
        r.sensor_status,
      ]),
      theme: "grid",
      styles: { fontSize: 8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
  }

  doc.save(`aquasense_report_${tank.device_id}_${analytics.range_label}.pdf`);
}
