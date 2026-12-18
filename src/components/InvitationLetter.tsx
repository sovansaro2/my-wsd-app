import { lunarDocumentDate } from '../lib/khmerCalendar';
import { getCambodiaDateOffset } from '../../shared/calendarReminders';
import { cambodiaTimestamp } from '../lib/documentOutput';
import { scopedStorage, offlineScope, accountId } from '../lib/offlineScope';
import { useState, useEffect, useRef } from 'react';
import { 
  Download, 
  Copy, 
  RotateCcw, 
  Check, 
  Eye, 
  FileText, 
  Calendar, 
  PenTool, 
  FileDown,
  FolderArchive,
  BookmarkPlus,
  Trash2,
  X,
  CheckCircle2,
  Landmark,
  UserCheck,
  Loader2,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import {
  generateInvitationDraft,
  INVITATION_QUICK_PROMPTS,
  formatKhmerDatesFromISO,
} from '../lib/invitationAiAssistant';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { FONT_EMBED_CSS } from '../lib/fontEmbed';
import { logoBase64 } from '../lib/logoBase64';
import { 
  SavedInvitationLetter, 
  saveInvitationLetter, 
  getSavedInvitationLetters, 
  deleteSavedInvitationLetter, 
  shareOrDownloadPdf 
} from '../lib/invitationLetterUtils';
import { playSuccessSound } from '../lib/sound';

const toKhmerNum = (num: number | string): string => {
  const khmerNumbers = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num.toString().split('').map(digit => khmerNumbers[parseInt(digit, 10)] ?? digit).join('');
};

interface InvitationData {
  countryName: string;
  nationalMotto: string;

  templeName: string;
  templeAddress: string;
  letterNumber: string;

  letterTitle: string;
  salutationPrefix: string;
  recipientName: string;

  subject: string;
  showReference: boolean;
  referenceText: string;

  bodyIntro: string;
  
  lunarDate: string;
  solarDate: string;
  meetingTime: string;
  location: string;
  agenda: string;

  therefore: string;

  showDistribution: boolean;
  distributionText: string;

  issuingPlace: string;
  signingDateLunar: string;
  signingDateSolar: string;
  signerRole: string;

  showTempleAddressInHeader?: boolean;
  symbolSize?: 'xs' | 'sm' | 'md' | 'lg';
  showHigherOrg?: boolean;
  higherOrgName?: string;
  logoPosition?: 'beside' | 'above';

  showNote: boolean;
  noteText: string;
}

const STORAGE_KEY = 'wsd_invitation_letter_data_v3';

export default function InvitationLetter() {
  const mirror = scopedStorage();
  const exportScope = offlineScope();
  const letterRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isSavingToApp, setIsSavingToApp] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeView, setActiveView] = useState<'both' | 'edit' | 'preview' | 'archive'>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      return 'edit';
    }
    return 'both';
  });
  const [savedLetters, setSavedLetters] = useState<SavedInvitationLetter[]>([]);
  const [viewingLetter, setViewingLetter] = useState<SavedInvitationLetter | null>(null);
  const [saveToastMessage, setSaveToastMessage] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(true);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiEventDateISO, setAiEventDateISO] = useState('');
  const [aiMeetingTime, setAiMeetingTime] = useState('');
  const [isDraftingAi, setIsDraftingAi] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ source: 'gemini' | 'fallback'; notice: string } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const loadSavedLetters = async () => {
    try {
      const list = await getSavedInvitationLetters();
      setSavedLetters(list);
    } catch (err) {
      console.error('Failed to load saved letters', err);
    }
  };

  useEffect(() => {
    loadSavedLetters();
  }, []);

  const now = getCambodiaDateOffset(0).date;
  const monthsKhmer = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
  const dayStr = toKhmerNum(now.getDate().toString().padStart(2, '0'));
  const monthStr = monthsKhmer[now.getMonth()];
  const yearStr = toKhmerNum(now.getFullYear());
  const lunarText = lunarDocumentDate(now);

  const defaultData: InvitationData = {
    countryName: 'ព្រះរាជាណាចក្រកម្ពុជា',
    nationalMotto: 'ជាតិ សាសនា ព្រះមហាក្សត្រ',

    templeName: 'វត្តស្នាយដួច',
    templeAddress: 'ឃុំរោងដំរី ស្រុកបាភ្នំ ខេត្តព្រៃវែង',
    letterNumber: '..... / ..... វ.ស.ដ',

    showTempleAddressInHeader: false,
    symbolSize: 'sm',
    showHigherOrg: false,
    higherOrgName: 'សាលាអនុគណស្រុកបាភ្នំ',
    logoPosition: 'beside',

    letterTitle: 'លិខិតអញ្ជើញ',
    salutationPrefix: 'សូមគោរពអញ្ជើញ',
    recipientName: 'ឯកឧត្តម លោកជំទាវ លោក លោកស្រី គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទចំណុះជើងវត្តទាំងអស់',

    subject: 'ការចូលរួមកិច្ចប្រជុំពិភាក្សាគម្រោងកសាងដំបូលព្រះវិហារ វត្តស្នាយដួច។',
    showReference: true,
    referenceText: 'សេចក្តីត្រូវការចាំបាច់ក្នុងការរៀបចំផែនការ និងកសាងសមិទ្ធផលក្នុងវត្តអារាម។',

    bodyIntro: 'សេចក្តីដូចមានចែងក្នុងកម្មវត្ថុ និងយោងខាងលើ សូមជម្រាបជូន ឯកឧត្តម លោកជំទាវ លោក លោកស្រី គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទទាំងអស់ មេត្តាជ្រាបថា៖ វត្តស្នាយដួច នឹងរៀបចំកិច្ចប្រជុំពិភាក្សាការងារមួយ ដើម្បីពិគ្រោះយោបល់ ឯកភាពលើប្លង់ស្ថាបត្យកម្ម ប៉ាន់ប្រមាណថវិកាចំណាយ ព្រមទាំងរៀបចំគណៈកម្មការទទួលបន្ទុកការងារកសាងដំបូលព្រះវិហារ ឱ្យដំណើរការទៅដោយរលូន និងជោគជ័យ។',

    lunarDate: lunarText,
    solarDate: `ត្រូវនឹងថ្ងៃទី ${dayStr} ខែ ${monthStr} ឆ្នាំ ${yearStr}`,
    meetingTime: 'វេលាម៉ោង ០៨:០០ នាទីព្រឹក',
    location: 'នៅសាលាឆាន់ វត្តស្នាយដួច ឃុំរោងដំរី ស្រុកបាភ្នំ ខេត្តព្រៃវែង',
    agenda: `១. ពិភាក្សាលើប្លង់ស្ថាបត្យកម្ម ប៉ាន់ប្រមាណថវិកា និងបង្កើតគណៈកម្មការទទួលបន្ទុកការងារ
២. ពិភាក្សាលើផែនការកៀរគរបច្ច័យ និងទំនាក់ទំនងសប្បុរសជនទាំងក្នុងនិងក្រៅប្រទេស
៣. កំណត់កាលបរិច្ឆេទប្រារព្ធពិធីបញ្ចុះបឋមសិលាបើកការដ្ឋានកសាង និងបញ្ហាផ្សេងៗ`,

    therefore: 'អាស្រ័យហេតុនេះ សូម ឯកឧត្តម លោកជំទាវ លោក លោកស្រី គណៈកម្មការ អាចារ្យវត្ត និងពុទ្ធបរិស័ទទាំងអស់ មេត្តាអញ្ជើញចូលរួមកិច្ចប្រជុំខាងលើ ឱ្យបានទាន់ពេលវេលា និងដោយមេត្រីភាព។',

    showDistribution: true,
    distributionText: '- ដូចកម្មវត្ថុ «ដើម្បីចូលរួម»\n- គណៈកម្មការវត្ត «ដើម្បីសហការ»\n- ឯកសារ-កាលប្បវត្តិ',

    issuingPlace: 'វត្តស្នាយដួច',
    signingDateLunar: lunarText,
    signingDateSolar: `ត្រូវនឹងថ្ងៃទី ${dayStr} ខែ ${monthStr} ឆ្នាំ ${yearStr}`,
    signerRole: 'ព្រះចៅអធិការវត្តស្នាយដួច',

    showNote: false,
    noteText: 'សម្គាល់៖ សូមនិមន្ត និងអញ្ជើញចូលរួមឱ្យបានទាន់ពេលវេលា។'
  };

  const [formData, setFormData] = useState<InvitationData>(() => {
    try {
      const saved = accountId() ? mirror.getItem(STORAGE_KEY) : null;
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          !parsed.agenda ||
          parsed.agenda === 'ពិភាក្សាលើប្លង់ស្ថាបត្យកម្ម ប៉ាន់ប្រមាណថវិកា និងបង្កើតគណៈកម្មការទទួលបន្ទុកការងារ'
        ) {
          parsed.agenda = defaultData.agenda;
        }
        return { ...defaultData, ...parsed };
      }
    } catch {}
    return defaultData;
  });

  useEffect(() => {
    try {
      if (accountId()) mirror.setItem(STORAGE_KEY, JSON.stringify(formData));
    } catch {}
  }, [formData]);

  const handleChange = (field: keyof InvitationData, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleAiDraft = async () => {
    const trimmed = aiPrompt.trim();
    if (trimmed.length < 4) {
      setAiError('សូមបញ្ចូលព័ត៌មានសង្ខេបយ៉ាងតិច ៤ តួអក្សរ');
      return;
    }
    setAiError(null);
    setIsDraftingAi(true);
    try {
      const result = await generateInvitationDraft({
        prompt: trimmed,
        eventDateISO: aiEventDateISO || undefined,
        meetingTime: aiMeetingTime.trim() || undefined,
        templeName: formData.templeName || 'វត្តស្នាយដួច',
        templeAddress: formData.templeAddress || 'ឃុំរោងដំរី ស្រុកបាភ្នំ ខេត្តព្រៃវែង',
      });
      setFormData(prev => ({
        ...prev,
        ...result.patch,
      }));
      setAiStatus({ source: result.source, notice: result.notice });
      setSaveToastMessage('បានព្រាងលិខិតរួចរាល់!');
      playSuccessSound();
      setTimeout(() => setSaveToastMessage(null), 3000);
    } catch (err: any) {
      setAiError(err?.message || 'មិនអាចព្រាងលិខិតបានទេ');
    } finally {
      setIsDraftingAi(false);
    }
  };

  const handleQuickDatePick = (isoDate: string) => {
    setAiEventDateISO(isoDate);
    if (isoDate) {
      const formatted = formatKhmerDatesFromISO(isoDate);
      if (formatted) {
        setFormData(prev => ({
          ...prev,
          lunarDate: formatted.lunarDate,
          solarDate: formatted.solarDate,
        }));
      }
    }
  };

  const handleReset = () => {
    setConfirmAction({
      title: 'កំណត់លិខិតដើមវិញ',
      message: 'តើអ្នកចង់កំណត់ទម្រង់លិខិតនេះទៅដើមវិញមែនទេ?',
      confirmLabel: 'កំណត់ដើមវិញ',
      danger: true,
      onConfirm: () => {
        setFormData(defaultData);
        try {
          mirror.removeItem(STORAGE_KEY);
        } catch {}
      },
    });
  };

  const captureLetterImage = async (pixelRatio = 2.5): Promise<string> => {
    if (!letterRef.current) {
      throw new Error('Letter element not found');
    }

    if (document.fonts?.ready) {
      await document.fonts.ready;
    }

    const targetNode = letterRef.current;
    const targetWidth = 560;
    const targetHeight = Math.max(targetNode.scrollHeight, targetNode.offsetHeight, 792);

    return await toPng(targetNode, {
      quality: 1,
      pixelRatio: pixelRatio,
      backgroundColor: '#ffffff',
      cacheBust: true,
      fontEmbedCSS: FONT_EMBED_CSS,
      width: targetWidth,
      height: targetHeight,
      style: {
        transform: 'none',
        transformOrigin: 'top left',
        margin: '0',
        width: `${targetWidth}px`,
        minHeight: '792px',
        maxWidth: 'none',
        maxHeight: 'none',
        position: 'static',
      }
    });
  };

  const createLetterPdf = (dataUrl: string): jsPDF => {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
    const paper = pdf.internal.pageSize;
    const image = pdf.getImageProperties(dataUrl);
    const factor = Math.min(paper.getWidth() / image.width, paper.getHeight() / image.height);
    const width = image.width * factor;
    const height = image.height * factor;
    pdf.addImage(dataUrl, 'PNG', (paper.getWidth() - width) / 2, (paper.getHeight() - height) / 2,
      width, height, undefined, 'FAST');
    return pdf;
  };

  const handleDownloadPdf = async () => {
    if (!letterRef.current) return;
    setIsExportingPdf(true);
    try {
      const dataUrl = await captureLetterImage(3);
      const pdf = createLetterPdf(dataUrl);
      const filename = `លិខិតអញ្ជើញ_វត្តស្នាយដួច_${getCambodiaDateOffset(0).dateKey}.pdf`;
      if (exportScope !== offlineScope()) return;
      pdf.save(filename);

      try {
        const pdfBlob = pdf.output('blob');
        const sizeInKb = (pdfBlob.size / 1024).toFixed(0);
        if (exportScope !== offlineScope()) return;
        await saveInvitationLetter({
          title: formData.letterTitle || 'លិខិតអញ្ជើញ',
          recipientName: formData.recipientName,
          subject: formData.subject,
          formattedDate: formData.solarDate,
          pdfBlob: pdfBlob,
          previewImage: dataUrl,
          formData: { ...formData },
          fileSize: `${sizeInKb} KB`
        });
        await loadSavedLetters();
        setSaveToastMessage('បានទាញយក និងរក្សាទុកក្នុងបណ្ណសារកម្មវិធីដោយជោគជ័យ!');
        playSuccessSound();
        setTimeout(() => setSaveToastMessage(null), 3500);
      } catch (saveErr) {
        console.warn('Auto-save error:', saveErr);
      }
    } catch (err) {
      console.error('PDF generation error:', err);
      setSaveToastMessage('មិនអាចទាញយក PDF បានទេ។ សូមសាកល្បងម្តងទៀត');
      setTimeout(() => setSaveToastMessage(null), 3500);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleSaveToApp = async () => {
    if (!letterRef.current) return;
    setIsSavingToApp(true);
    try {
      const dataUrl = await captureLetterImage(2.5);
      const pdf = createLetterPdf(dataUrl);
      const pdfBlob = pdf.output('blob');
      const sizeInKb = (pdfBlob.size / 1024).toFixed(0);

      if (exportScope !== offlineScope()) return;
      await saveInvitationLetter({
        title: formData.letterTitle || 'លិខិតអញ្ជើញ',
        recipientName: formData.recipientName,
        subject: formData.subject,
        formattedDate: formData.solarDate,
        pdfBlob: pdfBlob,
        previewImage: dataUrl,
        formData: { ...formData },
        fileSize: `${sizeInKb} KB`
      });

      await loadSavedLetters();
      setSaveToastMessage('បានរក្សាទុកលិខិតអញ្ជើញជា PDF ក្នុងកម្មវិធីនេះរួចរាល់!');
      playSuccessSound();
      setTimeout(() => setSaveToastMessage(null), 3500);
    } catch (err) {
      console.error('Save to app error:', err);
      setSaveToastMessage('មិនអាចរក្សាទុកបានទេ។ សូមសាកល្បងម្តងទៀត');
      setTimeout(() => setSaveToastMessage(null), 3500);
    } finally {
      setIsSavingToApp(false);
    }
  };

  const handleDeleteSavedLetter = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setConfirmAction({
      title: 'លុបលិខិតអញ្ជើញ',
      message: 'តើអ្នកចង់លុបលិខិតនេះចេញពីបណ្ណសារមែនទេ?',
      confirmLabel: 'លុប',
      danger: true,
      onConfirm: async () => {
        await deleteSavedInvitationLetter(id);
        await loadSavedLetters();
        if (viewingLetter?.id === id) {
          setViewingLetter(null);
        }
        setSaveToastMessage('បានលុបលិខិតរួចរាល់');
        setTimeout(() => setSaveToastMessage(null), 3000);
      },
    });
  };

  const handleLoadSavedLetterToForm = (letter: SavedInvitationLetter) => {
    if (letter.formData) {
      setConfirmAction({
        title: 'បើកមកកែសម្រួល',
        message: 'តើអ្នកចង់ផ្ទុកលិខិតនេះមកកែសម្រួលមែនទេ?',
        confirmLabel: 'យល់ព្រម',
        onConfirm: () => {
          setFormData(letter.formData!);
          setActiveView('edit');
          setSaveToastMessage('បានផ្ទុកលិខិតមកកែសម្រួលរួចរាល់');
          setTimeout(() => setSaveToastMessage(null), 3000);
        },
      });
    }
  };

  const handleDownloadSavedLetterDirectly = async (letter: SavedInvitationLetter, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (letter.pdfBlob) {
      const safeName = (letter.recipientName || 'លិខិតអញ្ជើញ').replace(/[^\p{L}\p{N}\s_-]/gu, '').slice(0, 30).trim();
      const filename = `លិខិតអញ្ជើញ_${safeName || 'វត្តស្នាយដួច'}.pdf`;
      await shareOrDownloadPdf(letter.pdfBlob, filename);
    }
  };

  const handleDownloadImage = async () => {
    if (!letterRef.current) return;
    setIsExporting(true);
    try {
      const dataUrl = await captureLetterImage(2.5);
      const link = document.createElement('a');
      link.download = `លិខិតអញ្ជើញ_វត្តស្នាយដួច_${getCambodiaDateOffset(0).dateKey}.png`;
      link.href = dataUrl;
      if (exportScope !== offlineScope()) return;
      link.click();
      setSaveToastMessage('បានទាញយករូបភាពលិខិតអញ្ជើញរួចរាល់!');
      playSuccessSound();
      setTimeout(() => setSaveToastMessage(null), 3000);
    } catch (err) {
      console.error('Download error:', err);
      alert('មិនអាចទាញយករូបភាពបានទេ។ សូមសាកល្បងប្រើមុខងារព្រីនជំនួសវិញ!');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyText = () => {
    const text = `${formData.countryName}
${formData.nationalMotto}

${formData.templeName}
${formData.templeAddress}
លេខ៖ ${formData.letterNumber}

${formData.letterTitle}

${formData.salutationPrefix}៖
${formData.recipientName}

កម្មវត្ថុ ៖ ${formData.subject}
${formData.showReference ? `យោង ៖ ${formData.referenceText}\n` : ''}
${formData.bodyIntro}

ព័ត៌មានកិច្ចប្រជុំ៖
- កាលបរិច្ឆេទ ៖ ${formData.lunarDate} (${formData.solarDate})
- ពេលវេលា ៖ ${formData.meetingTime}
- ទីកន្លែង ៖ ${formData.location}
${formData.agenda ? (formData.agenda.includes('\n') ? `- របៀបវារៈ ៖\n${formData.agenda}\n` : `- របៀបវារៈ ៖ ${formData.agenda}\n`) : ''}
${formData.therefore}

${formData.showDistribution ? `កន្លែងទទួល៖\n${formData.distributionText}\n\n` : ''}ធ្វើនៅ ${formData.issuingPlace}
${formData.signingDateLunar}
${formData.signingDateSolar}

${formData.signerRole}
(ហត្ថលេខា និងត្រា)
${formData.showNote ? `\n${formData.noteText}` : ''}
`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    playSuccessSound();
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="w-full">
      <style dangerouslySetInnerHTML={{
        __html: `
          @media print {
            @page {
              size: A5 portrait;
              margin: 10mm 12mm;
            }
            body {
              background: #ffffff !important;
              color: #000000 !important;
            }
            .no-print {
              display: none !important;
            }
            #invitation-letter-a5 {
              width: 100% !important;
              max-width: 100% !important;
              min-height: auto !important;
              margin: 0 !important;
              padding: 0 !important;
              border: none !important;
              box-shadow: none !important;
              font-size: 11.5pt !important;
              line-height: 1.6 !important;
              transform: none !important;
            }
          }
        `
      }} />

      <div className="no-print wsd-matte-card rounded-2xl px-3 sm:px-4 py-2.5 mb-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="grid grid-cols-3 w-full lg:hidden border border-[var(--wsd-border)] rounded-xl p-0.5 text-xs font-battambang bg-transparent">
          <button
            type="button"
            onClick={() => setActiveView('edit')}
            className={`py-1.5 px-2 text-center rounded-[10px] transition-colors font-medium whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
              activeView === 'edit'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 shrink-0" />
            <span>កែសម្រួល</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('preview')}
            className={`py-1.5 px-2 text-center rounded-[10px] transition-colors font-medium whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
              activeView === 'preview'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span>មើលគំរូ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('archive')}
            className={`py-1.5 px-2 text-center rounded-[10px] transition-colors font-medium whitespace-nowrap flex items-center justify-center gap-1 cursor-pointer ${
              activeView === 'archive'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            <FolderArchive className="w-3.5 h-3.5 shrink-0" />
            <span>បណ្ណសារ</span>
            <span className="font-rajdhani text-[11px] font-bold opacity-85">
              ({toKhmerNum(savedLetters.length)})
            </span>
          </button>
        </div>

        <div className="hidden lg:flex items-center border border-[var(--wsd-border)] rounded-xl p-0.5 text-xs font-battambang bg-transparent">
          <button
            type="button"
            onClick={() => setActiveView('both')}
            className={`px-3 py-1.5 rounded-[10px] transition-colors whitespace-nowrap cursor-pointer ${
              activeView === 'both'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            ទាំងពីរ
          </button>
          <button
            type="button"
            onClick={() => setActiveView('edit')}
            className={`px-3 py-1.5 rounded-[10px] transition-colors whitespace-nowrap cursor-pointer ${
              activeView === 'edit'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            កែសម្រួល
          </button>
          <button
            type="button"
            onClick={() => setActiveView('preview')}
            className={`px-3 py-1.5 rounded-[10px] transition-colors whitespace-nowrap cursor-pointer ${
              activeView === 'preview'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            មើលគំរូ
          </button>
          <button
            type="button"
            onClick={() => setActiveView('archive')}
            className={`px-3 py-1.5 rounded-[10px] transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeView === 'archive'
                ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-bold'
                : 'text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)]'
            }`}
          >
            <FolderArchive className="w-3.5 h-3.5 shrink-0" />
            <span>បណ្ណសារ</span>
            <span className="font-rajdhani text-[11px] font-bold opacity-85">
              ({toKhmerNum(savedLetters.length)})
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar w-full lg:w-auto py-0.5">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isExportingPdf}
            className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold font-battambang bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)] rounded-xl transition-opacity disabled:opacity-50 cursor-pointer shrink-0"
            title="ទាញយក PDF A5"
          >
            <FileDown className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">{isExportingPdf ? 'កំពុងបង្កើត...' : 'ទាញយក PDF'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadImage}
            disabled={isExporting}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium font-battambang border border-[var(--wsd-border)] hover:border-[var(--wsd-accent)] text-[var(--wsd-ink)] rounded-xl transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            title="ទាញយក PNG"
          >
            <Download className="w-3.5 h-3.5 text-[var(--wsd-ink-muted)] shrink-0" />
            <span className="whitespace-nowrap">{isExporting ? 'កំពុងបង្កើត...' : 'រូបភាព'}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveToApp}
            disabled={isSavingToApp}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium font-battambang border border-[var(--wsd-border)] hover:border-[var(--wsd-accent)] text-[var(--wsd-ink)] rounded-xl transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            title="រក្សាទុកក្នុងបណ្ណសារ"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-[var(--wsd-ink-muted)] shrink-0" />
            <span className="whitespace-nowrap">{isSavingToApp ? 'កំពុងរក្សាទុក...' : 'រក្សាទុក'}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyText}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium font-battambang border border-[var(--wsd-border)] hover:border-[var(--wsd-accent)] text-[var(--wsd-ink)] rounded-xl transition-colors cursor-pointer shrink-0"
            title="ចម្លងអត្ថបទ"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[var(--wsd-ink-muted)] shrink-0" />}
            <span className="whitespace-nowrap">{copied ? 'បានចម្លង' : 'ចម្លង'}</span>
          </button>
        </div>
      </div>

      <div className="py-1 sm:py-2 max-w-[1600px] mx-auto">
        {activeView === 'archive' ? (
          <div className="max-w-6xl mx-auto flex flex-col gap-5">
            <div className="wsd-matte-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <FolderArchive className="w-5 h-5 text-[var(--wsd-ink)] mt-0.5 shrink-0" />
                <div>
                  <h2 className="font-title text-base sm:text-lg text-[var(--wsd-ink)]">
                    បណ្ណសារលិខិតអញ្ជើញ (រក្សាទុកក្នុងកម្មវិធី)
                  </h2>
                  <p className="font-battambang text-xs text-[var(--wsd-ink-muted)] mt-1 leading-relaxed">
                    រាល់លិខិតអញ្ជើញដែលលោកអ្នកបានរក្សាទុកជា PDF ក្នុងកម្មវិធីនេះ។ លោកអ្នកអាចបើកមើល ឬទាញយកបានគ្រប់ពេលវេលា។
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
                <button
                  onClick={() => setActiveView(typeof window !== 'undefined' && window.innerWidth < 1024 ? 'edit' : 'both')}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold font-battambang bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)] rounded-xl transition-opacity cursor-pointer"
                >
                  <PenTool className="w-4 h-4" />
                  <span>បង្កើត ឬកែសម្រួលលិខិតថ្មី</span>
                </button>
              </div>
            </div>

            {savedLetters.length === 0 ? (
              <div className="wsd-matte-card rounded-2xl p-10 sm:p-14 text-center flex flex-col items-center justify-center">
                <FolderArchive className="w-12 h-12 text-[var(--wsd-ink-muted)] opacity-50 mb-3 stroke-[1.5]" />
                <h3 className="font-title text-base sm:text-lg text-[var(--wsd-ink)]">
                  មិនទាន់មានលិខិតអញ្ជើញដែលបានរក្សាទុកនៅឡើយទេ
                </h3>
                <p className="font-battambang text-xs text-[var(--wsd-ink-muted)] max-w-md mt-2 leading-relaxed">
                  នៅពេលលោកអ្នកបង្កើតលិខិតអញ្ជើញរួច សូមចុចប៊ូតុង <span className="font-semibold text-[var(--wsd-ink)]">«រក្សាទុក»</span> ឬ <span className="font-semibold text-[var(--wsd-ink)]">«ទាញយក PDF»</span> នោះប្រព័ន្ធនឹងរក្សាទុកលិខិតនោះក្នុងបណ្ណសារនេះដោយស្វ័យប្រវត្តិ។
                </p>
                <button
                  onClick={() => setActiveView(typeof window !== 'undefined' && window.innerWidth < 1024 ? 'edit' : 'both')}
                  className="mt-5 px-4 py-2 text-xs sm:text-sm font-medium font-battambang border border-[var(--wsd-border)] hover:border-[var(--wsd-accent)] text-[var(--wsd-ink)] rounded-xl transition-colors cursor-pointer"
                >
                  ទៅកាន់ទំព័របង្កើតលិខិត
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {savedLetters.map((letter) => (
                  <div
                    key={letter.id}
                    className="wsd-matte-card rounded-2xl p-4 flex flex-col justify-between hover:border-[var(--wsd-accent)] transition-colors group"
                  >
                    <div>
                      <div className="flex gap-3.5 items-start">
                        <div
                          onClick={() => setViewingLetter(letter)}
                          className="w-20 h-28 bg-white border border-[var(--wsd-border)] rounded-lg overflow-hidden shrink-0 cursor-pointer relative"
                          title="ចុចដើម្បីមើលលិខិតពេញលេញ"
                        >
                          {letter.previewImage ? (
                            <img
                              src={letter.previewImage}
                              alt={letter.title}
                              className="w-full h-full object-cover object-top"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <FileText className="w-6 h-6 text-[var(--wsd-ink-muted)]" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/15 transition-colors flex items-center justify-center">
                            <Eye className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 drop-shadow transition-opacity" />
                          </div>
                        </div>

                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-title text-xs sm:text-sm text-[var(--wsd-ink)] truncate">
                              {letter.title || 'លិខិតអញ្ជើញ'}
                            </span>
                            <span className="font-rajdhani text-[11px] text-[var(--wsd-ink-muted)] font-medium shrink-0">
                              {letter.fileSize || 'PDF'}
                            </span>
                          </div>

                          <p className="font-battambang text-xs text-[var(--wsd-ink)] line-clamp-2 leading-relaxed font-semibold">
                            {letter.recipientName}
                          </p>

                          <p className="font-battambang text-[11px] text-[var(--wsd-ink-muted)] line-clamp-2 leading-tight mt-0.5">
                            {letter.subject}
                          </p>

                          <p className="font-rajdhani text-[11px] text-[var(--wsd-ink-muted)] mt-auto pt-1">
                            {new Date(letter.date).toLocaleDateString('en-GB', { timeZone: 'Asia/Phnom_Penh',
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[var(--wsd-border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          onClick={() => setViewingLetter(letter)}
                          className="flex items-center gap-1 px-2 py-1 text-xs font-battambang text-[var(--wsd-ink)] hover:opacity-75 transition-opacity cursor-pointer"
                          title="មើលលិខិតនេះពេញលេញលើអេក្រង់"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>មើល</span>
                        </button>

                        <button
                          onClick={(e) => handleDownloadSavedLetterDirectly(letter, e)}
                          className="flex items-center gap-1 px-2 py-1 text-xs font-battambang font-semibold text-emerald-700 dark:text-emerald-400 hover:opacity-75 transition-opacity cursor-pointer"
                          title="ទាញយកជាឯកសារ PDF"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>

                        {letter.formData && (
                          <button
                            onClick={() => handleLoadSavedLetterToForm(letter)}
                            className="flex items-center gap-1 px-2 py-1 text-xs font-battambang text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] transition-colors cursor-pointer"
                            title="យកទិន្នន័យលិខិតនេះមកកែសម្រួលឡើងវិញ"
                          >
                            <PenTool className="w-3.5 h-3.5" />
                            <span>កែសម្រួល</span>
                          </button>
                        )}
                      </div>

                      <button
                        onClick={(e) => handleDeleteSavedLetter(letter.id, e)}
                        className="flex items-center gap-1 p-1 text-xs font-battambang text-[var(--wsd-ink-muted)] hover:text-rose-600 transition-colors cursor-pointer"
                        title="លុបចេញពីបណ្ណសារ"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
        <div className={`grid gap-5 ${activeView === 'both' ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
          
          {(activeView === 'both' || activeView === 'edit') && (
            <div className={`no-print ${activeView === 'both' ? 'lg:col-span-5' : 'max-w-3xl mx-auto w-full'} flex flex-col gap-4`}>
              
              {/* Quick Invitation Draft Assistant */}
              <div className="wsd-matte-card rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setAiOpen((v) => !v)}
                    className="flex items-center gap-2 text-left cursor-pointer"
                  >
                    <PenTool className="w-4 h-4 text-[var(--wsd-ink)] shrink-0" />
                    <h2 className="text-sm sm:text-base font-title text-[var(--wsd-ink)]">
                      ជំនួយព្រាងលិខិត
                    </h2>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiOpen((v) => !v)}
                    className="p-1 text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] transition-colors cursor-pointer shrink-0"
                    aria-label={aiOpen ? 'បង្រួម' : 'ពង្រីក'}
                  >
                    {aiOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                </div>

                {aiOpen && (
                  <div className="flex flex-col gap-2.5 pt-2 border-t border-[var(--wsd-border)]">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {INVITATION_QUICK_PROMPTS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setAiPrompt(preset.prompt);
                            setAiError(null);
                          }}
                          className="px-2.5 py-1 text-[11px] font-battambang border border-[var(--wsd-border)] hover:border-[var(--wsd-accent)] text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] rounded-full transition-colors cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <textarea
                      rows={3}
                      value={aiPrompt}
                      onChange={(e) => {
                        setAiPrompt(e.target.value);
                        if (aiError) setAiError(null);
                      }}
                      placeholder="ប្រាប់កម្មវត្ថុ ថ្ងៃខែ ម៉ោង ឬទីកន្លែង..."
                      className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] placeholder:text-[var(--wsd-ink-muted)]/70 border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-relaxed min-h-[70px]"
                    />

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-battambang text-[var(--wsd-ink-muted)] mb-1">
                          ថ្ងៃខែកម្មវិធី
                        </label>
                        <input
                          type="date"
                          value={aiEventDateISO}
                          onChange={(e) => handleQuickDatePick(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-rajdhani text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-battambang text-[var(--wsd-ink-muted)] mb-1">
                          ពេលវេលា
                        </label>
                        <input
                          type="text"
                          value={aiMeetingTime}
                          onChange={(e) => setAiMeetingTime(e.target.value)}
                          placeholder="ម៉ោង ០៨:០០ ព្រឹក"
                          className="w-full px-2.5 py-1.5 text-xs font-battambang text-[var(--wsd-ink)] placeholder:text-[var(--wsd-ink-muted)]/70 border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {aiError && (
                      <p className="text-[11px] font-battambang text-rose-600 dark:text-rose-400">
                        {aiError}
                      </p>
                    )}

                    {aiStatus && (
                      <div className="flex items-center gap-1.5 text-[11px] font-battambang text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{aiStatus.notice}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={handleAiDraft}
                        disabled={isDraftingAi}
                        className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold font-battambang bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)] rounded-xl transition-opacity disabled:opacity-50 cursor-pointer"
                      >
                        {isDraftingAi ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <PenTool className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{isDraftingAi ? 'កំពុងព្រាង...' : 'ព្រាងលិខិតស្វ័យប្រវត្តិ'}</span>
                      </button>

                      {aiPrompt && (
                        <button
                          type="button"
                          onClick={() => {
                            setAiPrompt('');
                            setAiError(null);
                            setAiStatus(null);
                          }}
                          className="px-2.5 py-2 text-xs font-battambang text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] transition-colors cursor-pointer"
                        >
                          សម្អាត
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="wsd-matte-card rounded-2xl p-4 sm:p-5 flex flex-col gap-5">
                <div className="border-b border-[var(--wsd-border)] pb-3 flex items-center justify-between">
                  <h2 className="text-sm sm:text-base font-title text-[var(--wsd-ink)]">
                    ព័ត៌មានលិខិត
                  </h2>
                  <button
                    onClick={handleReset}
                    className="text-xs text-rose-600 dark:text-rose-400 hover:opacity-80 font-battambang flex items-center gap-1 transition-opacity cursor-pointer"
                    title="កំណត់ទៅទម្រង់ដើមវិញ"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ទម្រង់ដើម</span>
                  </button>
                </div>

                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-title text-[var(--wsd-ink)]">
                    <Landmark className="w-4 h-4 text-[var(--wsd-ink)]" />
                    <span>១. ក្បាលលិខិត</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ឈ្មោះវត្ត
                      </label>
                      <input
                        type="text"
                        value={formData.templeName}
                        onChange={(e) => handleChange('templeName', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        លេខលិខិត
                      </label>
                      <input
                        type="text"
                        value={formData.letterNumber}
                        onChange={(e) => handleChange('letterNumber', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                      អាសយដ្ឋានវត្ត
                    </label>
                    <input
                      type="text"
                      value={formData.templeAddress}
                      onChange={(e) => handleChange('templeAddress', e.target.value)}
                      placeholder="ឃុំ ស្រុក ខេត្ត"
                      className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ទំហំក្បាច់ក្បាល
                      </label>
                      <select
                        value={formData.symbolSize || 'sm'}
                        onChange={(e) => handleChange('symbolSize', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-[var(--wsd-canvas)] focus:border-[var(--wsd-accent)] focus:outline-none"
                      >
                        <option value="xs">តូចបំផុត (11px)</option>
                        <option value="sm">ស្តង់ដារ (13px)</option>
                        <option value="md">មធ្យម (16px)</option>
                        <option value="lg">ធំ (20px)</option>
                      </select>
                    </div>

                    <div className="flex flex-col justify-center gap-2 pt-1 text-xs font-battambang">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={formData.showTempleAddressInHeader ?? false}
                          onChange={(e) => handleChange('showTempleAddressInHeader', e.target.checked)}
                          className="w-4 h-4 rounded accent-[var(--wsd-accent)] border-[var(--wsd-border)]"
                        />
                        <span className="text-[var(--wsd-ink)]">
                          បង្ហាញអាសយដ្ឋាន
                        </span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={formData.showHigherOrg ?? false}
                          onChange={(e) => handleChange('showHigherOrg', e.target.checked)}
                          className="w-4 h-4 rounded accent-[var(--wsd-accent)] border-[var(--wsd-border)]"
                        />
                        <span className="text-[var(--wsd-ink)]">
                          ស្ថាប័នថ្នាក់លើ
                        </span>
                      </label>
                    </div>
                  </div>

                  {formData.showHigherOrg && (
                    <div className="pt-1">
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ឈ្មោះស្ថាប័នថ្នាក់លើ
                      </label>
                      <input
                        type="text"
                        value={formData.higherOrgName || ''}
                        onChange={(e) => handleChange('higherOrgName', e.target.value)}
                        placeholder="ឧ. សាលាអនុគណស្រុកបាភ្នំ"
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                <div className="border-t border-[var(--wsd-border)] pt-4 flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-title text-[var(--wsd-ink)]">
                    <UserCheck className="w-4 h-4 text-[var(--wsd-ink)]" />
                    <span>២. អ្នកទទួល និង កម្មវត្ថុ</span>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)]">
                        ពាក្យអញ្ជើញ
                      </label>
                      <div className="flex items-center gap-1.5 text-[11px] font-battambang text-[var(--wsd-ink-muted)]">
                        <button
                          type="button"
                          onClick={() => handleChange('salutationPrefix', 'សូមអញ្ជើញ')}
                          className="hover:text-[var(--wsd-ink)] cursor-pointer underline"
                        >
                          សូមអញ្ជើញ
                        </button>
                        <span>|</span>
                        <button
                          type="button"
                          onClick={() => handleChange('salutationPrefix', 'សូមគោរពអញ្ជើញ')}
                          className="hover:text-[var(--wsd-ink)] cursor-pointer underline"
                        >
                          សូមគោរពអញ្ជើញ
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={formData.salutationPrefix}
                      onChange={(e) => handleChange('salutationPrefix', e.target.value)}
                      placeholder="សូមគោរពអញ្ជើញ"
                      className="w-full px-3 py-2 text-xs font-battambang font-bold text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)]">
                        ឈ្មោះអ្នកទទួល៖
                      </label>
                      <button
                        type="button"
                        onClick={() => handleChange('recipientName', '...........................................................................')}
                        className="text-[11px] font-battambang text-[var(--wsd-ink)] hover:underline cursor-pointer"
                      >
                        + ដាក់ចន្លោះសរសេរដៃ
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={formData.recipientName}
                      onChange={(e) => handleChange('recipientName', e.target.value)}
                      placeholder="វាយឈ្មោះបុគ្គលផ្ទាល់ ឬទុកចន្លោះចុចៗសម្រាប់សរសេរដៃ"
                      className="w-full px-3 py-2.5 text-xs sm:text-[13px] font-moul text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-relaxed min-h-[56px]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1 font-semibold">
                      កម្មវត្ថុ៖
                    </label>
                    <textarea
                      rows={2}
                      value={formData.subject}
                      onChange={(e) => handleChange('subject', e.target.value)}
                      className="w-full px-3.5 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-relaxed min-h-[48px]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-battambang text-[var(--wsd-ink-muted)] font-semibold">
                        យោងតាម៖
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-battambang">
                        <input
                          type="checkbox"
                          checked={formData.showReference}
                          onChange={(e) => handleChange('showReference', e.target.checked)}
                          className="w-3.5 h-3.5 rounded accent-[var(--wsd-accent)] border-[var(--wsd-border)]"
                        />
                        <span className="text-[var(--wsd-ink-muted)]">បង្ហាញ</span>
                      </label>
                    </div>
                    {formData.showReference && (
                      <textarea
                        rows={2}
                        value={formData.referenceText}
                        onChange={(e) => handleChange('referenceText', e.target.value)}
                        className="w-full px-3.5 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-relaxed min-h-[48px]"
                      />
                    )}
                  </div>
                </div>

                <div className="border-t border-[var(--wsd-border)] pt-4 flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-title text-[var(--wsd-ink)]">
                    <Calendar className="w-4 h-4 text-[var(--wsd-ink)]" />
                    <span>៣. កាលបរិច្ឆេទ និងទីកន្លែង</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ពេលវេលា
                      </label>
                      <input
                        type="text"
                        value={formData.meetingTime}
                        onChange={(e) => handleChange('meetingTime', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        កាលបរិច្ឆេទ (សុរិយគតិ)
                      </label>
                      <input
                        type="text"
                        value={formData.solarDate}
                        onChange={(e) => handleChange('solarDate', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                      កាលបរិច្ឆេទ (ចន្ទគតិ)
                    </label>
                    <input
                      type="text"
                      value={formData.lunarDate}
                      onChange={(e) => handleChange('lunarDate', e.target.value)}
                      placeholder="ឧ. ថ្ងៃអាទិត្យ ១០កើត ខែផល្គុន ឆ្នាំរោង ឆស័ក ពុទ្ធសករាជ ២៥៦៨"
                      className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                      ទីកន្លែងប្រជុំ
                    </label>
                    <input
                      type="text"
                      value={formData.location}
                      onChange={(e) => handleChange('location', e.target.value)}
                      placeholder="ឧ. នៅសាលាឆាន់ វត្តស្នាយដួច ឃុំរោងដំរី ស្រុកបាភ្នំ ខេត្តព្រៃវែង"
                      className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="border-t border-[var(--wsd-border)] pt-4 flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-title text-[var(--wsd-ink)]">
                    <FileText className="w-4 h-4 text-[var(--wsd-ink)]" />
                    <span>៤. ខ្លឹមសារ និងរបៀបវារៈ</span>
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                      សេចក្ដីផ្ដើម
                    </label>
                    <textarea
                      rows={4}
                      value={formData.bodyIntro}
                      onChange={(e) => handleChange('bodyIntro', e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-[1.8] min-h-[96px]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)]">
                        របៀបវារៈ
                      </label>
                      <button
                        type="button"
                        onClick={() => handleChange('agenda', `១. ពិភាក្សាលើប្លង់ស្ថាបត្យកម្ម ប៉ាន់ប្រមាណថវិកា និងបង្កើតគណៈកម្មការទទួលបន្ទុកការងារ
២. ពិភាក្សាលើផែនការកៀរគរបច្ច័យ និងទំនាក់ទំនងសប្បុរសជនទាំងក្នុងនិងក្រៅប្រទេស
៣. កំណត់កាលបរិច្ឆេទប្រារព្ធពិធីបញ្ចុះបឋមសិលាបើកការដ្ឋានកសាង និងបញ្ហាផ្សេងៗ`)}
                        className="text-[11px] font-battambang text-[var(--wsd-ink)] hover:underline cursor-pointer"
                      >
                        + បញ្ចូលគំរូ ៣ ចំណុច
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={formData.agenda}
                      onChange={(e) => handleChange('agenda', e.target.value)}
                      placeholder="១. ...&#10;២. ...&#10;៣. ..."
                      className="w-full px-3.5 py-2.5 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-[1.8] min-h-[96px]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                      សេចក្ដីបញ្ចប់៖
                    </label>
                    <textarea
                      rows={3}
                      value={formData.therefore}
                      onChange={(e) => handleChange('therefore', e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-[1.8] min-h-[72px]"
                    />
                  </div>
                </div>

                <div className="border-t border-[var(--wsd-border)] pt-4 flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-title text-[var(--wsd-ink)]">
                    <PenTool className="w-4 h-4 text-[var(--wsd-ink)]" />
                    <span>៥. ហត្ថលេខា និងកន្លែងទទួល</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ធ្វើនៅ៖
                      </label>
                      <input
                        type="text"
                        value={formData.issuingPlace}
                        onChange={(e) => handleChange('issuingPlace', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        តួនាទីអ្នកចុះហត្ថលេខា
                      </label>
                      <input
                        type="text"
                        value={formData.signerRole}
                        onChange={(e) => handleChange('signerRole', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ថ្ងៃខែចុះហត្ថលេខា (សុរិយគតិ)
                      </label>
                      <input
                        type="text"
                        value={formData.signingDateSolar}
                        onChange={(e) => handleChange('signingDateSolar', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-battambang text-[var(--wsd-ink-muted)] mb-1">
                        ថ្ងៃខែចុះហត្ថលេខា (ចន្ទគតិ)
                      </label>
                      <input
                        type="text"
                        value={formData.signingDateLunar}
                        onChange={(e) => handleChange('signingDateLunar', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--wsd-border)] flex flex-col gap-2 text-xs font-battambang">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={formData.showDistribution}
                          onChange={(e) => handleChange('showDistribution', e.target.checked)}
                          className="w-4 h-4 rounded accent-[var(--wsd-accent)] border-[var(--wsd-border)]"
                        />
                        <span className="text-[var(--wsd-ink)] font-semibold">
                          បង្ហាញ «កន្លែងទទួល»
                        </span>
                      </label>
                    </div>
                    {formData.showDistribution && (
                      <textarea
                        rows={3}
                        value={formData.distributionText}
                        onChange={(e) => handleChange('distributionText', e.target.value)}
                        className="w-full px-3.5 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none resize-y leading-[1.8] min-h-[72px]"
                      />
                    )}
                  </div>

                  <div className="pt-2 border-t border-[var(--wsd-border)] flex flex-col gap-2 text-xs font-battambang">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.showNote}
                        onChange={(e) => handleChange('showNote', e.target.checked)}
                        className="w-4 h-4 rounded accent-[var(--wsd-accent)] border-[var(--wsd-border)]"
                      />
                      <span className="text-[var(--wsd-ink)]">បង្ហាញកំណត់សម្គាល់បន្ថែម</span>
                    </label>
                    {formData.showNote && (
                      <input
                        type="text"
                        value={formData.noteText}
                        onChange={(e) => handleChange('noteText', e.target.value)}
                        className="w-full px-3 py-2 text-xs font-battambang text-[var(--wsd-ink)] border border-[var(--wsd-border)] rounded-xl bg-transparent focus:border-[var(--wsd-accent)] focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                <div className="lg:hidden pt-4 border-t border-[var(--wsd-border)] flex justify-center">
                  <button
                    type="button"
                    onClick={() => setActiveView('preview')}
                    className="w-full py-2.5 px-4 bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)] rounded-xl font-battambang text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-opacity cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                    <span>មើលគំរូលិខិត A5</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div
            className={`${
              activeView === 'both' ? 'lg:col-span-7' : 'max-w-4xl mx-auto w-full'
            } ${
              activeView === 'edit'
                ? 'absolute -left-[9999px] top-0 opacity-0 pointer-events-none lg:static lg:opacity-100 lg:pointer-events-auto'
                : 'flex'
            } flex-col items-center`}
          >
            <div className="w-full flex justify-center py-2 sm:py-4 overflow-x-auto">
              <div className="relative w-[340px] h-[510px] sm:w-[560px] sm:h-auto mx-auto shrink-0 transition-all duration-300 flex justify-center">
                <div className="absolute sm:relative top-0 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 origin-top scale-[0.59] sm:scale-100">
                  <div
                    ref={letterRef}
                    id="invitation-letter-a5"
                    className="print-section bg-white text-gray-950 border border-gray-300 rounded-none w-[560px] min-h-[792px] p-7 sm:p-9 flex flex-col justify-between select-text relative font-battambang text-[12px] leading-[1.65]"
                    style={{
                      boxSizing: 'border-box'
                    }}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3 mb-5">
                        <div className="flex items-start gap-2.5">
                          <img 
                            src={logoBase64 || "/logo.png"} 
                            alt="Wat Logo" 
                            className="w-12 h-12 object-contain shrink-0 mt-0.5" 
                          />
                          <div className="flex flex-col">
                            {formData.showHigherOrg && formData.higherOrgName && (
                              <div className="text-[10px] text-gray-700 font-battambang leading-tight mb-0.5">
                                {formData.higherOrgName}
                              </div>
                            )}
                            <div className="font-moul text-[13px] text-gray-900 tracking-wide leading-tight">
                              {formData.templeName}
                            </div>
                            {formData.showTempleAddressInHeader && formData.templeAddress && (
                              <div className="text-[10px] text-gray-600 font-battambang mt-0.5 leading-tight">
                                {formData.templeAddress}
                              </div>
                            )}
                            <div className="text-[10.5px] text-gray-800 font-battambang mt-1">
                              លេខ ៖ {formData.letterNumber}
                            </div>
                          </div>
                        </div>

                        <div className="text-center">
                          <div className="font-moul text-[12.5px] text-gray-900 leading-tight">
                            {formData.countryName}
                          </div>
                          <div className="font-moul text-[11.5px] text-gray-800 mt-1">
                            {formData.nationalMotto}
                          </div>
                          <div 
                            className={`font-tacteing text-gray-950 select-none tracking-normal leading-none mt-1 ${
                              formData.symbolSize === 'xs' ? 'text-[11px]' :
                              formData.symbolSize === 'md' ? 'text-[16px]' :
                              formData.symbolSize === 'lg' ? 'text-[20px]' :
                              'text-[13px]'
                            }`}
                          >
                            rr2ss
                          </div>
                        </div>
                      </div>

                      <div className="text-center my-3.5">
                        <h2 className="font-moul text-[19px] text-gray-950 tracking-wider inline-block border-b-2 border-gray-900 pb-0.5 px-3">
                          {formData.letterTitle}
                        </h2>
                      </div>

                      <div className="mb-2.5 text-[12px] leading-relaxed">
                        <span className="font-battambang font-bold text-gray-950 mr-2 inline-block">
                          {formData.salutationPrefix} ៖
                        </span>
                        <span className="font-moul text-[13.5px] text-gray-950 tracking-wide inline-block">
                          {formData.recipientName}
                        </span>
                      </div>

                      <div className="table w-full border-spacing-y-1 mb-2.5 text-[12px]">
                        <div className="table-row">
                          <div className="table-cell font-bold text-gray-950 w-20 align-top whitespace-nowrap pr-2">
                            កម្មវត្ថុ ៖
                          </div>
                          <div className="table-cell text-gray-900 align-top font-medium leading-relaxed">
                            {formData.subject}
                          </div>
                        </div>
                        {formData.showReference && formData.referenceText && (
                          <div className="table-row">
                            <div className="table-cell font-bold text-gray-950 w-20 align-top whitespace-nowrap pr-2 pt-1">
                              យោង ៖
                            </div>
                            <div className="table-cell text-gray-900 align-top leading-relaxed pt-1">
                              {formData.referenceText}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 text-justify leading-[1.7]">
                        <p className="leading-relaxed indent-7">
                          {formData.bodyIntro}
                        </p>

                        <div className="my-2 pl-6 sm:pl-8 text-[11.5px] leading-relaxed table w-full border-spacing-y-1">
                          <div className="table-row">
                            <div className="table-cell font-bold text-gray-950 w-28 align-top whitespace-nowrap pr-2">
                              - កាលបរិច្ឆេទ ៖
                            </div>
                            <div className="table-cell text-gray-900 align-top">
                              <span>{formData.lunarDate}</span>
                              <span className="text-[11px] text-gray-700 ml-1">({formData.solarDate})</span>
                            </div>
                          </div>

                          <div className="table-row">
                            <div className="table-cell font-bold text-gray-950 w-28 align-top whitespace-nowrap pr-2 pt-1">
                              - ពេលវេលា ៖
                            </div>
                            <div className="table-cell text-gray-900 font-semibold align-top pt-1">
                              {formData.meetingTime}
                            </div>
                          </div>

                          <div className="table-row">
                            <div className="table-cell font-bold text-gray-950 w-28 align-top whitespace-nowrap pr-2 pt-1">
                              - ទីកន្លែង ៖
                            </div>
                            <div className="table-cell text-gray-900 align-top pt-1">
                              {formData.location}
                            </div>
                          </div>

                          {formData.agenda && (
                            <div className="table-row">
                              <div className="table-cell font-bold text-gray-950 w-28 align-top whitespace-nowrap pr-2 pt-1">
                                - របៀបវារៈ ៖
                              </div>
                              <div className="table-cell text-gray-900 align-top pt-1 whitespace-pre-line leading-relaxed">
                                {formData.agenda}
                              </div>
                            </div>
                          )}
                        </div>

                        <p className="leading-relaxed indent-7">
                          {formData.therefore}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 pt-2 table w-full">
                      <div className="table-row">
                        <div className="table-cell w-1/2 align-bottom text-left pr-2">
                          {formData.showDistribution && (
                            <div className="text-[10px] text-gray-700 leading-snug">
                              <div className="font-moul text-[10.5px] text-gray-950 mb-1">កន្លែងទទួល ៖</div>
                              <div className="whitespace-pre-line pl-1 font-battambang">
                                {formData.distributionText}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="table-cell w-1/2 align-bottom text-center">
                          <div className="flex flex-col items-center">
                            <p className="text-[11px] text-gray-700 font-battambang">
                              ធ្វើនៅ {formData.issuingPlace}
                            </p>
                            <p className="text-[11px] text-gray-700 font-battambang mt-0.5">
                              {formData.signingDateLunar}
                            </p>
                            <p className="text-[11px] text-gray-700 font-battambang">
                              {formData.signingDateSolar}
                            </p>

                            <p className="font-moul text-[12px] text-gray-950 mt-1.5">
                              {formData.signerRole}
                            </p>

                            <div className="w-44 h-24 my-1 flex items-center justify-center pointer-events-none">
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {formData.showNote && (
                      <div className="mt-2 pt-1 border-t border-gray-200 text-[9.5px] text-gray-500 font-battambang text-center leading-relaxed">
                        {formData.noteText}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {activeView === 'preview' && (
              <div className="lg:hidden mt-3 sm:mt-4 pb-8 flex justify-center w-full">
                <button
                  type="button"
                  onClick={() => setActiveView('edit')}
                  className="flex items-center gap-2 py-2 px-4 border border-[var(--wsd-border)] bg-transparent text-[var(--wsd-ink)] rounded-xl font-battambang text-xs font-medium hover:border-[var(--wsd-accent)] transition-colors cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5 text-[var(--wsd-ink)]" />
                  <span>ត្រឡប់ទៅកែសម្រួលព័ត៌មាន</span>
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {viewingLetter && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-[var(--wsd-canvas)] border border-[var(--wsd-border)] rounded-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3 border-b border-[var(--wsd-border)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="font-title text-sm sm:text-base text-[var(--wsd-ink)] truncate">
                  {viewingLetter.title}
                </h3>
                <p className="font-battambang text-xs text-[var(--wsd-ink-muted)] truncate">
                  {viewingLetter.recipientName}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => handleDownloadSavedLetterDirectly(viewingLetter)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold font-battambang bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)] rounded-xl transition-opacity cursor-pointer"
                  title="ទាញយក PDF"
                >
                  <Download className="w-4 h-4" />
                  <span>ទាញយក PDF</span>
                </button>
                <button
                  onClick={() => setViewingLetter(null)}
                  className="p-1.5 text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] rounded-lg transition-colors cursor-pointer"
                  title="បិទ"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-black/[0.03] dark:bg-black/30 flex justify-center">
              {viewingLetter.previewImage ? (
                <img
                  src={viewingLetter.previewImage}
                  alt={viewingLetter.title}
                  className="w-full max-w-[500px] h-auto object-contain bg-white border border-gray-300"
                />
              ) : (
                <div className="text-center py-12 font-battambang text-xs text-[var(--wsd-ink-muted)]">
                  មិនមានរូបភាពគំរូឡើយ
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[var(--wsd-border)] flex items-center justify-between text-xs font-battambang text-[var(--wsd-ink-muted)] shrink-0">
              <span className="font-rajdhani text-[11px]">
                កាលបរិច្ឆេទរក្សាទុក ៖ {cambodiaTimestamp(new Date(viewingLetter.date)).split(',')[0]}
              </span>
              <div className="flex items-center gap-3">
                {viewingLetter.formData && (
                  <button
                    onClick={() => {
                      handleLoadSavedLetterToForm(viewingLetter);
                      setViewingLetter(null);
                    }}
                    className="text-[var(--wsd-ink)] hover:underline cursor-pointer font-medium"
                  >
                    យកមកកែសម្រួល
                  </button>
                )}
                <button
                  onClick={() => setViewingLetter(null)}
                  className="text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] hover:underline cursor-pointer"
                >
                  បិទ
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmAction && (
        <div
          className="fixed inset-0 z-60 bg-black/55 backdrop-blur-md flex items-center justify-center p-4 font-battambang"
          onClick={() => setConfirmAction(null)}
        >
          <div
            className="bg-[var(--wsd-canvas)] border border-[var(--wsd-border)] rounded-2xl w-full max-w-sm p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-title text-[var(--wsd-ink)] mb-1.5">
              {confirmAction.title}
            </h3>
            <p className="text-sm text-[var(--wsd-ink-muted)] mb-5 leading-relaxed">
              {confirmAction.message}
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 text-xs sm:text-sm font-medium text-[var(--wsd-ink-muted)] hover:text-[var(--wsd-ink)] cursor-pointer"
              >
                បោះបង់
              </button>
              <button
                type="button"
                onClick={async () => {
                  const action = confirmAction.onConfirm;
                  setConfirmAction(null);
                  await action();
                }}
                className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-opacity cursor-pointer ${
                  confirmAction.danger
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-[var(--wsd-accent)] hover:opacity-90 text-[var(--wsd-accent-fg)]'
                }`}
              >
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {saveToastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] text-xs font-battambang px-4 py-3 rounded-xl flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{saveToastMessage}</span>
        </div>
      )}
    </div>
  );
}
