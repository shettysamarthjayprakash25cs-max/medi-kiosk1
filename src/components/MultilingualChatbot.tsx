import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Circle,
  ClipboardEdit,
  FileText,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Stethoscope,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { generateIntakeSummary, sendIntakeChatTurn } from '../lib/api';
import { db, formatFirestoreDate, handleFirestoreError, OperationType } from '../lib/firebase';
import { buildIntakeSummaryPdf, type GeneratedPdfResult } from '../lib/pdfGenerator';
import {
  calculateAge,
  SUPPORTED_LANGUAGES,
  type AppointmentRecord,
  type ChatTurn,
  type DoctorPublic,
  type IntakeChecklist,
  type IntakeRecord,
  type IntakeSummaryData,
  type LanguageCode,
  type PatientProfile,
} from '../types/medikiosk';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((ev: Event) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((ev: Event) => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

interface MultilingualChatbotProps {
  patient: PatientProfile;
  intakes: IntakeRecord[];
  appointments: AppointmentRecord[];
  verifiedDoctors: DoctorPublic[];
  onIntakeSaved: (intake: IntakeRecord) => void;
  onAppointmentUpdated: (apptId: string, patch: Partial<AppointmentRecord>) => void;
  onAuthorizedDoctorsSynced: (nextIds: string[]) => void;
  onSyncDoctorsAcrossRecords: (nextIds: string[]) => Promise<void>;
  onPreviewPdf: (pdf: GeneratedPdfResult) => void;
}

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

export function MultilingualChatbot({
  patient,
  intakes,
  appointments,
  verifiedDoctors,
  onIntakeSaved,
  onAppointmentUpdated,
  onAuthorizedDoctorsSynced,
  onSyncDoctorsAcrossRecords,
  onPreviewPdf,
}: MultilingualChatbotProps) {
  const initialLang = SUPPORTED_LANGUAGES.find((l) => l.code === patient.preferredLanguage)
    ? patient.preferredLanguage
    : 'en';

  const [language, setLanguage] = useState<LanguageCode>(initialLang);
  const currentLangMeta =
    SUPPORTED_LANGUAGES.find((l) => l.code === language) || SUPPORTED_LANGUAGES[0];

  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      role: 'assistant',
      text: currentLangMeta.greeting,
      timestamp: new Date().toISOString(),
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);

  // Free browser Web Speech API & SpeechSynthesis state
  const [speechRecognitionSupported] = useState<boolean>(
    () => getSpeechRecognitionConstructor() !== null
  );
  const [speechSynthesisSupported] = useState<boolean>(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window
  );
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceReadout, setVoiceReadout] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedMessageText, setFailedMessageText] = useState<string | null>(null);

  const [checklist, setChecklist] = useState<IntakeChecklist>({
    symptoms: false,
    duration: false,
    history: false,
    medications: false,
    allergies: false,
  });
  const [isIntakeComplete, setIsIntakeComplete] = useState(false);

  const [isSummarizing, setIsSummarizing] = useState(false);
  const [generatedSummary, setGeneratedSummary] = useState<IntakeSummaryData | null>(null);
  const [isEditingSummary, setIsEditingSummary] = useState(false);
  const [draftSummary, setDraftSummary] = useState<IntakeSummaryData | null>(null);
  const [selectedDoctorIds, setSelectedDoctorIds] = useState<string[]>(() =>
    Array.from(
      new Set([
        ...(patient.authorizedDoctorIds || []),
        ...appointments.filter((a) => a.status !== 'cancelled').map((a) => a.doctorId),
      ])
    ).slice(0, 10)
  );
  const [isSavingIntake, setIsSavingIntake] = useState(false);
  const [isSyncingDoctors, setIsSyncingDoctors] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [liveSyncStatus, setLiveSyncStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const messagesRef = useRef<ChatTurn[]>(messages);
  const languageRef = useRef<LanguageCode>(language);
  const voiceReadoutRef = useRef<boolean>(voiceReadout);
  const latestTranscriptRef = useRef<string>('');
  const speechDispatchedRef = useRef<boolean>(false);

  const activeIntakeIdRef = useRef<string | null>(null);
  const persistedIntakeIdsRef = useRef<Set<string>>(new Set());
  const hydratedIntakeIdRef = useRef<string | null>(null);
  const autoCompletedIntakeRef = useRef<Set<string>>(new Set());
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const selectedDoctorIdsRef = useRef<string[]>(selectedDoctorIds);

  const inProgressIntake = useMemo(() => {
    const candidates = intakes.filter(
      (i) =>
        i.patientId === patient.uid &&
        i.consultationStatus === 'in_progress' &&
        i.status === 'pending_review'
    );
    if (candidates.length === 0) return null;
    return [...candidates].sort(
      (a, b) =>
        Math.max(toTimestampMs(b.updatedAt), toTimestampMs(b.createdAt)) -
        Math.max(toTimestampMs(a.updatedAt), toTimestampMs(a.createdAt))
    )[0];
  }, [intakes, patient.uid]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    voiceReadoutRef.current = voiceReadout;
  }, [voiceReadout]);

  useEffect(() => {
    selectedDoctorIdsRef.current = selectedDoctorIds;
  }, [selectedDoctorIds]);

  useEffect(() => {
    const merged = Array.from(
      new Set([
        ...(patient.authorizedDoctorIds || []),
        ...selectedDoctorIdsRef.current,
        ...appointments.filter((a) => a.status !== 'cancelled').map((a) => a.doctorId),
      ])
    ).slice(0, 10);
    setSelectedDoctorIds(merged);
  }, [patient.authorizedDoctorIds, appointments]);

  // Resume an existing in-progress consultation if the patient returns without starting a fresh message
  useEffect(() => {
    if (!inProgressIntake) return;
    if (hydratedIntakeIdRef.current === inProgressIntake.id) return;
    if (activeIntakeIdRef.current && activeIntakeIdRef.current !== inProgressIntake.id) return;
    if (messagesRef.current.some((m) => m.role === 'user')) return;

    hydratedIntakeIdRef.current = inProgressIntake.id;
    activeIntakeIdRef.current = inProgressIntake.id;
    persistedIntakeIdsRef.current.add(inProgressIntake.id);

    if (inProgressIntake.originalTranscript.length > 0) {
      setMessages(inProgressIntake.originalTranscript);
    }
    setLanguage(inProgressIntake.language);
    if (inProgressIntake.authorizedDoctorIds.length > 0) {
      setSelectedDoctorIds((prev) =>
        Array.from(new Set([...prev, ...inProgressIntake.authorizedDoctorIds])).slice(0, 10)
      );
    }
  }, [inProgressIntake]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, generatedSummary, interimTranscript]);

  // Load browser SpeechSynthesis voices safely
  useEffect(() => {
    if (!speechSynthesisSupported) return;
    const syncVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        setAvailableVoices(voices);
      }
    };
    syncVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', syncVoices);
    };
  }, [speechSynthesisSupported]);

  // Clean up speech recognition and synthesis on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const speakText = useCallback(
    (text: string, langCode: LanguageCode, force = false) => {
      if (!speechSynthesisSupported) {
        if (force) {
          setErrorMsg('Voice playback (SpeechSynthesis) is not supported in this browser.');
        }
        return;
      }
      if (!force && !voiceReadoutRef.current) {
        return;
      }
      const cleanText = text.trim();
      if (!cleanText) return;

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(cleanText);
        const locale =
          SUPPORTED_LANGUAGES.find((l) => l.code === langCode)?.speechLocale || 'en-IN';
        utterance.lang = locale;

        const voices =
          availableVoices.length > 0 ? availableVoices : window.speechSynthesis.getVoices();
        const exactVoice = voices.find(
          (v) => v.lang.toLowerCase() === locale.toLowerCase()
        );
        const langPrefixVoice = voices.find((v) =>
          v.lang.toLowerCase().startsWith(langCode.toLowerCase())
        );
        if (exactVoice) {
          utterance.voice = exactVoice;
        } else if (langPrefixVoice) {
          utterance.voice = langPrefixVoice;
        }

        utterance.rate = 0.96;
        utterance.pitch = 1.0;
        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);

        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
      }
    },
    [availableVoices, speechSynthesisSupported]
  );

  const getMergedAuthorizedDoctorIds = useCallback(
    (overrideDoctorIds?: string[]) => {
      return Array.from(
        new Set([
          ...(patient.authorizedDoctorIds || []),
          ...(overrideDoctorIds ?? selectedDoctorIdsRef.current),
          ...appointments.filter((a) => a.status !== 'cancelled').map((a) => a.doctorId),
        ])
      ).slice(0, 10);
    },
    [appointments, patient.authorizedDoctorIds]
  );

  const buildLocalPatientDetails = useCallback(() => {
    const ageLabel = calculateAge(patient.dateOfBirth);
    return `${patient.fullName} · ID: ${patient.uid} · Age: ${ageLabel} · ${patient.gender} · Blood Group: ${
      patient.bloodGroup || 'Not specified'
    } · DOB: ${patient.dateOfBirth || 'Not provided'} · Mobile: ${patient.mobileNumber}`;
  }, [patient]);

  const buildInProgressSummary = useCallback(
    (transcript: ChatTurn[]): IntakeSummaryData => {
      const userUtterances = transcript
        .filter((t) => t.role === 'user')
        .map((t) => t.text.trim())
        .filter(Boolean);
      return {
        patientDetails: buildLocalPatientDetails(),
        mainSymptoms:
          userUtterances.length > 0
            ? userUtterances.join(' | ').slice(0, 1800)
            : 'Consultation in progress',
        symptomDuration: 'Being collected in live chat',
        symptomSeverity: 'Being collected in live chat',
        previousMedicalHistory: 'Pending final summary',
        currentMedications: 'Pending final summary',
        allergies: 'Pending final summary',
        otherRelevantInfo: 'Live consultation transcript is syncing to doctor portal.',
        clinicalNotes: 'Consultation in progress — complete summary will be generated at end of chat.',
        disclaimer:
          'This structured clinical intake summary organizes information reported by the patient and is not a medical diagnosis. Please consult a verified doctor.',
      };
    },
    [buildLocalPatientDetails]
  );

  const persistIntakeToFirestore = useCallback(
    async (opts: {
      transcript: ChatTurn[];
      lang: LanguageCode;
      summary: IntakeSummaryData | null;
      consultationStatus: 'in_progress' | 'completed';
      overrideDoctorIds?: string[];
    }): Promise<IntakeRecord> => {
      const mergedDoctorIds = getMergedAuthorizedDoctorIds(opts.overrideDoctorIds);

      if (!activeIntakeIdRef.current) {
        activeIntakeIdRef.current = `intake_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      }
      const intakeId = activeIntakeIdRef.current;
      const summaryToWrite = opts.summary || buildInProgressSummary(opts.transcript);
      const safeTranscript = opts.transcript.slice(-60);

      let resultRecord: IntakeRecord | null = null;

      const task = persistQueueRef.current.then(async () => {
        setLiveSyncStatus('saving');

        // Ensure patient profile shares authorizedDoctorIds if new doctor IDs came from appointments or toggles
        const existingPatientDocs = patient.authorizedDoctorIds || [];
        const hasNewDocIds = mergedDoctorIds.some((id) => !existingPatientDocs.includes(id));
        if (hasNewDocIds) {
          try {
            await updateDoc(doc(db, 'patients', patient.uid), {
              authorizedDoctorIds: mergedDoctorIds,
              updatedAt: serverTimestamp(),
            });
            onAuthorizedDoctorsSynced(mergedDoctorIds);
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, `patients/${patient.uid}`);
          }
        }

        const existsInDb = persistedIntakeIdsRef.current.has(intakeId);
        if (!existsInDb) {
          const payload = {
            id: intakeId,
            patientId: patient.uid,
            patientName: patient.fullName,
            language: opts.lang,
            authorizedDoctorIds: mergedDoctorIds,
            originalTranscript: safeTranscript,
            aiSummary: summaryToWrite,
            doctorEditedSummary: null,
            editHistory: [],
            status: 'pending_review' as const,
            consultationStatus: opts.consultationStatus,
            reviewedByDoctorId: '',
            reviewedByDoctorName: '',
            doctorNotes: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          try {
            await setDoc(doc(db, 'intakes', intakeId), payload);
            persistedIntakeIdsRef.current.add(intakeId);
            resultRecord = {
              ...payload,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, `intakes/${intakeId}`);
          }
        } else {
          try {
            await updateDoc(doc(db, 'intakes', intakeId), {
              language: opts.lang,
              authorizedDoctorIds: mergedDoctorIds,
              originalTranscript: safeTranscript,
              aiSummary: summaryToWrite,
              consultationStatus: opts.consultationStatus,
              updatedAt: serverTimestamp(),
            });
            const existingLocal = intakes.find((i) => i.id === intakeId);
            resultRecord = {
              id: intakeId,
              patientId: patient.uid,
              patientName: patient.fullName,
              language: opts.lang,
              authorizedDoctorIds: mergedDoctorIds,
              originalTranscript: safeTranscript,
              aiSummary: summaryToWrite,
              doctorEditedSummary: existingLocal?.doctorEditedSummary ?? null,
              editHistory: existingLocal?.editHistory ?? [],
              status: existingLocal?.status ?? 'pending_review',
              consultationStatus: opts.consultationStatus,
              reviewedByDoctorId: existingLocal?.reviewedByDoctorId ?? '',
              reviewedByDoctorName: existingLocal?.reviewedByDoctorName ?? '',
              doctorNotes: existingLocal?.doctorNotes ?? '',
              createdAt: existingLocal?.createdAt ?? new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, `intakes/${intakeId}`);
          }
        }

        if (resultRecord) {
          onIntakeSaved(resultRecord);
        }
        setLiveSyncStatus('saved');
      });

      persistQueueRef.current = task.catch((err) => {
        setLiveSyncStatus('idle');
        throw err;
      });

      await persistQueueRef.current;
      return resultRecord!;
    },
    [
      buildInProgressSummary,
      getMergedAuthorizedDoctorIds,
      intakes,
      onAuthorizedDoctorsSynced,
      onIntakeSaved,
      patient.authorizedDoctorIds,
      patient.fullName,
      patient.uid,
    ]
  );

  const markScheduledConsultationsCompleted = useCallback(async () => {
    const activeScheduled = appointments.filter(
      (a) => a.patientId === patient.uid && a.status === 'scheduled'
    );
    for (const appt of activeScheduled) {
      try {
        await updateDoc(doc(db, 'appointments', appt.id), {
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
        onAppointmentUpdated(appt.id, { status: 'completed', updatedAt: new Date().toISOString() });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `appointments/${appt.id}`);
      }
    }
  }, [appointments, onAppointmentUpdated, patient.uid]);

  const completeConsultationAndSave = useCallback(
    async (transcriptSnapshot: ChatTurn[], activeLang: LanguageCode) => {
      setErrorMsg(null);
      setIsSummarizing(true);
      setIsSavingIntake(true);
      try {
        const { summary } = await generateIntakeSummary({
          language: activeLang,
          messages: transcriptSnapshot.map((m) => ({ role: m.role, text: m.text })),
          clinicalDemographics: {
            gender: patient.gender,
            bloodGroup: patient.bloodGroup,
          },
        });

        const finalSummary: IntakeSummaryData = {
          ...summary,
          symptomSeverity: summary.symptomSeverity || 'Not specified',
          patientDetails: buildLocalPatientDetails(),
        };

        setGeneratedSummary(finalSummary);
        setDraftSummary(finalSummary);
        setIsEditingSummary(false);

        const savedRecord = await persistIntakeToFirestore({
          transcript: transcriptSnapshot,
          lang: activeLang,
          summary: finalSummary,
          consultationStatus: 'completed',
        });

        await markScheduledConsultationsCompleted();

        if (activeIntakeIdRef.current) {
          autoCompletedIntakeRef.current.add(activeIntakeIdRef.current);
        }
        setIsIntakeComplete(true);
        const sharedDocsCount = savedRecord.authorizedDoctorIds.length;
        setSavedNotice(
          sharedDocsCount > 0
            ? `Consultation submitted (ID: ${savedRecord.id}). Your full conversation and English summary are saved and visible on ${sharedDocsCount} authorized doctor dashboard(s).`
            : `Consultation saved (ID: ${savedRecord.id}). Select a consulting doctor above so your summary appears on their Doctor Dashboard.`
        );
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to generate and save the medical intake summary.'
        );
      } finally {
        setIsSummarizing(false);
        setIsSavingIntake(false);
      }
    },
    [
      buildLocalPatientDetails,
      markScheduledConsultationsCompleted,
      patient.bloodGroup,
      patient.gender,
      persistIntakeToFirestore,
    ]
  );

  const handleSendMessage = useCallback(
    async (overrideText?: string, isRetry = false) => {
      const trimmed = (overrideText ?? inputText).trim();
      if (!trimmed || isSending) return;

      setErrorMsg(null);
      setFailedMessageText(null);
      setSavedNotice(null);

      const activeLang = languageRef.current;
      let nextMessages: ChatTurn[];

      if (isRetry) {
        nextMessages = messagesRef.current;
      } else {
        const userTurn: ChatTurn = {
          role: 'user',
          text: trimmed,
          timestamp: new Date().toISOString(),
        };
        nextMessages = [...messagesRef.current, userTurn];
        setMessages(nextMessages);
        if (!overrideText) setInputText('');

        // Persist the patient's message to Firestore immediately
        void persistIntakeToFirestore({
          transcript: nextMessages,
          lang: activeLang,
          summary: generatedSummary,
          consultationStatus: generatedSummary ? 'completed' : 'in_progress',
        }).catch((err) => {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to save chat message to Firestore.'
          );
        });
      }

      setIsSending(true);

      try {
        const result = await sendIntakeChatTurn({
          language: activeLang,
          messages: nextMessages.map((m) => ({ role: m.role, text: m.text })),
        });

        if (!result.reply || typeof result.reply !== 'string') {
          throw new Error('The AI backend returned an empty response. Please try again.');
        }

        const assistantTurn: ChatTurn = {
          role: 'assistant',
          text: result.reply,
          timestamp: new Date().toISOString(),
        };
        const updatedTranscript = [...nextMessages, assistantTurn];
        setMessages(updatedTranscript);
        setChecklist(result.collectedChecklist);
        setIsIntakeComplete(result.isIntakeComplete);
        speakText(result.reply, activeLang);

        // Persist the AI response to the same Firestore intake document
        await persistIntakeToFirestore({
          transcript: updatedTranscript,
          lang: activeLang,
          summary: generatedSummary,
          consultationStatus: generatedSummary ? 'completed' : 'in_progress',
        });

        const currentId = activeIntakeIdRef.current;
        if (
          result.isIntakeComplete &&
          currentId &&
          !autoCompletedIntakeRef.current.has(currentId)
        ) {
          autoCompletedIntakeRef.current.add(currentId);
          void completeConsultationAndSave(updatedTranscript, activeLang);
        }
      } catch (err) {
        setFailedMessageText(trimmed);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Unable to reach the Medi-Kiosk AI backend. Please verify your connection and try again.'
        );
      } finally {
        setIsSending(false);
      }
    },
    [
      completeConsultationAndSave,
      generatedSummary,
      inputText,
      isSending,
      persistIntakeToFirestore,
      speakText,
    ]
  );

  const handleLanguageChange = (newLang: LanguageCode) => {
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      setIsListening(false);
      setInterimTranscript('');
    }
    stopSpeaking();
    setLanguage(newLang);
    setErrorMsg(null);
    setFailedMessageText(null);

    const meta = SUPPORTED_LANGUAGES.find((l) => l.code === newLang) || SUPPORTED_LANGUAGES[0];
    if (messages.length <= 1) {
      setMessages([
        {
          role: 'assistant',
          text: meta.greeting,
          timestamp: new Date().toISOString(),
        },
      ]);
    } else {
      const switchNotice: ChatTurn = {
        role: 'assistant',
        text: meta.greeting,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, switchNotice]);
    }
    speakText(meta.greeting, newLang);
  };

  const stopVoiceListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        setIsListening(false);
      }
    } else {
      setIsListening(false);
    }
  }, []);

  const startVoiceListening = useCallback(() => {
    setErrorMsg(null);
    setFailedMessageText(null);

    if (isListening) {
      stopVoiceListening();
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setErrorMsg(
        'Voice recognition (Web Speech API) is not supported in this browser. Please type your symptoms below or use Chrome/Edge.'
      );
      return;
    }

    // Stop AI speech playback before listening so the mic does not capture TTS audio
    stopSpeaking();

    try {
      const recognition = new SpeechRecognitionCtor();
      const langMeta =
        SUPPORTED_LANGUAGES.find((l) => l.code === languageRef.current) ||
        SUPPORTED_LANGUAGES[0];

      recognition.lang = langMeta.speechLocale;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      latestTranscriptRef.current = '';
      speechDispatchedRef.current = false;
      setInterimTranscript('');

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalText = '';
        let interimText = '';

        for (let i = 0; i < event.results.length; i++) {
          const resultItem = event.results[i];
          const textPiece = resultItem[0]?.transcript || '';
          if (resultItem.isFinal) {
            finalText += `${textPiece} `;
          } else {
            interimText += `${textPiece} `;
          }
        }

        const combinedFinal = finalText.trim();
        const combinedPreview = (combinedFinal || interimText).trim();
        if (combinedPreview) {
          latestTranscriptRef.current = combinedFinal || combinedPreview;
          setInterimTranscript(combinedPreview);
        }

        if (combinedFinal && !speechDispatchedRef.current) {
          speechDispatchedRef.current = true;
          setInterimTranscript('');
          setIsListening(false);
          try {
            recognition.stop();
          } catch {
            // ignore
          }
          void handleSendMessage(combinedFinal);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        setIsListening(false);
        setInterimTranscript('');

        switch (event.error) {
          case 'not-allowed':
          case 'service-not-allowed':
            setErrorMsg(
              'Microphone permission was denied. Please allow microphone access in your browser settings or type your message below.'
            );
            break;
          case 'no-speech':
            setErrorMsg(
              'No speech was detected. Please tap Start Speaking and speak clearly near your microphone.'
            );
            break;
          case 'audio-capture':
            setErrorMsg(
              'No working microphone was found on this device. Please check your mic or type your message below.'
            );
            break;
          case 'network':
            setErrorMsg(
              'Browser speech recognition encountered a network issue. Please try again or type your message below.'
            );
            break;
          case 'aborted':
            break;
          default:
            setErrorMsg(
              `Voice recognition error (${event.error}). Please try again or type your message below.`
            );
        }
      };

      recognition.onend = () => {
        setIsListening(false);
        const remainingText = latestTranscriptRef.current.trim();
        setInterimTranscript('');
        if (remainingText && !speechDispatchedRef.current) {
          speechDispatchedRef.current = true;
          void handleSendMessage(remainingText);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      setErrorMsg(
        'Unable to start browser voice recognition. Please ensure microphone permission is allowed or type your response below.'
      );
    }
  }, [handleSendMessage, isListening, stopSpeaking, stopVoiceListening]);

  const latestAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant');

  const handleReplayResponse = () => {
    setErrorMsg(null);
    if (!latestAssistantMessage) return;
    speakText(latestAssistantMessage.text, language, true);
  };

  const handleGenerateSummary = async () => {
    await completeConsultationAndSave(messagesRef.current, languageRef.current);
  };

  const applyDoctorSelection = useCallback(
    async (nextIds: string[]) => {
      const clamped = nextIds.slice(0, 10);
      setSelectedDoctorIds(clamped);
      const mergedDoctorIds = Array.from(
        new Set([
          ...clamped,
          ...appointments.filter((a) => a.status !== 'cancelled').map((a) => a.doctorId),
        ])
      ).slice(0, 10);
      setIsSyncingDoctors(true);
      setErrorMsg(null);
      try {
        await onSyncDoctorsAcrossRecords(mergedDoctorIds);
        onAuthorizedDoctorsSynced(mergedDoctorIds);
        const currentIntakeId = activeIntakeIdRef.current;
        if (currentIntakeId && persistedIntakeIdsRef.current.has(currentIntakeId)) {
          await updateDoc(doc(db, 'intakes', currentIntakeId), {
            authorizedDoctorIds: mergedDoctorIds,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        setErrorMsg(
          error instanceof Error ? error.message : 'Unable to update consulting doctor access.'
        );
      } finally {
        setIsSyncingDoctors(false);
      }
    },
    [appointments, onAuthorizedDoctorsSynced, onSyncDoctorsAcrossRecords]
  );

  const toggleDoctorSelection = (doctorId: string) => {
    const currentlySelected = selectedDoctorIdsRef.current;
    const nextIds = currentlySelected.includes(doctorId)
      ? currentlySelected.filter((id) => id !== doctorId)
      : currentlySelected.length < 10
      ? [...currentlySelected, doctorId]
      : currentlySelected;

    void applyDoctorSelection(nextIds);
  };

  const handleSaveSummaryEdits = async () => {
    if (!draftSummary || isSavingIntake) return;
    setIsSavingIntake(true);
    setErrorMsg(null);
    const cleanedSummary: IntakeSummaryData = {
      ...draftSummary,
      mainSymptoms: draftSummary.mainSymptoms.trim() || 'None reported',
      symptomDuration: draftSummary.symptomDuration.trim() || 'Not specified',
      symptomSeverity: (draftSummary.symptomSeverity || '').trim() || 'Not specified',
      previousMedicalHistory: draftSummary.previousMedicalHistory.trim() || 'None reported',
      currentMedications: draftSummary.currentMedications.trim() || 'None reported',
      allergies: draftSummary.allergies.trim() || 'None reported',
      otherRelevantInfo: draftSummary.otherRelevantInfo.trim() || 'None reported',
    };
    setGeneratedSummary(cleanedSummary);
    try {
      const savedRecord = await persistIntakeToFirestore({
        transcript: messagesRef.current,
        lang: languageRef.current,
        summary: cleanedSummary,
        consultationStatus: 'completed',
      });
      setIsEditingSummary(false);
      setSavedNotice(
        `Your corrected medical summary (ID: ${savedRecord.id}) has been saved and updated for your doctor.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save summary corrections.'
      );
    } finally {
      setIsSavingIntake(false);
    }
  };

  const handleSaveIntakeRecord = async () => {
    if (!generatedSummary || isSavingIntake) return;
    setIsSavingIntake(true);
    setErrorMsg(null);
    try {
      const savedRecord = await persistIntakeToFirestore({
        transcript: messagesRef.current,
        lang: languageRef.current,
        summary: generatedSummary,
        consultationStatus: 'completed',
      });
      await markScheduledConsultationsCompleted();
      setSavedNotice(
        savedRecord.authorizedDoctorIds.length > 0
          ? `Submission confirmed (ID: ${savedRecord.id}). Shared with ${savedRecord.authorizedDoctorIds.length} authorized doctor(s).`
          : `Medical intake summary saved (ID: ${savedRecord.id}). Select a doctor above to share it with their dashboard.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to update saved intake summary.'
      );
    } finally {
      setIsSavingIntake(false);
    }
  };

  const handleResetChat = () => {
    stopSpeaking();
    if (isListening) stopVoiceListening();
    activeIntakeIdRef.current = null;
    hydratedIntakeIdRef.current = null;
    setMessages([
      {
        role: 'assistant',
        text: currentLangMeta.greeting,
        timestamp: new Date().toISOString(),
      },
    ]);
    setChecklist({
      symptoms: false,
      duration: false,
      history: false,
      medications: false,
      allergies: false,
    });
    setIsIntakeComplete(false);
    setGeneratedSummary(null);
    setDraftSummary(null);
    setIsEditingSummary(false);
    setSavedNotice(null);
    setLiveSyncStatus('idle');
    setErrorMsg(null);
    setFailedMessageText(null);
  };

  const hasUserMessages = messages.some((m) => m.role === 'user');

  return (
    <div className="space-y-5">
      {/* Language Selector & Voice Controls Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Multilingual Voice & Text AI Assistant
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Speak or type in English, Hindi, Kannada, or Telugu. Free browser speech handles voice input and spoken replies.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {SUPPORTED_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => handleLanguageChange(lang.code)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    language === lang.code
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {lang.nativeName}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !voiceReadout;
                setVoiceReadout(next);
                if (!next) {
                  stopSpeaking();
                }
              }}
              title={voiceReadout ? 'Mute automatic voice readout' : 'Enable automatic voice readout'}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                voiceReadout
                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {voiceReadout ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{voiceReadout ? 'Auto-Voice On' : 'Auto-Voice Off'}</span>
            </button>
          </div>
        </div>

        {/* Dedicated Voice Assistant Controls: Start Speaking, Stop Speaking, Replay Response */}
        <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startVoiceListening}
              disabled={!speechRecognitionSupported || isSending}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap min-h-[40px] ${
                isListening
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-blue-700 text-white hover:bg-blue-800'
              } disabled:opacity-50`}
            >
              {isListening ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop Listening</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>Start Speaking</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={stopSpeaking}
              disabled={!speechSynthesisSupported || !isSpeaking}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[40px] disabled:opacity-45"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Stop Speaking</span>
            </button>

            <button
              type="button"
              onClick={handleReplayResponse}
              disabled={!speechSynthesisSupported || !latestAssistantMessage}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap min-h-[40px] disabled:opacity-45"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Replay Response</span>
            </button>
          </div>

          <div className="text-xs text-slate-500">
            Voice locale: <span className="font-mono font-medium text-slate-700">{currentLangMeta.speechLocale}</span>
            {isSpeaking && (
              <span className="ml-2 font-semibold text-blue-700">· Reading response aloud</span>
            )}
          </div>
        </div>

        {!speechRecognitionSupported && (
          <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
            <MicOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Browser voice recognition is unavailable in this browser. You can type your symptoms below, or open Medi-Kiosk in Chrome or Edge for hands-free voice input.
            </span>
          </div>
        )}
      </div>

      {/* Consulting Doctor Authorization Bar (Ensures patient summaries reach Doctor Dashboard immediately) */}
      <div
        className={`rounded-xl border p-4 space-y-2.5 ${
          selectedDoctorIds.length === 0 && verifiedDoctors.length > 0
            ? 'bg-amber-50 border-amber-200'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Stethoscope className="w-4 h-4 text-blue-700 shrink-0" />
            <span>
              {selectedDoctorIds.length > 0
                ? `Sharing Consultation With ${selectedDoctorIds.length} Verified Doctor(s)`
                : 'Select Your Consulting Doctor'}
            </span>
            {isSyncingDoctors && (
              <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" /> Syncing...
              </span>
            )}
          </div>
          {verifiedDoctors.length > 0 && selectedDoctorIds.length === 0 && (
            <button
              type="button"
              disabled={isSyncingDoctors}
              onClick={() => applyDoctorSelection(verifiedDoctors.slice(0, 10).map((d) => d.uid))}
              className="px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 whitespace-nowrap self-start sm:self-auto"
            >
              Share with {verifiedDoctors.length === 1 ? verifiedDoctors[0].fullName : 'All Verified Doctors'}
            </button>
          )}
        </div>

        {verifiedDoctors.length === 0 ? (
          <p className="text-xs text-slate-600">
            No verified doctors are currently listed. Ask your clinic administrator to verify a doctor account so you can share your consultation summary.
          </p>
        ) : (
          <>
            <p className="text-xs text-slate-600">
              {selectedDoctorIds.length === 0
                ? 'Choose at least one verified doctor below so your symptoms and AI medical summary appear directly on their Doctor Dashboard.'
                : 'Authorized doctors receive your live intake summary and medical history automatically.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {verifiedDoctors.map((docItem) => {
                const selected = selectedDoctorIds.includes(docItem.uid);
                return (
                  <button
                    key={docItem.uid}
                    type="button"
                    disabled={isSyncingDoctors}
                    onClick={() => toggleDoctorSelection(docItem.uid)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors min-h-[36px] ${
                      selected
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    <span>{docItem.fullName}</span>
                    <span className={selected ? 'text-blue-100' : 'text-slate-400'}>
                      · {docItem.specialisation}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Checklist Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {[
            { key: 'symptoms', label: 'Symptoms' },
            { key: 'duration', label: 'Duration' },
            { key: 'history', label: 'Past History' },
            { key: 'medications', label: 'Medicines' },
            { key: 'allergies', label: 'Allergies' },
          ].map((item) => {
            const done = checklist[item.key as keyof IntakeChecklist];
            return (
              <span
                key={item.key}
                className={`inline-flex items-center gap-1.5 font-medium ${
                  done ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-300 shrink-0" />
                )}
                {item.label}
              </span>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {liveSyncStatus === 'saving' && (
            <span className="text-[11px] font-medium text-blue-700">Saving chat...</span>
          )}
          {liveSyncStatus === 'saved' && (
            <span className="text-[11px] font-medium text-emerald-700">Synced to record</span>
          )}
          {hasUserMessages && (
            <button
              type="button"
              onClick={handleResetChat}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
            >
              New Session
            </button>
          )}
          <button
            type="button"
            disabled={!hasUserMessages || isSummarizing || isSending}
            onClick={handleGenerateSummary}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
              isIntakeComplete
                ? 'bg-blue-700 text-white hover:bg-blue-800'
                : 'bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100'
            }`}
          >
            {isSummarizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileText className="w-3.5 h-3.5" />
            )}
            {isSummarizing
              ? 'Generating & Saving Summary...'
              : generatedSummary
              ? 'Update Medical Summary'
              : 'Finish Consultation & Save Summary'}
          </button>
        </div>
      </div>

      {/* Chat Thread */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
        <div className="h-[360px] sm:h-[400px] overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/60">
          {messages.map((turn, idx) => {
            const isUser = turn.role === 'user';
            return (
              <div key={idx} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-blue-700 text-white rounded-br-xs'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-xs'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <span className="text-[11px] font-medium opacity-75">
                      {isUser ? patient.fullName : 'Medi-Kiosk Assistant'}
                    </span>
                    {!isUser && speechSynthesisSupported && (
                      <button
                        type="button"
                        onClick={() => speakText(turn.text, language, true)}
                        aria-label="Replay this AI response"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 transition-colors"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>Listen</span>
                      </button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                </div>
              </div>
            );
          })}

          {isListening && (
            <div className="flex justify-end">
              <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-br-xs px-4 py-3 text-sm bg-blue-50 border border-blue-200 text-blue-950">
                <div className="text-[11px] font-semibold text-blue-700 mb-1 flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5" />
                  Listening in {currentLangMeta.name}...
                </div>
                <p className="text-sm italic text-slate-700">
                  {interimTranscript || 'Speak clearly into your microphone...'}
                </p>
              </div>
            </div>
          )}

          {isSending && (
            <div className="flex justify-start">
              <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-xs px-4 py-3 text-xs text-slate-500 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                <span>Waiting for Medi-Kiosk AI ({currentLangMeta.name})...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {errorMsg && (
          <div className="px-4 py-3 bg-red-50 border-t border-red-200 text-xs text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2 font-medium">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            {failedMessageText && (
              <button
                type="button"
                disabled={isSending}
                onClick={() => handleSendMessage(failedMessageText, true)}
                className="px-3 py-1.5 bg-red-700 text-white text-xs font-semibold rounded-lg hover:bg-red-800 whitespace-nowrap self-start sm:self-center shrink-0"
              >
                Retry AI Request
              </button>
            )}
          </div>
        )}

        {/* Composer (Voice Microphone Button + Text Input + Send) */}
        <div className="p-3 sm:p-4 bg-white border-t border-slate-200 flex items-end gap-2.5">
          <button
            type="button"
            onClick={startVoiceListening}
            disabled={!speechRecognitionSupported || isSending}
            aria-label={isListening ? 'Stop listening' : 'Speak with microphone'}
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors shrink-0 ${
              isListening
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100'
            } disabled:opacity-45`}
          >
            {isListening ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Stop</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" />
                <span className="hidden sm:inline">Mic</span>
              </>
            )}
          </button>

          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder={
              isListening
                ? `Listening in ${currentLangMeta.name}... speak now or tap Stop`
                : currentLangMeta.placeholder
            }
            className="flex-1 resize-none rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 min-h-[44px] max-h-28"
          />

          <button
            type="button"
            disabled={!inputText.trim() || isSending || isListening}
            onClick={() => handleSendMessage()}
            aria-label="Send message"
            className="min-h-[44px] px-4 bg-blue-700 text-white rounded-xl hover:bg-blue-800 transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold disabled:opacity-45 shrink-0"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
      </div>

      {/* Generated Structured Medical Summary */}
      {generatedSummary && (
        <div className="bg-white border border-blue-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Organized AI Medical History Summary
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Review or correct any symptom or medication detail before your doctor reviews it.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  if (isEditingSummary) {
                    setIsEditingSummary(false);
                    setDraftSummary(generatedSummary);
                  } else {
                    setDraftSummary({ ...generatedSummary });
                    setIsEditingSummary(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <ClipboardEdit className="w-3.5 h-3.5" />
                {isEditingSummary ? 'Cancel Edit' : 'Correct / Edit Info'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const tempRecord: IntakeRecord = {
                    id: activeIntakeIdRef.current || 'preview',
                    patientId: patient.uid,
                    patientName: patient.fullName,
                    language,
                    authorizedDoctorIds: selectedDoctorIds,
                    originalTranscript: messages,
                    aiSummary: generatedSummary,
                    doctorEditedSummary: null,
                    editHistory: [],
                    status: 'pending_review',
                    reviewedByDoctorId: '',
                    reviewedByDoctorName: '',
                    doctorNotes: '',
                    createdAt: new Date().toISOString(),
                  };
                  onPreviewPdf(buildIntakeSummaryPdf(tempRecord, patient));
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Preview PDF
              </button>
            </div>
          </div>

          {isEditingSummary && draftSummary ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {(
                  [
                    ['mainSymptoms', 'Main Symptoms'],
                    ['symptomDuration', 'Duration of Symptoms'],
                    ['symptomSeverity', 'Symptom Severity'],
                    ['previousMedicalHistory', 'Previous Medical History'],
                    ['currentMedications', 'Current Medications'],
                    ['allergies', 'Allergies'],
                    ['otherRelevantInfo', 'Other Relevant Information'],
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
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:border-blue-600"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingSummary(false);
                    setDraftSummary(generatedSummary);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingIntake}
                  onClick={handleSaveSummaryEdits}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isSavingIntake ? 'Saving Corrections...' : 'Save Corrected Summary'}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              {[
                ['Patient Details', generatedSummary.patientDetails],
                ['Main Symptoms', generatedSummary.mainSymptoms],
                ['Duration of Symptoms', generatedSummary.symptomDuration],
                ['Symptom Severity', generatedSummary.symptomSeverity || 'Not specified'],
                ['Previous Medical History', generatedSummary.previousMedicalHistory],
                ['Current Medications', generatedSummary.currentMedications],
                ['Allergies', generatedSummary.allergies],
                ['Other Relevant Information', generatedSummary.otherRelevantInfo],
                ['Clinical Intake Notes', generatedSummary.clinicalNotes],
              ].map(([label, val]) => (
                <div key={label} className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  <div className="text-xs font-semibold text-blue-900 mb-1">{label}</div>
                  <p className="text-slate-700 text-xs sm:text-sm leading-relaxed">{val}</p>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{generatedSummary.disclaimer}</span>
          </div>

          {savedNotice && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <div>{savedNotice}</div>
                  <div className="text-[11px] text-emerald-700 font-mono mt-0.5">
                    Patient ID: {patient.uid}
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono text-emerald-700 shrink-0">
                {formatFirestoreDate(new Date().toISOString())}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={isSavingIntake}
              onClick={handleSaveIntakeRecord}
              className="px-5 py-2.5 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors disabled:opacity-50"
            >
              {isSavingIntake
                ? 'Saving Summary...'
                : savedNotice
                ? 'Re-Sync Medical Record'
                : 'Confirm & Submit Summary'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
