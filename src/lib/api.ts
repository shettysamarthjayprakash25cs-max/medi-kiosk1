import { getFreshIdToken } from './firebase';
import type {
  IntakeChecklist,
  IntakeSummaryData,
  LanguageCode,
  ReportType,
  VitalOrLabItem,
} from '../types/medikiosk';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

function buildApiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

async function authorizedPost<TResponse>(url: string, body: unknown): Promise<TResponse> {
  const token = await getFreshIdToken();
  const response = await fetch(buildApiUrl(url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string } & TResponse;
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  language: LanguageCode;
}): Promise<{ transcript: string }> {
  return authorizedPost<{ transcript: string }>('/api/ai/transcribe', params);
}

export async function sendIntakeChatTurn(params: {
  language: LanguageCode;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<{
  reply: string;
  isIntakeComplete: boolean;
  collectedChecklist: IntakeChecklist;
}> {
  return authorizedPost('/api/ai/chat', params);
}

export async function generateIntakeSummary(params: {
  language: LanguageCode;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  clinicalDemographics: {
    gender: string;
    bloodGroup: string;
  };
}): Promise<{ summary: IntakeSummaryData }> {
  return authorizedPost('/api/ai/summarize', params);
}

export interface OcrExtractionResult {
  serverFileKey: string;
  extracted: {
    title: string;
    reportType: ReportType;
    reportDate: string;
    facilityName: string;
    rawExtractedText: string;
    structuredFindings: string[];
    medicationsMentioned: string[];
    vitalsOrLabValues: VitalOrLabItem[];
  };
}

export async function extractReportWithOcr(params: {
  fileBase64: string;
  mimeType: string;
  fileName: string;
}): Promise<OcrExtractionResult> {
  return authorizedPost('/api/reports/ocr', params);
}

export async function fetchAuthorizedReportBlobUrl(serverFileKey: string): Promise<string> {
  const token = await getFreshIdToken();
  const response = await fetch(buildApiUrl(`/api/reports/file/${serverFileKey}`), {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to load original report file.');
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}
