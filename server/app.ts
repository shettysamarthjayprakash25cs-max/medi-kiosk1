import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { importX509, jwtVerify } from 'jose';

const UPLOADS_ROOT = process.env.VERCEL
  ? path.resolve('/tmp', 'medikiosk-uploads')
  : path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

interface FirebaseAppletConfig {
  projectId: string;
}

function loadFirebaseProjectId(): string {
  const envProjectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    return envProjectId;
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (parsed.projectId) {
      return parsed.projectId;
    }
  }

  throw new Error(
    'Missing Firebase project ID. Set FIREBASE_PROJECT_ID or include firebase-applet-config.json.'
  );
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

// Cached Google x509 public certs for Firebase ID Token verification
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys: ${resp.status}`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  const certs = (await resp.json()) as Record<string, string>;
  certCache = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

async function verifyFirebaseBearerToken(authHeader: string | undefined): Promise<AuthenticatedUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing Bearer token');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('Empty Bearer token');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const headerJson = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
    kid?: string;
    alg?: string;
  };
  if (!headerJson.kid) {
    throw new Error('Missing token kid header');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[headerJson.kid];
  if (!certPem) {
    throw new Error('Unknown token signing key');
  }

  const publicKey = await importX509(certPem, 'RS256');
  const { payload } = await jwtVerify(token, publicKey, {
    issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
    audience: FIREBASE_PROJECT_ID,
  });

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true;
  if (!uid) {
    throw new Error('Invalid user token');
  }
  return { uid, email, emailVerified };
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    req.authUser = await verifyFirebaseBearerToken(req.headers.authorization);
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Authentication required',
    });
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'Medi-Kiosk/1.0',
      },
    },
  });
}

function formatGeminiError(
  error: unknown,
  fallbackMessage: string
): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error);
  let parsedCode: number | undefined;
  let parsedStatus = '';
  let parsedMsg = '';

  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const obj = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      parsedCode = obj.error?.code;
      parsedStatus = obj.error?.status || '';
      parsedMsg = obj.error?.message || '';
    } catch {
      // ignore JSON parse failure
    }
  }

  const status =
    typeof (error as { status?: unknown })?.status === 'number'
      ? (error as { status: number }).status
      : parsedCode || 500;

  if (status === 403 || parsedStatus === 'PERMISSION_DENIED') {
    return {
      status: 403,
      message:
        parsedMsg ||
        'Document OCR access was denied (403). Please verify your server GEMINI_API_KEY and billing configuration.',
    };
  }
  if (status === 429 || parsedStatus === 'RESOURCE_EXHAUSTED') {
    return {
      status: 429,
      message:
        'Document OCR rate limit or quota exceeded (429). Please wait a moment and try again.',
    };
  }
  if (status === 400 || parsedStatus === 'INVALID_ARGUMENT') {
    return {
      status: 400,
      message: parsedMsg || 'Invalid request sent to document OCR service (400).',
    };
  }
  if (status === 404 || parsedStatus === 'NOT_FOUND') {
    return {
      status: 404,
      message: parsedMsg || 'Requested OCR model was not found (404).',
    };
  }

  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: parsedMsg || raw || fallbackMessage,
  };
}

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  kn: 'Kannada (ಕನ್ನಡ)',
  hi: 'Hindi (हिन्दी)',
  te: 'Telugu (తెలుగు)',
};

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const PREFERRED_GROQ_MODELS = [
  ...(process.env.GROQ_MODEL ? [process.env.GROQ_MODEL] : []),
  'openai/gpt-oss-120b',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
  'qwen/qwen3-32b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

const GROQ_MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
let groqModelCache: { models: string[]; expiresAt: number } | null = null;

function isChatCapableGroqModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  const excludedTokens = ['whisper', 'tts', 'orpheus', 'guard', 'safeguard', 'playai', 'compound'];
  return !excludedTokens.some((token) => lower.includes(token));
}

function rankGroqModels(availableIds: string[]): string[] {
  const uniqueAvailable = Array.from(new Set(availableIds)).filter(isChatCapableGroqModel);
  const preferredAvailable = PREFERRED_GROQ_MODELS.filter((id) => uniqueAvailable.includes(id));
  const remainingAvailable = uniqueAvailable.filter((id) => !preferredAvailable.includes(id));
  return [...preferredAvailable, ...remainingAvailable];
}

async function discoverGroqChatModels(
  apiKey: string,
  forceRefresh = false
): Promise<{
  models: string[];
  probeOk: boolean;
  probeError?: string;
}> {
  const now = Date.now();
  if (
    !forceRefresh &&
    groqModelCache &&
    now < groqModelCache.expiresAt &&
    groqModelCache.models.length > 0
  ) {
    return { models: groqModelCache.models, probeOk: true };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    let resp: globalThis.Response;
    try {
      resp = await fetch(GROQ_MODELS_URL, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const bodyText = await resp.text();
    let parsed: {
      data?: Array<{ id?: string; active?: boolean }>;
      error?: { message?: string };
    } = {};
    try {
      parsed = JSON.parse(bodyText) as typeof parsed;
    } catch {
      // ignore non-JSON body
    }

    if (!resp.ok) {
      return {
        models: PREFERRED_GROQ_MODELS,
        probeOk: false,
        probeError: parsed.error?.message || `Groq models check returned ${resp.status}`,
      };
    }

    const activeIds = (parsed.data || [])
      .filter((m) => m && typeof m.id === 'string' && m.active !== false)
      .map((m) => m.id as string);

    const ranked = rankGroqModels(activeIds);
    if (ranked.length > 0) {
      groqModelCache = {
        models: ranked,
        expiresAt: now + GROQ_MODEL_CACHE_TTL_MS,
      };
      return { models: ranked, probeOk: true };
    }

    return {
      models: PREFERRED_GROQ_MODELS,
      probeOk: false,
      probeError: 'No active chat-capable Groq models returned by account.',
    };
  } catch (err) {
    return {
      models: PREFERRED_GROQ_MODELS,
      probeOk: false,
      probeError: err instanceof Error ? err.message : 'Failed to query Groq models',
    };
  }
}

function scrubPiiForExternalAi(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_REDACTED]')
    .replace(/(?:\+?\d[\s-]?){10,13}/g, '[PHONE_REDACTED]');
}

interface GroqChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

class GroqApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function parseJsonObjectFromModelText<T>(rawContent: string): T {
  const withoutThink = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const withoutFences = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(withoutFences) as T;
  } catch {
    const firstBrace = withoutFences.indexOf('{');
    const lastBrace = withoutFences.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Malformed JSON object');
  }
}

async function callSingleGroqModel<T>(params: {
  apiKey: string;
  model: string;
  messages: GroqChatMessage[];
  temperature: number;
  maxTokens: number;
}): Promise<
  { data: T; shouldTryNextModel?: false } | { shouldTryNextModel: true; error: GroqApiError }
> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  const payload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    temperature: params.temperature,
    max_completion_tokens:
      params.model.startsWith('openai/gpt-oss-') || params.model.startsWith('qwen/')
        ? Math.max(params.maxTokens, 1800)
        : params.maxTokens,
    response_format: { type: 'json_object' },
  };

  if (params.model.startsWith('openai/gpt-oss-')) {
    payload.reasoning_effort = 'low';
  }

  let response: globalThis.Response;
  try {
    response = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GroqApiError(504, 'AI request timed out. Please try again.');
    }
    throw new GroqApiError(
      502,
      'Network error while connecting to the AI service. Please check connectivity and try again.'
    );
  } finally {
    clearTimeout(timeoutId);
  }

  const rawBody = await response.text();
  let parsedBody: {
    error?: { message?: string; type?: string; code?: string };
    choices?: Array<{ message?: { content?: string } }>;
  } = {};

  try {
    parsedBody = JSON.parse(rawBody) as typeof parsedBody;
  } catch {
    if (!response.ok) {
      throw new GroqApiError(response.status, `Groq API error (${response.status}).`);
    }
  }

  if (!response.ok) {
    const upstreamMessage = parsedBody.error?.message || `Groq API error (${response.status}).`;
    const upstreamCode = parsedBody.error?.code || '';

    if (response.status === 401) {
      throw new GroqApiError(
        401,
        'Groq API key was rejected (401). Please verify GROQ_API_KEY in server environment variables.'
      );
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      throw new GroqApiError(
        429,
        retryAfter
          ? `AI service rate limit reached. Please retry after ${retryAfter} seconds.`
          : 'AI service rate limit reached. Please wait a moment and try again.'
      );
    }

    const isModelAccessOrSupportError =
      response.status === 404 ||
      upstreamCode === 'model_not_found' ||
      upstreamCode === 'model_decommissioned' ||
      /does not exist|do not have access|decommissioned|not supported/i.test(upstreamMessage);

    if (isModelAccessOrSupportError) {
      return {
        shouldTryNextModel: true,
        error: new GroqApiError(response.status, upstreamMessage),
      };
    }

    throw new GroqApiError(response.status, upstreamMessage);
  }

  const content = parsedBody.choices?.[0]?.message?.content?.trim();
  if (!content) {
    return {
      shouldTryNextModel: true,
      error: new GroqApiError(502, `Groq model ${params.model} returned an empty response.`),
    };
  }

  try {
    return { data: parseJsonObjectFromModelText<T>(content), shouldTryNextModel: false };
  } catch {
    return {
      shouldTryNextModel: true,
      error: new GroqApiError(502, `Groq model ${params.model} returned malformed structured output.`),
    };
  }
}

async function callGroqJsonCompletion<T>(params: {
  messages: GroqChatMessage[];
  temperature?: number;
  maxTokens?: number;
}): Promise<T> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new GroqApiError(
      500,
      'GROQ_API_KEY is not configured on the server. Add GROQ_API_KEY to your deployment environment variables.'
    );
  }

  const { models } = await discoverGroqChatModels(apiKey);
  const candidates = models.slice(0, 5);
  let lastError: GroqApiError | null = null;

  for (const model of candidates) {
    const attempt = await callSingleGroqModel<T>({
      apiKey,
      model,
      messages: params.messages,
      temperature: params.temperature ?? 0.3,
      maxTokens: params.maxTokens ?? 1024,
    });

    if (!attempt.shouldTryNextModel) {
      return attempt.data;
    }

    console.warn(`Groq model ${model} unavailable or failed (${attempt.error.message}), trying fallback.`);
    lastError = attempt.error;
    groqModelCache = null;
  }

  throw (
    lastError ||
    new GroqApiError(502, 'No accessible Groq chat model succeeded. Check your Groq model permissions.')
  );
}

export const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));

// Optional CORS headers when frontend and backend are hosted on separate origins
app.use((req: Request, res: Response, next: NextFunction) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
  if (allowedOrigin && req.headers.origin === allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/health', async (req: Request, res: Response) => {
  const apiKey = process.env.GROQ_API_KEY;
  const shouldProbe = req.query.probe === '1';

  if (shouldProbe && apiKey) {
    const discovery = await discoverGroqChatModels(apiKey, true);
    res.json({
      status: 'ok',
      service: 'medi-kiosk-api',
      firebaseProjectId: FIREBASE_PROJECT_ID,
      groqConfigured: true,
      groqModel: discovery.models[0] || PREFERRED_GROQ_MODELS[0],
      groqProbeOk: discovery.probeOk,
      groqAvailableChatModels: discovery.probeOk ? discovery.models : [],
      ...(discovery.probeError ? { groqProbeError: discovery.probeError } : {}),
    });
    return;
  }

  res.json({
    status: 'ok',
    service: 'medi-kiosk-api',
    firebaseProjectId: FIREBASE_PROJECT_ID,
    groqConfigured: Boolean(apiKey),
    groqModel: groqModelCache?.models?.[0] || PREFERRED_GROQ_MODELS[0],
  });
});

// 1. Multilingual Voice Transcription via Gemini
app.post('/api/ai/transcribe', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { audioBase64, mimeType, language } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      language?: string;
    };

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Audio payload is required.' });
      return;
    }

    const safeLang = LANGUAGE_LABELS[language || 'en'] || 'English';
    const safeMime =
      typeof mimeType === 'string' && mimeType.startsWith('audio/')
        ? mimeType.split(';')[0]
        : 'audio/webm';

    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: safeMime,
              data: audioBase64,
            },
          },
          {
            text: `Transcribe this patient voice message accurately. Preferred language context: ${safeLang}. Return ONLY the transcribed spoken text without commentary or quotes.`,
          },
        ],
      },
    });

    const text = (response.text || '').trim();
    res.json({ transcript: text });
  } catch (error) {
    console.error('Transcription error:', error);
    const formatted = formatGeminiError(error, 'Failed to transcribe audio.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 2. Multilingual Clinical Intake Chatbot (Powered by Groq API, zero PII sent)
app.post('/api/ai/chat', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { language, messages } = req.body as {
      language?: string;
      messages?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };

    if (!Array.isArray(messages)) {
      res.status(400).json({ error: 'Messages array is required.' });
      return;
    }

    const langCode = language && LANGUAGE_LABELS[language] ? language : 'en';
    const langName = LANGUAGE_LABELS[langCode];

    const sanitizedTurns: GroqChatMessage[] = messages
      .slice(-24)
      .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: scrubPiiForExternalAi(m.text.slice(0, 1500)),
      }));

    const systemPrompt = `You are Medi-Kiosk, a calm, empathetic, multilingual clinical intake assistant.
Primary response language: ${langName}. Always write the "reply" field strictly in ${langName} (using natural native script for Kannada (ಕನ್ನಡ), Hindi (हिन्दी), or Telugu (తెలుగు), or clear English for English). You understand natural colloquial or mixed input (such as Kanglish, Hinglish, or Tenglish).

Your goal is to collect a complete pre-consultation intake history by asking 1 to 2 clear, concise questions per turn:
1. Current main symptoms (location, severity, character)
2. Duration (how many days/weeks they have experienced these symptoms)
3. Previous medical conditions / surgeries / chronic illnesses
4. Current medications and supplements
5. Allergies (medicines, food, environmental)
6. Relevant follow-up context (triggers, fever readings, appetite/sleep impact)

CRITICAL RULES:
- NEVER diagnose any medical condition or disease.
- NEVER prescribe, suggest, or recommend any medication or dosage.
- Remind gently if asked for medical advice that a verified Medi-Kiosk physician will review their summary.
- Keep responses warm, respectful, and concise (2-4 sentences).
- Do NOT ask for personal contact details like email or phone number.
- Return ONLY a valid JSON object matching this exact schema:
{
  "reply": "string in ${langName}",
  "isIntakeComplete": boolean,
  "collectedChecklist": {
    "symptoms": boolean,
    "duration": boolean,
    "history": boolean,
    "medications": boolean,
    "allergies": boolean
  }
}
Set "isIntakeComplete" to true ONLY when symptoms, duration, history, medications, and allergies have all been discussed.`;

    const groqMessages: GroqChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...(sanitizedTurns.length > 0
        ? sanitizedTurns
        : [
            {
              role: 'user' as const,
              content: `Start a warm patient intake greeting in ${langName} and ask what symptoms or health concern brought them in today.`,
            },
          ]),
    ];

    const parsed = await callGroqJsonCompletion<{
      reply?: string;
      isIntakeComplete?: boolean;
      collectedChecklist?: {
        symptoms?: boolean;
        duration?: boolean;
        history?: boolean;
        medications?: boolean;
        allergies?: boolean;
      };
    }>({
      messages: groqMessages,
      temperature: 0.3,
      maxTokens: 700,
    });

    if (!parsed.reply || typeof parsed.reply !== 'string') {
      throw new GroqApiError(502, 'AI service returned an incomplete chat payload. Please try again.');
    }

    res.json({
      reply: parsed.reply.trim(),
      isIntakeComplete: Boolean(parsed.isIntakeComplete),
      collectedChecklist: {
        symptoms: Boolean(parsed.collectedChecklist?.symptoms),
        duration: Boolean(parsed.collectedChecklist?.duration),
        history: Boolean(parsed.collectedChecklist?.history),
        medications: Boolean(parsed.collectedChecklist?.medications),
        allergies: Boolean(parsed.collectedChecklist?.allergies),
      },
    });
  } catch (error) {
    console.error('Groq AI chat error:', error);
    if (error instanceof GroqApiError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to process intake conversation.',
    });
  }
});

// 3. AI Medical History Summary Generation via Groq API (zero PII sent)
app.post('/api/ai/summarize', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { language, messages, clinicalDemographics } = req.body as {
      language?: string;
      messages?: Array<{ role: 'user' | 'assistant'; text: string }>;
      clinicalDemographics?: {
        gender?: string;
        bloodGroup?: string;
      };
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Conversation messages are required to generate a summary.' });
      return;
    }

    const langName = LANGUAGE_LABELS[language || 'en'] || 'English';
    const transcriptText = messages
      .slice(-40)
      .map(
        (m) =>
          `${m.role === 'user' ? 'Patient' : 'Assistant'}: ${scrubPiiForExternalAi(String(m.text || '').slice(0, 1500))}`
      )
      .join('\n');

    const demographicsLine = clinicalDemographics
      ? `Gender: ${clinicalDemographics.gender || 'Not specified'}, Blood Group: ${clinicalDemographics.bloodGroup || 'Not specified'}`
      : 'Not specified';

    const systemPrompt = `You are a clinical medical scribe organizing a multilingual patient intake transcript into a structured English summary for a physician.
CRITICAL SAFETY RULES:
- Do NOT diagnose any disease or condition.
- Do NOT prescribe or recommend any medications.
- Do NOT invent, assume, or fabricate any facts not explicitly stated by the patient. If something was not mentioned, write "None reported" or "Not specified".
- Translate patient statements accurately into clear, objective clinical English.
- Return ONLY a valid JSON object with these exact string fields:
{
  "patientDetails": "string",
  "mainSymptoms": "string",
  "symptomDuration": "string",
  "symptomSeverity": "string",
  "previousMedicalHistory": "string",
  "currentMedications": "string",
  "allergies": "string",
  "otherRelevantInfo": "string",
  "clinicalNotes": "string"
}`;

    const summary = await callGroqJsonCompletion<{
      patientDetails?: string;
      mainSymptoms?: string;
      symptomDuration?: string;
      symptomSeverity?: string;
      previousMedicalHistory?: string;
      currentMedications?: string;
      allergies?: string;
      otherRelevantInfo?: string;
      clinicalNotes?: string;
    }>({
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `Non-identifying Clinical Context: ${demographicsLine}\nIntake Language: ${langName}\n\nConversation Transcript:\n${transcriptText}\n\nOrganize this patient intake into a clear clinical English JSON summary.`,
        },
      ],
      temperature: 0.2,
      maxTokens: 1100,
    });

    res.json({
      summary: {
        patientDetails: String(summary.patientDetails || demographicsLine),
        mainSymptoms: String(summary.mainSymptoms || 'None reported'),
        symptomDuration: String(summary.symptomDuration || 'Not specified'),
        symptomSeverity: String(summary.symptomSeverity || 'Not specified'),
        previousMedicalHistory: String(summary.previousMedicalHistory || 'None reported'),
        currentMedications: String(summary.currentMedications || 'None reported'),
        allergies: String(summary.allergies || 'None reported'),
        otherRelevantInfo: String(summary.otherRelevantInfo || 'None reported'),
        clinicalNotes: String(summary.clinicalNotes || 'Organized from patient intake conversation.'),
        disclaimer:
          'AI-organized patient intake summary based solely on patient responses. Not a medical diagnosis or prescription. Requires physician review.',
      },
    });
  } catch (error) {
    console.error('Groq summary generation error:', error);
    if (error instanceof GroqApiError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to generate AI medical summary.',
    });
  }
});

// 4. Camera / Document OCR + Structured Medical Report Extraction
app.post('/api/reports/ocr', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const authUser = req.authUser!;
    const { fileBase64, mimeType, fileName } = req.body as {
      fileBase64?: string;
      mimeType?: string;
      fileName?: string;
    };

    if (!fileBase64 || typeof fileBase64 !== 'string') {
      res.status(400).json({ error: 'Uploaded image or PDF data is required.' });
      return;
    }

    const allowedMimes: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    };
    const normalizedMime = (mimeType || '').toLowerCase().split(';')[0].trim();
    const ext = allowedMimes[normalizedMime];
    if (!ext) {
      res.status(400).json({ error: 'Unsupported file format. Please upload JPG, PNG, WebP, or PDF.' });
      return;
    }

    const buffer = Buffer.from(fileBase64, 'base64');
    if (buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'File exceeds the 10MB upload limit.' });
      return;
    }

    // Store original file securely confined to user directory
    const safeUid = authUser.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const userDir = path.resolve(UPLOADS_ROOT, safeUid);
    if (!userDir.startsWith(UPLOADS_ROOT + path.sep)) {
      res.status(400).json({ error: 'Invalid user storage path.' });
      return;
    }
    fs.mkdirSync(userDir, { recursive: true });

    const randomKey = `${Date.now()}_${crypto.randomBytes(12).toString('hex')}.${ext}`;
    const targetPath = path.resolve(userDir, randomKey);
    if (!targetPath.startsWith(userDir + path.sep)) {
      res.status(400).json({ error: 'Invalid file destination.' });
      return;
    }
    fs.writeFileSync(targetPath, buffer);

    const serverFileKey = `${safeUid}/${randomKey}`;

    const ai = getGeminiClient();
    const geminiMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: geminiMime,
              data: fileBase64,
            },
          },
          {
            text: `Perform strict medical OCR and structured data extraction on this uploaded document (${fileName || 'medical_report'}).
CRITICAL INSTRUCTIONS:
- Extract ONLY information that is actually visible and legible in the document.
- DO NOT invent, guess, or fabricate missing dates, test results, reference ranges, or medications.
- If a field is not present or illegible, leave it empty ("") or omit it from arrays.`,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            reportType: {
              type: Type.STRING,
              description: 'Must be one of: lab_report, prescription, discharge_summary, imaging, other',
            },
            reportDate: { type: Type.STRING },
            facilityName: { type: Type.STRING },
            rawExtractedText: { type: Type.STRING },
            structuredFindings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            medicationsMentioned: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            vitalsOrLabValues: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  value: { type: Type.STRING },
                  unit: { type: Type.STRING },
                  referenceRange: { type: Type.STRING },
                },
                required: ['label', 'value', 'unit', 'referenceRange'],
              },
            },
          },
          required: [
            'title',
            'reportType',
            'reportDate',
            'facilityName',
            'rawExtractedText',
            'structuredFindings',
            'medicationsMentioned',
            'vitalsOrLabValues',
          ],
        },
      },
    });

    const extracted = JSON.parse((response.text || '{}').trim());
    const validTypes = ['lab_report', 'prescription', 'discharge_summary', 'imaging', 'other'];
    if (!validTypes.includes(extracted.reportType)) {
      extracted.reportType = 'other';
    }

    res.json({
      serverFileKey,
      extracted,
    });
  } catch (error) {
    console.error('OCR extraction error:', error);
    const formatted = formatGeminiError(error, 'Failed to extract medical report data.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 5. Secure Download / View of Original Uploaded Report File
app.get('/api/reports/file/:uid/:fileName', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { uid, fileName } = req.params;
    if (!uid || !fileName || !/^[a-zA-Z0-9_-]+$/.test(uid) || !/^[a-zA-Z0-9_.-]+$/.test(fileName)) {
      res.status(400).json({ error: 'Invalid file reference.' });
      return;
    }

    const resolvedPath = path.resolve(UPLOADS_ROOT, uid, fileName);
    if (!resolvedPath.startsWith(UPLOADS_ROOT + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (!fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Original file not found on this server instance.' });
      return;
    }

    res.sendFile(resolvedPath);
  } catch (error) {
    console.error('File retrieval error:', error);
    res.status(500).json({ error: 'Failed to retrieve file.' });
  }
});

export default app;
