export interface InvitationDraftRequest {
  prompt: string;
  eventDateISO?: string;
  meetingTime?: string;
  location?: string;
  templeName?: string;
  templeAddress?: string;
  todayISO?: string;
}

export interface InvitationAiDraftFields {
  letterTitle?: string;
  salutationPrefix?: string;
  recipientName?: string;
  subject?: string;
  showReference?: boolean;
  referenceText?: string;
  bodyIntro?: string;
  eventDateISO?: string | null;
  meetingTime?: string;
  location?: string;
  agenda?: string;
  therefore?: string;
  showDistribution?: boolean;
  distributionText?: string;
  signerRole?: string;
  showNote?: boolean;
  noteText?: string;
}

export interface GeminiDraftResult {
  ok: true;
  source: 'gemini';
  model: string;
  draft: InvitationAiDraftFields;
}

export interface GeminiDraftError {
  ok: false;
  status: number;
  code: string;
  detail: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const MAX_PROMPT_LENGTH = 1200;

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const rateBuckets = new Map<string, number[]>();

export function checkAiDraftRateLimit(userId: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const key = userId || 'anonymous';
  const recent = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    rateBuckets.set(key, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return { allowed: true };
}

function cleanString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanIsoDate(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export function sanitizeDraftFields(raw: Record<string, unknown>): InvitationAiDraftFields {
  const draft: InvitationAiDraftFields = {};

  const letterTitle = cleanString(raw.letterTitle, 80);
  if (letterTitle) draft.letterTitle = letterTitle;

  const salutationPrefix = cleanString(raw.salutationPrefix, 80);
  if (salutationPrefix) draft.salutationPrefix = salutationPrefix;

  const recipientName = cleanString(raw.recipientName, 260);
  if (recipientName) draft.recipientName = recipientName;

  const subject = cleanString(raw.subject, 360);
  if (subject) draft.subject = subject;

  if (typeof raw.showReference === 'boolean') {
    draft.showReference = raw.showReference;
  }

  const referenceText = cleanString(raw.referenceText, 360);
  if (referenceText) draft.referenceText = referenceText;

  const bodyIntro = cleanString(raw.bodyIntro, 900);
  if (bodyIntro) draft.bodyIntro = bodyIntro;

  const eventDateISO = cleanIsoDate(raw.eventDateISO);
  if (eventDateISO !== undefined) draft.eventDateISO = eventDateISO;

  const meetingTime = cleanString(raw.meetingTime, 120);
  if (meetingTime) draft.meetingTime = meetingTime;

  const location = cleanString(raw.location, 260);
  if (location) draft.location = location;

  const agenda = cleanString(raw.agenda, 900);
  if (agenda) draft.agenda = agenda;

  const therefore = cleanString(raw.therefore, 600);
  if (therefore) draft.therefore = therefore;

  if (typeof raw.showDistribution === 'boolean') {
    draft.showDistribution = raw.showDistribution;
  }

  const distributionText = cleanString(raw.distributionText, 400);
  if (distributionText) draft.distributionText = distributionText;

  const signerRole = cleanString(raw.signerRole, 120);
  if (signerRole) draft.signerRole = signerRole;

  if (typeof raw.showNote === 'boolean') {
    draft.showNote = raw.showNote;
  }

  const noteText = cleanString(raw.noteText, 240);
  if (noteText) draft.noteText = noteText;

  return draft;
}

function buildSystemInstruction(templeName: string, templeAddress: string, todayISO: string): string {
  return [
    'អ្នកគឺជាលេខាធិការរដ្ឋបាលជាន់ខ្ពស់ប្រចាំវត្តអារាមព្រះពុទ្ធសាសនាកម្ពុជា (វត្តស្នាយដួច)។',
    'ភារកិច្ច៖ ព្រាងលិខិតអញ្ជើញរដ្ឋបាលផ្លូវការជាភាសាខ្មែរដ៏សមរម្យ ត្រឹមត្រូវតាមវេយ្យាករណ៍ និងសង្ឃស័ព្ទ/រាជស័ព្ទ ដោយផ្អែកលើសំណើខ្លីរបស់អ្នកប្រើប្រាស់។',
    `ព័ត៌មានវត្តលំនាំដើម៖ ${templeName} (${templeAddress})។ ថ្ងៃនេះជាថ្ងៃសុរិយគតិ៖ ${todayISO}។`,
    'ច្បាប់សំខាន់ៗ៖',
    '1. ត្រឡប់លទ្ធផលជា JSON object សុទ្ធតែមួយប៉ុណ្ណោះ (គ្មាន markdown fence, គ្មានអត្ថបទបន្ថែម)។',
    '2. ប្រើភាសាខ្មែរផ្លូវការ គួរសម ច្បាស់លាស់ និងសមរម្យសម្រាប់លិខិតអញ្ជើញវត្តអារាម (ទំហំក្រដាស A5 ខ្លឹមសារសង្ខេបល្មមស្អាត មិនវែងហួសហេតុ)។',
    '3. ចំពោះលេខរៀងរបៀបវារៈ សូមប្រើលេខខ្មែរ ១. ២. ៣. ដាច់បន្ទាត់ដោយ \\n។',
    '4. កុំទាយថ្ងៃខែចន្ទគតិ! ជំនួសមកវិញ សូមដាក់កាលបរិច្ឆេទសុរិយគតិក្នុង "eventDateISO" ជាទម្រង់ "YYYY-MM-DD" ប្រសិនបើអ្នកប្រើបានបញ្ជាក់ថ្ងៃខែ (ឬ null បើមិនបានបញ្ជាក់) ដើម្បីឱ្យកម្មវិធីគណនាថ្ងៃចន្ទគតិខ្មែរឱ្យត្រឹមត្រូវ ១០០%។',
    '5. បើអញ្ជើញព្រះសង្ឃ សូមប្រើ "សូមនិមន្ត" ឬ "សូមគោរពនិមន្ត"។ បើអញ្ជើញទាំងព្រះសង្ឃ និងពុទ្ធបរិស័ទ សូមប្រើ "សូមគោរពនិមន្ត និងអញ្ជើញ"។ បើអញ្ជើញគ្រហស្ថ/គណៈកម្មការ សូមប្រើ "សូមគោរពអញ្ជើញ"។',
    'JSON Schema ដែលត្រូវត្រឡប់៖',
    JSON.stringify({
      letterTitle: 'លិខិតអញ្ជើញ',
      salutationPrefix: 'សូមគោរពអញ្ជើញ',
      recipientName: 'ឈ្មោះ ឬក្រុមអ្នកទទួល',
      subject: 'កម្មវត្ថុខ្លីច្បាស់លាស់',
      showReference: true,
      referenceText: 'យោងតាម...',
      bodyIntro: 'សេចក្ដីផ្ដើមផ្លូវការ (១ កថាខណ្ឌខ្លី)',
      eventDateISO: 'YYYY-MM-DD ឬ null',
      meetingTime: 'ម៉ោង ០៨:០០ នាទីព្រឹក',
      location: 'នៅសាលាឆាន់ វត្តស្នាយដួច ...',
      agenda: '១. ...\n២. ...\n៣. ...',
      therefore: 'អាស្រ័យហេតុនេះ ...',
      showDistribution: true,
      distributionText: '- ដូចកម្មវត្ថុ «ដើម្បីចូលរួម»\n- គណៈកម្មការវត្ត «ដើម្បីសហការ»\n- ឯកសារ-កាលប្បវត្តិ',
      signerRole: 'ព្រះចៅអធិការវត្តស្នាយដួច',
    }),
  ].join('\n');
}

function parseJsonFromGeminiText(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
    return null;
  }
}

export async function draftInvitationWithGemini(
  apiKey: string,
  input: InvitationDraftRequest,
  modelName?: string
): Promise<GeminiDraftResult | GeminiDraftError> {
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (prompt.length < 4) {
    return {
      ok: false,
      status: 400,
      code: 'PROMPT_TOO_SHORT',
      detail: 'សូមបញ្ចូលព័ត៌មានសង្ខេបយ៉ាងតិច ៤ តួអក្សរ។',
    };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'PROMPT_TOO_LONG',
      detail: 'សំណើវែងពេក (អតិបរមា ១២០០ តួអក្សរ)។',
    };
  }

  const model = (modelName || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const templeName = cleanString(input.templeName, 120) || 'វត្តស្នាយដួច';
  const templeAddress = cleanString(input.templeAddress, 200) || 'ឃុំរោងដំរី ស្រុកបាភ្នំ ខេត្តព្រៃវែង';
  const todayISO = cleanIsoDate(input.todayISO) || new Date().toISOString().slice(0, 10);

  const userLines = [`សំណើរបស់អ្នកប្រើ៖ ${prompt}`];
  if (input.eventDateISO && /^\d{4}-\d{2}-\d{2}$/.test(input.eventDateISO)) {
    userLines.push(`កាលបរិច្ឆេទដែលអ្នកប្រើបានជ្រើស៖ ${input.eventDateISO}`);
  }
  if (input.meetingTime && input.meetingTime.trim()) {
    userLines.push(`ពេលវេលាដែលអ្នកប្រើបានបញ្ជាក់៖ ${input.meetingTime.trim()}`);
  }
  if (input.location && input.location.trim()) {
    userLines.push(`ទីកន្លែងដែលអ្នកប្រើបានបញ្ជាក់៖ ${input.location.trim()}`);
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: buildSystemInstruction(templeName, templeAddress, todayISO) }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userLines.join('\n') }],
          },
        ],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1600,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 502,
      code: 'GEMINI_NETWORK_ERROR',
      detail: err?.message || 'Failed to reach Gemini API.',
    };
  }

  if (!response.ok) {
    const status = response.status === 429 ? 429 : 502;
    const code = response.status === 429 ? 'GEMINI_RATE_LIMITED' : 'GEMINI_UPSTREAM_ERROR';
    return {
      ok: false,
      status,
      code,
      detail:
        response.status === 429
          ? 'Gemini Free Tier កំពុងពេញកូតាបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច ឬប្រើគំរូឆ្លាតវៃ។'
          : `Gemini API returned HTTP ${response.status}.`,
    };
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'GEMINI_INVALID_RESPONSE',
      detail: 'Gemini API returned non-JSON payload.',
    };
  }

  const rawText =
    data?.candidates?.[0]?.content?.parts
      ?.map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
      .join('') || '';

  const parsed = parseJsonFromGeminiText(rawText);
  if (!parsed) {
    return {
      ok: false,
      status: 502,
      code: 'GEMINI_PARSE_ERROR',
      detail: 'Unable to parse structured draft from Gemini response.',
    };
  }

  return {
    ok: true,
    source: 'gemini',
    model,
    draft: sanitizeDraftFields(parsed),
  };
}
