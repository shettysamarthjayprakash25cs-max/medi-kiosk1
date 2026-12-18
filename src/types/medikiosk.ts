export type LanguageCode = 'en' | 'kn' | 'hi' | 'te';

export type UserRole = 'patient' | 'doctor' | 'admin';

export type VerificationStatus = 'pending' | 'verified' | 'rejected';

export type ReportType = 'lab_report' | 'prescription' | 'discharge_summary' | 'imaging' | 'other';

export type GenderOption = 'Female' | 'Male' | 'Other' | 'Prefer not to say';

export type VisitType = 'In-Person Kiosk' | 'Follow-up' | 'Teleconsultation';

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';

export interface LanguageOption {
  code: LanguageCode;
  name: string;
  nativeName: string;
  speechLocale: string;
  greeting: string;
  placeholder: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    speechLocale: 'en-IN',
    greeting:
      'Hello! I am Medi-Kiosk, your clinical intake assistant. Please tell me what symptoms or health concern brought you in today.',
    placeholder: 'Describe your symptoms or tap the mic to speak...',
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    speechLocale: 'kn-IN',
    greeting:
      'ನಮಸ್ಕಾರ! ನಾನು ಮೆಡಿ-ಕಿಯೋಸ್ಕ್ ಆರೋಗ್ಯ ಸಹಾಯಕ. ಇಂದು ನಿಮಗೆ ಯಾವ ಆರೋಗ್ಯ ಸಮಸ್ಯೆ ಅಥವಾ ಲಕ್ಷಣಗಳು ಕಾಣಿಸಿಕೊಂಡಿವೆ ಎಂದು ದಯವಿಟ್ಟು ತಿಳಿಸಿ.',
    placeholder: 'ನಿಮ್ಮ ಲಕ್ಷಣಗಳನ್ನು ಬರೆಯಿರಿ ಅಥವಾ ಮೈಕ್ ಒತ್ತಿ ಮಾತನಾಡಿ...',
  },
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    speechLocale: 'hi-IN',
    greeting:
      'नमस्ते! मैं मेडी-कियोस्क स्वास्थ्य सहायक हूँ। कृपया बताएं कि आज आपको क्या लक्षण या स्वास्थ्य समस्या हो रही है?',
    placeholder: 'अपने लक्षण लिखें या बोलने के लिए माइक दबाएं...',
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    speechLocale: 'te-IN',
    greeting:
      'నమస్కారం! నేను మెడి-కియోస్క్ ఆరోగ్య సహాయకుడిని. ఈరోజు మీకు ఎలాంటి ఆరోగ్య సమస్యలు లేదా లక్షణాలు ఉన్నాయో దయచేసి చెప్పండి.',
    placeholder: 'మీ లక్షణాలను టైప్ చేయండి లేదా మాట్లాడటానికి మైక్ నొక్కండి...',
  },
];

export const VALIDATION_LIMITS = {
  NAME_MAX: 120,
  MOBILE_MAX: 24,
  EMAIL_MAX: 200,
  DOB_MAX: 20,
  EMERGENCY_MAX: 120,
  QUALIFICATION_MAX: 120,
  SPECIALISATION_MAX: 120,
  LICENSE_MAX: 64,
  HOSPITAL_MAX: 160,
  TITLE_MAX: 160,
  NOTES_MAX: 4000,
  AUTHORIZED_DOCTORS_MAX: 10,
} as const;

export interface UserAccount {
  uid: string;
  role: UserRole;
  displayName: string;
  email: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DoctorPrivate {
  uid: string;
  fullName: string;
  email: string;
  qualification: string;
  specialisation: string;
  licenseNumber: string;
  hospitalName: string;
  verificationStatus: VerificationStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DoctorPublic {
  uid: string;
  fullName: string;
  qualification: string;
  specialisation: string;
  hospitalName: string;
  verificationStatus: VerificationStatus;
  updatedAt?: unknown;
}

export interface PatientProfile {
  uid: string;
  fullName: string;
  mobileNumber: string;
  email: string;
  dateOfBirth: string;
  gender: GenderOption;
  bloodGroup: string;
  emergencyContact: string;
  preferredLanguage: LanguageCode;
  consentGiven: boolean;
  consentTimestamp: string;
  authorizedDoctorIds: string[];
  isDemo: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface IntakeChecklist {
  symptoms: boolean;
  duration: boolean;
  history: boolean;
  medications: boolean;
  allergies: boolean;
}

export interface IntakeSummaryData {
  patientDetails: string;
  mainSymptoms: string;
  symptomDuration: string;
  symptomSeverity?: string;
  previousMedicalHistory: string;
  currentMedications: string;
  allergies: string;
  otherRelevantInfo: string;
  clinicalNotes: string;
  disclaimer: string;
}

export interface IntakeEditEntry {
  editedByUid: string;
  editedByName: string;
  editedAt: string;
  changeSummary: string;
  previousSummary: IntakeSummaryData;
}

export interface IntakeRecord {
  id: string;
  patientId: string;
  patientName: string;
  language: LanguageCode;
  authorizedDoctorIds: string[];
  originalTranscript: ChatTurn[];
  aiSummary: IntakeSummaryData;
  doctorEditedSummary?: IntakeSummaryData | null;
  editHistory: IntakeEditEntry[];
  status: 'pending_review' | 'reviewed';
  consultationStatus?: 'in_progress' | 'completed';
  reviewedByDoctorId: string;
  reviewedByDoctorName: string;
  doctorNotes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VitalOrLabItem {
  label: string;
  value: string;
  unit: string;
  referenceRange: string;
}

export interface MedicalReportRecord {
  id: string;
  patientId: string;
  authorizedDoctorIds: string[];
  title: string;
  reportType: ReportType;
  reportDate: string;
  facilityName: string;
  sourceFileName: string;
  sourceMimeType: string;
  serverFileKey: string;
  rawExtractedText: string;
  structuredFindings: string[];
  medicationsMentioned: string[];
  vitalsOrLabValues: VitalOrLabItem[];
  patientNotes: string;
  verifiedByPatient: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppointmentRecord {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialisation: string;
  authorizedDoctorIds: string[];
  scheduledDate: string;
  scheduledTime: string;
  visitType: VisitType;
  reason: string;
  status: AppointmentStatus;
  consultationNotes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function calculateAge(dateOfBirth?: string): string {
  if (!dateOfBirth) return 'N/A';
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return 'N/A';
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const monthDiff = now.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) {
    age -= 1;
  }
  if (age < 0 || age > 130) return 'N/A';
  return `${age} yrs`;
}

