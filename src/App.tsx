import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthPortal } from './components/AuthPortal';
import { DoctorDashboard } from './components/DoctorDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomePage } from './components/HomePage';
import { PatientDashboard } from './components/PatientDashboard';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  testFirestoreConnection,
} from './lib/firebase';
import type {
  AppointmentRecord,
  DoctorPrivate,
  DoctorPublic,
  IntakeRecord,
  MedicalReportRecord,
  PatientProfile,
} from './types/medikiosk';

type AppView =
  | 'home'
  | 'auth'
  | 'patient_dashboard'
  | 'doctor_dashboard'
  | 'admin_dashboard';

function formatSnapshotError(error: unknown, scope: string): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.toLowerCase().includes('permission')) {
    return `Access restricted while loading ${scope}. Please sign out and sign back in or verify account permissions.`;
  }
  return `Unable to sync ${scope}: ${msg}`;
}

function MediKioskApp() {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [view, setView] = useState<AppView>('home');
  const [authInitialRole, setAuthInitialRole] = useState<'patient' | 'doctor' | 'admin'>('patient');

  const [patientProfile, setPatientProfile] = useState<PatientProfile | null>(null);
  const [doctorProfile, setDoctorProfile] = useState<DoctorPrivate | null>(null);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [verifiedDoctors, setVerifiedDoctors] = useState<DoctorPublic[]>([]);
  const [allDoctorsAdmin, setAllDoctorsAdmin] = useState<DoctorPrivate[]>([]);
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);

  // Patient-scoped collections
  const [myIntakes, setMyIntakes] = useState<IntakeRecord[]>([]);
  const [myReports, setMyReports] = useState<MedicalReportRecord[]>([]);
  const [myAppointments, setMyAppointments] = useState<AppointmentRecord[]>([]);
  const [isLoadingPatientData, setIsLoadingPatientData] = useState(false);
  const [patientDataError, setPatientDataError] = useState<string | null>(null);

  // Doctor-scoped collections (authorized patients)
  const [docPatients, setDocPatients] = useState<PatientProfile[]>([]);
  const [docIntakes, setDocIntakes] = useState<IntakeRecord[]>([]);
  const [docReports, setDocReports] = useState<MedicalReportRecord[]>([]);
  const [docAppointments, setDocAppointments] = useState<AppointmentRecord[]>([]);
  const [isLoadingDoctorData, setIsLoadingDoctorData] = useState(false);
  const [doctorDataError, setDoctorDataError] = useState<string | null>(null);
  const [doctorLastSyncedAt, setDoctorLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    testFirestoreConnection();
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        setPatientProfile(null);
        setDoctorProfile(null);
        setIsAdminUser(false);
        setMyIntakes([]);
        setMyReports([]);
        setMyAppointments([]);
        setPatientDataError(null);
        setDocPatients([]);
        setDocIntakes([]);
        setDocReports([]);
        setDocAppointments([]);
        setDoctorDataError(null);
        setDoctorLastSyncedAt(null);
        setAllDoctorsAdmin([]);
      }
    });
    return () => unsubscribe();
  }, []);

  // Load user's Patient / Doctor / Admin status & verified doctor directory once authenticated
  useEffect(() => {
    if (!authReady || !authUser) return;

    let cancelled = false;
    let unsubAdminDocs = () => {};
    setIsLoadingProfile(true);

    const loadProfilesAndRole = async () => {
      try {
        const pSnap = await getDoc(doc(db, 'patients', authUser.uid));
        if (!cancelled) {
          setPatientProfile(pSnap.exists() ? (pSnap.data() as PatientProfile) : null);
        }
      } catch (error) {
        console.error('Patient profile load error:', error);
      }

      try {
        const dSnap = await getDoc(doc(db, 'doctors', authUser.uid));
        if (!cancelled) {
          setDoctorProfile(dSnap.exists() ? (dSnap.data() as DoctorPrivate) : null);
        }
      } catch (error) {
        console.error('Doctor profile load error:', error);
      }

      let resolvedAdmin =
        Boolean(authUser.emailVerified) &&
        authUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

      if (!resolvedAdmin && authUser.emailVerified) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', authUser.uid));
          if (adminSnap.exists()) {
            resolvedAdmin = true;
          }
        } catch {
          // Not an admin record
        }
      }

      if (!cancelled) {
        setIsAdminUser(resolvedAdmin);
        setIsLoadingProfile(false);

        if (resolvedAdmin) {
          unsubAdminDocs = onSnapshot(
            query(collection(db, 'doctors'), limit(100)),
            (snap) => {
              setAllDoctorsAdmin(snap.docs.map((d) => d.data() as DoctorPrivate));
            },
            (error) => console.error('Admin doctors list error:', error)
          );
        } else {
          setAllDoctorsAdmin([]);
        }
      }
    };

    void loadProfilesAndRole();

    const unsubVerifiedDocs = onSnapshot(
      query(collection(db, 'doctors_public'), where('verificationStatus', '==', 'verified')),
      (snap) => {
        setVerifiedDoctors(snap.docs.map((d) => d.data() as DoctorPublic));
      },
      (error) => console.error('Verified doctors directory error:', error)
    );

    const unsubOwnDoc = onSnapshot(
      doc(db, 'doctors', authUser.uid),
      (snap) => {
        setDoctorProfile(snap.exists() ? (snap.data() as DoctorPrivate) : null);
      },
      (error) => console.error('Own doctor snapshot error:', error)
    );

    return () => {
      cancelled = true;
      unsubVerifiedDocs();
      unsubOwnDoc();
      unsubAdminDocs();
    };
  }, [authReady, authUser]);

  // Subscribe to patient's own intakes, reports, appointments
  useEffect(() => {
    if (!authReady || !authUser || !patientProfile) return;

    setIsLoadingPatientData(true);
    setPatientDataError(null);
    let pendingLoaded = 3;
    const markLoaded = () => {
      pendingLoaded -= 1;
      if (pendingLoaded <= 0) {
        setIsLoadingPatientData(false);
      }
    };

    const unsubIntakes = onSnapshot(
      query(collection(db, 'intakes'), where('patientId', '==', authUser.uid)),
      (snap) => {
        setMyIntakes(snap.docs.map((d) => d.data() as IntakeRecord));
        markLoaded();
      },
      (error) => {
        setPatientDataError(formatSnapshotError(error, 'intake summaries'));
        setIsLoadingPatientData(false);
      }
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'reports'), where('patientId', '==', authUser.uid)),
      (snap) => {
        setMyReports(snap.docs.map((d) => d.data() as MedicalReportRecord));
        markLoaded();
      },
      (error) => {
        setPatientDataError(formatSnapshotError(error, 'medical reports'));
        setIsLoadingPatientData(false);
      }
    );

    const unsubAppts = onSnapshot(
      query(collection(db, 'appointments'), where('patientId', '==', authUser.uid)),
      (snap) => {
        setMyAppointments(snap.docs.map((d) => d.data() as AppointmentRecord));
        markLoaded();
      },
      (error) => {
        setPatientDataError(formatSnapshotError(error, 'appointments'));
        setIsLoadingPatientData(false);
      }
    );

    return () => {
      unsubIntakes();
      unsubReports();
      unsubAppts();
    };
  }, [authReady, authUser, patientProfile?.uid]);

  // Subscribe to verified doctor's authorized patients & records
  useEffect(() => {
    if (!authReady || !authUser || doctorProfile?.verificationStatus !== 'verified') {
      return;
    }

    setIsLoadingDoctorData(true);
    setDoctorDataError(null);
    let pendingLoaded = 4;
    const markLoaded = () => {
      pendingLoaded -= 1;
      if (pendingLoaded <= 0) {
        setIsLoadingDoctorData(false);
        setDoctorLastSyncedAt(new Date().toISOString());
      }
    };

    const unsubPatients = onSnapshot(
      query(collection(db, 'patients'), where('authorizedDoctorIds', 'array-contains', authUser.uid)),
      (snap) => {
        setDocPatients(snap.docs.map((d) => d.data() as PatientProfile));
        markLoaded();
      },
      (error) => {
        setDoctorDataError(formatSnapshotError(error, 'authorized patients'));
        setIsLoadingDoctorData(false);
      }
    );

    const unsubIntakes = onSnapshot(
      query(collection(db, 'intakes'), where('authorizedDoctorIds', 'array-contains', authUser.uid)),
      (snap) => {
        setDocIntakes(snap.docs.map((d) => d.data() as IntakeRecord));
        markLoaded();
      },
      (error) => {
        setDoctorDataError(formatSnapshotError(error, 'patient AI summaries'));
        setIsLoadingDoctorData(false);
      }
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'reports'), where('authorizedDoctorIds', 'array-contains', authUser.uid)),
      (snap) => {
        setDocReports(snap.docs.map((d) => d.data() as MedicalReportRecord));
        markLoaded();
      },
      (error) => {
        setDoctorDataError(formatSnapshotError(error, 'patient reports'));
        setIsLoadingDoctorData(false);
      }
    );

    const unsubAppts = onSnapshot(
      query(collection(db, 'appointments'), where('authorizedDoctorIds', 'array-contains', authUser.uid)),
      (snap) => {
        setDocAppointments(snap.docs.map((d) => d.data() as AppointmentRecord));
        markLoaded();
      },
      (error) => {
        setDoctorDataError(formatSnapshotError(error, 'consultations'));
        setIsLoadingDoctorData(false);
      }
    );

    return () => {
      unsubPatients();
      unsubIntakes();
      unsubReports();
      unsubAppts();
    };
  }, [authReady, authUser, doctorProfile?.verificationStatus]);

  const handleRefreshDoctorData = useCallback(async () => {
    if (!authUser || doctorProfile?.verificationStatus !== 'verified') return;
    setIsLoadingDoctorData(true);
    setDoctorDataError(null);
    try {
      const [pSnap, iSnap, rSnap, aSnap] = await Promise.all([
        getDocs(query(collection(db, 'patients'), where('authorizedDoctorIds', 'array-contains', authUser.uid))),
        getDocs(query(collection(db, 'intakes'), where('authorizedDoctorIds', 'array-contains', authUser.uid))),
        getDocs(query(collection(db, 'reports'), where('authorizedDoctorIds', 'array-contains', authUser.uid))),
        getDocs(query(collection(db, 'appointments'), where('authorizedDoctorIds', 'array-contains', authUser.uid))),
      ]);
      setDocPatients(pSnap.docs.map((d) => d.data() as PatientProfile));
      setDocIntakes(iSnap.docs.map((d) => d.data() as IntakeRecord));
      setDocReports(rSnap.docs.map((d) => d.data() as MedicalReportRecord));
      setDocAppointments(aSnap.docs.map((d) => d.data() as AppointmentRecord));
      setDoctorLastSyncedAt(new Date().toISOString());
    } catch (error) {
      setDoctorDataError(formatSnapshotError(error, 'doctor dashboard records'));
    } finally {
      setIsLoadingDoctorData(false);
    }
  }, [authUser, doctorProfile?.verificationStatus]);

  const handleSelectRoleFromHome = (role: 'patient' | 'doctor' | 'admin') => {
    setAuthInitialRole(role);
    if (authUser && role === 'patient' && patientProfile) {
      setView('patient_dashboard');
      return;
    }
    if (
      authUser &&
      role === 'doctor' &&
      doctorProfile?.verificationStatus === 'verified'
    ) {
      setView('doctor_dashboard');
      return;
    }
    if (authUser && role === 'admin' && isAdminUser) {
      setView('admin_dashboard');
      return;
    }
    setView('auth');
  };

  if (!authReady || (authUser && isLoadingProfile && view !== 'home')) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <Loader2 className="w-8 h-8 text-blue-700 animate-spin mb-3" />
        <p className="text-sm font-medium text-slate-600">Loading Medi-Kiosk...</p>
      </div>
    );
  }

  if (view === 'patient_dashboard' && patientProfile) {
    return (
      <PatientDashboard
        patient={patientProfile}
        intakes={myIntakes}
        reports={myReports}
        appointments={myAppointments}
        verifiedDoctors={verifiedDoctors}
        isLoadingData={isLoadingPatientData}
        dataError={patientDataError}
        onProfileUpdated={(updated) => setPatientProfile(updated)}
        onIntakeAdded={(intake) =>
          setMyIntakes((prev) =>
            prev.some((i) => i.id === intake.id)
              ? prev.map((i) => (i.id === intake.id ? intake : i))
              : [intake, ...prev]
          )
        }
        onReportAdded={(report) =>
          setMyReports((prev) => (prev.some((r) => r.id === report.id) ? prev : [report, ...prev]))
        }
        onAppointmentAdded={(appt) =>
          setMyAppointments((prev) => (prev.some((a) => a.id === appt.id) ? prev : [appt, ...prev]))
        }
        onAppointmentUpdated={(apptId, patch) =>
          setMyAppointments((prev) =>
            prev.map((a) => (a.id === apptId ? { ...a, ...patch } : a))
          )
        }
        onBackHome={() => setView('home')}
        canSwitchToDoctor={doctorProfile?.verificationStatus === 'verified'}
        onSwitchToDoctor={() => setView('doctor_dashboard')}
      />
    );
  }

  if (view === 'doctor_dashboard' && doctorProfile?.verificationStatus === 'verified') {
    return (
      <DoctorDashboard
        doctor={doctorProfile}
        patients={docPatients}
        intakes={docIntakes}
        reports={docReports}
        appointments={docAppointments}
        isLoadingData={isLoadingDoctorData}
        dataError={doctorDataError}
        lastSyncedAt={doctorLastSyncedAt}
        onRefreshData={handleRefreshDoctorData}
        onBackHome={() => setView('home')}
        canSwitchToPatient={Boolean(patientProfile)}
        onSwitchToPatient={() => setView('patient_dashboard')}
      />
    );
  }

  if (view === 'admin_dashboard' && authUser && isAdminUser) {
    return (
      <AdminDashboard
        adminEmail={authUser.email || BOOTSTRAPPED_ADMIN_EMAIL}
        doctors={allDoctorsAdmin}
        onBackHome={() => setView('home')}
        canSwitchToDoctor={doctorProfile?.verificationStatus === 'verified'}
        onSwitchToDoctor={() => setView('doctor_dashboard')}
        canSwitchToPatient={Boolean(patientProfile)}
        onSwitchToPatient={() => setView('patient_dashboard')}
      />
    );
  }

  if (view === 'auth') {
    return (
      <AuthPortal
        initialMode={authInitialRole}
        authUser={authUser}
        isAdminUser={isAdminUser}
        isLoadingProfile={isLoadingProfile}
        existingPatient={patientProfile}
        existingDoctor={doctorProfile}
        verifiedDoctors={verifiedDoctors}
        allDoctorsForAdmin={allDoctorsAdmin}
        onBackHome={() => setView('home')}
        onPatientRegistered={(profile) => {
          setPatientProfile(profile);
          setView('patient_dashboard');
        }}
        onDoctorRegistered={(docProf) => {
          setDoctorProfile(docProf);
        }}
        onOpenDoctorDashboard={() => setView('doctor_dashboard')}
        onOpenPatientDashboard={() => setView('patient_dashboard')}
        onOpenAdminDashboard={() => setView('admin_dashboard')}
        onRefreshAuthUser={(refreshedUser) => {
          setAuthUser(refreshedUser);
        }}
      />
    );
  }

  const currentRoleLabel = isAdminUser
    ? 'Admin Portal'
    : doctorProfile?.verificationStatus === 'verified'
    ? 'Doctor Portal'
    : patientProfile
    ? 'Patient Portal'
    : 'Portal';

  return (
    <HomePage
      onSelectRole={handleSelectRoleFromHome}
      isAuthenticated={Boolean(
        authUser && (isAdminUser || patientProfile || doctorProfile?.verificationStatus === 'verified')
      )}
      currentRoleLabel={currentRoleLabel}
      onContinueToPortal={() => {
        if (isAdminUser) {
          setView('admin_dashboard');
        } else if (doctorProfile?.verificationStatus === 'verified') {
          setView('doctor_dashboard');
        } else if (patientProfile) {
          setView('patient_dashboard');
        } else {
          setView('auth');
        }
      }}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MediKioskApp />
    </ErrorBoundary>
  );
}
