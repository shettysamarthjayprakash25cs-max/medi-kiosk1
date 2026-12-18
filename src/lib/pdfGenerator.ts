import { jsPDF } from 'jspdf';
import {
  calculateAge,
  type IntakeRecord,
  type IntakeSummaryData,
  type MedicalReportRecord,
  type PatientProfile,
} from '../types/medikiosk';
import { formatFirestoreDate } from './firebase';

export interface GeneratedPdfResult {
  blobUrl: string;
  fileName: string;
  title: string;
  download: () => void;
}

function addWrappedText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 5.5
): number {
  const safeText = (text || 'Not specified').replace(/[^\x20-\x7E\n]/g, ' ').trim() || 'Not specified';
  const lines = doc.splitTextToSize(safeText, maxWidth) as string[];
  let cursorY = y;
  for (const line of lines) {
    if (cursorY > 274) {
      doc.addPage();
      cursorY = 20;
    }
    doc.text(line, x, cursorY);
    cursorY += lineHeight;
  }
  return cursorY;
}

function drawDocumentHeader(doc: jsPDF, subtitle: string, docId: string): number {
  doc.setFillColor(30, 64, 175); // #1E40AF Cobalt Blue
  doc.rect(0, 0, 210, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('MEDI-KIOSK', 14, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(subtitle, 14, 20);

  doc.setFontSize(8.5);
  doc.text(`Record ID: ${docId}`, 196, 13, { align: 'right' });
  doc.text(`Generated: ${new Date().toLocaleDateString()}`, 196, 20, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  return 36;
}

function drawSectionHeading(doc: jsPDF, title: string, y: number): number {
  let cursorY = y;
  if (cursorY > 262) {
    doc.addPage();
    cursorY = 20;
  }
  doc.setFillColor(241, 245, 249);
  doc.rect(14, cursorY - 4.5, 182, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 64, 175);
  doc.text(title, 16, cursorY + 0.5);
  doc.setTextColor(15, 23, 42);
  return cursorY + 8;
}

export function buildMedicalReportPdf(
  report: MedicalReportRecord,
  patient?: PatientProfile | null
): GeneratedPdfResult {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = drawDocumentHeader(doc, 'Digitized & Verified Medical Report', report.id);

  // Patient & Document Metadata Box
  doc.setDrawColor(203, 213, 225);
  doc.rect(14, y, 182, 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(report.title || 'Medical Report', 18, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Patient: ${patient?.fullName || report.patientId}`, 18, y + 14);
  doc.text(`Report Type: ${report.reportType.replace(/_/g, ' ').toUpperCase()}`, 18, y + 20);
  doc.text(`Facility: ${report.facilityName || 'Not specified'}`, 110, y + 14);
  doc.text(`Report Date: ${report.reportDate || 'Not specified'}`, 110, y + 20);
  y += 34;

  // Vitals / Lab Values Table
  if (report.vitalsOrLabValues && report.vitalsOrLabValues.length > 0) {
    y = drawSectionHeading(doc, 'Vitals & Laboratory Values', y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('Parameter', 16, y);
    doc.text('Value', 95, y);
    doc.text('Unit', 130, y);
    doc.text('Reference Range', 155, y);
    y += 3;
    doc.line(14, y, 196, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    for (const item of report.vitalsOrLabValues) {
      if (y > 272) {
        doc.addPage();
        y = 20;
      }
      doc.text((item.label || '-').slice(0, 42), 16, y);
      doc.text((item.value || '-').slice(0, 18), 95, y);
      doc.text((item.unit || '-').slice(0, 14), 130, y);
      doc.text((item.referenceRange || '-').slice(0, 24), 155, y);
      y += 6;
    }
    y += 4;
  }

  // Structured Findings
  y = drawSectionHeading(doc, 'Extracted Clinical Findings', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  if (report.structuredFindings.length > 0) {
    for (const finding of report.structuredFindings) {
      y = addWrappedText(doc, `- ${finding}`, 16, y, 178);
    }
  } else {
    y = addWrappedText(doc, 'No structured findings extracted.', 16, y, 178);
  }
  y += 4;

  // Medications Mentioned
  y = drawSectionHeading(doc, 'Medications Mentioned', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  if (report.medicationsMentioned.length > 0) {
    for (const med of report.medicationsMentioned) {
      y = addWrappedText(doc, `- ${med}`, 16, y, 178);
    }
  } else {
    y = addWrappedText(doc, 'None listed in this document.', 16, y, 178);
  }
  y += 4;

  // Patient Notes
  if (report.patientNotes) {
    y = drawSectionHeading(doc, 'Patient Verification Notes', y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    y = addWrappedText(doc, report.patientNotes, 16, y, 178);
    y += 4;
  }

  // Raw OCR Excerpt
  if (report.rawExtractedText) {
    y = drawSectionHeading(doc, 'OCR Extracted Document Text', y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    y = addWrappedText(doc, report.rawExtractedText.slice(0, 3000), 16, y, 178, 4.5);
  }

  // Footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Medi-Kiosk Verified Patient Document (${report.verifiedByPatient ? 'Patient Reviewed' : 'Pending Review'}) — Page ${i} of ${pageCount}`,
      14,
      288
    );
  }

  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const safeTitle = (report.title || 'medical-report').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const fileName = `MediKiosk_${safeTitle}.pdf`;

  return {
    blobUrl,
    fileName,
    title: report.title,
    download: () => doc.save(fileName),
  };
}

export function buildIntakeSummaryPdf(
  intake: IntakeRecord,
  patient?: PatientProfile | null
): GeneratedPdfResult {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const activeSummary: IntakeSummaryData = intake.doctorEditedSummary || intake.aiSummary;
  let y = drawDocumentHeader(doc, 'Clinical Patient Intake & Medical History Summary', intake.id);

  // Patient Info Box
  doc.setDrawColor(203, 213, 225);
  doc.rect(14, y, 182, 29);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`Patient: ${patient?.fullName || intake.patientName}`, 18, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Patient ID: ${intake.patientId}`, 18, y + 13);
  doc.text(
    `Age / Gender: ${calculateAge(patient?.dateOfBirth)} / ${patient?.gender || 'Not specified'} · Blood: ${patient?.bloodGroup || 'N/A'}`,
    18,
    y + 19
  );
  doc.text(`Mobile: ${patient?.mobileNumber || 'On file'}`, 18, y + 25);
  doc.text(`Intake Language: ${intake.language.toUpperCase()}`, 122, y + 7);
  doc.text(`Status: ${intake.status === 'reviewed' ? 'Reviewed by Doctor' : 'Pending Review'}`, 122, y + 13);
  doc.text(`Recorded: ${formatFirestoreDate(intake.updatedAt || intake.createdAt)}`, 122, y + 19);
  y += 37;

  const sections: Array<[string, string]> = [
    ['Patient Details', activeSummary.patientDetails],
    ['Main Symptoms', activeSummary.mainSymptoms],
    ['Duration of Symptoms', activeSummary.symptomDuration],
    ['Symptom Severity', activeSummary.symptomSeverity || 'Not specified'],
    ['Previous Medical History', activeSummary.previousMedicalHistory],
    ['Current Medications', activeSummary.currentMedications],
    ['Allergies', activeSummary.allergies],
    ['Other Relevant Information', activeSummary.otherRelevantInfo],
    ['Clinical Intake Notes', activeSummary.clinicalNotes],
  ];

  for (const [heading, content] of sections) {
    y = drawSectionHeading(doc, heading, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    y = addWrappedText(doc, content, 16, y, 178);
    y += 3;
  }

  if (intake.doctorNotes) {
    y = drawSectionHeading(doc, `Physician Review Notes (${intake.reviewedByDoctorName || 'Doctor'})`, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    y = addWrappedText(doc, intake.doctorNotes, 16, y, 178);
    y += 3;
  }

  y = drawSectionHeading(doc, 'Clinical Disclaimer', y);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  addWrappedText(doc, activeSummary.disclaimer, 16, y, 178);

  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const safeName = (intake.patientName || 'patient').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const fileName = `MediKiosk_Intake_${safeName}.pdf`;

  return {
    blobUrl,
    fileName,
    title: `Intake Summary — ${intake.patientName}`,
    download: () => doc.save(fileName),
  };
}
