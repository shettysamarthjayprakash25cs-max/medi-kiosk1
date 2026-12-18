import { useState } from 'react';
import {
  ArrowRight,
  Camera,
  Check,
  Copy,
  FileCheck2,
  Languages,
  Lock,
  Mic,
  Share2,
  ShieldCheck,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import logoEmblem from '../assets/images/logo_medikiosk_emblem_1796125139593.jpg';
import heroClinicImg from '../assets/images/hero_medikiosk_clinic_1796125139664.jpg';
import intakeTabletImg from '../assets/images/intake_kiosk_tablet_1796125139798.jpg';
import doctorAvatarImg from '../assets/images/doctor_avatar_sample_1796125139664.jpg';

interface HomePageProps {
  onSelectRole: (role: 'patient' | 'doctor' | 'admin') => void;
  isAuthenticated: boolean;
  currentRoleLabel?: string;
  onContinueToPortal?: () => void;
}

export function HomePage({
  onSelectRole,
  isAuthenticated,
  currentRoleLabel,
  onContinueToPortal,
}: HomePageProps) {
  const [copiedLink, setCopiedLink] = useState(false);

  const shareableUrl =
    (import.meta.env.VITE_PUBLIC_APP_URL || '').trim() ||
    (typeof window !== 'undefined' ? window.location.origin : '');

  const handleCopyMobileLink = async () => {
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 4 nav links — 1 primary action */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-blue-900 whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <img
              src={logoEmblem}
              alt="Medi-Kiosk emblem"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-slate-200"
            />
            <span>Medi-Kiosk</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#overview" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              Overview
            </a>
            <a href="#languages" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              Languages
            </a>
            <a href="#workflow" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              Workflow
            </a>
            <a href="#security" className="hover:text-blue-700 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {isAuthenticated && onContinueToPortal ? (
              <button
                type="button"
                onClick={onContinueToPortal}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                Open {currentRoleLabel || 'Portal'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectRole('patient')}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                Patient Login
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section id="overview" className="bg-gradient-to-b from-blue-50/70 via-white to-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-blue-800 mb-4">
                  <span>Multilingual Clinical Intake</span>
                  <span aria-hidden="true">·</span>
                  <span>Kannada</span>
                  <span aria-hidden="true">·</span>
                  <span>English</span>
                  <span aria-hidden="true">·</span>
                  <span>Hindi</span>
                  <span aria-hidden="true">·</span>
                  <span>Telugu</span>
                </div>

                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance] mb-5">
                  Clear patient history before every consultation.
                </h1>

                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl mb-8">
                  Medi-Kiosk lets patients describe symptoms by voice or text in their preferred language, digitizes paper medical reports via phone camera OCR, and prepares structured clinical summaries for verified doctors to review.
                </p>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 mb-8">
                  <button
                    type="button"
                    onClick={() => onSelectRole('patient')}
                    className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 transition-colors min-h-[48px] whitespace-nowrap shrink-0"
                  >
                    <UserRound className="w-4 h-4" />
                    Patient Login
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectRole('doctor')}
                    className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-blue-900 bg-white border border-slate-300 rounded-xl hover:bg-blue-50 hover:border-blue-300 transition-colors min-h-[48px] whitespace-nowrap shrink-0"
                  >
                    <Stethoscope className="w-4 h-4 text-blue-700" />
                    Doctor Login
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectRole('admin')}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3.5 text-xs sm:text-sm font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200/70 transition-colors min-h-[48px] whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    Admin Approval
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-6 pt-6 border-t border-slate-200 max-w-lg">
                  <div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums">4 Languages</div>
                    <div className="text-xs text-slate-500 mt-0.5">Voice & text intake</div>
                  </div>
                  <div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums">Camera OCR</div>
                    <div className="text-xs text-slate-500 mt-0.5">PDF & photo reports</div>
                  </div>
                  <div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums">Doctor Review</div>
                    <div className="text-xs text-slate-500 mt-0.5">Full edit history</div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 flex">
                <div className="relative w-full rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 min-h-[280px] lg:min-h-[440px]">
                  <img
                    src={heroClinicImg}
                    alt="Modern Medi-Kiosk digital hospital intake reception"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent p-6 text-white">
                    <div className="text-xs font-medium text-blue-200 mb-1">
                      Cross-Device Web Application
                    </div>
                    <p className="text-sm sm:text-base font-medium leading-snug max-w-md">
                      Built for Android phones, iPhones, tablets, and clinic desktops with camera capture and microphone support.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Multilingual Support Section */}
        <section id="languages" className="py-14 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                  01. Natural intake in four languages
                </h2>
                <p className="text-slate-600 mt-2 max-w-2xl text-sm sm:text-base">
                  Patients speak or type comfortably in their native language. Medi-Kiosk AI organizes every response into clear clinical English without diagnosing or prescribing.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Languages className="w-4 h-4 text-blue-700" />
                <span>Real-time speech & text understanding</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[
                {
                  native: 'ಕನ್ನಡ',
                  name: 'Kannada',
                  sample: '"ಕಳೆದ ಮೂರು ದಿನಗಳಿಂದ ಜ್ವರ ಮತ್ತು ಕೆಮ್ಮು ಇದೆ."',
                  note: 'Voice & Kannada script support',
                },
                {
                  native: 'English',
                  name: 'English',
                  sample: '"I have had a dull headache and mild fever for 3 days."',
                  note: 'Natural conversational intake',
                },
                {
                  native: 'हिन्दी',
                  name: 'Hindi',
                  sample: '"पिछले चार दिनों से बुखार और खांसी की समस्या है।"',
                  note: 'Voice & Devanagari script support',
                },
                {
                  native: 'తెలుగు',
                  name: 'Telugu',
                  sample: '"గత నాలుగు రోజులుగా జ్వరం మరియు దగ్గు వస్తోంది."',
                  note: 'Voice & Telugu script support',
                },
              ].map((lang) => (
                <div
                  key={lang.name}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2 mb-3">
                      <span className="text-2xl font-bold text-blue-800">{lang.native}</span>
                      <span className="text-xs font-medium text-slate-500">{lang.name}</span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed mb-4">{lang.sample}</p>
                  </div>
                  <div className="text-xs text-slate-500 pt-3 border-t border-slate-200">
                    {lang.note}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Workflow & Capabilities */}
        <section id="workflow" className="py-14 bg-slate-50 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-5 flex flex-col justify-between bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="aspect-4/3 bg-slate-100 overflow-hidden">
                  <img
                    src={intakeTabletImg}
                    alt="Digital medical intake tablet on a clean clinical desk"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-6">
                  <h3 className="text-lg font-bold text-slate-900 mb-2">
                    02. Camera capture, OCR, and formatted PDFs
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Patients photograph prescriptions or lab sheets right from their phone camera, review every extracted value for accuracy, and generate downloadable clinical PDFs without fabricating missing numbers.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7 flex flex-col justify-between gap-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row items-start gap-5">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Mic className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 mb-1.5">
                      Guided Symptom & Medication History
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Collects chief complaints, symptom duration in days, chronic conditions, ongoing medications, and drug or food allergies through natural follow-up prompts.
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row items-start gap-5">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 mb-1.5">
                      Patient-Verified Document Extraction
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Upload existing PDFs or snap photos of past reports. Patients inspect extracted findings and vitals before saving and exporting clean PDF records.
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row items-center gap-5">
                  <img
                    src={doctorAvatarImg}
                    alt="Verified Medi-Kiosk physician"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                  />
                  <div className="flex-1">
                    <h3 className="text-base font-bold text-slate-900 mb-1.5">
                      Physician Review with Immutable Edit Audit
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Verified doctors search authorized patients by name, email, or mobile number, edit AI summaries with tracked revision history, and preserve original patient transcripts.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Security & Mobile Access Section */}
        <section id="security" className="py-14 bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7">
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight mb-3">
                  03. Role-separated security & explicit consent
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-6 max-w-2xl">
                  Built on Firebase Authentication and Cloud Firestore security rules with strict patient-doctor authorization boundaries and server-side AI processing.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="border border-slate-200 rounded-xl p-4">
                    <ShieldCheck className="w-5 h-5 text-blue-700 mb-2.5" />
                    <div className="text-sm font-semibold text-slate-900 mb-1">Verified Doctors</div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Doctor accounts require verification before accessing authorized patient records.
                    </p>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-4">
                    <Lock className="w-5 h-5 text-blue-700 mb-2.5" />
                    <div className="text-sm font-semibold text-slate-900 mb-1">Consent First</div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Patient consent is recorded before medical intake or report uploads begin.
                    </p>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-4">
                    <FileCheck2 className="w-5 h-5 text-blue-700 mb-2.5" />
                    <div className="text-sm font-semibold text-slate-900 mb-1">No AI Diagnosis</div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      AI organizes patient information only; licensed doctors make all clinical decisions.
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 bg-blue-50/70 border border-blue-200 rounded-2xl p-6">
                <div className="flex items-center gap-2 text-blue-900 font-semibold text-sm mb-2">
                  <Share2 className="w-4 h-4 text-blue-700" />
                  <span>Open on Any Mobile Phone</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed mb-4">
                  Medi-Kiosk runs directly in Android, iPhone, tablet, and desktop browsers with no app installation required. Open this live portal link on any mobile device:
                </p>
                <div className="flex items-center gap-2 bg-white border border-blue-200 rounded-lg p-2">
                  <span className="text-xs font-mono text-slate-700 truncate flex-1 px-1">
                    {shareableUrl}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyMobileLink}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 min-h-[36px]"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-slate-50 border-t border-slate-200 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="font-medium text-slate-700">
            Medi-Kiosk — AI-Powered Multilingual Patient Intake and History System
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onSelectRole('patient')}
              className="hover:text-blue-700 transition-colors"
            >
              Patient Portal
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onSelectRole('doctor')}
              className="hover:text-blue-700 transition-colors"
            >
              Doctor Portal
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onSelectRole('admin')}
              className="hover:text-blue-700 transition-colors"
            >
              Admin Approval
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
