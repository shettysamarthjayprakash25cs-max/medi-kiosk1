import { useEffect, useMemo, useState, type FormEvent } from 'react';
import logoEmblem from '../assets/images/logo_medikiosk_emblem_1796125139593.jpg';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ClipboardEdit,
  Database,
  ExternalLink,
  FileText,
  History,
  Loader2,
  LogOut,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import { fetchAuthorizedReportBlobUrl } from '../lib/api';
import { seedDummyPatientsForDoctor } from '../lib/demoData';
import {
  db,
  formatFirestoreDate,
  handleFirestoreError,
  logoutUser,
  OperationType,
} from '../lib/firebase';
import {
  buildIntakeSummaryPdf,
  buildMedicalReportPdf,
  type GeneratedPdfResult,
} from '../lib/pdfGenerator';
import {
  calculateAge,
  type AppointmentRecord,
  type DoctorPrivate,
  type GenderOption,
  type IntakeEditEntry,
  type IntakeRecord,
  type IntakeSummaryData,
  type MedicalReportRecord,
  type PatientProfile,
} from '../types/medikiosk';
import { PdfPreviewModal } from './PdfPreviewModal';

interface DoctorDashboardProps {
  doctor: DoctorPrivate;
  patients: PatientProfile[];
  intakes: IntakeRecord[];
  reports: MedicalReportRecord[];
  appointments: AppointmentRecord[];
  isLoadingData?: boolean;
  dataError?: string | null;
  lastSyncedAt?: string | null;
  onRefreshData?: () => Promise<void> | void;
  onBackHome: () => void;
  canSwitchToPatient?: boolean;
  onSwitchToPatient?: () => void;
}

type PatientDetailTab = 'summaries' | 'reports' | 'consultations' | 'demographics';
type SidebarFilter = 'all' | 'pending_review';

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    try {
      return (val as { toDate: () => Date }).toDate().getTime();
    } catch {
      return 0;
    }
  }
  return 0;
}

export function DoctorDashboard({
  doctor,
  patients,
  intakes,
  reports,
  appointments,
  isLoadingData,
  dataError,
  lastSyncedAt,
  onRefreshData,
  onBackHome,
  canSwitchToPatient,
  onSwitchToPatient,
}: DoctorDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [selectedPatientId, setSelectedPatientId] = useState<string>(patients[0]?.uid || '');
  const [detailTab, setDetailTab] = useState<PatientDetailTab>('summaries');
  const [activePdf, setActivePdf] = useState<GeneratedPdfResult | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Doctor Intake Editor & Quick Notes State
  const [editingIntakeId, setEditingIntakeId] = useState<string | null>(null);
  const [draftSummary, setDraftSummary] = useState<IntakeSummaryData | null>(null);
  const [draftDoctorNotes, setDraftDoctorNotes] = useState('');
  const [quickNotesMap, setQuickNotesMap] = useState<Record<string, string>>({});
  const [savingQuickNoteId, setSavingQuickNoteId] = useState<string | null>(null);
  const [changeReason, setChangeReason] = useState('');
  const [isSavingIntakeEdit, setIsSavingIntakeEdit] = useState(false);
  const [showOriginalTranscriptId, setShowOriginalTranscriptId] = useState<string | null>(null);

  // Patient Demographics Edit State
  const [editingDemographics, setEditingDemographics] = useState(false);
  const [demoName, setDemoName] = useState('');
  const [demoMobile, setDemoMobile] = useState('');
  const [demoDob, setDemoDob] = useState('');
  const [demoGender, setDemoGender] = useState<GenderOption>('Female');
  const [demoBlood, setDemoBlood] = useState('');
  const [demoEmergency, setDemoEmergency] = useState('');
  const [isSavingDemographics, setIsSavingDemographics] = useState(false);

  // Consultation note state per appointment
  const [consultNotesMap, setConsultNotesMap] = useState<Record<string, string>>({});
  const [savingApptId, setSavingApptId] = useState<string | null>(null);

  // Combine registered authorized patients + safe fallbacks if an authorized intake/appointment arrived before patient doc sync
  const effectivePatients = useMemo(() => {
    const map = new Map<string, PatientProfile>();
    for (const p of patients) {
      map.set(p.uid, p);
    }
    for (const intake of intakes) {
      if (!map.has(intake.patientId)) {
        map.set(intake.patientId, {
          uid: intake.patientId,
          fullName: intake.patientName || 'Authorized Patient',
          mobileNumber: 'On file',
          email: '',
          dateOfBirth: '',
          gender: 'Prefer not to say',
          bloodGroup: '',
          emergencyContact: '',
          preferredLanguage: intake.language,
          consentGiven: true,
          consentTimestamp: '',
          authorizedDoctorIds: intake.authorizedDoctorIds,
          isDemo: false,
          createdBy: intake.patientId,
          createdAt: intake.createdAt,
          updatedAt: intake.updatedAt,
        });
      }
    }
    for (const appt of appointments) {
      if (!map.has(appt.patientId)) {
        map.set(appt.patientId, {
          uid: appt.patientId,
          fullName: appt.patientName || 'Authorized Patient',
          mobileNumber: 'On file',
          email: '',
          dateOfBirth: '',
          gender: 'Prefer not to say',
          bloodGroup: '',
          emergencyContact: '',
          preferredLanguage: 'en',
          consentGiven: true,
          consentTimestamp: '',
          authorizedDoctorIds: appt.authorizedDoctorIds,
          isDemo: false,
          createdBy: appt.patientId,
          createdAt: appt.createdAt,
          updatedAt: appt.updatedAt,
        });
      }
    }

    const latestActivityForPatient = (uid: string) => {
      const pIntakes = intakes.filter((i) => i.patientId === uid);
      let maxTs = toTimestampMs(map.get(uid)?.updatedAt || map.get(uid)?.createdAt);
      for (const i of pIntakes) {
        maxTs = Math.max(maxTs, toTimestampMs(i.updatedAt), toTimestampMs(i.createdAt));
      }
      return maxTs;
    };

    return Array.from(map.values()).sort(
      (a, b) => latestActivityForPatient(b.uid) - latestActivityForPatient(a.uid)
    );
  }, [appointments, intakes, patients]);

  useEffect(() => {
    if (!selectedPatientId && effectivePatients.length > 0) {
      setSelectedPatientId(effectivePatients[0].uid);
    }
  }, [effectivePatients, selectedPatientId]);

  const dashboardMetrics = useMemo(() => {
    const pendingReviewIntakes = intakes.filter((i) => i.status === 'pending_review').length;
    const completedIntakesCount = intakes.filter(
      (i) => i.consultationStatus !== 'in_progress'
    ).length;
    const patientsNeedingReview = new Set(
      intakes.filter((i) => i.status === 'pending_review').map((i) => i.patientId)
    ).size;

    return {
      totalPatients: effectivePatients.length,
      pendingReviewIntakes,
      patientsNeedingReview,
      totalSummaries: intakes.length,
      completedIntakesCount,
      totalConsultations: appointments.length,
    };
  }, [appointments.length, effectivePatients.length, intakes]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return effectivePatients
      .filter((p) => {
        if (sidebarFilter === 'pending_review') {
          return intakes.some((i) => i.patientId === p.uid && i.status === 'pending_review');
        }
        return true;
      })
      .filter((p) => {
        if (!q) return true;
        return (
          p.fullName.toLowerCase().includes(q) ||
          p.email.toLowerCase().includes(q) ||
          p.mobileNumber.toLowerCase().includes(q) ||
          p.uid.toLowerCase().includes(q)
        );
      });
  }, [effectivePatients, intakes, searchQuery, sidebarFilter]);

  const selectedPatient =
    filteredPatients.find((p) => p.uid === selectedPatientId) ||
    effectivePatients.find((p) => p.uid === selectedPatientId) ||
    filteredPatients[0] ||
    null;

  const patientIntakes = useMemo(
    () =>
      intakes
        .filter((i) => i.patientId === selectedPatient?.uid)
        .sort(
          (a, b) =>
            Math.max(toTimestampMs(b.updatedAt), toTimestampMs(b.createdAt)) -
            Math.max(toTimestampMs(a.updatedAt), toTimestampMs(a.createdAt))
        ),
    [intakes, selectedPatient]
  );

  const completedIntakes = useMemo(
    () => patientIntakes.filter((i) => i.consultationStatus !== 'in_progress'),
    [patientIntakes]
  );

  const patientReports = useMemo(
    () =>
      reports
        .filter((r) => r.patientId === selectedPatient?.uid)
        .sort(
          (a, b) =>
            Math.max(toTimestampMs(b.updatedAt), toTimestampMs(b.createdAt)) -
            Math.max(toTimestampMs(a.updatedAt), toTimestampMs(a.createdAt))
        ),
    [reports, selectedPatient]
  );

  const patientAppointments = useMemo(
    () =>
      appointments
        .filter((a) => a.patientId === selectedPatient?.uid)
        .sort(
          (a, b) =>
            Math.max(toTimestampMs(b.updatedAt), toTimestampMs(b.createdAt)) -
            Math.max(toTimestampMs(a.updatedAt), toTimestampMs(a.createdAt))
        ),
    [appointments, selectedPatient]
  );

  const handleSeedDemoPatients = async () => {
    setIsSeeding(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const count = await seedDummyPatientsForDoctor(
        doctor.uid,
        doctor.fullName,
        doctor.specialisation
      );
      setNotice(`Loaded ${count} sample patients with Kannada, Hindi, and Telugu intake records.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load dummy patient data.');
    } finally {
      setIsSeeding(false);
    }
  };

  const beginEditIntake = (intake: IntakeRecord) => {
    const base = intake.doctorEditedSummary || intake.aiSummary;
    setEditingIntakeId(intake.id);
    setDraftSummary({
      ...base,
      symptomSeverity: base.symptomSeverity || 'Not specified',
    });
    setDraftDoctorNotes(intake.doctorNotes || '');
    setChangeReason('');
    setNotice(null);
    setErrorMsg(null);
  };

  const handleSaveQuickDoctorNote = async (intake: IntakeRecord) => {
    const noteText = (quickNotesMap[intake.id] ?? intake.doctorNotes ?? '').trim();
    setSavingQuickNoteId(intake.id);
    setErrorMsg(null);
    setNotice(null);

    try {
      await updateDoc(doc(db, 'intakes', intake.id), {
        doctorNotes: noteText.slice(0, 4000),
        status: 'reviewed',
        reviewedByDoctorId: doctor.uid,
        reviewedByDoctorName: doctor.fullName,
        updatedAt: serverTimestamp(),
      });
      setNotice('Doctor notes saved and intake marked reviewed.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `intakes/${intake.id}`);
    } finally {
      setSavingQuickNoteId(null);
    }
  };

  const handleSaveIntakeCorrections = async (intake: IntakeRecord) => {
    if (!draftSummary) return;
    setIsSavingIntakeEdit(true);
    setErrorMsg(null);
    setNotice(null);

    const normalizedDraft: IntakeSummaryData = {
      ...draftSummary,
      symptomSeverity: (draftSummary.symptomSeverity || 'Not specified').slice(0, 500),
    };

    const previousSnapshot = intake.doctorEditedSummary || intake.aiSummary;
    const newHistoryEntry: IntakeEditEntry = {
      editedByUid: doctor.uid,
      editedByName: doctor.fullName,
      editedAt: new Date().toISOString(),
      changeSummary: changeReason.trim() || 'Doctor clinical summary review & update',
      previousSummary: previousSnapshot,
    };

    const nextHistory = [...(intake.editHistory || []), newHistoryEntry].slice(-30);

    try {
      await updateDoc(doc(db, 'intakes', intake.id), {
        doctorEditedSummary: normalizedDraft,
        editHistory: nextHistory,
        status: 'reviewed',
        reviewedByDoctorId: doctor.uid,
        reviewedByDoctorName: doctor.fullName,
        doctorNotes: draftDoctorNotes.trim().slice(0, 4000),
        updatedAt: serverTimestamp(),
      });
      setEditingIntakeId(null);
      setDraftSummary(null);
      setNotice('Medical summary updated and logged in edit history. Original patient responses remain preserved.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `intakes/${intake.id}`);
    } finally {
      setIsSavingIntakeEdit(false);
    }
  };

  const startEditDemographics = (p: PatientProfile) => {
    setDemoName(p.fullName);
    setDemoMobile(p.mobileNumber);
    setDemoDob(p.dateOfBirth);
    setDemoGender(p.gender);
    setDemoBlood(p.bloodGroup);
    setDemoEmergency(p.emergencyContact);
    setEditingDemographics(true);
  };

  const handleSaveDemographics = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    setIsSavingDemographics(true);
    setErrorMsg(null);
    try {
      await updateDoc(doc(db, 'patients', selectedPatient.uid), {
        fullName: demoName.trim().slice(0, 120),
        mobileNumber: demoMobile.trim().slice(0, 24),
        dateOfBirth: demoDob.trim().slice(0, 20),
        gender: demoGender,
        bloodGroup: demoBlood.trim().slice(0, 12),
        emergencyContact: demoEmergency.trim().slice(0, 120),
        updatedAt: serverTimestamp(),
      });
      setEditingDemographics(false);
      setNotice('Patient demographic details updated.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `patients/${selectedPatient.uid}`);
    } finally {
      setIsSavingDemographics(false);
    }
  };

  const handleCompleteAppointment = async (appt: AppointmentRecord) => {
    setSavingApptId(appt.id);
    setErrorMsg(null);
    const notes = consultNotesMap[appt.id] ?? appt.consultationNotes ?? '';
    try {
      await updateDoc(doc(db, 'appointments', appt.id), {
        status: 'completed',
        consultationNotes: notes.trim().slice(0, 4000),
        updatedAt: serverTimestamp(),
      });
      setNotice('Consultation notes saved and appointment marked completed.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `appointments/${appt.id}`);
    } finally {
      setSavingApptId(null);
    }
  };

  const handleOpenOriginalReport = async (serverFileKey: string) => {
    try {
      const url = await fetchAuthorizedReportBlobUrl(serverFileKey);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Original file unavailable on this server.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-2 font-bold text-blue-900 whitespace-nowrap shrink-0"
          >
            <img
              src={logoEmblem}
              alt="Medi-Kiosk"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-lg object-cover border border-slate-200"
            />
            <span>Medi-Kiosk</span>
          </button>
          <span className="hidden sm:inline text-slate-300">/</span>
          <span className="hidden sm:inline text-xs font-medium text-slate-600 truncate">
            Doctor Portal · {doctor.fullName} ({doctor.specialisation})
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefreshData && (
            <button
              type="button"
              disabled={isLoadingData}
              onClick={() => onRefreshData()}
              title="Refresh patient records"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap disabled:opacity-50 min-h-[38px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}
          {canSwitchToPatient && onSwitchToPatient && (
            <button
              type="button"
              onClick={onSwitchToPatient}
              className="px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap min-h-[38px]"
            >
              Patient View
            </button>
          )}
          <button
            type="button"
            disabled={isSeeding}
            onClick={handleSeedDemoPatients}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap disabled:opacity-50 min-h-[38px]"
          >
            {isSeeding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">Load Dummy Patients</span>
          </button>
          <button
            type="button"
            onClick={() => logoutUser()}
            aria-label="Sign out"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Clinical KPI Analytics Bar */}
        <section aria-label="Doctor Dashboard Overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() => setSidebarFilter('all')}
            className={`text-left bg-white border rounded-xl p-4 transition-colors ${
              sidebarFilter === 'all' ? 'border-blue-300' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-semibold text-slate-500">Total Patients</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {dashboardMetrics.totalPatients}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Authorized to your portal</div>
          </button>

          <button
            type="button"
            onClick={() => setSidebarFilter('pending_review')}
            className={`text-left border rounded-xl p-4 transition-colors ${
              sidebarFilter === 'pending_review'
                ? 'bg-amber-50 border-amber-300'
                : 'bg-white border-slate-200 hover:border-amber-200'
            }`}
          >
            <div className="text-xs font-semibold text-amber-800">Needs Review</div>
            <div className="text-2xl font-bold text-amber-950 mt-1 tabular-nums">
              {dashboardMetrics.pendingReviewIntakes}
            </div>
            <div className="text-[11px] text-amber-800/80 mt-0.5">
              {dashboardMetrics.patientsNeedingReview} patient(s) awaiting review
            </div>
          </button>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500">AI Summaries</div>
            <div className="text-2xl font-bold text-blue-800 mt-1 tabular-nums">
              {dashboardMetrics.totalSummaries}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {dashboardMetrics.completedIntakesCount} completed
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500">Consultations</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {dashboardMetrics.totalConsultations}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              {lastSyncedAt ? `Synced ${formatFirestoreDate(lastSyncedAt)}` : 'Live Firestore sync'}
            </div>
          </div>
        </section>

        {/* Loading & Error Banners */}
        {isLoadingData && (
          <div className="p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center gap-2">
            <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
            <span>Loading authorized patient records and AI medical summaries...</span>
          </div>
        )}

        {dataError && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{dataError}</span>
            </div>
            {onRefreshData && (
              <button
                type="button"
                onClick={() => onRefreshData()}
                className="px-3 py-1.5 bg-red-700 text-white text-xs font-semibold rounded-lg hover:bg-red-800 whitespace-nowrap self-start sm:self-auto"
              >
                Retry Sync
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Authorized Patients Sidebar */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Patients ({filteredPatients.length})
                </h2>
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setSidebarFilter('all')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      sidebarFilter === 'all'
                        ? 'bg-white text-blue-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarFilter('pending_review')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      sidebarFilter === 'pending_review'
                        ? 'bg-white text-amber-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Needs Review
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, email, mobile, or ID..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 focus:outline-none focus:border-blue-600 min-h-[40px]"
                />
              </div>

              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {isLoadingData && effectivePatients.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <Loader2 className="w-6 h-6 text-blue-700 animate-spin mx-auto" />
                    <p className="text-xs text-slate-500">Fetching patient records...</p>
                  </div>
                ) : filteredPatients.length === 0 ? (
                  <div className="py-8 text-center space-y-3">
                    <p className="text-xs text-slate-500">
                      {effectivePatients.length === 0
                        ? 'No authorized patients assigned yet. When a patient selects you in Medi-Kiosk, their record and AI summary appear here automatically.'
                        : 'No patients match your current search or filter.'}
                    </p>
                    {effectivePatients.length === 0 && (
                      <button
                        type="button"
                        disabled={isSeeding}
                        onClick={handleSeedDemoPatients}
                        className="px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800"
                      >
                        {isSeeding ? 'Loading...' : 'Load Dummy Patient Cases'}
                      </button>
                    )}
                  </div>
                ) : (
                  filteredPatients.map((p) => {
                    const isSelected = selectedPatient?.uid === p.uid;
                    const pIntakes = intakes
                      .filter((i) => i.patientId === p.uid)
                      .sort(
                        (a, b) =>
                          Math.max(toTimestampMs(b.updatedAt), toTimestampMs(b.createdAt)) -
                          Math.max(toTimestampMs(a.updatedAt), toTimestampMs(a.createdAt))
                      );
                    const pendingCount = pIntakes.filter(
                      (i) => i.status === 'pending_review'
                    ).length;
                    const latestIntake = pIntakes[0];
                    const pAge = calculateAge(p.dateOfBirth);

                    return (
                      <button
                        key={p.uid}
                        type="button"
                        onClick={() => {
                          setSelectedPatientId(p.uid);
                          setEditingIntakeId(null);
                          setEditingDemographics(false);
                          setNotice(null);
                          setErrorMsg(null);
                        }}
                        className={`w-full text-left p-3.5 rounded-xl border transition-colors ${
                          isSelected
                            ? 'bg-blue-50 border-blue-300'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 truncate">
                            {p.fullName}
                          </span>
                          {pendingCount > 0 && (
                            <span className="text-[11px] font-semibold text-amber-800 tabular-nums shrink-0">
                              {pendingCount} New
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 truncate">
                          {pAge !== 'N/A' ? `${pAge} · ` : ''}
                          {p.gender} · <span className="font-mono">{p.mobileNumber}</span>
                        </div>
                        {latestIntake && (
                          <div className="text-[11px] text-slate-500 mt-1 truncate">
                            Latest: {latestIntake.doctorEditedSummary?.mainSymptoms || latestIntake.aiSummary.mainSymptoms}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </aside>

          {/* Patient Clinical Workspace */}
          <main className="lg:col-span-8 space-y-5">
            {notice && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-800">
                {notice}
              </div>
            )}
            {errorMsg && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-700">
                {errorMsg}
              </div>
            )}

            {!selectedPatient ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                <UserRound className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <h3 className="text-base font-bold text-slate-900 mb-1">
                  Select an authorized patient
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Choose a patient from the sidebar to review their AI symptom summaries, severity, medical history, uploaded reports, and conversation transcripts.
                </p>
              </div>
            ) : (
              <>
                {/* Patient Header Card */}
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200">
                    <div className="min-w-0">
                      <h1 className="text-xl font-bold text-slate-900">{selectedPatient.fullName}</h1>
                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>Age {calculateAge(selectedPatient.dateOfBirth)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedPatient.gender}</span>
                        <span aria-hidden="true">·</span>
                        <span>Blood {selectedPatient.bloodGroup || 'N/A'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{selectedPatient.mobileNumber}</span>
                        {selectedPatient.email && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{selectedPatient.email}</span>
                          </>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-1">
                        Patient ID: {selectedPatient.uid}
                      </div>
                    </div>
                    <div className="text-xs text-slate-500 shrink-0 tabular-nums">
                      DOB: <span className="font-mono">{selectedPatient.dateOfBirth || 'N/A'}</span>
                    </div>
                  </div>

                  {/* Workspace Navigation */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-4">
                    {[
                      { id: 'summaries', label: `AI Summaries (${patientIntakes.length})`, icon: ClipboardEdit },
                      { id: 'reports', label: `Reports & PDFs (${patientReports.length + completedIntakes.length})`, icon: FileText },
                      { id: 'consultations', label: `Consultations (${patientAppointments.length})`, icon: Calendar },
                      { id: 'demographics', label: 'Patient Details', icon: UserRound },
                    ].map((tab) => {
                      const Icon = tab.icon;
                      const active = detailTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDetailTab(tab.id as PatientDetailTab)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap min-h-[38px] ${
                            active
                              ? 'bg-blue-700 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* AI Summaries + Doctor Corrections + Audit History */}
                {detailTab === 'summaries' && (
                  <div className="space-y-4">
                    {patientIntakes.length === 0 ? (
                      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                        This patient has not started or completed an AI intake conversation yet.
                      </div>
                    ) : (
                      patientIntakes.map((intake, intakeIdx) => {
                        const activeSummary = intake.doctorEditedSummary || intake.aiSummary;
                        const isEditing = editingIntakeId === intake.id && draftSummary;
                        const isInProgress = intake.consultationStatus === 'in_progress';
                        const showTranscript =
                          showOriginalTranscriptId === intake.id || isInProgress;
                        const isLatest = intakeIdx === 0;

                        return (
                          <div
                            key={intake.id}
                            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-bold text-slate-900">
                                    {isLatest ? 'Latest AI Intake Summary' : 'Previous Patient Record'} ·{' '}
                                    {intake.language.toUpperCase()}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                      isInProgress
                                        ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                        : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    }`}
                                  >
                                    {isInProgress ? 'Live Consultation' : 'Completed'}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 mt-0.5">
                                  Consultation: {formatFirestoreDate(intake.updatedAt || intake.createdAt)} ·{' '}
                                  <span
                                    className={
                                      intake.status === 'reviewed'
                                        ? 'text-emerald-700 font-semibold'
                                        : 'text-amber-700 font-semibold'
                                    }
                                  >
                                    {intake.status === 'reviewed'
                                      ? `Reviewed by ${intake.reviewedByDoctorName}`
                                      : 'Needs Doctor Review'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowOriginalTranscriptId(
                                      showOriginalTranscriptId === intake.id ? null : intake.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                                >
                                  <MessageSquareText className="w-3.5 h-3.5" />
                                  {showOriginalTranscriptId === intake.id
                                    ? 'Hide Conversation'
                                    : `View Conversation (${intake.originalTranscript.length})`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActivePdf(buildIntakeSummaryPdf(intake, selectedPatient))
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  PDF
                                </button>
                                {!isEditing && (
                                  <button
                                    type="button"
                                    onClick={() => beginEditIntake(intake)}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                                  >
                                    <ClipboardEdit className="w-3.5 h-3.5" />
                                    Edit & Review
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Original Transcript (Immutable Conversation Record) */}
                            {showTranscript && (
                              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
                                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                                  <span>
                                    Patient & AI Conversation ({intake.originalTranscript.length} messages)
                                  </span>
                                  <span className="font-normal text-[11px] text-slate-500">
                                    Language: {intake.language.toUpperCase()}
                                  </span>
                                </div>
                                {intake.originalTranscript.length === 0 ? (
                                  <p className="text-xs text-slate-500">No messages recorded yet.</p>
                                ) : (
                                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                                    {intake.originalTranscript.map((turn, idx) => {
                                      const isPatientTurn = turn.role === 'user';
                                      return (
                                        <div
                                          key={idx}
                                          className={`rounded-lg p-2.5 text-xs border ${
                                            isPatientTurn
                                              ? 'bg-blue-50/70 border-blue-200 text-slate-900'
                                              : 'bg-white border-slate-200 text-slate-800'
                                          }`}
                                        >
                                          <div className="flex items-center justify-between gap-2 mb-0.5">
                                            <span className="font-semibold text-blue-950">
                                              {isPatientTurn ? selectedPatient.fullName : 'Medi-Kiosk AI'}
                                            </span>
                                            {turn.timestamp && (
                                              <span className="text-[10px] font-mono text-slate-500">
                                                {formatFirestoreDate(turn.timestamp)}
                                              </span>
                                            )}
                                          </div>
                                          <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
                                            {turn.text}
                                          </p>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {isEditing && draftSummary ? (
                              <div className="space-y-4">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  {(
                                    [
                                      ['mainSymptoms', 'Main Symptoms'],
                                      ['symptomDuration', 'Duration of Symptoms'],
                                      ['symptomSeverity', 'Symptom Severity'],
                                      ['previousMedicalHistory', 'Previous Medical History'],
                                      ['currentMedications', 'Current Medications'],
                                      ['allergies', 'Allergies'],
                                      ['otherRelevantInfo', 'Other Relevant Info'],
                                    ] as Array<[keyof IntakeSummaryData, string]>
                                  ).map(([fieldKey, label]) => (
                                    <div key={fieldKey}>
                                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                                        {label}
                                      </label>
                                      <textarea
                                        rows={2}
                                        value={draftSummary[fieldKey] ?? ''}
                                        onChange={(e) =>
                                          setDraftSummary((prev) =>
                                            prev ? { ...prev, [fieldKey]: e.target.value } : prev
                                          )
                                        }
                                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
                                      />
                                    </div>
                                  ))}
                                </div>

                                <div>
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Doctor Clinical Review Notes
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={draftDoctorNotes}
                                    onChange={(e) => setDraftDoctorNotes(e.target.value)}
                                    placeholder="Enter clinical examination notes or follow-up instructions..."
                                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
                                  />
                                </div>

                                <div>
                                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Edit History Reason (Audit Log)
                                  </label>
                                  <input
                                    type="text"
                                    value={changeReason}
                                    onChange={(e) => setChangeReason(e.target.value)}
                                    placeholder="e.g. Clarified medication dosage and confirmed allergy history"
                                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
                                  />
                                </div>

                                <div className="flex items-center justify-end gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingIntakeId(null);
                                      setDraftSummary(null);
                                    }}
                                    className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingIntakeEdit}
                                    onClick={() => handleSaveIntakeCorrections(intake)}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    {isSavingIntakeEdit ? 'Saving...' : 'Save Corrections & Mark Reviewed'}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-3">
                                {/* Highlighted Symptom Trio */}
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                                  <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                                    <div className="font-semibold text-blue-950 mb-0.5">Symptoms</div>
                                    <div className="text-slate-800 leading-relaxed">
                                      {activeSummary.mainSymptoms}
                                    </div>
                                  </div>
                                  <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                                    <div className="font-semibold text-blue-950 mb-0.5">
                                      Symptom Duration
                                    </div>
                                    <div className="text-slate-800 leading-relaxed">
                                      {activeSummary.symptomDuration}
                                    </div>
                                  </div>
                                  <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                                    <div className="font-semibold text-blue-950 mb-0.5">Severity</div>
                                    <div className="text-slate-800 leading-relaxed">
                                      {activeSummary.symptomSeverity || 'Not specified'}
                                    </div>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                  {[
                                    ['Medical History', activeSummary.previousMedicalHistory],
                                    ['Current Medications', activeSummary.currentMedications],
                                    ['Allergies', activeSummary.allergies],
                                    ['Other Relevant Info', activeSummary.otherRelevantInfo],
                                    ['AI-Organized Intake Notes', activeSummary.clinicalNotes],
                                  ].map(([k, v]) => (
                                    <div key={k} className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                                      <div className="font-semibold text-blue-900 mb-0.5">{k}</div>
                                      <div className="text-slate-700 leading-relaxed">{v}</div>
                                    </div>
                                  ))}
                                </div>

                                <div className="flex items-start gap-2 bg-amber-50/80 border border-amber-200 rounded-lg p-2.5 text-[11px] text-amber-900">
                                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                                  <span>
                                    {activeSummary.disclaimer ||
                                      'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis.'}
                                  </span>
                                </div>

                                {/* Quick Doctor Notes Box */}
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                                  <label className="block text-xs font-semibold text-slate-800">
                                    Doctor Clinical Notes
                                  </label>
                                  <div className="flex flex-col sm:flex-row gap-2">
                                    <input
                                      type="text"
                                      value={quickNotesMap[intake.id] ?? intake.doctorNotes ?? ''}
                                      onChange={(e) =>
                                        setQuickNotesMap((prev) => ({
                                          ...prev,
                                          [intake.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="Add physician clinical notes or next steps..."
                                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:border-blue-600 min-h-[38px]"
                                    />
                                    <button
                                      type="button"
                                      disabled={savingQuickNoteId === intake.id}
                                      onClick={() => handleSaveQuickDoctorNote(intake)}
                                      className="px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap min-h-[38px]"
                                    >
                                      {savingQuickNoteId === intake.id
                                        ? 'Saving...'
                                        : intake.status === 'reviewed'
                                        ? 'Update Notes'
                                        : 'Save Notes & Mark Reviewed'}
                                    </button>
                                  </div>
                                </div>

                                {intake.editHistory && intake.editHistory.length > 0 && (
                                  <div className="pt-2 border-t border-slate-200">
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2">
                                      <History className="w-3.5 h-3.5 text-blue-700" />
                                      <span>Doctor Edit History ({intake.editHistory.length})</span>
                                    </div>
                                    <div className="space-y-1.5">
                                      {intake.editHistory.map((entry, idx) => (
                                        <div
                                          key={idx}
                                          className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2"
                                        >
                                          <span className="font-semibold text-slate-900">
                                            {entry.editedByName}
                                          </span>{' '}
                                          · <span className="font-mono">{formatFirestoreDate(entry.editedAt)}</span> —{' '}
                                          {entry.changeSummary}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* AI Intake PDFs & Uploaded Medical Reports */}
                {detailTab === 'reports' && (
                  <div className="space-y-5">
                    {completedIntakes.length === 0 && patientReports.length === 0 ? (
                      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                        No AI medical summary PDFs or uploaded medical reports available for this patient yet.
                      </div>
                    ) : (
                      <>
                        {completedIntakes.length > 0 && (
                          <div className="space-y-3">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              AI Medical Intake Summary PDFs ({completedIntakes.length})
                            </h3>
                            {completedIntakes.map((intake) => {
                              const activeSummary = intake.doctorEditedSummary || intake.aiSummary;
                              return (
                                <div
                                  key={`pdf_${intake.id}`}
                                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                                >
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                                    <div>
                                      <h4 className="text-sm font-bold text-slate-900">
                                        Clinical Intake Summary PDF · {intake.language.toUpperCase()}
                                      </h4>
                                      <div className="text-xs text-slate-500 mt-0.5">
                                        {formatFirestoreDate(intake.updatedAt || intake.createdAt)} ·{' '}
                                        {intake.status === 'reviewed'
                                          ? `Reviewed by ${intake.reviewedByDoctorName}`
                                          : 'Pending Doctor Review'}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActivePdf(buildIntakeSummaryPdf(intake, selectedPatient))
                                      }
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 self-start sm:self-auto"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                      View / Download PDF
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                      <span className="font-semibold text-blue-900 block">Symptoms</span>
                                      <span className="text-slate-700 line-clamp-2">
                                        {activeSummary.mainSymptoms}
                                      </span>
                                    </div>
                                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                      <span className="font-semibold text-blue-900 block">Duration & Severity</span>
                                      <span className="text-slate-700 line-clamp-2">
                                        {activeSummary.symptomDuration} ·{' '}
                                        {activeSummary.symptomSeverity || 'Not specified'}
                                      </span>
                                    </div>
                                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                      <span className="font-semibold text-blue-900 block">Allergies</span>
                                      <span className="text-slate-700 line-clamp-2">
                                        {activeSummary.allergies}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {patientReports.length > 0 && (
                          <div className="space-y-3">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              Uploaded & Scanned Medical Reports ({patientReports.length})
                            </h3>
                            {patientReports.map((report) => (
                              <div
                                key={report.id}
                                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                                  <div>
                                    <h4 className="text-sm font-bold text-slate-900">{report.title}</h4>
                                    <div className="text-xs text-slate-500 mt-0.5">
                                      {report.reportType.replace(/_/g, ' ')} ·{' '}
                                      {report.facilityName || 'Document'} ·{' '}
                                      {report.reportDate || formatFirestoreDate(report.createdAt)}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {report.serverFileKey && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenOriginalReport(report.serverFileKey)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                        Original File
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActivePdf(buildMedicalReportPdf(report, selectedPatient))
                                      }
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                      View / Download PDF
                                    </button>
                                  </div>
                                </div>

                                {report.vitalsOrLabValues.length > 0 && (
                                  <div className="overflow-x-auto">
                                    <table className="w-full text-xs text-left">
                                      <thead>
                                        <tr className="border-b border-slate-200 text-slate-500">
                                          <th className="py-1.5 pr-3 font-medium">Parameter</th>
                                          <th className="py-1.5 pr-3 font-medium">Result</th>
                                          <th className="py-1.5 font-medium">Reference Range</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {report.vitalsOrLabValues.map((v, i) => (
                                          <tr key={i}>
                                            <td className="py-1.5 pr-3 font-medium text-slate-800">
                                              {v.label}
                                            </td>
                                            <td className="py-1.5 pr-3 font-mono tabular-nums text-blue-800">
                                              {v.value} {v.unit}
                                            </td>
                                            <td className="py-1.5 font-mono text-slate-500">
                                              {v.referenceRange}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}

                                {report.structuredFindings.length > 0 && (
                                  <div className="text-xs text-slate-700">
                                    <span className="font-semibold text-slate-900">Findings: </span>
                                    {report.structuredFindings.join(' · ')}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Consultation History & Appointments */}
                {detailTab === 'consultations' && (
                  <div className="space-y-5">
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Scheduled & Completed Visits ({patientAppointments.length})
                      </h3>
                      {patientAppointments.length === 0 ? (
                        <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                          No consultation appointments scheduled for this patient yet.
                        </div>
                      ) : (
                        patientAppointments.map((appt) => (
                          <div
                            key={appt.id}
                            className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <div className="text-sm font-bold text-slate-900">
                                  {appt.visitType} · {appt.scheduledDate} ({appt.scheduledTime})
                                </div>
                                <div className="text-xs text-slate-500">
                                  Reason: {appt.reason} · Status: {appt.status.toUpperCase()}
                                </div>
                              </div>
                            </div>

                            <div className="space-y-2">
                              <label className="block text-xs font-semibold text-slate-700">
                                Consultation Notes
                              </label>
                              <textarea
                                rows={2}
                                value={consultNotesMap[appt.id] ?? appt.consultationNotes ?? ''}
                                onChange={(e) =>
                                  setConsultNotesMap((prev) => ({
                                    ...prev,
                                    [appt.id]: e.target.value,
                                  }))
                                }
                                placeholder="Record consultation summary and follow-up plan..."
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
                              />
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={savingApptId === appt.id}
                                  onClick={() => handleCompleteAppointment(appt)}
                                  className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-50"
                                >
                                  {savingApptId === appt.id
                                    ? 'Saving...'
                                    : 'Save Consultation Notes & Complete'}
                                </button>
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {patientIntakes.length > 0 && (
                      <div className="space-y-3">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Previous AI Intake Visit Timeline ({patientIntakes.length})
                        </h3>
                        {patientIntakes.map((intake) => {
                          const s = intake.doctorEditedSummary || intake.aiSummary;
                          return (
                            <div
                              key={`visit_${intake.id}`}
                              className="bg-white border border-slate-200 rounded-xl p-4 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-900">
                                  {formatFirestoreDate(intake.updatedAt || intake.createdAt)} ·{' '}
                                  {intake.language.toUpperCase()}
                                </span>
                                <span className="text-slate-500 font-medium">
                                  {intake.status === 'reviewed' ? 'Reviewed' : 'Pending Review'}
                                </span>
                              </div>
                              <div className="text-slate-700">
                                <strong>Symptoms:</strong> {s.mainSymptoms} ({s.symptomDuration} · Severity:{' '}
                                {s.symptomSeverity || 'Not specified'})
                              </div>
                              {intake.doctorNotes && (
                                <div className="text-blue-900">
                                  <strong>Doctor Notes:</strong> {intake.doctorNotes}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Patient Demographics */}
                {detailTab === 'demographics' && (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                    {!editingDemographics ? (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <h3 className="text-base font-bold text-slate-900">Patient Details</h3>
                          <button
                            type="button"
                            onClick={() => startEditDemographics(selectedPatient)}
                            className="px-3.5 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
                          >
                            Edit Patient Details
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                          <div>
                            <span className="text-slate-500 block">Full Name</span>
                            <span className="font-semibold text-slate-900">{selectedPatient.fullName}</span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Patient ID</span>
                            <span className="font-semibold font-mono text-slate-900">
                              {selectedPatient.uid}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Mobile Number</span>
                            <span className="font-semibold font-mono text-slate-900">
                              {selectedPatient.mobileNumber}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Email ID</span>
                            <span className="font-semibold text-slate-900">
                              {selectedPatient.email || 'Not provided'}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Age & Date of Birth</span>
                            <span className="font-semibold font-mono text-slate-900">
                              {calculateAge(selectedPatient.dateOfBirth)} ({selectedPatient.dateOfBirth || 'Not specified'})
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Gender & Blood Group</span>
                            <span className="font-semibold text-slate-900">
                              {selectedPatient.gender} · {selectedPatient.bloodGroup || 'Unknown'}
                            </span>
                          </div>
                          <div className="sm:col-span-2">
                            <span className="text-slate-500 block">Emergency Contact</span>
                            <span className="font-semibold text-slate-900">
                              {selectedPatient.emergencyContact || 'Not specified'}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleSaveDemographics} className="space-y-4">
                        <h3 className="text-base font-bold text-slate-900">Edit Patient Details</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                            <input
                              type="text"
                              required
                              value={demoName}
                              onChange={(e) => setDemoName(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
                            <input
                              type="text"
                              required
                              value={demoMobile}
                              onChange={(e) => setDemoMobile(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Date of Birth</label>
                            <input
                              type="date"
                              value={demoDob}
                              onChange={(e) => setDemoDob(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
                            <select
                              value={demoGender}
                              onChange={(e) => setDemoGender(e.target.value as GenderOption)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                            >
                              <option value="Female">Female</option>
                              <option value="Male">Male</option>
                              <option value="Other">Other</option>
                              <option value="Prefer not to say">Prefer not to say</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Blood Group</label>
                            <input
                              type="text"
                              value={demoBlood}
                              onChange={(e) => setDemoBlood(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Emergency Contact</label>
                            <input
                              type="text"
                              value={demoEmergency}
                              onChange={(e) => setDemoEmergency(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingDemographics(false)}
                            className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={isSavingDemographics}
                            className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800"
                          >
                            {isSavingDemographics ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </>
            )}
          </main>
        </div>
      </div>

      <PdfPreviewModal pdf={activePdf} onClose={() => setActivePdf(null)} />
    </div>
  );
}
