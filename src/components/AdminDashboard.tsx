import { useMemo, useState } from 'react';
import logoEmblem from '../assets/images/logo_medikiosk_emblem_1796125139593.jpg';
import {
  Building2,
  CheckCircle2,
  Clock,
  FileBadge2,
  Loader2,
  LogOut,
  Mail,
  Search,
  ShieldCheck,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import {
  formatFirestoreDate,
  logoutUser,
  updateDoctorVerificationStatus,
} from '../lib/firebase';
import type { DoctorPrivate, VerificationStatus } from '../types/medikiosk';

interface AdminDashboardProps {
  adminEmail: string;
  doctors: DoctorPrivate[];
  onBackHome: () => void;
  canSwitchToDoctor?: boolean;
  onSwitchToDoctor?: () => void;
  canSwitchToPatient?: boolean;
  onSwitchToPatient?: () => void;
}

type StatusFilter = 'all' | VerificationStatus;

export function AdminDashboard({
  adminEmail,
  doctors,
  onBackHome,
  canSwitchToDoctor,
  onSwitchToDoctor,
  canSwitchToPatient,
  onSwitchToPatient,
}: AdminDashboardProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const counts = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let rejected = 0;
    for (const d of doctors) {
      if (d.verificationStatus === 'pending') pending += 1;
      else if (d.verificationStatus === 'verified') verified += 1;
      else if (d.verificationStatus === 'rejected') rejected += 1;
    }
    return {
      total: doctors.length,
      pending,
      verified,
      rejected,
    };
  }, [doctors]);

  const filteredDoctors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const statusPriority: Record<VerificationStatus, number> = {
      pending: 0,
      verified: 1,
      rejected: 2,
    };

    return [...doctors]
      .filter((d) => (statusFilter === 'all' ? true : d.verificationStatus === statusFilter))
      .filter((d) => {
        if (!q) return true;
        return (
          d.fullName.toLowerCase().includes(q) ||
          d.email.toLowerCase().includes(q) ||
          d.specialisation.toLowerCase().includes(q) ||
          d.qualification.toLowerCase().includes(q) ||
          d.licenseNumber.toLowerCase().includes(q) ||
          d.hospitalName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => statusPriority[a.verificationStatus] - statusPriority[b.verificationStatus]);
  }, [doctors, searchQuery, statusFilter]);

  const handleDecision = async (
    doctor: DoctorPrivate,
    nextStatus: 'verified' | 'rejected'
  ) => {
    setUpdatingId(doctor.uid);
    setErrorMsg(null);
    setNotice(null);

    try {
      await updateDoctorVerificationStatus(doctor, nextStatus);
      setNotice(
        nextStatus === 'verified'
          ? `${doctor.fullName} has been approved. They can now sign in with their email and password to access the Doctor Dashboard.`
          : `${doctor.fullName} has been marked as rejected and cannot access patient records.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to update doctor verification status. Please verify your admin permissions.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-2 text-blue-900 font-bold text-base sm:text-lg whitespace-nowrap"
          >
            <img
              src={logoEmblem}
              alt="Medi-Kiosk"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-slate-200"
            />
            <span>Medi-Kiosk</span>
          </button>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-md">
            <ShieldCheck className="w-3.5 h-3.5" />
            Administrator Approval Portal
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {canSwitchToDoctor && onSwitchToDoctor && (
            <button
              type="button"
              onClick={onSwitchToDoctor}
              className="hidden sm:inline-flex px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
            >
              Doctor View
            </button>
          )}
          {canSwitchToPatient && onSwitchToPatient && (
            <button
              type="button"
              onClick={onSwitchToPatient}
              className="hidden sm:inline-flex px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Patient View
            </button>
          )}
          <span className="hidden md:inline text-xs text-slate-500">{adminEmail}</span>
          <button
            type="button"
            onClick={onBackHome}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => logoutUser()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Doctor Verification & Approval Queue
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Review medical credentials submitted by registering doctors. Approved doctors gain access to their Doctor Dashboard and authorized patient records.
          </p>
        </div>

        {/* Metrics Summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-amber-800">Pending Approval</div>
            <div className="text-2xl font-bold text-amber-950 mt-1 tabular-nums">
              {counts.pending}
            </div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-emerald-800">Approved Doctors</div>
            <div className="text-2xl font-bold text-emerald-950 mt-1 tabular-nums">
              {counts.verified}
            </div>
          </div>
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-rose-800">Rejected</div>
            <div className="text-2xl font-bold text-rose-950 mt-1 tabular-nums">
              {counts.rejected}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-600">Total Registered</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {counts.total}
            </div>
          </div>
        </div>

        {notice && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs sm:text-sm font-medium text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs sm:text-sm font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
            {(
              [
                { id: 'pending', label: `Pending (${counts.pending})` },
                { id: 'all', label: `All (${counts.total})` },
                { id: 'verified', label: `Approved (${counts.verified})` },
                { id: 'rejected', label: `Rejected (${counts.rejected})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-white text-blue-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, license, or specialty..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs sm:text-sm focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        {/* Doctors Queue */}
        {filteredDoctors.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <Stethoscope className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {statusFilter === 'pending'
                ? 'No pending doctor applications'
                : 'No doctor accounts match your filter'}
            </div>
            <p className="text-xs text-slate-500">
              {statusFilter === 'pending'
                ? 'New doctor registrations will appear here for review. Switch to "All" to view approved or rejected doctors.'
                : 'Try clearing the search box or switching status tabs.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredDoctors.map((docItem) => {
              const isPending = docItem.verificationStatus === 'pending';
              const isVerified = docItem.verificationStatus === 'verified';
              const isRejected = docItem.verificationStatus === 'rejected';
              const isBusy = updatingId === docItem.uid;

              return (
                <div
                  key={docItem.uid}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-base font-bold text-slate-900">
                        {docItem.fullName}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                          isVerified
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : isRejected
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {isVerified ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approved
                          </>
                        ) : isRejected ? (
                          <>
                            <XCircle className="w-3.5 h-3.5" />
                            Rejected
                          </>
                        ) : (
                          <>
                            <Clock className="w-3.5 h-3.5" />
                            Pending Verification
                          </>
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{docItem.email}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Stethoscope className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>
                          {docItem.qualification} · {docItem.specialisation}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <FileBadge2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono">{docItem.licenseNumber}</span>
                      </div>
                      <div className="flex items-center gap-1.5 sm:col-span-2">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{docItem.hospitalName || 'Medi-Kiosk Clinical Network'}</span>
                      </div>
                      <div className="text-slate-500">
                        Registered: {formatFirestoreDate(docItem.createdAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                    {!isVerified && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(docItem, 'verified')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 transition-colors min-h-[40px] disabled:opacity-60"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {isPending ? 'Approve Doctor' : 'Approve Account'}
                      </button>
                    )}

                    {!isRejected && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecision(docItem, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-rose-300 text-rose-700 text-xs font-semibold rounded-lg hover:bg-rose-50 transition-colors min-h-[40px] disabled:opacity-60"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        {isPending ? 'Reject' : 'Revoke / Reject'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
