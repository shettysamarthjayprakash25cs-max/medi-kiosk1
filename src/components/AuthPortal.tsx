import { useEffect, useState, type FormEvent } from 'react';
import { type User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  UserRound,
  XCircle,
} from 'lucide-react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  FIREBASE_PROJECT_ID,
  handleFirestoreError,
  logoutUser,
  normalizeAuthIdentifier,
  OperationType,
  registerWithEmailOrMobile,
  reloadCurrentUser,
  sendAdminVerificationEmail,
  signInWithEmailOrMobile,
  signInWithGoogle,
  updateDoctorVerificationStatus,
} from '../lib/firebase';
import type {
  DoctorPrivate,
  DoctorPublic,
  GenderOption,
  LanguageCode,
  PatientProfile,
} from '../types/medikiosk';

interface AuthPortalProps {
  initialMode: 'patient' | 'doctor' | 'admin';
  authUser: User | null;
  isAdminUser: boolean;
  isLoadingProfile: boolean;
  existingPatient: PatientProfile | null;
  existingDoctor: DoctorPrivate | null;
  verifiedDoctors: DoctorPublic[];
  allDoctorsForAdmin: DoctorPrivate[];
  onBackHome: () => void;
  onPatientRegistered: (profile: PatientProfile) => void;
  onDoctorRegistered: (doctor: DoctorPrivate) => void;
  onOpenDoctorDashboard: () => void;
  onOpenPatientDashboard: () => void;
  onOpenAdminDashboard: () => void;
  onRefreshAuthUser: (user: User | null) => void;
}

export function AuthPortal({
  initialMode,
  authUser,
  isAdminUser,
  isLoadingProfile,
  existingPatient,
  existingDoctor,
  verifiedDoctors,
  allDoctorsForAdmin,
  onBackHome,
  onPatientRegistered,
  onDoctorRegistered,
  onOpenDoctorDashboard,
  onOpenPatientDashboard,
  onOpenAdminDashboard,
  onRefreshAuthUser,
}: AuthPortalProps) {
  const [roleTab, setRoleTab] = useState<'patient' | 'doctor' | 'admin'>(initialMode);
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [needsEmailProviderSetup, setNeedsEmailProviderSetup] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [pendingRedirectRole, setPendingRedirectRole] = useState<'patient' | 'doctor' | 'admin' | null>(null);
  const [isSendingVerifyEmail, setIsSendingVerifyEmail] = useState(false);

  // Simple Email / Mobile Sign-In state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Patient registration state
  const [pName, setPName] = useState(authUser?.displayName || '');
  const [pMobile, setPMobile] = useState('');
  const [pEmail, setPEmail] = useState(authUser?.email || '');
  const [pPassword, setPPassword] = useState('');
  const [pDob, setPDob] = useState('');
  const [pGender, setPGender] = useState<GenderOption>('Female');
  const [pBloodGroup, setPBloodGroup] = useState('O+');
  const [pEmergency, setPEmergency] = useState('');
  const [pLang, setPLang] = useState<LanguageCode>('en');
  const [pConsent, setPConsent] = useState(false);
  const [pAuthorizedDoctorIds, setPAuthorizedDoctorIds] = useState<string[]>([]);

  // Doctor registration state
  const [dName, setDName] = useState(authUser?.displayName || '');
  const [dEmail, setDEmail] = useState(authUser?.email || '');
  const [dMobile, setDMobile] = useState('');
  const [dPassword, setDPassword] = useState('');
  const [dQualification, setDQualification] = useState('');
  const [dSpecialisation, setDSpecialisation] = useState('');
  const [dLicense, setDLicense] = useState('');
  const [dHospital, setDHospital] = useState('Medi-Kiosk Clinical Network');

  const pendingDoctorsCount = allDoctorsForAdmin.filter(
    (d) => d.verificationStatus === 'pending'
  ).length;

  const isUnverifiedBootstrappedAdmin =
    Boolean(authUser) &&
    !authUser?.emailVerified &&
    authUser?.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  // Auto-open dashboard immediately after a fresh Sign-In when account is ready & approved
  useEffect(() => {
    if (!authUser || isLoadingProfile || !pendingRedirectRole) return;

    if (pendingRedirectRole === 'doctor') {
      if (existingDoctor?.verificationStatus === 'verified') {
        setPendingRedirectRole(null);
        onOpenDoctorDashboard();
      } else {
        setPendingRedirectRole(null);
      }
    } else if (pendingRedirectRole === 'patient') {
      if (existingPatient) {
        setPendingRedirectRole(null);
        onOpenPatientDashboard();
      } else {
        setPendingRedirectRole(null);
      }
    } else if (pendingRedirectRole === 'admin') {
      if (isAdminUser) {
        setPendingRedirectRole(null);
        onOpenAdminDashboard();
      } else {
        setPendingRedirectRole(null);
      }
    }
  }, [
    authUser,
    existingDoctor,
    existingPatient,
    isAdminUser,
    isLoadingProfile,
    onOpenAdminDashboard,
    onOpenDoctorDashboard,
    onOpenPatientDashboard,
    pendingRedirectRole,
  ]);

  const formatFirebaseAuthError = (err: unknown): string => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('auth/operation-not-allowed')) {
      setNeedsEmailProviderSetup(true);
      return 'Email/Mobile sign-in is not enabled in Firebase Console yet. Enable Email/Password below or use Continue with Google.';
    }
    if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
      return 'Incorrect Email/Mobile or Password. Please check and try again.';
    }
    if (msg.includes('auth/user-not-found')) {
      return 'No account found for this Email or Mobile number. Tap New Account to register.';
    }
    if (msg.includes('auth/email-already-in-use')) {
      return 'An account with this Email or Mobile number already exists. Please use Sign In instead.';
    }
    if (msg.includes('auth/weak-password')) {
      return 'Please enter a Password or PIN of at least 6 characters.';
    }
    if (msg.includes('auth/popup-blocked') || msg.includes('auth/cancelled-popup-request')) {
      return 'Your mobile browser blocked the Google popup. Use Email or Mobile Number login above, or allow popups.';
    }
    if (msg.includes('auth/unauthorized-domain')) {
      return 'This domain is not authorized for Google popup sign-in yet. Use Email or Mobile Number login above or add this domain in Firebase Auth settings.';
    }
    return msg;
  };

  const handleSimpleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setNeedsEmailProviderSetup(false);

    const trimmedId = loginIdentifier.trim();
    if (!trimmedId) {
      setErrorMsg('Please enter your Email ID or Mobile Number.');
      return;
    }
    if (roleTab === 'admin' && !trimmedId.includes('@')) {
      setErrorMsg('Please enter the administrator Email ID.');
      return;
    }
    if (!trimmedId.includes('@') && trimmedId.replace(/\D/g, '').length < 6) {
      setErrorMsg('Please enter a valid Email ID or 10-digit Mobile Number.');
      return;
    }
    if (loginPassword.length < 6) {
      setErrorMsg('Password / PIN must be at least 6 characters.');
      return;
    }

    setIsSigningIn(true);
    try {
      setPendingRedirectRole(roleTab);
      await signInWithEmailOrMobile(trimmedId, loginPassword);
    } catch (err) {
      setPendingRedirectRole(null);
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setNeedsEmailProviderSetup(false);
    setIsSigningIn(true);
    try {
      setPendingRedirectRole(roleTab);
      const user = await signInWithGoogle();
      setPName((prev) => prev || user.displayName || '');
      setPEmail((prev) => prev || user.email || '');
      setDName((prev) => prev || user.displayName || '');
      setDEmail((prev) => prev || user.email || '');
    } catch (err) {
      setPendingRedirectRole(null);
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSendAdminVerificationEmail = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSendingVerifyEmail(true);
    try {
      await sendAdminVerificationEmail();
      setInfoMsg(
        `Verification link sent to ${authUser?.email}. Open the link in your inbox, then click "Refresh Verification Status".`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setIsSendingVerifyEmail(false);
    }
  };

  const handleRefreshVerificationStatus = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSendingVerifyEmail(true);
    try {
      const refreshed = await reloadCurrentUser();
      onRefreshAuthUser(refreshed);
      if (refreshed?.emailVerified) {
        setInfoMsg('Email verified! Opening Admin Approval Portal...');
        onOpenAdminDashboard();
      } else {
        setErrorMsg('Email is still unverified. Please click the link in your inbox or use Continue with Google.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to refresh status.');
    } finally {
      setIsSendingVerifyEmail(false);
    }
  };

  const handlePatientSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setNeedsEmailProviderSetup(false);

    if (!pConsent) {
      setErrorMsg('Patient consent is required before collecting or storing medical information.');
      return;
    }
    if (pName.trim().length < 2 || pMobile.trim().length < 6) {
      setErrorMsg('Please enter your full name and a valid mobile number.');
      return;
    }

    setIsSubmitting(true);
    try {
      let activeUser = authUser;
      if (!activeUser) {
        const primaryIdentifier = pEmail.trim() || pMobile.trim();
        if (pPassword.length < 6) {
          setErrorMsg('Please set a Password or 6-digit PIN to secure your account.');
          setIsSubmitting(false);
          return;
        }
        activeUser = await registerWithEmailOrMobile(primaryIdentifier, pPassword);
      }

      const uid = activeUser.uid;
      const resolvedEmail =
        pEmail.trim() ||
        activeUser.email ||
        normalizeAuthIdentifier(pMobile).authEmail;

      const consentTimestamp = new Date().toISOString();
      const patientDoc: PatientProfile = {
        uid,
        fullName: pName.trim().slice(0, 120),
        mobileNumber: pMobile.trim().slice(0, 24),
        email: resolvedEmail.slice(0, 200),
        dateOfBirth: pDob.trim().slice(0, 20),
        gender: pGender,
        bloodGroup: pBloodGroup.trim().slice(0, 12),
        emergencyContact: pEmergency.trim().slice(0, 120),
        preferredLanguage: pLang,
        consentGiven: true,
        consentTimestamp,
        authorizedDoctorIds: pAuthorizedDoctorIds.slice(0, 10),
        isDemo: false,
        createdBy: uid,
      };

      const existingUserSnap = await getDoc(doc(db, 'users', uid));
      const batch = writeBatch(db);
      if (!existingUserSnap.exists()) {
        batch.set(doc(db, 'users', uid), {
          uid,
          role: 'patient',
          displayName: patientDoc.fullName,
          email: patientDoc.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'patients', uid), {
        ...patientDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onPatientRegistered(patientDoc);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('auth/')) {
        setErrorMsg(formatFirebaseAuthError(error));
      } else {
        handleFirestoreError(error, OperationType.CREATE, 'patients/register');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDoctorSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setNeedsEmailProviderSetup(false);

    if (
      dName.trim().length < 2 ||
      dQualification.trim().length < 2 ||
      dSpecialisation.trim().length < 2 ||
      dLicense.trim().length < 3
    ) {
      setErrorMsg('Please fill in your name, qualification, specialisation, and license number.');
      return;
    }

    setIsSubmitting(true);
    try {
      let activeUser = authUser;
      if (!activeUser) {
        const primaryIdentifier = dEmail.trim() || dMobile.trim();
        if (!primaryIdentifier) {
          setErrorMsg('Please enter an Email ID or Mobile Number.');
          setIsSubmitting(false);
          return;
        }
        if (dPassword.length < 6) {
          setErrorMsg('Please set a Password or 6-digit PIN (minimum 6 characters).');
          setIsSubmitting(false);
          return;
        }
        activeUser = await registerWithEmailOrMobile(primaryIdentifier, dPassword);
      }

      const uid = activeUser.uid;
      const resolvedEmail =
        dEmail.trim() ||
        activeUser.email ||
        normalizeAuthIdentifier(dMobile).authEmail;

      const doctorDoc: DoctorPrivate = {
        uid,
        fullName: dName.trim().slice(0, 120),
        email: resolvedEmail.slice(0, 200),
        qualification: dQualification.trim().slice(0, 120),
        specialisation: dSpecialisation.trim().slice(0, 120),
        licenseNumber: dLicense.trim().slice(0, 64),
        hospitalName: dHospital.trim().slice(0, 160),
        verificationStatus: 'pending',
      };

      const existingUserSnap = await getDoc(doc(db, 'users', uid));
      const batch = writeBatch(db);
      if (!existingUserSnap.exists()) {
        batch.set(doc(db, 'users', uid), {
          uid,
          role: 'doctor',
          displayName: doctorDoc.fullName,
          email: doctorDoc.email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'doctors', uid), {
        ...doctorDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'doctors_public', uid), {
        uid,
        fullName: doctorDoc.fullName,
        qualification: doctorDoc.qualification,
        specialisation: doctorDoc.specialisation,
        hospitalName: doctorDoc.hospitalName,
        verificationStatus: 'pending',
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onDoctorRegistered(doctorDoc);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('auth/')) {
        setErrorMsg(formatFirebaseAuthError(error));
      } else {
        handleFirestoreError(error, OperationType.CREATE, 'doctors/register');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdminVerifyDoctor = async (
    doctorItem: DoctorPrivate,
    status: 'verified' | 'rejected'
  ) => {
    setVerifyingId(doctorItem.uid);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await updateDoctorVerificationStatus(doctorItem, status);
      setInfoMsg(
        status === 'verified'
          ? `${doctorItem.fullName} approved. They can now log in to access the Doctor Dashboard.`
          : `${doctorItem.fullName} marked as rejected.`
      );
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : 'Failed to update doctor verification status.'
      );
    } finally {
      setVerifyingId(null);
    }
  };

  const showRegistrationForm =
    roleTab !== 'admin' &&
    ((authUser && roleTab === 'patient' && !existingPatient) ||
      (authUser && roleTab === 'doctor' && !existingDoctor) ||
      (!authUser && authMode === 'register'));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Home
        </button>
        {authUser && (
          <div className="flex items-center gap-3 text-xs">
            <span className="hidden sm:inline text-slate-600">{authUser.email}</span>
            <button
              type="button"
              onClick={() => logoutUser()}
              className="px-3 py-1.5 font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Sign Out
            </button>
          </div>
        )}
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl p-5 sm:p-8 shadow-xs">
          {/* Role Tabs: Patient | Doctor | Admin */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setRoleTab('patient');
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className={`py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                roleTab === 'patient'
                  ? 'bg-white text-blue-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserRound className="w-4 h-4" />
              Patient
            </button>
            <button
              type="button"
              onClick={() => {
                setRoleTab('doctor');
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className={`py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                roleTab === 'doctor'
                  ? 'bg-white text-blue-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Stethoscope className="w-4 h-4" />
              Doctor
            </button>
            <button
              type="button"
              onClick={() => {
                setRoleTab('admin');
                setAuthMode('signin');
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className={`py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                roleTab === 'admin'
                  ? 'bg-white text-blue-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              Admin
            </button>
          </div>

          {!authUser && roleTab !== 'admin' && (
            <div className="flex items-center justify-center gap-6 border-b border-slate-200 pb-3 mb-5 text-sm">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className={`pb-1 font-semibold transition-colors ${
                  authMode === 'signin'
                    ? 'text-blue-700 border-b-2 border-blue-700'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className={`pb-1 font-semibold transition-colors ${
                  authMode === 'register'
                    ? 'text-blue-700 border-b-2 border-blue-700'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                New Account
              </button>
            </div>
          )}

          {infoMsg && (
            <div className="mb-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-800">
              {infoMsg}
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-700 space-y-2">
              <p>{errorMsg}</p>
              {needsEmailProviderSetup && (
                <div className="pt-1 text-slate-700 font-normal">
                  To turn on Email & Mobile login: open{' '}
                  <a
                    href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 underline"
                  >
                    Firebase Authentication Providers
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  , click <strong>Email/Password</strong>, and enable it.
                </div>
              )}
            </div>
          )}

          {/* Signed-in Patient Welcome */}
          {authUser && roleTab === 'patient' && existingPatient ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900">
                Welcome back, {existingPatient.fullName}
              </h2>
              <p className="text-sm text-slate-600">
                Your patient account and consent record are active.
              </p>
              <button
                type="button"
                onClick={onOpenPatientDashboard}
                className="w-full sm:w-auto px-6 py-3 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px]"
              >
                Open Patient Dashboard
              </button>
            </div>
          ) : authUser && roleTab === 'doctor' && existingDoctor ? (
            /* Signed-in Doctor Verification Gate */
            <div className="py-4 space-y-5">
              {existingDoctor.verificationStatus === 'verified' ? (
                <div className="text-center space-y-4 py-4">
                  <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <h2 className="text-xl font-bold text-slate-900">
                    Dr. {existingDoctor.fullName.replace(/^Dr\.?\s+/i, '')} — Approved
                  </h2>
                  <p className="text-sm text-slate-600">
                    {existingDoctor.qualification} · {existingDoctor.specialisation}
                  </p>
                  <button
                    type="button"
                    onClick={onOpenDoctorDashboard}
                    className="w-full sm:w-auto px-6 py-3 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px]"
                  >
                    Open Doctor Dashboard
                  </button>
                </div>
              ) : existingDoctor.verificationStatus === 'rejected' ? (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2.5 text-rose-900 font-bold text-base">
                    <XCircle className="w-5 h-5 text-rose-700 shrink-0" />
                    <span>Doctor Verification Declined</span>
                  </div>
                  <p className="text-xs sm:text-sm text-rose-900/90 leading-relaxed">
                    Your doctor account application was declined by the clinic administrator. Access to the Doctor Dashboard and patient records is disabled. Please contact the clinic administrator if you believe this is an error.
                  </p>
                  <div className="bg-white/80 border border-rose-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1">
                    <div>
                      <strong>Name:</strong> {existingDoctor.fullName}
                    </div>
                    <div>
                      <strong>Email:</strong> {existingDoctor.email}
                    </div>
                    <div>
                      <strong>Qualification:</strong> {existingDoctor.qualification} · {existingDoctor.specialisation}
                    </div>
                    <div>
                      <strong>License No.:</strong> <span className="font-mono">{existingDoctor.licenseNumber}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => logoutUser()}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-rose-300 text-rose-800 text-xs font-semibold rounded-lg hover:bg-rose-100/60"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2.5 text-amber-900 font-bold text-base">
                    <Clock className="w-5 h-5 text-amber-700 shrink-0" />
                    <span>Doctor Verification Pending</span>
                  </div>
                  <p className="text-xs sm:text-sm text-amber-900/90 leading-relaxed">
                    Your registration has been received and is awaiting administrator approval. Once an administrator approves your account, you can log in with your registered email and password to access the Doctor Dashboard and patient records.
                  </p>
                  <div className="bg-white/80 border border-amber-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1">
                    <div>
                      <strong>Name:</strong> {existingDoctor.fullName}
                    </div>
                    <div>
                      <strong>Email:</strong> {existingDoctor.email}
                    </div>
                    <div>
                      <strong>Qualification:</strong> {existingDoctor.qualification} · {existingDoctor.specialisation}
                    </div>
                    <div>
                      <strong>Medical License:</strong>{' '}
                      <span className="font-mono">{existingDoctor.licenseNumber}</span>
                    </div>
                    <div>
                      <strong>Hospital / Clinic:</strong> {existingDoctor.hospitalName}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => logoutUser()}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-amber-300 text-amber-900 text-xs font-semibold rounded-lg hover:bg-amber-100/60"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                    {isAdminUser && (
                      <button
                        type="button"
                        onClick={onOpenAdminDashboard}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Open Admin Portal
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : authUser && roleTab === 'admin' ? (
            /* Signed-in Admin Tab State */
            <div className="py-4 space-y-5">
              {isAdminUser ? (
                <div className="space-y-4">
                  <div className="text-center space-y-3 py-2">
                    <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">
                      Clinic Administrator Verified
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600">
                      Signed in as <strong>{authUser.email}</strong>. You have{' '}
                      <strong>{pendingDoctorsCount}</strong> pending doctor{' '}
                      {pendingDoctorsCount === 1 ? 'application' : 'applications'} awaiting review.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenAdminDashboard}
                      className="w-full sm:w-auto px-6 py-3 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px]"
                    >
                      Open Admin Approval Portal
                    </button>
                  </div>

                  {allDoctorsForAdmin.length > 0 && (
                    <div className="pt-4 border-t border-slate-200 space-y-2.5">
                      <div className="text-xs font-semibold text-slate-700">
                        Quick Approval Queue ({allDoctorsForAdmin.length} registered)
                      </div>
                      {allDoctorsForAdmin.slice(0, 5).map((docItem) => (
                        <div
                          key={docItem.uid}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="text-xs">
                            <div className="font-bold text-slate-900">
                              {docItem.fullName} · {docItem.verificationStatus.toUpperCase()}
                            </div>
                            <div className="text-slate-600">
                              {docItem.qualification} · {docItem.specialisation} · {docItem.licenseNumber}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {docItem.verificationStatus !== 'verified' && (
                              <button
                                type="button"
                                disabled={verifyingId === docItem.uid}
                                onClick={() => handleAdminVerifyDoctor(docItem, 'verified')}
                                className="px-3 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800"
                              >
                                Approve
                              </button>
                            )}
                            {docItem.verificationStatus !== 'rejected' && (
                              <button
                                type="button"
                                disabled={verifyingId === docItem.uid}
                                onClick={() => handleAdminVerifyDoctor(docItem, 'rejected')}
                                className="px-3 py-1.5 bg-white border border-rose-300 text-rose-700 text-xs font-semibold rounded-lg hover:bg-rose-50"
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : isUnverifiedBootstrappedAdmin ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
                    <Clock className="w-5 h-5 text-amber-700 shrink-0" />
                    <span>Verify Your Administrator Email</span>
                  </div>
                  <p className="text-xs sm:text-sm text-amber-900/90 leading-relaxed">
                    You signed in as <strong>{authUser.email}</strong>, but your email is not marked verified yet. For security, database rules require a verified email before approving doctors.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isSendingVerifyEmail}
                      onClick={handleSendAdminVerificationEmail}
                      className="px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 disabled:opacity-60"
                    >
                      Send Verification Email
                    </button>
                    <button
                      type="button"
                      disabled={isSendingVerifyEmail}
                      onClick={handleRefreshVerificationStatus}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh Status
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                    <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0" />
                    <span>Administrator Account Required</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Currently signed in as <strong>{authUser.email}</strong>, which does not have Clinic Administrator approval access. Please sign out and sign in with the authorized administrator account (<strong>{BOOTSTRAPPED_ADMIN_EMAIL}</strong>) via Google or verified email.
                  </p>
                  <button
                    type="button"
                    onClick={() => logoutUser()}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out & Switch to Admin
                  </button>
                </div>
              )}
            </div>
          ) : !showRegistrationForm ? (
            /* Simple Sign In View: Email/Mobile + Password/PIN, plus Google Option */
            <div className="space-y-5">
              <div className="text-center">
                <h1 className="text-xl font-bold text-slate-900">
                  {roleTab === 'patient'
                    ? 'Patient Sign In'
                    : roleTab === 'doctor'
                    ? 'Doctor Sign In'
                    : 'Administrator Sign In'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 mt-1">
                  {roleTab === 'admin'
                    ? 'Sign in with your clinic administrator account to approve or reject registered doctors.'
                    : 'Enter your registered Email ID or Mobile Number to continue.'}
                </p>
              </div>

              {roleTab === 'admin' && (
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={handleGoogleSignIn}
                  className="w-full py-3.5 px-4 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px] flex items-center justify-center gap-2.5 disabled:opacity-60"
                >
                  {isSigningIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  Continue with Google (Clinic Admin)
                </button>
              )}

              <form onSubmit={handleSimpleSignIn} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {roleTab === 'admin' ? 'Administrator Email ID' : 'Email ID or Mobile Number'}
                  </label>
                  <div className="relative">
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 flex items-center gap-1 pointer-events-none">
                      {roleTab === 'admin' || loginIdentifier.includes('@') ? (
                        <Mail className="w-4 h-4" />
                      ) : (
                        <Phone className="w-4 h-4" />
                      )}
                    </div>
                    <input
                      type={roleTab === 'admin' ? 'email' : 'text'}
                      required
                      autoComplete="username"
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      placeholder={
                        roleTab === 'admin'
                          ? BOOTSTRAPPED_ADMIN_EMAIL
                          : 'name@example.com or 9845021478'
                      }
                      className="w-full rounded-xl border border-slate-300 pl-10 pr-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 min-h-[48px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Password or 6-Digit PIN
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password or PIN"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 min-h-[48px]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSigningIn}
                  className={`w-full py-3.5 text-sm font-semibold rounded-xl transition-colors min-h-[48px] disabled:opacity-60 flex items-center justify-center gap-2 ${
                    roleTab === 'admin'
                      ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                      : 'bg-blue-700 text-white hover:bg-blue-800'
                  }`}
                >
                  {isSigningIn && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSigningIn ? 'Signing In...' : 'Sign In'}
                </button>
              </form>

              {roleTab !== 'admin' && (
                <>
                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="shrink-0 mx-3 text-xs text-slate-400">or</span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={handleGoogleSignIn}
                    className="w-full py-3 px-4 bg-white border border-slate-300 text-slate-800 text-sm font-semibold rounded-xl hover:bg-slate-50 transition-colors min-h-[48px] flex items-center justify-center gap-2.5 disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    Continue with Google
                  </button>

                  <p className="text-center text-xs text-slate-500">
                    First time on Medi-Kiosk?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('register');
                        setErrorMsg(null);
                        setInfoMsg(null);
                      }}
                      className="font-semibold text-blue-700 hover:underline"
                    >
                      Create a {roleTab} account
                    </button>
                  </p>
                </>
              )}
            </div>
          ) : roleTab === 'patient' ? (
            /* Patient Registration Form */
            <form onSubmit={handlePatientSubmit} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Patient Registration</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Enter your basic details and confirm consent to begin multilingual AI intake.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="e.g. Ananya Kulkarni"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={pMobile}
                    onChange={(e) => setPMobile(e.target.value)}
                    placeholder="9845021478"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email ID {!authUser && '(optional if using mobile)'}
                  </label>
                  <input
                    type="email"
                    value={pEmail}
                    onChange={(e) => setPEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                {!authUser && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Create Password / PIN *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pPassword}
                      onChange={(e) => setPPassword(e.target.value)}
                      placeholder="Min 6 characters"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date of Birth
                  </label>
                  <input
                    type="date"
                    value={pDob}
                    onChange={(e) => setPDob(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Gender
                  </label>
                  <select
                    value={pGender}
                    onChange={(e) => setPGender(e.target.value as GenderOption)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white focus:outline-none focus:border-blue-600 min-h-[44px]"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Other">Other</option>
                    <option value="Prefer not to say">Prefer not to say</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Blood Group
                  </label>
                  <select
                    value={pBloodGroup}
                    onChange={(e) => setPBloodGroup(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white focus:outline-none focus:border-blue-600 min-h-[44px]"
                  >
                    {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'].map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Preferred Language
                  </label>
                  <select
                    value={pLang}
                    onChange={(e) => setPLang(e.target.value as LanguageCode)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white focus:outline-none focus:border-blue-600 min-h-[44px]"
                  >
                    <option value="en">English</option>
                    <option value="kn">ಕನ್ನಡ (Kannada)</option>
                    <option value="hi">हिन्दी (Hindi)</option>
                    <option value="te">తెలుగు (Telugu)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Emergency Contact
                  </label>
                  <input
                    type="text"
                    value={pEmergency}
                    onChange={(e) => setPEmergency(e.target.value)}
                    placeholder="Name & mobile number"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
              </div>

              {verifiedDoctors.length > 0 && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Consulting Verified Doctor (optional — can also be chosen after sign-in)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {verifiedDoctors.map((docItem) => {
                      const selected = pAuthorizedDoctorIds.includes(docItem.uid);
                      return (
                        <button
                          key={docItem.uid}
                          type="button"
                          onClick={() =>
                            setPAuthorizedDoctorIds((prev) =>
                              prev.includes(docItem.uid)
                                ? prev.filter((id) => id !== docItem.uid)
                                : prev.length < 10
                                ? [...prev, docItem.uid]
                                : prev
                            )
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            selected
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {docItem.fullName} · {docItem.specialisation}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex items-start gap-2.5 p-3.5 bg-blue-50 border border-blue-200 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={pConsent}
                  onChange={(e) => setPConsent(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-700 rounded shrink-0"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong>Patient Consent:</strong> I consent to Medi-Kiosk collecting my health symptoms, conversation transcripts, and uploaded medical reports solely for doctors I authorize. AI summaries are not a medical diagnosis.
                </span>
              </label>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px] disabled:opacity-50"
              >
                {isSubmitting ? 'Creating Patient Profile...' : 'Register & Open Patient Dashboard'}
              </button>

              {!authUser && (
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={handleGoogleSignIn}
                  className="w-full py-3 px-4 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-xl hover:bg-slate-50 transition-colors flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  Or Register Faster with Google
                </button>
              )}
            </form>
          ) : (
            /* Doctor Registration Form */
            <form onSubmit={handleDoctorSubmit} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Doctor Registration</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Submit your medical qualifications and registration number for clinic administrator approval.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Doctor Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={dName}
                    onChange={(e) => setDName(e.target.value)}
                    placeholder="Dr. Rajeshwari Hegde"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email ID *
                  </label>
                  <input
                    type="email"
                    required={!dMobile}
                    value={dEmail}
                    onChange={(e) => setDEmail(e.target.value)}
                    placeholder="doctor@clinic.org"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                {!authUser && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Mobile Number (optional)
                      </label>
                      <input
                        type="tel"
                        value={dMobile}
                        onChange={(e) => setDMobile(e.target.value)}
                        placeholder="9845021478"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Create Password / PIN *
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={dPassword}
                        onChange={(e) => setDPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Medical Qualification *
                  </label>
                  <input
                    type="text"
                    required
                    value={dQualification}
                    onChange={(e) => setDQualification(e.target.value)}
                    placeholder="MBBS, MD"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Specialisation *
                  </label>
                  <input
                    type="text"
                    required
                    value={dSpecialisation}
                    onChange={(e) => setDSpecialisation(e.target.value)}
                    placeholder="General Medicine"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Medical License No. *
                  </label>
                  <input
                    type="text"
                    required
                    value={dLicense}
                    onChange={(e) => setDLicense(e.target.value)}
                    placeholder="KMC-90421"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hospital / Clinic Name
                  </label>
                  <input
                    type="text"
                    value={dHospital}
                    onChange={(e) => setDHospital(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:border-blue-600 min-h-[44px]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors min-h-[48px] disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting Credentials...' : 'Register for Doctor Verification'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
