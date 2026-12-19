import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { toPng } from 'html-to-image';
import {
  Zap,
  Utensils,
  Landmark,
  Package,
  ChevronLeft,
  ChevronRight,
  Download,
  Copy,
  Check,
  CheckCircle2,
  Clock,
  XCircle,
  Upload,
  Trash2,
  Settings2,
  Receipt,
  ShieldCheck,
  Loader2,
  X,
  Eye,
  FileImage,
} from 'lucide-react';
import { BiDonateHeart } from 'react-icons/bi';
import { useLanguage } from '../contexts/LanguageContext';
import { api } from '../lib/apiClient';
import { FRONTEND_PAYMENT_SAFETY } from '../lib/envIsolation';
import { purgeStalePaymentCaches } from '../lib/offlineStore';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  DEV_PAYMENTS_DISABLED_MESSAGE_KM,
  PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
} from '../../shared/paymentSafety';
import { FONT_EMBED_CSS } from '../lib/fontEmbed';
import {
  buildDynamicKhqrPayload,
  decodeKhqrFromImageFile,
  EMPTY_KHQR_CONFIG,
  getActiveRawStaticKhqr,
  isValidKhqrString,
  type DonationCurrency,
  type MonasteryKhqrConfig,
} from '../lib/khqr';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';

type FundKey = 'electricity' | 'food' | 'construction' | 'supplies';
type DonationStatus = 'pending' | 'approved' | 'rejected';

interface MeritFund {
  key: FundKey;
  titleKm: string;
  titleEn: string;
  asciiLabel: string;
  Icon: typeof Zap;
}

interface DonationRecord {
  id: string;
  receipt_no: string;
  user_id: string;
  user_email?: string;
  donor_name: string;
  fund_key: FundKey;
  fund_label: string;
  amount: number;
  currency: DonationCurrency;
  bank_app: string;
  note?: string;
  slip_image?: string | null;
  status: DonationStatus;
  admin_note?: string;
  verified_at?: string;
  verified_by?: string;
  created_at: string;
}

const MERIT_FUNDS: MeritFund[] = [
  {
    key: 'electricity',
    titleKm: 'បច្ច័យភ្លើង',
    titleEn: 'Electricity',
    asciiLabel: 'Electricity',
    Icon: Zap,
  },
  {
    key: 'food',
    titleKm: 'បច្ច័យចង្ហាន់',
    titleEn: "Monks' Meals",
    asciiLabel: 'Monks Meal',
    Icon: Utensils,
  },
  {
    key: 'construction',
    titleKm: 'បច្ច័យកសាង',
    titleEn: 'Construction',
    asciiLabel: 'Construction',
    Icon: Landmark,
  },
  {
    key: 'supplies',
    titleKm: 'បច្ច័យទិញសម្ភារៈប្រើប្រាស់',
    titleEn: 'Supplies',
    asciiLabel: 'Supplies',
    Icon: Package,
  },
];

const PRESET_AMOUNTS: Record<DonationCurrency, number[]> = {
  KHR: [10000, 20000, 50000, 100000, 200000, 500000],
  USD: [5, 10, 20, 50, 100],
};

const formatMoney = (amount: number, currency: DonationCurrency) => {
  if (!Number.isFinite(amount) || amount <= 0) {
    return currency === 'USD' ? '$0.00' : '0 ៛';
  }
  if (currency === 'USD') {
    return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${Math.round(amount).toLocaleString('en-US')} ៛`;
};

const formatDateTime = (iso: string, isKm: boolean) => {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(isKm ? 'km-KH' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

const generateRefCode = () => {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `WSD${y}${m}${d}-${rand}`;
};

const compressSlipImage = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Cannot read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxDim = 960;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });

const mapServerConfig = (raw: any): MonasteryKhqrConfig => {
  if (!FRONTEND_PAYMENT_SAFETY.paymentsEnabled || !raw || raw.payments_enabled !== true || raw.is_active !== true) {
    return EMPTY_KHQR_CONFIG;
  }
  return {
    isActive: true,
    paymentsEnabled: true,
    bakongAccountId: typeof raw.bakong_account_id === 'string' ? raw.bakong_account_id.trim() : '',
    merchantName: typeof raw.merchant_name === 'string' ? raw.merchant_name.trim() : '',
    merchantCity: typeof raw.merchant_city === 'string' ? raw.merchant_city.trim() : '',
    phoneNumber: typeof raw.phone_number === 'string' ? raw.phone_number.trim() : '',
    acledaAccount: typeof raw.acleda_account === 'string' ? raw.acleda_account.trim() : '',
    rawStaticKhqr: typeof raw.raw_static_khqr === 'string' ? raw.raw_static_khqr.trim() : '',
    rawStaticKhqrKhr: typeof raw.raw_static_khqr_khr === 'string' ? raw.raw_static_khqr_khr.trim() : '',
    rawStaticKhqrUsd: typeof raw.raw_static_khqr_usd === 'string' ? raw.raw_static_khqr_usd.trim() : '',
  };
};

export default function DonationsPage({
  userRole,
  currentUser,
  isActive = true,
  onNavigateTab: _onNavigateTab,
}: {
  userRole?: 'admin' | 'user' | null;
  currentUser?: {
    id?: string;
    email?: string;
    full_name?: string;
    latin_name?: string;
  } | null;
  isActive?: boolean;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
}) {
  const { language } = useLanguage();
  const isKm = language === 'km';
  const isAdmin = userRole === 'admin';
  const envPaymentsEnabled = FRONTEND_PAYMENT_SAFETY.paymentsEnabled;

  const [viewTab, setViewTab] = useState<'donate' | 'history' | 'verify'>('donate');

  const [serverPaymentsEnabled, setServerPaymentsEnabled] = useState<boolean>(false);
  const [configDisabledCode, setConfigDisabledCode] = useState<string | null>(
    envPaymentsEnabled ? null : DEV_PAYMENTS_DISABLED_CODE
  );
  const [khqrConfig, setKhqrConfig] = useState<MonasteryKhqrConfig>(EMPTY_KHQR_CONFIG);
  const [configDraft, setConfigDraft] = useState<MonasteryKhqrConfig>(EMPTY_KHQR_CONFIG);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [decodingQrSlot, setDecodingQrSlot] = useState<'KHR' | 'USD' | null>(null);

  const isEnvPaymentBlocked = !envPaymentsEnabled || configDisabledCode === DEV_PAYMENTS_DISABLED_CODE;
  const paymentsDisabled = isEnvPaymentBlocked || !serverPaymentsEnabled;
  const canAdminConfigureKhqr = isAdmin && !isEnvPaymentBlocked;

  const [selectedFund, setSelectedFund] = useState<MeritFund | null>(null);
  const [currency, setCurrency] = useState<DonationCurrency>('KHR');
  const [amountInput, setAmountInput] = useState<string>('20000');
  const [donorName, setDonorName] = useState<string>(
    currentUser?.full_name || currentUser?.latin_name || ''
  );
  const [note, setNote] = useState<string>('');
  const [slipImage, setSlipImage] = useState<string | null>(null);
  const [referenceNo, setReferenceNo] = useState<string>(() => generateRefCode());
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const [myDonations, setMyDonations] = useState<DonationRecord[]>([]);
  const [allDonations, setAllDonations] = useState<DonationRecord[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [verifyFilter, setVerifyFilter] = useState<'all' | DonationStatus>('pending');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const [activeReceipt, setActiveReceipt] = useState<DonationRecord | null>(null);
  const [zoomSlipUrl, setZoomSlipUrl] = useState<string | null>(null);

  const [savingQrPng, setSavingQrPng] = useState(false);
  const [savingReceiptPng, setSavingReceiptPng] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const khqrCardRef = useRef<HTMLDivElement>(null);
  const receiptCardRef = useRef<HTMLDivElement>(null);
  const slipInputRef = useRef<HTMLInputElement>(null);
  const khrQrInputRef = useRef<HTMLInputElement>(null);
  const usdQrInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => {
    if (!donorName && (currentUser?.full_name || currentUser?.latin_name)) {
      setDonorName(currentUser.full_name || currentUser.latin_name || '');
    }
  }, [currentUser, donorName]);

  useEffect(() => {
    if (!isActive) {
      setActiveReceipt(null);
      setZoomSlipUrl(null);
      setShowConfigModal(false);
    }
  }, [isActive]);

  useEffect(() => {
    if (!activeReceipt && !zoomSlipUrl && !showConfigModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveReceipt(null);
        setZoomSlipUrl(null);
        setShowConfigModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeReceipt, zoomSlipUrl, showConfigModal]);

  const fetchConfigAndDonations = async () => {
    setLoadingList(true);
    try {
      if (!envPaymentsEnabled) {
        await purgeStalePaymentCaches().catch(() => {});
        setServerPaymentsEnabled(false);
        setConfigDisabledCode(DEV_PAYMENTS_DISABLED_CODE);
        setKhqrConfig(EMPTY_KHQR_CONFIG);
        setConfigDraft(EMPTY_KHQR_CONFIG);
        setSelectedFund(null);
        setShowConfigModal(false);
        setQrDataUrl('');
        return;
      }

      const cfg = await api.getDonationConfig().catch(() => null);
      if (cfg && cfg.payments_enabled === true && cfg.is_active === true) {
        const mapped = mapServerConfig(cfg);
        setServerPaymentsEnabled(Boolean(mapped.paymentsEnabled));
        setConfigDisabledCode(null);
        setKhqrConfig(mapped);
        setConfigDraft(mapped);
      } else {
        const disabledCode =
          typeof cfg?.disabled_code === 'string' && cfg.disabled_code.trim()
            ? cfg.disabled_code.trim()
            : 'PAYMENT_CONFIG_UNAVAILABLE';
        setServerPaymentsEnabled(false);
        setConfigDisabledCode(disabledCode);
        setKhqrConfig(EMPTY_KHQR_CONFIG);
        setConfigDraft(EMPTY_KHQR_CONFIG);
        setSelectedFund(null);
        if (disabledCode === DEV_PAYMENTS_DISABLED_CODE) {
          setShowConfigModal(false);
        }
        setQrDataUrl('');
        if (disabledCode === DEV_PAYMENTS_DISABLED_CODE) {
          return;
        }
      }

      if (localStorage.getItem('access_token')) {
        const mine = await api.getDonations('mine').catch(() => []);
        if (Array.isArray(mine)) setMyDonations(mine);

        if (isAdmin) {
          const all = await api.getDonations('all').catch(() => []);
          if (Array.isArray(all)) setAllDonations(all);
        }
      }
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (isActive) {
      fetchConfigAndDonations();
    }
  }, [isActive, isAdmin]);

  const numericAmount = useMemo(() => {
    const cleaned = amountInput.replace(/,/g, '').trim();
    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [amountInput]);

  const dynamicKhqrString = useMemo(() => {
    if (paymentsDisabled || !selectedFund) return '';
    return buildDynamicKhqrPayload({
      config: khqrConfig,
      amount: numericAmount,
      currency,
      billNumber: referenceNo,
      purposeLabel: selectedFund.asciiLabel,
    });
  }, [paymentsDisabled, khqrConfig, numericAmount, currency, referenceNo, selectedFund]);

  const hasAuthenticKhqr = useMemo(
    () => !paymentsDisabled && Boolean(getActiveRawStaticKhqr(khqrConfig, currency)),
    [paymentsDisabled, khqrConfig, currency]
  );

  useEffect(() => {
    if (paymentsDisabled || !dynamicKhqrString) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(dynamicKhqrString, {
      errorCorrectionLevel: 'H',
      margin: 4,
      width: 520,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [paymentsDisabled, dynamicKhqrString]);

  const handleSelectFund = (fund: MeritFund) => {
    if (paymentsDisabled) {
      showToast(DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      return;
    }
    setSelectedFund(fund);
    setReferenceNo(generateRefCode());
    setSlipImage(null);
    setNote('');
    if (!amountInput || numericAmount <= 0) {
      setAmountInput(currency === 'KHR' ? '20000' : '10');
    }
  };

  const handleCurrencyChange = (nextCurrency: DonationCurrency) => {
    if (paymentsDisabled || nextCurrency === currency) return;
    setCurrency(nextCurrency);
    setAmountInput(nextCurrency === 'KHR' ? '20000' : '10');
  };

  const handleCopyText = async (text: string, key: string, successMsg: string) => {
    if (paymentsDisabled || !text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(successMsg);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      showToast(isKm ? 'មិនអាចចម្លងបានទេ' : 'Copy failed');
    }
  };

  const handleDownloadKhqrCard = async () => {
    if (paymentsDisabled || !qrDataUrl || !khqrCardRef.current) {
      showToast(DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      return;
    }
    try {
      setSavingQrPng(true);
      await document.fonts?.ready;
      const dataUrl = await toPng(khqrCardRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        backgroundColor: '#FFFFFF',
        fontEmbedCSS: FONT_EMBED_CSS,
      });
      const link = document.createElement('a');
      link.download = `KHQR-${referenceNo}.png`;
      link.href = dataUrl;
      link.click();
      showToast(isKm ? 'បានរក្សាទុក KHQR រួចរាល់' : 'KHQR saved');
    } catch {
      showToast(isKm ? 'មិនអាចរក្សាទុកបានទេ' : 'Save failed');
    } finally {
      setSavingQrPng(false);
    }
  };

  const handleDownloadReceiptPng = async () => {
    if (!receiptCardRef.current || !activeReceipt) return;
    try {
      setSavingReceiptPng(true);
      await document.fonts?.ready;
      const dataUrl = await toPng(receiptCardRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        backgroundColor: '#FFFFFF',
        fontEmbedCSS: FONT_EMBED_CSS,
      });
      const link = document.createElement('a');
      link.download = `វិក្កយបត្រ-${activeReceipt.receipt_no}.png`;
      link.href = dataUrl;
      link.click();
      showToast(isKm ? 'បានទាញយកវិក្កយបត្ររួចរាល់' : 'Receipt saved');
    } catch {
      showToast(isKm ? 'មិនអាចទាញយកបានទេ' : 'Download failed');
    } finally {
      setSavingReceiptPng(false);
    }
  };

  const handleSlipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressSlipImage(file);
      setSlipImage(compressed);
      showToast(isKm ? 'បានភ្ជាប់រូប Slip' : 'Slip attached');
    } catch {
      showToast(isKm ? 'មិនអាចអានរូបភាពបានទេ' : 'Invalid image');
    }
  };

  const handleSubmitDonation = async () => {
    if (paymentsDisabled) {
      showToast(DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      return;
    }
    if (!selectedFund) return;
    if (numericAmount <= 0) {
      showToast(isKm ? 'សូមបញ្ចូលទឹកប្រាក់' : 'Enter amount');
      return;
    }
    const cleanDonor = donorName.trim();
    if (!cleanDonor) {
      showToast(isKm ? 'សូមបញ្ចូលឈ្មោះ' : 'Enter name');
      return;
    }

    try {
      setSubmitting(true);
      const created: DonationRecord = await api.createDonation({
        fund_key: selectedFund.key,
        fund_label: selectedFund.titleKm,
        amount: numericAmount,
        currency,
        bank_app: 'acleda',
        donor_name: cleanDonor,
        note: note.trim(),
        reference_no: referenceNo,
        slip_image: slipImage,
      });

      setMyDonations((prev) => [created, ...prev]);
      if (isAdmin) {
        setAllDonations((prev) => [created, ...prev]);
      }

      setActiveReceipt(created);
      setSelectedFund(null);
      setSlipImage(null);
      setNote('');
      setReferenceNo(generateRefCode());
      showToast(isKm ? 'បានចេញវិក្កយបត្ររួចរាល់' : 'Receipt issued');
    } catch (err: any) {
      showToast(err?.message || (isKm ? 'បរាជ័យក្នុងការរក្សាទុក' : 'Submit failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyDonation = async (record: DonationRecord, status: 'approved' | 'rejected') => {
    if (paymentsDisabled) {
      showToast(DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      return;
    }
    try {
      setUpdatingId(record.id);
      const updated: DonationRecord = await api.updateDonationStatus(record.id, { status });
      setAllDonations((prev) => prev.map((r) => (r.id === record.id ? updated : r)));
      setMyDonations((prev) => prev.map((r) => (r.id === record.id ? updated : r)));
      if (activeReceipt?.id === record.id) {
        setActiveReceipt(updated);
      }
      showToast(
        status === 'approved'
          ? isKm
            ? 'បានអនុម័ត'
            : 'Approved'
          : isKm
            ? 'បានបដិសេធ'
            : 'Rejected'
      );
    } catch (err: any) {
      showToast(err?.message || (isKm ? 'បរាជ័យ' : 'Failed'));
    } finally {
      setUpdatingId(null);
    }
  };

  const handleUploadAcledaQrPhoto = async (
    e: React.ChangeEvent<HTMLInputElement>,
    slot: 'KHR' | 'USD'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (paymentsDisabled || !file) return;

    try {
      setDecodingQrSlot(slot);
      const decoded = await decodeKhqrFromImageFile(file);
      if (!decoded) {
        showToast(
          isKm
            ? 'មិនអាចអានកូដ KHQR ពីរូបនេះបានទេ សូមជ្រើសរូប QR ច្បាស់'
            : 'Could not read KHQR from image'
        );
        return;
      }

      setConfigDraft((prev) => ({
        ...prev,
        ...(slot === 'KHR' ? { rawStaticKhqrKhr: decoded.raw } : { rawStaticKhqrUsd: decoded.raw }),
        merchantName: decoded.merchantName || prev.merchantName,
        merchantCity: decoded.merchantCity || prev.merchantCity,
        bakongAccountId: decoded.bakongAccountId || prev.bakongAccountId,
      }));
      showToast(
        isKm
          ? `បានអាន ACLEDA KHQR (${slot === 'KHR' ? 'រៀល' : 'ដុល្លារ'}) រួចរាល់`
          : `Imported ACLEDA ${slot} KHQR`
      );
    } finally {
      setDecodingQrSlot(null);
    }
  };

  const handleSaveKhqrConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdminConfigureKhqr) {
      setShowConfigModal(false);
      showToast(DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      return;
    }
    if (configDraft.rawStaticKhqr && !isValidKhqrString(configDraft.rawStaticKhqr)) {
      showToast(isKm ? 'កូដ KHQR មិនត្រឹមត្រូវ' : 'Invalid KHQR');
      return;
    }
    if (configDraft.rawStaticKhqrKhr && !isValidKhqrString(configDraft.rawStaticKhqrKhr)) {
      showToast(isKm ? 'កូដ KHQR រៀល មិនត្រឹមត្រូវ' : 'Invalid KHR KHQR');
      return;
    }
    if (configDraft.rawStaticKhqrUsd && !isValidKhqrString(configDraft.rawStaticKhqrUsd)) {
      showToast(isKm ? 'កូដ KHQR ដុល្លារ មិនត្រឹមត្រូវ' : 'Invalid USD KHQR');
      return;
    }
    try {
      setSavingConfig(true);
      const saved = await api.updateDonationConfig({
        bakong_account_id: configDraft.bakongAccountId,
        merchant_name: configDraft.merchantName,
        merchant_city: configDraft.merchantCity,
        phone_number: configDraft.acledaAccount || configDraft.phoneNumber,
        acleda_account: configDraft.acledaAccount,
        raw_static_khqr: configDraft.rawStaticKhqr || '',
        raw_static_khqr_khr: configDraft.rawStaticKhqrKhr || '',
        raw_static_khqr_usd: configDraft.rawStaticKhqrUsd || '',
      });
      const mapped = mapServerConfig(saved);
      setServerPaymentsEnabled(Boolean(mapped.paymentsEnabled));
      setConfigDisabledCode(mapped.paymentsEnabled ? null : 'PAYMENT_CONFIG_UNAVAILABLE');
      setKhqrConfig(mapped);
      setConfigDraft(mapped);
      setShowConfigModal(false);
      showToast(isKm ? 'បានរក្សាទុក KHQR' : 'KHQR saved');
    } catch (err: any) {
      showToast(err?.message || (isKm ? 'មិនអាចរក្សាទុកបានទេ' : 'Save failed'));
    } finally {
      setSavingConfig(false);
    }
  };

  const pendingCount = useMemo(
    () => allDonations.filter((d) => d.status === 'pending').length,
    [allDonations]
  );

  const filteredAdminDonations = useMemo(() => {
    if (verifyFilter === 'all') return allDonations;
    return allDonations.filter((d) => d.status === verifyFilter);
  }, [allDonations, verifyFilter]);

  const renderStatusInline = (status: DonationStatus) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{isKm ? 'បានអនុម័ត' : 'Verified'}</span>
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{isKm ? 'បដិសេធ' : 'Rejected'}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>{isKm ? 'រង់ចាំ' : 'Pending'}</span>
      </span>
    );
  };

  const getBankLabel = () => 'ACLEDA';

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col pb-12 md:pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-4">
        {/* Compact Underline Tab Bar (Direct on Canvas — Matches Reports & Gallery) */}
        <div className="border-b border-[var(--wsd-hairline)] overflow-x-auto no-scrollbar">
          <div className="flex flex-nowrap items-center justify-between gap-3 min-w-max sm:min-w-0 pb-1.5">
            <div className="flex flex-nowrap items-center gap-4 sm:gap-6">
              <button
                type="button"
                onClick={() => setViewTab('donate')}
                className={`pb-1.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-title border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewTab === 'donate'
                    ? 'border-[var(--wsd-accent)] text-[var(--wsd-heading)] font-semibold'
                    : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)]'
                }`}
              >
                <BiDonateHeart className="w-4 h-4 stroke-none stroke-0 shrink-0" />
                <span>{isKm ? 'បរិច្ចាគ' : 'Donate'}</span>
              </button>

              <button
                type="button"
                onClick={() => setViewTab('history')}
                className={`pb-1.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-title border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewTab === 'history'
                    ? 'border-[var(--wsd-accent)] text-[var(--wsd-heading)] font-semibold'
                    : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)]'
                }`}
              >
                <Receipt className="w-4 h-4 shrink-0" />
                <span>
                  {isKm ? 'ប្រវត្តិ' : 'History'}
                  {myDonations.length > 0 && (
                    <span className="font-rajdhani font-bold ml-1 opacity-75">
                      ({myDonations.length})
                    </span>
                  )}
                </span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setViewTab('verify')}
                  className={`pb-1.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-title border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    viewTab === 'verify'
                      ? 'border-[var(--wsd-accent)] text-[var(--wsd-heading)] font-semibold'
                      : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)]'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {isKm ? 'ផ្ទៀងផ្ទាត់' : 'Verify'}
                    {pendingCount > 0 && (
                      <span className="font-rajdhani font-bold ml-1 text-[var(--wsd-warning)]">
                        ({pendingCount})
                      </span>
                    )}
                  </span>
                </button>
              )}
            </div>

            {isAdmin && (
              <button
                type="button"
                disabled={!canAdminConfigureKhqr}
                onClick={() => {
                  if (!canAdminConfigureKhqr) return;
                  setConfigDraft(khqrConfig);
                  setShowConfigModal(true);
                }}
                className="pb-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-accent)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ml-auto"
              >
                <Settings2 className="w-4 h-4 shrink-0" />
                <span className="font-rajdhani">KHQR</span>
              </button>
            )}
          </div>
        </div>

        {/* =====================================================================
            TAB 1: STEP 1 — CLEAN 2x2 MERIT FUND SELECTION
            ===================================================================== */}
        {viewTab === 'donate' && (!selectedFund || paymentsDisabled) && (
          <div className="space-y-3.5 animate-view-enter">
            {paymentsDisabled && (
              <div
                role="status"
                className="wsd-matte-card rounded-[14px] px-4 py-3 text-center text-xs sm:text-sm font-medium text-[var(--wsd-text-secondary)]"
              >
                {isEnvPaymentBlocked
                  ? DEV_PAYMENTS_DISABLED_MESSAGE_KM
                  : isKm
                    ? PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM
                    : 'KHQR donation configuration is not set up or temporarily unavailable.'}
              </div>
            )}

            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
              {MERIT_FUNDS.map((fund) => {
                const Icon = fund.Icon;
                return (
                  <button
                    key={fund.key}
                    type="button"
                    disabled={paymentsDisabled}
                    onClick={() => handleSelectFund(fund)}
                    className="group wsd-matte-card rounded-[16px] px-4 py-6 sm:px-5 sm:py-7 hover:border-[var(--wsd-accent)]/55 flex flex-col items-center justify-center text-center gap-3 min-h-[124px] sm:min-h-[144px] transition-all active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100"
                  >
                    <Icon className="w-7 h-7 sm:w-8 sm:h-8 text-[var(--wsd-accent)] stroke-[1.7] transition-transform group-hover:scale-105" />
                    <span className="font-title text-[14.5px] sm:text-[15.5px] text-[var(--wsd-heading)] leading-snug">
                      {isKm ? fund.titleKm : fund.titleEn}
                    </span>
                  </button>
                );
              })}
            </section>

            {myDonations.length > 0 && (
              <button
                type="button"
                onClick={() => setViewTab('history')}
                className="w-full wsd-matte-card rounded-[14px] px-4 py-3.5 text-left flex items-center justify-between gap-3 hover:border-[var(--wsd-accent)]/50 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex items-center gap-2 text-xs sm:text-sm truncate">
                  <span className="font-semibold text-[var(--wsd-text)] truncate">
                    {myDonations[0].fund_label}
                  </span>
                  <span className="text-[var(--wsd-text-muted)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-rajdhani font-bold text-[var(--wsd-accent)] tabular-nums shrink-0">
                    {formatMoney(myDonations[0].amount, myDonations[0].currency)}
                  </span>
                  <span className="text-[var(--wsd-text-muted)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs shrink-0">{renderStatusInline(myDonations[0].status)}</span>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 1: STEP 2 — ORDERLY DYNAMIC KHQR PAYMENT (PRODUCTION ACTIVE ONLY)
            ===================================================================== */}
        {viewTab === 'donate' && selectedFund && !paymentsDisabled && (
          <div className="space-y-4 animate-view-enter">
            {/* Compact Selected Fund Header */}
            <div className="wsd-matte-card rounded-[18px] px-4 py-3 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedFund(null)}
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[var(--wsd-accent)] hover:opacity-80 cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>{isKm ? 'ត្រឡប់' : 'Back'}</span>
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <selectedFund.Icon className="w-4 h-4 text-[var(--wsd-accent)] shrink-0" />
                <span className="font-title text-sm sm:text-base text-[#0F1F1B] dark:text-white truncate">
                  {isKm ? selectedFund.titleKm : selectedFund.titleEn}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left: Clean Ordered Input Panel */}
              <div className="lg:col-span-7 wsd-matte-card rounded-[20px] p-4 sm:p-5 space-y-4">
                {/* Amount + Currency */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs sm:text-sm font-semibold text-[#0F1F1B] dark:text-white">
                      {isKm ? 'ទឹកប្រាក់' : 'Amount'}
                    </label>
                    <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => handleCurrencyChange('KHR')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          currency === 'KHR'
                            ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        រៀល (៛)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCurrencyChange('USD')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          currency === 'USD'
                            ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        ដុល្លារ ($)
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <input
                      type="number"
                      inputMode="decimal"
                      min="1"
                      step={currency === 'USD' ? '0.5' : '1000'}
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder={currency === 'KHR' ? '20000' : '10'}
                      className="w-full h-12 px-4 pr-16 rounded-xl border bg-transparent border-[var(--wsd-border)] font-rajdhani text-2xl font-bold tabular-nums text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466] dark:focus:border-[#2DD4BF]"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-rajdhani font-bold text-xs text-[var(--wsd-accent)]">
                      {currency === 'KHR' ? 'KHR ៛' : 'USD $'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {PRESET_AMOUNTS[currency].map((preset) => {
                      const active = numericAmount === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAmountInput(String(preset))}
                          className={`h-10 px-2 rounded-xl border text-xs sm:text-sm font-rajdhani font-semibold tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'border-[#0E7466] bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                              : 'border-slate-200 dark:border-white/10 text-[#0F1F1B] dark:text-slate-200 hover:border-[#0E7466]/45'
                          }`}
                        >
                          {formatMoney(preset, currency)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Donor Name + Note */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3.5 border-t border-slate-100 dark:border-white/[0.06]">
                  <div>
                    <label className="block text-xs font-semibold text-[#0F1F1B] dark:text-white mb-1.5">
                      {isKm ? 'ឈ្មោះសប្បុរសជន' : 'Donor Name'}
                    </label>
                    <input
                      type="text"
                      value={donorName}
                      onChange={(e) => setDonorName(e.target.value)}
                      placeholder={isKm ? 'បញ្ចូលឈ្មោះ' : 'Full name'}
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#0F1F1B] dark:text-white mb-1.5">
                      {isKm ? 'កំណត់ចំណាំ (ស្រេចចិត្ត)' : 'Note (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={isKm ? 'ឧទ្ទិសកុសល...' : 'Optional'}
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                </div>

                {/* Compact Bank Slip Attachment */}
                <div className="pt-3.5 border-t border-slate-100 dark:border-white/[0.06]">
                  {slipImage ? (
                    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setZoomSlipUrl(slipImage)}
                        className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                      >
                        <img
                          src={slipImage}
                          alt="Slip"
                          className="w-9 h-10 object-cover rounded-lg border border-slate-200 dark:border-white/10 shrink-0"
                        />
                        <span className="text-xs font-semibold text-[#0F1F1B] dark:text-white truncate">
                          {isKm ? 'បានភ្ជាប់រូប Slip' : 'Slip attached'}
                        </span>
                      </button>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => slipInputRef.current?.click()}
                          className="text-xs font-semibold text-[var(--wsd-accent)] cursor-pointer"
                        >
                          {isKm ? 'ប្ដូរ' : 'Change'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSlipImage(null)}
                          aria-label="Remove slip"
                          className="text-rose-500 hover:opacity-80 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => slipInputRef.current?.click()}
                      className="w-full h-10 px-3 rounded-xl border border-dashed border-slate-300 dark:border-white/18 hover:border-[#0E7466] text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[var(--wsd-accent)]" />
                      <span>{isKm ? 'ភ្ជាប់រូប Slip (ស្រេចចិត្ត)' : 'Attach Slip (Optional)'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Right: Live Dynamic KHQR Standee + Primary CTA */}
              <div className="lg:col-span-5 wsd-matte-card rounded-[20px] p-4 sm:p-5 space-y-3.5">
                <div
                  ref={khqrCardRef}
                  className="rounded-[16px] overflow-hidden border border-slate-200 bg-white text-[#0F1F1B]"
                >
                  <div className="bg-[#E1232E] px-4 py-2.5 flex items-center justify-between text-white">
                    <span className="font-rajdhani font-bold tracking-[0.14em] text-base leading-none">
                      KHQR
                    </span>
                    <span className="font-rajdhani text-xs opacity-90">{referenceNo}</span>
                  </div>

                  <div className="px-4 pt-3.5 pb-2.5 border-b border-dashed border-slate-200 flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-rajdhani font-bold text-xs text-slate-600 truncate">
                        {khqrConfig.merchantName}
                      </div>
                      <div className="font-rajdhani font-bold text-2xl text-[#0F1F1B] tabular-nums leading-tight mt-0.5">
                        {formatMoney(numericAmount, currency)}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {selectedFund.titleKm}
                    </span>
                  </div>

                  <div className="p-3 sm:p-4 flex flex-col items-center justify-center bg-white">
                    {qrDataUrl && numericAmount > 0 ? (
                      <div className="relative w-[224px] h-[224px] sm:w-[236px] sm:h-[236px] bg-white">
                        <img
                          src={qrDataUrl}
                          alt={`KHQR ${formatMoney(numericAmount, currency)}`}
                          className="w-full h-full object-contain block"
                        />
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <div className="w-7 h-7 rounded-full bg-black text-white border-2 border-white flex items-center justify-center font-rajdhani font-bold text-xs">
                            {currency === 'USD' ? '$' : '៛'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="w-[224px] h-[224px] flex items-center justify-center text-xs text-slate-400">
                        {isKm ? 'បញ្ចូលទឹកប្រាក់' : 'Enter amount'}
                      </div>
                    )}
                    {khqrConfig.acledaAccount && (
                      <div className="mt-1.5 font-rajdhani text-xs font-semibold text-slate-600 tabular-nums">
                        ACLEDA · {khqrConfig.acledaAccount}
                      </div>
                    )}
                  </div>
                </div>

                {!hasAuthenticKhqr && isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfigDraft(khqrConfig);
                      setShowConfigModal(true);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-amber-300/70 dark:border-amber-400/30 text-[11.5px] font-medium text-amber-800 dark:text-amber-300 text-center hover:border-amber-500 transition-colors cursor-pointer"
                  >
                    {isKm
                      ? 'បញ្ចូលរូប ACLEDA QR ដើម (រៀល/ដុល្លារ) ដើម្បីស្កេនចូលគណនីពិត'
                      : 'Upload authentic ACLEDA QR photo (KHR/USD) to link account'}
                  </button>
                )}

                {/* Two Compact QR Actions */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={savingQrPng || numericAmount <= 0 || !qrDataUrl}
                    onClick={handleDownloadKhqrCard}
                    className="h-10 px-3 rounded-xl border border-slate-200 dark:border-white/12 text-xs font-semibold text-[#0F1F1B] dark:text-white hover:border-[#0E7466] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {savingQrPng ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-[var(--wsd-accent)]" />
                    )}
                    <span>{isKm ? 'រក្សាទុក QR' : 'Save QR'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!khqrConfig.acledaAccount}
                    onClick={() => {
                      const targetVal = khqrConfig.acledaAccount;
                      if (!targetVal) return;
                      handleCopyText(
                        targetVal,
                        'bank-acc',
                        isKm ? `បានចម្លង ACLEDA ${targetVal}` : `Copied ACLEDA ${targetVal}`
                      );
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-200 dark:border-white/12 text-xs font-semibold text-[#0F1F1B] dark:text-white hover:border-[#0E7466] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {copiedKey === 'bank-acc' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[var(--wsd-accent)]" />
                    )}
                    <span className="font-rajdhani tabular-nums">
                      {isKm
                        ? `ចម្លង ${khqrConfig.acledaAccount || ''}`.trim()
                        : `Copy ${khqrConfig.acledaAccount || ''}`.trim()}
                    </span>
                  </button>
                </div>

                {/* Primary Confirm Button */}
                <button
                  type="button"
                  disabled={submitting || numericAmount <= 0 || paymentsDisabled}
                  onClick={handleSubmitDonation}
                  className="w-full h-11 px-4 rounded-xl bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-sm font-semibold active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{isKm ? 'បានបង់ប្រាក់រួចរាល់' : 'Confirm Payment'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =====================================================================
            TAB 2: MY RECEIPTS HISTORY
            ===================================================================== */}
        {viewTab === 'history' && (
          <div className="wsd-matte-card rounded-[20px] overflow-hidden animate-view-enter">
            <div className="px-4 py-3.5 sm:px-5 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
              <h2 className="font-title text-base text-[#0F1F1B] dark:text-white">
                {isKm ? 'ប្រវត្តិបរិច្ចាគ' : 'My Receipts'}
              </h2>
              <button
                type="button"
                onClick={() => setViewTab('donate')}
                className="text-xs font-semibold text-[var(--wsd-accent)] hover:opacity-80 cursor-pointer"
              >
                {isKm ? '+ បរិច្ចាគថ្មី' : '+ New'}
              </button>
            </div>

            {loadingList && myDonations.length === 0 ? (
              <div className="py-12 flex items-center justify-center text-slate-400 gap-2 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isKm ? 'កំពុងផ្ទុក...' : 'Loading...'}</span>
              </div>
            ) : myDonations.length === 0 ? (
              <div className="py-14 px-6 text-center space-y-3">
                <Receipt className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {isKm ? 'មិនទាន់មានប្រវត្តិបរិច្ចាគ' : 'No receipts yet'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {myDonations.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveReceipt(item)}
                    className="w-full px-4 py-3.5 sm:px-5 text-left hover:bg-teal-50/35 dark:hover:bg-teal-950/20 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[#0F1F1B] dark:text-white truncate">
                        <span className="truncate">{item.fund_label}</span>
                        <span className="text-slate-300 dark:text-slate-600 font-normal" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-rajdhani text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          {item.receipt_no}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-rajdhani">{getBankLabel()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateTime(item.created_at, isKm)}</span>
                        <span aria-hidden="true">·</span>
                        {renderStatusInline(item.status)}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      <span className="font-rajdhani font-bold text-base text-[var(--wsd-accent)] tabular-nums">
                        {formatMoney(item.amount, item.currency)}
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 3: ADMIN VERIFICATION
            ===================================================================== */}
        {viewTab === 'verify' && isAdmin && (
          <div className="wsd-matte-card rounded-[20px] overflow-hidden animate-view-enter">
            <div className="px-4 py-3.5 sm:px-5 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="font-title text-base text-[#0F1F1B] dark:text-white">
                {isKm ? 'ផ្ទៀងផ្ទាត់ការបរិច្ចាគ' : 'Verify Donations'}
              </h2>

              <div className="flex items-center gap-1">
                {(
                  [
                    { key: 'pending', labelKm: 'រង់ចាំ', labelEn: 'Pending' },
                    { key: 'approved', labelKm: 'អនុម័ត', labelEn: 'Approved' },
                    { key: 'rejected', labelKm: 'បដិសេធ', labelEn: 'Rejected' },
                    { key: 'all', labelKm: 'ទាំងអស់', labelEn: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setVerifyFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      verifyFilter === tab.key
                        ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white'
                    }`}
                  >
                    {isKm ? tab.labelKm : tab.labelEn}
                  </button>
                ))}
              </div>
            </div>

            {filteredAdminDonations.length === 0 ? (
              <div className="py-12 px-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {isKm ? 'មិនមានទិន្នន័យ' : 'No records'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {filteredAdminDonations.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap text-sm">
                        <span className="font-semibold text-[#0F1F1B] dark:text-white">
                          {item.donor_name}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-medium text-[var(--wsd-accent)]">
                          {item.fund_label}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-rajdhani font-bold text-[#0F1F1B] dark:text-white tabular-nums">
                          {formatMoney(item.amount, item.currency)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-rajdhani">{item.receipt_no}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-rajdhani">{getBankLabel()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateTime(item.created_at, isKm)}</span>
                        <span aria-hidden="true">·</span>
                        {renderStatusInline(item.status)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {item.slip_image && (
                        <button
                          type="button"
                          onClick={() => setZoomSlipUrl(item.slip_image || null)}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileImage className="w-3.5 h-3.5 text-[var(--wsd-accent)]" />
                          <span className="font-rajdhani">Slip</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setActiveReceipt(item)}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{isKm ? 'វិក្កយបត្រ' : 'Receipt'}</span>
                      </button>

                      {item.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={updatingId === item.id}
                            onClick={() => handleVerifyDonation(item, 'approved')}
                            className="h-9 px-3 rounded-lg bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {updatingId === item.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>{isKm ? 'អនុម័ត' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={updatingId === item.id}
                            onClick={() => handleVerifyDonation(item, 'rejected')}
                            className="h-9 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isKm ? 'បដិសេធ' : 'Reject'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Hidden Slip Input */}
      <input
        ref={slipInputRef}
        type="file"
        accept="image/*"
        onChange={handleSlipUpload}
        className="hidden"
      />

      {/* =====================================================================
          PORTALED MODAL 1: DIGITAL RECEIPT
          ===================================================================== */}
      {isActive &&
        activeReceipt &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex flex-col bg-black/75 backdrop-blur-md pt-safe pb-safe font-battambang"
            onClick={() => setActiveReceipt(null)}
          >
            <div
              className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-title text-sm sm:text-base">
                {isKm ? 'វិក្កយបត្របរិច្ចាគ' : 'Receipt'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingReceiptPng}
                  onClick={handleDownloadReceiptPng}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingReceiptPng ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isKm ? 'ទាញយក' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveReceipt(null)}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 sm:p-6 flex items-start justify-center">
              <div className="w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
                <div
                  ref={receiptCardRef}
                  className="rounded-2xl bg-white text-[#0F1F1B] border border-slate-200 shadow-2xl p-6 space-y-4"
                >
                  <div className="text-center space-y-1 pb-3.5 border-b border-dashed border-slate-200">
                    <img
                      src="/logo.png"
                      alt="វត្តស្នាយដួច"
                      className="w-11 h-11 object-contain mx-auto mb-1"
                    />
                    <h3 className="font-moul text-sm text-[#0F1F1B] leading-[1.8]">
                      វត្តវារីបាការាម ហៅវត្តស្នាយដួច
                    </h3>
                    <p className="font-title text-xs text-[#0E7466]">វិក្កយបត្របរិច្ចាគបច្ច័យ</p>
                  </div>

                  <div className="text-center py-0.5">
                    <div className="font-rajdhani font-bold text-3xl text-[#0E7466] tabular-nums">
                      {formatMoney(activeReceipt.amount, activeReceipt.currency)}
                    </div>
                    <div className="text-xs mt-1 flex items-center justify-center">
                      {renderStatusInline(activeReceipt.status)}
                    </div>
                  </div>

                  <div className="border-t border-b border-dashed border-slate-200 py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-500">{isKm ? 'លេខកូដ' : 'Ref'}</span>
                      <span className="font-rajdhani font-bold text-[#0F1F1B]">
                        {activeReceipt.receipt_no}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-500">{isKm ? 'សប្បុរសជន' : 'Donor'}</span>
                      <span className="font-semibold text-[#0F1F1B] text-right">
                        {activeReceipt.donor_name}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-500">{isKm ? 'ប្រភេទ' : 'Fund'}</span>
                      <span className="font-semibold text-[#0F1F1B] text-right">
                        {activeReceipt.fund_label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-500">{isKm ? 'ធនាគារ' : 'Bank'}</span>
                      <span className="font-rajdhani font-semibold text-[#0F1F1B]">
                        {khqrConfig.acledaAccount
                          ? `${getBankLabel()} · ${khqrConfig.acledaAccount}`
                          : getBankLabel()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-500">{isKm ? 'កាលបរិច្ឆេទ' : 'Date'}</span>
                      <span className="text-[#0F1F1B] text-right">
                        {formatDateTime(activeReceipt.created_at, isKm)}
                      </span>
                    </div>
                    {activeReceipt.note && (
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 shrink-0">{isKm ? 'កំណត់ចំណាំ' : 'Note'}</span>
                        <span className="text-[#0F1F1B] text-right">{activeReceipt.note}</span>
                      </div>
                    )}
                  </div>

                  <p className="text-center text-xs text-slate-500">សូមអនុមោទនា!</p>
                </div>

                <div className="flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveReceipt(null);
                      setViewTab('history');
                    }}
                    className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
                  >
                    {isKm ? 'មើលប្រវត្តិ' : 'History'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveReceipt(null)}
                    className="px-4 py-2 rounded-xl bg-white text-[#0F1F1B] text-xs font-semibold cursor-pointer"
                  >
                    {isKm ? 'រួចរាល់' : 'Done'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* =====================================================================
          PORTALED MODAL 2: SLIP ZOOM
          ===================================================================== */}
      {isActive &&
        zoomSlipUrl &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex flex-col bg-black/85 backdrop-blur-md pt-safe pb-safe"
            onClick={() => setZoomSlipUrl(null)}
          >
            <div className="shrink-0 flex items-center justify-between px-4 py-3 text-white">
              <span className="font-rajdhani font-semibold text-sm">Slip</span>
              <button
                type="button"
                onClick={() => setZoomSlipUrl(null)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center">
              <img
                src={zoomSlipUrl}
                alt="Slip"
                className="max-w-full max-h-full rounded-xl shadow-2xl object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          </div>,
          document.body
        )}

      {/* =====================================================================
          PORTALED MODAL 3: ADMIN KHQR SETUP
          ===================================================================== */}
      {isActive &&
        showConfigModal &&
        isAdmin &&
        !paymentsDisabled &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm font-battambang"
            onClick={() => setShowConfigModal(false)}
          >
            <form
              onSubmit={handleSaveKhqrConfig}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#0F2020] w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-teal-300/15 shadow-2xl p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-white/[0.08]">
                <h3 className="font-title text-base text-[#0F1F1B] dark:text-white">
                  {isKm ? 'កំណត់ KHQR វត្ត' : 'KHQR Setup'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                {/* 1-Tap Authentic ACLEDA QR Photo Import (KHR & USD) */}
                <div className="space-y-2 pb-3 border-b border-slate-100 dark:border-white/[0.08]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F1F1B] dark:text-white">
                      {isKm ? 'បញ្ចូលរូប ACLEDA QR ដើម' : 'Import ACLEDA QR Photo'}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isKm ? 'អានកូដស្វ័យប្រវត្តិ' : 'Auto-decode'}
                    </span>
                  </div>

                  <input
                    ref={khrQrInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleUploadAcledaQrPhoto(e, 'KHR')}
                  />
                  <input
                    ref={usdQrInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleUploadAcledaQrPhoto(e, 'USD')}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={decodingQrSlot !== null}
                      onClick={() => khrQrInputRef.current?.click()}
                      className={`h-11 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        configDraft.rawStaticKhqrKhr
                          ? 'border-emerald-500/60 text-emerald-700 dark:text-emerald-400'
                          : 'border-dashed border-slate-300 dark:border-white/18 text-slate-600 dark:text-slate-300 hover:border-[#0E7466]'
                      }`}
                    >
                      {decodingQrSlot === 'KHR' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : configDraft.rawStaticKhqrKhr ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-[var(--wsd-accent)] shrink-0" />
                      )}
                      <span>{isKm ? 'QR រៀល (៛)' : 'KHR QR'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={decodingQrSlot !== null}
                      onClick={() => usdQrInputRef.current?.click()}
                      className={`h-11 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        configDraft.rawStaticKhqrUsd
                          ? 'border-emerald-500/60 text-emerald-700 dark:text-emerald-400'
                          : 'border-dashed border-slate-300 dark:border-white/18 text-slate-600 dark:text-slate-300 hover:border-[#0E7466]'
                      }`}
                    >
                      {decodingQrSlot === 'USD' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : configDraft.rawStaticKhqrUsd ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-[var(--wsd-accent)] shrink-0" />
                      )}
                      <span>{isKm ? 'QR ដុល្លារ ($)' : 'USD QR'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1 font-rajdhani font-semibold">
                      ACLEDA *
                    </label>
                    <input
                      type="text"
                      required
                      value={configDraft.acledaAccount}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, acledaAccount: e.target.value }))
                      }
                      placeholder={isKm ? 'លេខគណនី' : 'Account number'}
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] font-rajdhani text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1 font-rajdhani font-semibold">
                      Bakong ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={configDraft.bakongAccountId}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, bakongAccountId: e.target.value }))
                      }
                      placeholder="account@bank"
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] font-rajdhani text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">
                      ឈ្មោះគណនី (EN) *
                    </label>
                    <input
                      type="text"
                      required
                      value={configDraft.merchantName}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, merchantName: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] font-rajdhani text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">
                      ខេត្ត/ក្រុង (EN) *
                    </label>
                    <input
                      type="text"
                      required
                      value={configDraft.merchantCity}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, merchantCity: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-xl border bg-transparent border-[var(--wsd-border)] font-rajdhani text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-4 py-2 rounded-xl bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {savingConfig && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isKm ? 'រក្សាទុក' : 'Save'}</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Toast Notification */}
      {isActive &&
        toast &&
        createPortal(
          <div className="fixed bottom-[calc(5.65rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-[9998] flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-[#0F2020]/95 backdrop-blur-xl shadow-lg border border-[#0E7466]/20 text-xs font-battambang text-[#0F1F1B] dark:text-white max-w-[calc(100vw-2rem)]">
            <CheckCircle2 className="w-4 h-4 text-[var(--wsd-accent)] shrink-0" />
            <span>{toast}</span>
          </div>,
          document.body
        )}
    </div>
  );
}
