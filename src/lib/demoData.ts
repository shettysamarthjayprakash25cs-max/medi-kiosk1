import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';

export async function seedDummyPatientsForDoctor(
  doctorUid: string,
  doctorName: string,
  doctorSpecialisation: string
): Promise<number> {
  const nowIso = new Date().toISOString();
  const suffix = doctorUid.slice(0, 8);

  const demoCases = [
    {
      patientId: `demo_kavya_${suffix}`,
      patient: {
        uid: `demo_kavya_${suffix}`,
        fullName: 'Kavya Deshmukh',
        mobileNumber: '+91 98450 21478',
        email: 'kavya.deshmukh@example.org',
        dateOfBirth: '1991-06-14',
        gender: 'Female' as const,
        bloodGroup: 'B+',
        emergencyContact: 'Rohan Deshmukh (+91 98450 21499)',
        preferredLanguage: 'kn' as const,
        consentGiven: true,
        consentTimestamp: nowIso,
        authorizedDoctorIds: [doctorUid],
        isDemo: true,
        createdBy: doctorUid,
      },
      intake: {
        id: `intake_kavya_${suffix}`,
        patientId: `demo_kavya_${suffix}`,
        patientName: 'Kavya Deshmukh',
        language: 'kn' as const,
        authorizedDoctorIds: [doctorUid],
        originalTranscript: [
          {
            role: 'assistant' as const,
            text: 'ನಮಸ್ಕಾರ! ಇಂದು ನಿಮಗೆ ಯಾವ ಆರೋಗ್ಯ ಸಮಸ್ಯೆ ಅಥವಾ ಲಕ್ಷಣಗಳು ಕಾಣಿಸಿಕೊಂಡಿವೆ ಎಂದು ದಯವಿಟ್ಟು ತಿಳಿಸಿ.',
            timestamp: nowIso,
          },
          {
            role: 'user' as const,
            text: 'ಕಳೆದ 4 ದಿನಗಳಿಂದ ನನಗೆ ಸಂಜೆ ವೇಳೆ ಜ್ವರ ಮತ್ತು ಒಣ ಕೆಮ್ಮು ಬರುತ್ತಿದೆ, ಸ್ವಲ್ಪ ತಲೆನೋವು ಕೂಡ ಇದೆ.',
            timestamp: nowIso,
          },
          {
            role: 'assistant' as const,
            text: 'ನಿಮಗೆ ಈ ಹಿಂದೆ ಯಾವುದೇ ಆರೋಗ್ಯ ಸಮಸ್ಯೆಗಳು ಇದ್ದವೇ? ಪ್ರಸ್ತುತ ಯಾವುದಾದರೂ ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೀರಾ ಅಥವಾ ಅಲರ್ಜಿ ಇದೆಯೇ?',
            timestamp: nowIso,
          },
          {
            role: 'user' as const,
            text: 'ನನಗೆ ಥೈರಾಯ್ಡ್ ಸಮಸ್ಯೆ ಇದೆ, ಪ್ರತಿದಿನ ಬೆಳಿಗ್ಗೆ ಥೈರಾಕ್ಸಿನ್ 50mcg ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ. ಸಲ್ಫಾ ಔಷಧಿಗಳಿಗೆ ಅಲರ್ಜಿ ಇದೆ.',
            timestamp: nowIso,
          },
        ],
        aiSummary: {
          patientDetails: 'Kavya Deshmukh, 35-year-old Female, Blood Group B+, Preferred Language: Kannada.',
          mainSymptoms: 'Evening-predominant fever, dry cough, and mild headache.',
          symptomDuration: '4 days prior to clinic intake.',
          previousMedicalHistory: 'Hypothyroidism (managed on maintenance therapy).',
          currentMedications: 'Thyroxine 50 mcg once daily (morning).',
          allergies: 'Sulfa drugs (reported drug allergy).',
          otherRelevantInfo: 'Patient reports fatigue in the evenings alongside low-grade febrile episodes.',
          clinicalNotes: 'Multilingual Kannada intake translated and organized for physician review.',
          disclaimer:
            'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
        },
        doctorEditedSummary: null,
        editHistory: [],
        status: 'pending_review' as const,
        reviewedByDoctorId: '',
        reviewedByDoctorName: '',
        doctorNotes: '',
      },
      report: {
        id: `report_kavya_${suffix}`,
        patientId: `demo_kavya_${suffix}`,
        authorizedDoctorIds: [doctorUid],
        title: 'Thyroid Profile & CBC Panel',
        reportType: 'lab_report' as const,
        reportDate: '2026-11-12',
        facilityName: 'Bengaluru Diagnostics Centre',
        sourceFileName: 'thyroid_cbc_nov2026.pdf',
        sourceMimeType: 'application/pdf',
        serverFileKey: '',
        rawExtractedText:
          'Patient: Kavya Deshmukh | TSH: 3.12 mIU/L (Ref: 0.4 - 4.2) | Hemoglobin: 12.4 g/dL | WBC: 7,400 /uL',
        structuredFindings: [
          'Serum TSH within normal maintenance range (3.12 mIU/L)',
          'Hemoglobin borderline normal at 12.4 g/dL',
        ],
        medicationsMentioned: ['Thyroxine 50 mcg OD'],
        vitalsOrLabValues: [
          { label: 'TSH', value: '3.12', unit: 'mIU/L', referenceRange: '0.40 - 4.20' },
          { label: 'Hemoglobin', value: '12.4', unit: 'g/dL', referenceRange: '12.0 - 15.5' },
          { label: 'WBC Count', value: '7,400', unit: '/uL', referenceRange: '4,000 - 11,000' },
        ],
        patientNotes: 'Routine follow-up lab panel uploaded before visit.',
        verifiedByPatient: true,
      },
      appointment: {
        id: `appt_kavya_${suffix}`,
        patientId: `demo_kavya_${suffix}`,
        patientName: 'Kavya Deshmukh',
        doctorId: doctorUid,
        doctorName,
        doctorSpecialisation: doctorSpecialisation || 'General Medicine',
        authorizedDoctorIds: [doctorUid],
        scheduledDate: '2026-12-01',
        scheduledTime: '10:30 AM',
        visitType: 'In-Person Kiosk' as const,
        reason: 'Fever and dry cough for 4 days',
        status: 'scheduled' as const,
        consultationNotes: '',
      },
    },
    {
      patientId: `demo_arjun_${suffix}`,
      patient: {
        uid: `demo_arjun_${suffix}`,
        fullName: 'Arjun Sharma',
        mobileNumber: '+91 99001 44512',
        email: 'arjun.sharma@example.org',
        dateOfBirth: '1978-03-22',
        gender: 'Male' as const,
        bloodGroup: 'O+',
        emergencyContact: 'Meera Sharma (+91 99001 44513)',
        preferredLanguage: 'hi' as const,
        consentGiven: true,
        consentTimestamp: nowIso,
        authorizedDoctorIds: [doctorUid],
        isDemo: true,
        createdBy: doctorUid,
      },
      intake: {
        id: `intake_arjun_${suffix}`,
        patientId: `demo_arjun_${suffix}`,
        patientName: 'Arjun Sharma',
        language: 'hi' as const,
        authorizedDoctorIds: [doctorUid],
        originalTranscript: [
          {
            role: 'assistant' as const,
            text: 'नमस्ते! कृपया बताएं कि आज आपको क्या लक्षण या स्वास्थ्य समस्या हो रही है?',
            timestamp: nowIso,
          },
          {
            role: 'user' as const,
            text: 'पिछले एक हफ्ते से सीढ़ियां चढ़ते समय हल्का सांस फूलना और टखनों में सूजन महसूस हो रही है।',
            timestamp: nowIso,
          },
          {
            role: 'assistant' as const,
            text: 'क्या आपको पहले से कोई बीमारी है जैसे ब्लड प्रेशर या शुगर, और आप कौन सी दवाइयाँ ले रहे हैं?',
            timestamp: nowIso,
          },
          {
            role: 'user' as const,
            text: 'जी हाँ, मुझे 6 साल से हाई बीपी और टाइप 2 डायबिटीज है। मैं मेटफॉर्मिन 500mg और अम्लोडिपिन 5mg ले रहा हूँ। कोई एलर्जी नहीं है।',
            timestamp: nowIso,
          },
        ],
        aiSummary: {
          patientDetails: 'Arjun Sharma, 48-year-old Male, Blood Group O+, Preferred Language: Hindi.',
          mainSymptoms: 'Exertional shortness of breath when climbing stairs and mild bilateral ankle swelling.',
          symptomDuration: 'Approximately 7 days.',
          previousMedicalHistory: 'Hypertension and Type 2 Diabetes Mellitus for 6 years.',
          currentMedications: 'Metformin 500 mg, Amlodipine 5 mg.',
          allergies: 'None reported.',
          otherRelevantInfo: 'Ankle edema noticed especially by evening.',
          clinicalNotes: 'Priority review recommended due to exertional dyspnea in a hypertensive/diabetic patient.',
          disclaimer:
            'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
        },
        doctorEditedSummary: null,
        editHistory: [],
        status: 'pending_review' as const,
        reviewedByDoctorId: '',
        reviewedByDoctorName: '',
        doctorNotes: '',
      },
      report: {
        id: `report_arjun_${suffix}`,
        patientId: `demo_arjun_${suffix}`,
        authorizedDoctorIds: [doctorUid],
        title: 'HbA1c & Lipid Profile Report',
        reportType: 'lab_report' as const,
        reportDate: '2026-10-28',
        facilityName: 'Metro Heart & Care Labs',
        sourceFileName: 'hba1c_lipid_oct2026.jpg',
        sourceMimeType: 'image/jpeg',
        serverFileKey: '',
        rawExtractedText:
          'HbA1c: 7.4% | Fasting Blood Glucose: 138 mg/dL | Total Cholesterol: 204 mg/dL | Serum Creatinine: 1.0 mg/dL',
        structuredFindings: [
          'HbA1c mildly elevated at 7.4%',
          'Fasting Blood Glucose 138 mg/dL',
          'Renal function (Creatinine 1.0 mg/dL) within normal limits',
        ],
        medicationsMentioned: ['Metformin 500 mg', 'Amlodipine 5 mg'],
        vitalsOrLabValues: [
          { label: 'HbA1c', value: '7.4', unit: '%', referenceRange: '< 6.5' },
          { label: 'Fasting Glucose', value: '138', unit: 'mg/dL', referenceRange: '70 - 100' },
          { label: 'Creatinine', value: '1.0', unit: 'mg/dL', referenceRange: '0.7 - 1.3' },
        ],
        patientNotes: 'Scanned previous prescription and lab sheet.',
        verifiedByPatient: true,
      },
      appointment: {
        id: `appt_arjun_${suffix}`,
        patientId: `demo_arjun_${suffix}`,
        patientName: 'Arjun Sharma',
        doctorId: doctorUid,
        doctorName,
        doctorSpecialisation: doctorSpecialisation || 'General Medicine',
        authorizedDoctorIds: [doctorUid],
        scheduledDate: '2026-12-01',
        scheduledTime: '11:15 AM',
        visitType: 'Follow-up' as const,
        reason: 'Exertional dyspnea and ankle swelling review',
        status: 'scheduled' as const,
        consultationNotes: '',
      },
    },
    {
      patientId: `demo_lakshmi_${suffix}`,
      patient: {
        uid: `demo_lakshmi_${suffix}`,
        fullName: 'Lakshmi Narayana Rao',
        mobileNumber: '+91 97412 88320',
        email: 'lakshmi.rao@example.org',
        dateOfBirth: '1985-11-05',
        gender: 'Female' as const,
        bloodGroup: 'A+',
        emergencyContact: 'Suresh Rao (+91 97412 88321)',
        preferredLanguage: 'te' as const,
        consentGiven: true,
        consentTimestamp: nowIso,
        authorizedDoctorIds: [doctorUid],
        isDemo: true,
        createdBy: doctorUid,
      },
      intake: {
        id: `intake_lakshmi_${suffix}`,
        patientId: `demo_lakshmi_${suffix}`,
        patientName: 'Lakshmi Narayana Rao',
        language: 'te' as const,
        authorizedDoctorIds: [doctorUid],
        originalTranscript: [
          {
            role: 'assistant' as const,
            text: 'నమస్కారం! ఈరోజు మీకు ఎలాంటి ఆరోగ్య సమస్యలు ఉన్నాయో చెప్పండి.',
            timestamp: nowIso,
          },
          {
            role: 'user' as const,
            text: 'గత 2 వారాలుగా కుడి మోకాలిలో నొప్పి మరియు ఉదయం నిద్రలేచినప్పుడు బిగుతుగా అనిపిస్తోంది.',
            timestamp: nowIso,
          },
        ],
        aiSummary: {
          patientDetails: 'Lakshmi Narayana Rao, 41-year-old Female, Blood Group A+, Preferred Language: Telugu.',
          mainSymptoms: 'Right knee joint pain and morning stiffness.',
          symptomDuration: '2 weeks.',
          previousMedicalHistory: 'Vitamin D deficiency noted 1 year ago.',
          currentMedications: 'Cholecalciferol 60,000 IU weekly (occasional).',
          allergies: 'Peanuts (mild skin rash).',
          otherRelevantInfo: 'Pain increases after prolonged standing.',
          clinicalNotes: 'Reviewed and confirmed by physician during outpatient visit.',
          disclaimer:
            'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
        },
        doctorEditedSummary: {
          patientDetails: 'Lakshmi Narayana Rao, 41-year-old Female, Blood Group A+, Preferred Language: Telugu.',
          mainSymptoms: 'Right knee joint pain with 20-minute morning stiffness, worse on prolonged standing.',
          symptomDuration: '2 weeks.',
          previousMedicalHistory: 'Prior Vitamin D deficiency (2025); no prior knee trauma.',
          currentMedications: 'Cholecalciferol 60,000 IU weekly.',
          allergies: 'Peanuts (mild urticaria).',
          otherRelevantInfo: 'No swelling or locking reported on exam.',
          clinicalNotes: 'Advised knee X-ray AP/Lateral and serum Vitamin D reassessment.',
          disclaimer:
            'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
        },
        editHistory: [
          {
            editedByUid: doctorUid,
            editedByName: doctorName,
            editedAt: nowIso,
            changeSummary: 'Clarified morning stiffness duration and documented absence of joint locking.',
            previousSummary: {
              patientDetails: 'Lakshmi Narayana Rao, 41-year-old Female, Blood Group A+, Preferred Language: Telugu.',
              mainSymptoms: 'Right knee joint pain and morning stiffness.',
              symptomDuration: '2 weeks.',
              previousMedicalHistory: 'Vitamin D deficiency noted 1 year ago.',
              currentMedications: 'Cholecalciferol 60,000 IU weekly (occasional).',
              allergies: 'Peanuts (mild skin rash).',
              otherRelevantInfo: 'Pain increases after prolonged standing.',
              clinicalNotes: 'Reviewed and confirmed by physician during outpatient visit.',
              disclaimer:
                'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
            },
          },
        ],
        status: 'reviewed' as const,
        reviewedByDoctorId: doctorUid,
        reviewedByDoctorName: doctorName,
        doctorNotes: 'Physical exam shows mild medial joint line tenderness. Ordered baseline knee radiograph.',
      },
      report: {
        id: `report_lakshmi_${suffix}`,
        patientId: `demo_lakshmi_${suffix}`,
        authorizedDoctorIds: [doctorUid],
        title: '25-OH Vitamin D Assessment',
        reportType: 'lab_report' as const,
        reportDate: '2026-09-15',
        facilityName: 'Apollo Clinic Hyderabad',
        sourceFileName: 'vitd_report.pdf',
        sourceMimeType: 'application/pdf',
        serverFileKey: '',
        rawExtractedText: '25-Hydroxy Vitamin D: 18.4 ng/mL (Insufficient: 10 - 29 ng/mL)',
        structuredFindings: ['25-OH Vitamin D level below optimal range (18.4 ng/mL)'],
        medicationsMentioned: ['Cholecalciferol 60,000 IU'],
        vitalsOrLabValues: [
          { label: '25-OH Vitamin D', value: '18.4', unit: 'ng/mL', referenceRange: '30 - 100' },
        ],
        patientNotes: 'Previous year baseline test.',
        verifiedByPatient: true,
      },
      appointment: {
        id: `appt_lakshmi_${suffix}`,
        patientId: `demo_lakshmi_${suffix}`,
        patientName: 'Lakshmi Narayana Rao',
        doctorId: doctorUid,
        doctorName,
        doctorSpecialisation: doctorSpecialisation || 'General Medicine',
        authorizedDoctorIds: [doctorUid],
        scheduledDate: '2026-11-28',
        scheduledTime: '04:00 PM',
        visitType: 'In-Person Kiosk' as const,
        reason: 'Right knee pain follow-up',
        status: 'completed' as const,
        consultationNotes: 'Completed physical examination; advised physiotherapy & imaging.',
      },
    },
  ];

  for (const item of demoCases) {
    try {
      await setDoc(doc(db, 'patients', item.patientId), {
        ...item.patient,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `patients/${item.patientId}`);
    }

    try {
      await setDoc(doc(db, 'intakes', item.intake.id), {
        ...item.intake,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `intakes/${item.intake.id}`);
    }

    try {
      await setDoc(doc(db, 'reports', item.report.id), {
        ...item.report,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `reports/${item.report.id}`);
    }

    try {
      await setDoc(doc(db, 'appointments', item.appointment.id), {
        ...item.appointment,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `appointments/${item.appointment.id}`);
    }
  }

  return demoCases.length;
}
