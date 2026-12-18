import { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Camera,
  Check,
  FileText,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { extractReportWithOcr } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { buildMedicalReportPdf, type GeneratedPdfResult } from '../lib/pdfGenerator';
import type {
  MedicalReportRecord,
  PatientProfile,
  ReportType,
  VitalOrLabItem,
} from '../types/medikiosk';

interface ReportScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  patient: PatientProfile;
  onReportSaved: (report: MedicalReportRecord) => void;
  onPreviewPdf: (pdf: GeneratedPdfResult) => void;
}

export function ReportScannerModal({
  isOpen,
  onClose,
  patient,
  onReportSaved,
  onPreviewPdf,
}: ReportScannerModalProps) {
  const [step, setStep] = useState<'select' | 'camera' | 'review'>('select');
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sourceFileName, setSourceFileName] = useState('');
  const [sourceMimeType, setSourceMimeType] = useState('');
  const [serverFileKey, setServerFileKey] = useState('');

  const [title, setTitle] = useState('');
  const [reportType, setReportType] = useState<ReportType>('lab_report');
  const [reportDate, setReportDate] = useState('');
  const [facilityName, setFacilityName] = useState('');
  const [rawExtractedText, setRawExtractedText] = useState('');
  const [findings, setFindings] = useState<string[]>([]);
  const [medications, setMedications] = useState<string[]>([]);
  const [vitals, setVitals] = useState<VitalOrLabItem[]>([]);
  const [patientNotes, setPatientNotes] = useState('');
  const [verifiedChecked, setVerifiedChecked] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      setStep('select');
      setErrorMsg(null);
    }
    return () => stopCameraStream();
  }, [isOpen]);

  if (!isOpen) return null;

  const processFilePayload = async (fileName: string, mimeType: string, base64Data: string) => {
    setErrorMsg(null);
    setIsExtracting(true);
    try {
      const result = await extractReportWithOcr({
        fileBase64: base64Data,
        mimeType,
        fileName,
      });
      setSourceFileName(fileName);
      setSourceMimeType(mimeType);
      setServerFileKey(result.serverFileKey);
      setTitle(result.extracted.title || fileName.replace(/\.[^.]+$/, '') || 'Medical Report');
      setReportType(result.extracted.reportType || 'other');
      setReportDate(result.extracted.reportDate || '');
      setFacilityName(result.extracted.facilityName || '');
      setRawExtractedText(result.extracted.rawExtractedText || '');
      setFindings(result.extracted.structuredFindings || []);
      setMedications(result.extracted.medicationsMentioned || []);
      setVitals(result.extracted.vitalsOrLabValues || []);
      setPatientNotes('');
      setVerifiedChecked(false);
      setStep('review');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OCR extraction failed. Please try a clearer image.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Please select a file smaller than 10MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) {
        setErrorMsg('Could not read file contents.');
        return;
      }
      await processFilePayload(file.name, file.type || 'image/jpeg', base64);
    };
    reader.readAsDataURL(file);
  };

  const openLiveCamera = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      setStep('camera');
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      // Fallback to native mobile camera file input
      cameraInputRef.current?.click();
    }
  };

  const captureCameraSnapshot = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.split(',')[1] || '';
    stopCameraStream();
    await processFilePayload(`camera_report_${Date.now()}.jpg`, 'image/jpeg', base64);
  };

  const buildCurrentDraftReport = (id: string): MedicalReportRecord => ({
    id,
    patientId: patient.uid,
    authorizedDoctorIds: patient.authorizedDoctorIds || [],
    title: title.trim() || 'Medical Report',
    reportType,
    reportDate: reportDate.trim(),
    facilityName: facilityName.trim(),
    sourceFileName,
    sourceMimeType,
    serverFileKey,
    rawExtractedText: rawExtractedText.slice(0, 12000),
    structuredFindings: findings.map((f) => f.trim()).filter(Boolean).slice(0, 30),
    medicationsMentioned: medications.map((m) => m.trim()).filter(Boolean).slice(0, 30),
    vitalsOrLabValues: vitals.slice(0, 40),
    patientNotes: patientNotes.trim().slice(0, 2000),
    verifiedByPatient: verifiedChecked,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const handleSaveReport = async () => {
    if (!verifiedChecked) {
      setErrorMsg('Please review the extracted information and confirm accuracy before saving.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    const reportId = `report_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const draft = buildCurrentDraftReport(reportId);

    try {
      await setDoc(doc(db, 'reports', reportId), {
        ...draft,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onReportSaved(draft);
      onClose();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Scan or Upload Medical Report"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Scan or Upload Medical Report
            </h2>
            <p className="text-xs text-slate-500">
              Capture via camera or upload PDF/image. Review extracted values before saving.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          {isExtracting ? (
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-10 h-10 text-blue-700 animate-spin mb-4" />
              <div className="text-sm font-semibold text-slate-900">
                Extracting readable details with Gemini OCR...
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                We only extract text and values visible in your document without inventing missing data.
              </p>
            </div>
          ) : step === 'select' ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={openLiveCamera}
                  className="p-6 border-2 border-dashed border-blue-300 bg-blue-50/50 hover:bg-blue-50 rounded-xl flex flex-col items-center text-center transition-colors"
                >
                  <div className="w-12 h-12 rounded-xl bg-blue-700 text-white flex items-center justify-center mb-3">
                    <Camera className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-bold text-slate-900 mb-1">Open Phone Camera</div>
                  <p className="text-xs text-slate-600">
                    Take a clear photo of your prescription, lab report, or discharge slip.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="p-6 border-2 border-dashed border-slate-300 bg-slate-50/60 hover:bg-slate-100/70 rounded-xl flex flex-col items-center text-center transition-colors"
                >
                  <div className="w-12 h-12 rounded-xl bg-slate-800 text-white flex items-center justify-center mb-3">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-bold text-slate-900 mb-1">Upload PDF or Image</div>
                  <p className="text-xs text-slate-600">
                    Choose an existing PDF, JPG, PNG, or WebP report (up to 10MB).
                  </p>
                </button>
              </div>

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />

              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                  {errorMsg}
                </div>
              )}
            </div>
          ) : step === 'camera' ? (
            <div className="space-y-4">
              <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-4/3">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream();
                    setStep('select');
                  }}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                >
                  Back
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                  >
                    Use Native Camera
                  </button>
                  <button
                    type="button"
                    onClick={captureCameraSnapshot}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800"
                  >
                    <Camera className="w-4 h-4" />
                    Capture Photo
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Report Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={160}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Report Type
                  </label>
                  <select
                    value={reportType}
                    onChange={(e) => setReportType(e.target.value as ReportType)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600 bg-white"
                  >
                    <option value="lab_report">Lab Report</option>
                    <option value="prescription">Prescription</option>
                    <option value="discharge_summary">Discharge Summary</option>
                    <option value="imaging">Imaging / Scan</option>
                    <option value="other">Other Document</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Report Date (as printed)
                  </label>
                  <input
                    type="text"
                    value={reportDate}
                    onChange={(e) => setReportDate(e.target.value)}
                    placeholder="e.g. 2026-11-12 or Not specified"
                    maxLength={40}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hospital / Diagnostic Lab
                  </label>
                  <input
                    type="text"
                    value={facilityName}
                    onChange={(e) => setFacilityName(e.target.value)}
                    maxLength={160}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Extracted Vitals / Lab Values */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Extracted Lab Values & Vitals
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setVitals((prev) => [
                        ...prev,
                        { label: '', value: '', unit: '', referenceRange: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Row
                  </button>
                </div>
                {vitals.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    No lab parameters extracted from this document.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {vitals.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          placeholder="Parameter"
                          value={row.label}
                          onChange={(e) =>
                            setVitals((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r))
                            )
                          }
                          className="col-span-4 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={row.value}
                          onChange={(e) =>
                            setVitals((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                            )
                          }
                          className="col-span-3 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          placeholder="Unit"
                          value={row.unit}
                          onChange={(e) =>
                            setVitals((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r))
                            )
                          }
                          className="col-span-2 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Ref Range"
                          value={row.referenceRange}
                          onChange={(e) =>
                            setVitals((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, referenceRange: e.target.value } : r
                              )
                            )
                          }
                          className="col-span-2 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setVitals((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="Remove row"
                          className="col-span-1 p-1.5 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Structured Findings (one per line)
                  </label>
                  <textarea
                    rows={4}
                    value={findings.join('\n')}
                    onChange={(e) => setFindings(e.target.value.split('\n'))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Medications Mentioned (one per line)
                  </label>
                  <textarea
                    rows={4}
                    value={medications.join('\n')}
                    onChange={(e) => setMedications(e.target.value.split('\n'))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Raw Extracted OCR Text
                </label>
                <textarea
                  rows={3}
                  value={rawExtractedText}
                  onChange={(e) => setRawExtractedText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-700 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Your Notes (optional)
                </label>
                <input
                  type="text"
                  value={patientNotes}
                  onChange={(e) => setPatientNotes(e.target.value)}
                  placeholder="Add context for your doctor..."
                  maxLength={500}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3.5 bg-blue-50 border border-blue-200 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifiedChecked}
                  onChange={(e) => setVerifiedChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-700 rounded"
                />
                <span className="text-xs text-slate-800 leading-relaxed">
                  I have reviewed the extracted medical information and confirm it accurately reflects my uploaded report without added assumptions.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => onPreviewPdf(buildMedicalReportPdf(buildCurrentDraftReport('preview'), patient))}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
                >
                  <FileText className="w-4 h-4" />
                  Preview & Download PDF
                </button>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setStep('select')}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                  >
                    Scan Another
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleSaveReport}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-50"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    {isSaving ? 'Saving...' : 'Save Report Securely'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
