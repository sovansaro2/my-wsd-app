import { api } from './apiClient';
import { lunarDocumentDate, toKhmerNumber } from './khmerCalendar';
import { getCambodiaDateOffset } from '../../shared/calendarReminders';
import type { InvitationAiDraftFields } from '../../shared/invitationAi';

export interface InvitationAiPatch {
  letterTitle?: string;
  salutationPrefix?: string;
  recipientName?: string;
  subject?: string;
  showReference?: boolean;
  referenceText?: string;
  bodyIntro?: string;
  lunarDate?: string;
  solarDate?: string;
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

export interface InvitationAiResult {
  source: 'gemini' | 'fallback';
  model?: string;
  notice: string;
  patch: InvitationAiPatch;
}

export interface QuickPromptPreset {
  id: string;
  label: string;
  prompt: string;
}

export const INVITATION_QUICK_PROMPTS: QuickPromptPreset[] = [
  {
    id: 'kathina',
    label: 'បុណ្យកឋិនទាន',
    prompt: 'អញ្ជើញគណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទ ប្រជុំពិភាក្សារៀបចំបុណ្យកឋិនទានសាមគ្គី ម៉ោង ០៨:០០ នាទីព្រឹក នៅសាលាឆាន់វត្តស្នាយដួច',
  },
  {
    id: 'construction',
    label: 'កសាងសមិទ្ធផល',
    prompt: 'អញ្ជើញគណៈកម្មការ និងសប្បុរសជន ប្រជុំពិភាក្សាផែនការកសាង និងកៀរគរបច្ច័យសមិទ្ធផលក្នុងវត្ត ម៉ោង ០៨:៣០ នាទីព្រឹក នៅសាលាឆាន់វត្តស្នាយដួច',
  },
  {
    id: 'phka',
    label: 'បុណ្យផ្កាប្រាក់',
    prompt: 'គោរពនិមន្ត និងអញ្ជើញព្រះសង្ឃ គណៈកម្មការ និងពុទ្ធបរិស័ទ ចូលរួមពិធីបុណ្យផ្កាប្រាក់សាមគ្គី ដើម្បីប្រមូលបច្ច័យកសាងវត្ត ម៉ោង ០៧:៣០ នាទីព្រឹក នៅវត្តស្នាយដួច',
  },
  {
    id: 'committee',
    label: 'ប្រជុំគណៈកម្មការ',
    prompt: 'អញ្ជើញគណៈកម្មការវត្ត និងអាចារ្យវត្ត ប្រជុំបូកសរុបការងារ និងរបាយការណ៍ហិរញ្ញវត្ថុប្រចាំខែ ម៉ោង ០២:០០ នាទីរសៀល នៅកុដិព្រះចៅអធិការវត្តស្នាយដួច',
  },
];

const KHMER_MONTHS = [
  'មករា',
  'កុម្ភៈ',
  'មីនា',
  'មេសា',
  'ឧសភា',
  'មិថុនា',
  'កក្កដា',
  'សីហា',
  'កញ្ញា',
  'តុលា',
  'វិច្ឆិកា',
  'ធ្នូ',
];

const KHMER_TO_LATIN: Record<string, string> = {
  '០': '0',
  '១': '1',
  '២': '2',
  '៣': '3',
  '៤': '4',
  '៥': '5',
  '៦': '6',
  '៧': '7',
  '៨': '8',
  '៩': '9',
};

function normalizeDigits(text: string): string {
  return text.replace(/[០-៩]/g, (ch) => KHMER_TO_LATIN[ch] ?? ch);
}

export function formatKhmerDatesFromISO(isoDate: string): { lunarDate: string; solarDate: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [yStr, mStr, dStr] = isoDate.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) return null;

  const lunarDate = lunarDocumentDate(date);
  const solarDate = `ត្រូវនឹងថ្ងៃទី ${toKhmerNumber(String(day).padStart(2, '0'))} ខែ ${KHMER_MONTHS[month - 1]} ឆ្នាំ ${toKhmerNumber(year)}`;
  return { lunarDate, solarDate };
}

function extractIsoDateFromPrompt(prompt: string): string | null {
  const normalized = normalizeDigits(prompt);

  const isoMatch = normalized.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const slashMatch = normalized.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (slashMatch) {
    return `${slashMatch[3]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }

  const monthRegex = new RegExp(
    `(?:ថ្ងៃទី|ទី)\\s*(\\d{1,2})\\s*(?:ខែ)?\\s*(${KHMER_MONTHS.join('|')})(?:\\s*(?:ឆ្នាំ)?\\s*(20\\d{2}))?`
  );
  const khmerMatch = normalized.match(monthRegex);
  if (khmerMatch) {
    const day = Number(khmerMatch[1]);
    const monthIndex = KHMER_MONTHS.indexOf(khmerMatch[2]) + 1;
    const year = khmerMatch[3] ? Number(khmerMatch[3]) : getCambodiaDateOffset(0).date.getFullYear();
    if (monthIndex >= 1 && day >= 1 && day <= 31) {
      return `${year}-${String(monthIndex).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function extractTimeFromPrompt(prompt: string): string | null {
  const normalized = normalizeDigits(prompt);
  const match = normalized.match(
    /(?:ម៉ោង|វេលាម៉ោង)\s*(\d{1,2})(?::(\d{2}))?\s*(?:នាទី)?\s*(ព្រឹក|ថ្ងៃត្រង់|រសៀល|ល្ងាច|យប់)?/
  );
  if (!match) return null;
  const hour = toKhmerNumber(match[1].padStart(2, '0'));
  const minute = toKhmerNumber((match[2] || '00').padStart(2, '0'));
  const period = match[3] ? `នាទី${match[3]}` : 'នាទី';
  return `ម៉ោង ${hour}:${minute} ${period}`;
}

function extractLocationFromPrompt(prompt: string, defaultTemple: string, defaultAddress: string): string {
  const locMatch = prompt.match(/នៅ([^\n។,]+)/);
  if (locMatch && locMatch[1].trim().length >= 3) {
    const raw = locMatch[1].trim();
    return raw.startsWith('នៅ') ? raw : `នៅ${raw}`;
  }
  return `នៅសាលាឆាន់ ${defaultTemple} ${defaultAddress}`;
}

function buildSmartTemplateDraft(
  prompt: string,
  options: {
    eventDateISO?: string;
    meetingTime?: string;
    location?: string;
    templeName: string;
    templeAddress: string;
  }
): InvitationAiPatch {
  const text = prompt.trim();
  const hasMonks = /ព្រះសង្ឃ|ភិក្ខុ|សាមណេរ|និមន្ត/.test(text);
  const hasLaypeople = /គណៈកម្មការ|អាចារ្យ|ពុទ្ធបរិស័ទ|សប្បុរសជន|លោក|ឯកឧត្តម/.test(text);

  const salutationPrefix =
    hasMonks && hasLaypeople
      ? 'សូមគោរពនិមន្ត និងអញ្ជើញ'
      : hasMonks
      ? 'សូមគោរពនិមន្ត'
      : 'សូមគោរពអញ្ជើញ';

  const recipientName =
    hasMonks && hasLaypeople
      ? 'ព្រះថេរានុត្ថេរៈគ្រប់ព្រះអង្គ គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទទាំងអស់'
      : hasMonks
      ? 'ព្រះថេរានុត្ថេរៈ និងព្រះសង្ឃគ្រប់ព្រះអង្គ'
      : 'ឯកឧត្តម លោកជំទាវ លោក លោកស្រី គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទ';

  const resolvedDateISO = options.eventDateISO || extractIsoDateFromPrompt(text);
  const formattedDates = resolvedDateISO ? formatKhmerDatesFromISO(resolvedDateISO) : null;
  const meetingTime = options.meetingTime?.trim() || extractTimeFromPrompt(text) || 'ម៉ោង ០៨:០០ នាទីព្រឹក';
  const location = options.location?.trim() || extractLocationFromPrompt(text, options.templeName, options.templeAddress);

  let subject = `ស្តីពីការអញ្ជើញចូលរួម${text.slice(0, 120)}`;
  let referenceText = `សេចក្តីសម្រេចរបស់ព្រះចៅអធិការ និងគណៈកម្មការ ${options.templeName}។`;
  let bodyIntro = `តបតាមកម្មវត្ថុ និងយោងខាងលើ ព្រះចៅអធិការ និងគណៈកម្មការ${options.templeName} សូមមានកិត្តិយសគោរពអញ្ជើញអស់លោក លោកស្រី ចូលរួមកម្មវិធីដូចមានកាលបរិច្ឆេទ និងព័ត៌មានលម្អិតខាងក្រោម៖`;
  let agenda = `១. ពិនិត្យ និងពិភាក្សាលើខ្លឹមសារកម្មវិធីសំខាន់ៗ\n២. បែងចែកភារកិច្ច និងផែនការសហការអនុវត្ត\n៣. បញ្ហាផ្សេងៗ និងការសំណេះសំណាល`;

  if (/កឋិន/.test(text)) {
    subject = `ស្តីពីការអញ្ជើញចូលរួមកិច្ចប្រជុំពិភាក្សារៀបចំបុណ្យកឋិនទានសាមគ្គីនៅ${options.templeName}។`;
    referenceText = `ស្មារតីឯកភាពរបស់ព្រះចៅអធិការ គណៈកម្មការ និងអាចារ្យ${options.templeName}។`;
    bodyIntro = `សេចក្តីដូចមានចែងក្នុងកម្មវត្ថុ និងយោងខាងលើ ព្រះចៅអធិការ និងគណៈកម្មការ${options.templeName} សូមគោរពអញ្ជើញអស់លោក លោកស្រី ចូលរួមកិច្ចប្រជុំពិភាក្សារៀបចំកម្មវិធីបុណ្យកឋិនទានសាមគ្គី ឱ្យបានអធិកអធមតាមប្រពៃណីព្រះពុទ្ធសាសនា ដែលនឹងប្រព្រឹត្តទៅតាមកាលបរិច្ឆេទដូចខាងក្រោម៖`;
    agenda = `១. កំណត់កាលបរិច្ឆេទ និងកម្មវិធីលម្អិតនៃបុណ្យកឋិនទានសាមគ្គី\n២. បែងចែកគណៈកម្មការទទួលបន្ទុករៀបចំទីកន្លែង បដិសណ្ឋារកិច្ច និងហិរញ្ញវត្ថុ\n៣. ផែនការផ្សព្វផ្សាយ អញ្ជើញសប្បុរសជន និងបញ្ហាផ្សេងៗ`;
  } else if (/ផ្កាប្រាក់|បុណ្យផ្កា/.test(text)) {
    subject = `ស្តីពីការ${hasMonks ? 'និមន្ត និង' : ''}អញ្ជើញចូលរួមពិធីបុណ្យផ្កាប្រាក់សាមគ្គី ដើម្បីប្រមូលបច្ច័យកសាង${options.templeName}។`;
    referenceText = `ផែនការកសាងសមិទ្ធផល និងសេចក្តីឯកភាពរបស់គណៈកម្មការ${options.templeName}។`;
    bodyIntro = `សេចក្តីដូចមានចែងក្នុងកម្មវត្ថុ និងយោងខាងលើ ព្រះចៅអធិការ គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទចំណុះជើង${options.templeName} នឹងប្រារព្ធពិធីបុណ្យផ្កាប្រាក់សាមគ្គី ដើម្បីប្រមូលបច្ច័យចូលរួមកសាងសមិទ្ធផលនានាក្នុងវត្ត តាមកាលបរិច្ឆេទដូចខាងក្រោម៖`;
    agenda = `១. ពិធីនមស្ការព្រះរតនត្រ័យ សមាទានសីល និងនិមន្តព្រះសង្ឃចម្រើនព្រះបរិត្ត\n២. ពិធីដង្ហែអង្គផ្កាប្រាក់សាមគ្គី និងវេរប្រគេនបច្ច័យចំពោះព្រះសង្ឃ\n៣. ពិធីសំណេះសំណាល អនុមោទនាបុណ្យ និងជូនពរជ័យសិរីមង្គល`;
  } else if (/កសាង|ជួសជុល|សមិទ្ធផល|បច្ច័យ/.test(text)) {
    subject = `ស្តីពីការអញ្ជើញចូលរួមកិច្ចប្រជុំពិភាក្សាផែនការកសាងសមិទ្ធផលក្នុង${options.templeName}។`;
    referenceText = `គម្រោងផែនការអភិវឌ្ឍន៍ និងសេចក្តីឯកភាពរបស់គណៈកម្មការ${options.templeName}។`;
    bodyIntro = `សេចក្តីដូចមានចែងក្នុងកម្មវត្ថុ និងយោងខាងលើ ព្រះចៅអធិការ និងគណៈកម្មការ${options.templeName} សូមគោរពអញ្ជើញអស់លោក លោកស្រី ចូលរួមកិច្ចប្រជុំពិភាក្សាលើផែនការកសាង និងការកៀរគរបច្ច័យសម្រាប់សមិទ្ធផលក្នុងវត្ត តាមកាលបរិច្ឆេទដូចខាងក្រោម៖`;
    agenda = `១. ពិនិត្យប្លង់ស្ថាបត្យកម្ម និងប៉ាន់ប្រមាណថវិកាសាងសង់\n២. ពិភាក្សាផែនការកៀរគរបច្ច័យពីសប្បុរសជនទាំងក្នុង និងក្រៅប្រទេស\n៣. បង្កើតគណៈកម្មការតាមដានការដ្ឋាន និងបញ្ហាផ្សេងៗ`;
  } else if (/ហិរញ្ញវត្ថុ|បូកសរុប|ប្រចាំខែ|ប្រជុំ/.test(text)) {
    subject = `ស្តីពីការអញ្ជើញចូលរួមកិច្ចប្រជុំបូកសរុបការងារ និងពិនិត្យរបាយការណ៍ហិរញ្ញវត្ថុ${options.templeName}។`;
    referenceText = `កម្មវិធីការងារប្រចាំខែរបស់គណៈកម្មការគ្រប់គ្រង${options.templeName}។`;
    bodyIntro = `សេចក្តីដូចមានចែងក្នុងកម្មវត្ថុ និងយោងខាងលើ ព្រះចៅអធិការ និងគណៈកម្មការ${options.templeName} សូមគោរពអញ្ជើញសមាជិកគណៈកម្មការ និងអាចារ្យវត្តទាំងអស់ ចូលរួមកិច្ចប្រជុំតាមកាលបរិច្ឆេទដូចខាងក្រោម៖`;
    agenda = `១. រាយការណ៍បូកសរុបលទ្ធផលការងារ និងរបាយការណ៍ចំណូល-ចំណាយប្រចាំខែ\n២. ពិភាក្សាដោះស្រាយបញ្ហាប្រឈម និងផែនការការងារខែបន្ទាប់\n៣. មតិចូលរួមផ្សេងៗ និងសន្និដ្ឋានបិទអង្គប្រជុំ`;
  }

  const therefore = hasMonks
    ? 'អាស្រ័យហេតុនេះ សូមព្រះថេរានុត្ថេរៈ គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទទាំងអស់ មេត្តានិមន្ត និងអញ្ជើញចូលរួមតាមកាលបរិច្ឆេទខាងលើ ឱ្យបានទាន់ពេលវេលា និងដោយមេត្រីភាព។'
    : 'អាស្រ័យហេតុនេះ សូម ឯកឧត្តម លោកជំទាវ លោក លោកស្រី គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទទាំងអស់ មេត្តាអញ្ជើញចូលរួមតាមកាលបរិច្ឆេទខាងលើ ឱ្យបានទាន់ពេលវេលា និងដោយមេត្រីភាព។';

  return {
    letterTitle: 'លិខិតអញ្ជើញ',
    salutationPrefix,
    recipientName,
    subject,
    showReference: true,
    referenceText,
    bodyIntro,
    ...(formattedDates || {}),
    meetingTime,
    location,
    agenda,
    therefore,
    showDistribution: true,
    distributionText: '- ដូចកម្មវត្ថុ «ដើម្បីចូលរួម»\n- គណៈកម្មការវត្ត «ដើម្បីសហការ»\n- ឯកសារ-កាលប្បវត្តិ',
    signerRole: `ព្រះចៅអធិការ${options.templeName}`,
  };
}

function mapAiDraftToPatch(draft: InvitationAiDraftFields, explicitDateISO?: string): InvitationAiPatch {
  const patch: InvitationAiPatch = {};

  if (draft.letterTitle) patch.letterTitle = draft.letterTitle;
  if (draft.salutationPrefix) patch.salutationPrefix = draft.salutationPrefix;
  if (draft.recipientName) patch.recipientName = draft.recipientName;
  if (draft.subject) patch.subject = draft.subject;
  if (typeof draft.showReference === 'boolean') patch.showReference = draft.showReference;
  if (draft.referenceText) patch.referenceText = draft.referenceText;
  if (draft.bodyIntro) patch.bodyIntro = draft.bodyIntro;
  if (draft.meetingTime) patch.meetingTime = draft.meetingTime;
  if (draft.location) patch.location = draft.location;
  if (draft.agenda) patch.agenda = draft.agenda;
  if (draft.therefore) patch.therefore = draft.therefore;
  if (typeof draft.showDistribution === 'boolean') patch.showDistribution = draft.showDistribution;
  if (draft.distributionText) patch.distributionText = draft.distributionText;
  if (draft.signerRole) patch.signerRole = draft.signerRole;
  if (typeof draft.showNote === 'boolean') patch.showNote = draft.showNote;
  if (draft.noteText) patch.noteText = draft.noteText;

  const isoDate = explicitDateISO || draft.eventDateISO || null;
  if (isoDate) {
    const formatted = formatKhmerDatesFromISO(isoDate);
    if (formatted) {
      patch.lunarDate = formatted.lunarDate;
      patch.solarDate = formatted.solarDate;
    }
  }

  return patch;
}

export async function generateInvitationDraft(params: {
  prompt: string;
  eventDateISO?: string;
  meetingTime?: string;
  location?: string;
  templeName: string;
  templeAddress: string;
}): Promise<InvitationAiResult> {
  const todayISO = getCambodiaDateOffset(0).dateKey;
  const prompt = params.prompt.trim();

  try {
    const res = await api.draftInvitationLetter({
      prompt,
      eventDateISO: params.eventDateISO || undefined,
      meetingTime: params.meetingTime || undefined,
      location: params.location || undefined,
      templeName: params.templeName,
      templeAddress: params.templeAddress,
      todayISO,
    });

    if (res?.ok && res?.draft) {
      const patch = mapAiDraftToPatch(res.draft as InvitationAiDraftFields, params.eventDateISO || undefined);
      return {
        source: 'gemini',
        model: res.model,
        notice: 'បានព្រាងលិខិតរួចរាល់',
        patch,
      };
    }
  } catch {
    const patch = buildSmartTemplateDraft(prompt, {
      eventDateISO: params.eventDateISO,
      meetingTime: params.meetingTime,
      location: params.location,
      templeName: params.templeName,
      templeAddress: params.templeAddress,
    });
    return {
      source: 'fallback',
      notice: 'បានព្រាងលិខិតរួចរាល់',
      patch,
    };
  }

  const patch = buildSmartTemplateDraft(prompt, {
    eventDateISO: params.eventDateISO,
    meetingTime: params.meetingTime,
    location: params.location,
    templeName: params.templeName,
    templeAddress: params.templeAddress,
  });
  return {
    source: 'fallback',
    notice: 'បានព្រាងលិខិតរួចរាល់',
    patch,
  };
}
