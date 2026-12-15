import { cachedProfile as readOwnedProfile } from '../lib/offlineScope';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  LogOut,
  Camera,
  UserCircle2,
  KeyRound,
  Loader2,
  ChevronRight,
  ArrowLeft,
  FileText,
  BarChart3,
  Globe,
  Palette,
  Info,
  X,
  ShieldCheck,
  User,
  Sun,
  Moon,
  Shield,
  Settings,
  Database,
  Volume2,
} from 'lucide-react';
import BalancePinSetupSheet, { type BalancePinFlowMode } from './BalancePinSetupSheet';
import FinancialOverviewCard from './FinancialOverviewCard';
import DataBackupModal from './DataBackupModal';
import CustomDatePicker from './ui/CustomDatePicker';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';
import { OverlayPortal } from './ui/ModalOverlay';
import { api } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { sound, playSuccessSound, playFailSound } from '../lib/sound';

interface AccountProfileProps {
  userRole?: 'admin' | 'user' | null;
  actualRole?: 'admin' | 'user' | null;
  currentUser?: any;
  onUpdateCurrentUser?: (user: any) => void;
  onLogout: () => void;
  onManageUsers?: () => void;
  onCertificates?: () => void;
  onReports?: () => void;
}

export default function AccountProfile({
  userRole,
  actualRole,
  currentUser,
  onUpdateCurrentUser,
  onLogout,
  onManageUsers,
  onCertificates,
  onReports,
}: AccountProfileProps) {
  const { language, setLanguage, t } = useLanguage();
  const { theme: currentTheme, setTheme: setCurrentTheme } = useTheme();

  const getInitialProfile = () => {
    if (currentUser) return currentUser;
    try {
      const saved = readOwnedProfile();
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  };
  const cachedProfile = getInitialProfile();

  const [showBackupModal, setShowBackupModal] = useState(false);
  const [userId, setUserId] = useState<string | null>(cachedProfile?.id || null);
  const [fullName, setFullName] = useState(cachedProfile?.full_name || '');
  const [latinName, setLatinName] = useState(cachedProfile?.latin_name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(cachedProfile?.avatar_url || '');
  const [gender, setGender] = useState(cachedProfile?.gender || 'Male');
  const [dateOfBirth, setDateOfBirth] = useState(cachedProfile?.date_of_birth || '');
  const [address, setAddress] = useState(cachedProfile?.address || '');
  const [phoneNumber, setPhoneNumber] = useState(cachedProfile?.phone_number || '');
  const [email, setEmail] = useState(cachedProfile?.email || '');
  const [hasPasswordIdentity, setHasPasswordIdentity] = useState<boolean>(
    cachedProfile?.has_password_identity === true
  );
  const [isGoogleOnly, setIsGoogleOnly] = useState<boolean>(Boolean(cachedProfile?.is_google_only));

  const generateUserCodeFromDob = (dob: string | null | undefined): string | null => {
    if (!dob || typeof dob !== 'string' || dob.trim() === '') return null;
    const clean = dob.trim();
    let day = '';
    let month = '';
    let yearTail = '';

    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const [y, m, d] = clean.split('-');
      day = d.padStart(2, '0');
      month = m.padStart(2, '0');
      yearTail = y.slice(-1);
    } else if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(clean)) {
      const parts = clean.split(/[\/\-]/);
      day = parts[0].padStart(2, '0');
      month = parts[1].padStart(2, '0');
      yearTail = parts[2].slice(-1);
    } else {
      const dateObj = new Date(clean);
      if (!isNaN(dateObj.getTime())) {
        day = String(dateObj.getDate()).padStart(2, '0');
        month = String(dateObj.getMonth() + 1).padStart(2, '0');
        yearTail = String(dateObj.getFullYear()).slice(-1);
      }
    }

    if (day && month && yearTail) {
      return `WSD-${day}${month}-${yearTail}`;
    }
    return null;
  };

  const initialDobCode = generateUserCodeFromDob(cachedProfile?.date_of_birth);
  const [userCode, setUserCode] = useState(
    cachedProfile?.user_code ||
      initialDobCode ||
      (cachedProfile?.id
        ? `WSD-${cachedProfile.id.replace(/-/g, '').substring(0, 4).toUpperCase()}`
        : 'WSD-0810')
  );

  const [hasBalancePin, setHasBalancePin] = useState<boolean | null>(null);
  const [legacyPinReplacementRequired, setLegacyPinReplacementRequired] = useState(
    Boolean(cachedProfile?.legacy_pin_replacement_required)
  );
  const [desktop, setDesktop] = useState(() => matchMedia('(min-width: 64rem)').matches);
  useEffect(() => {
    const media = matchMedia('(min-width: 64rem)');
    const update = () => setDesktop(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [pinFlowMode, setPinFlowMode] = useState<BalancePinFlowMode | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isEditingView, setIsEditingView] = useState(false);
  const [isEditable, setIsEditable] = useState(false);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [isSecurityView, setIsSecurityView] = useState(false);
  const [isSettingView, setIsSettingView] = useState(() => {
    try {
      return localStorage.getItem('account_subview') === 'settings';
    } catch {
      return false;
    }
  });

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [reauthRequired, setReauthRequired] = useState(false);
  const [reauthNonce, setReauthNonce] = useState('');
  const [reauthNotice, setReauthNotice] = useState('');
  const [isReauthSending, setIsReauthSending] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [isPasswordLoading, setIsPasswordLoading] = useState(false);
  const [isSoundEnabled, setIsSoundEnabled] = useState(sound.isEnabled());

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text?: string; key?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      if (isSettingView) {
        localStorage.setItem('account_subview', 'settings');
      } else {
        localStorage.removeItem('account_subview');
      }
    } catch {}
  }, [isSettingView]);

  const displayName =
    language === 'en'
      ? latinName || fullName || 'Wat Snay Duoc'
      : fullName || latinName || 'វត្តស្នាយដួច';

  const getMessageText = (msg: { type: 'success' | 'error'; text?: string; key?: string } | null) => {
    if (!msg) return '';
    if (msg.key) return t(msg.key as any);
    return msg.text || '';
  };

  useEffect(() => {
    fetchProfile();
  }, []);

  useEffect(() => {
    if (message?.type === 'success') {
      playSuccessSound();
    } else if (message?.type === 'error') {
      playFailSound();
    }
  }, [message]);

  const fetchProfile = async () => {
    try {
      const profile = await api.getMe();
      if (!profile) return;

      setUserId(profile.id);
      setFullName(profile.full_name || '');
      setLatinName(profile.latin_name || '');
      setGender(profile.gender || 'Male');
      setDateOfBirth(profile.date_of_birth || '');
      setAddress(profile.address || '');
      setPhoneNumber(profile.phone_number || '');
      setEmail(profile.email || '');

      const dobCode = generateUserCodeFromDob(profile.date_of_birth);
      setUserCode(
        profile.user_code ||
          dobCode ||
          (profile.id ? `WSD-${profile.id.replace(/-/g, '').substring(0, 4).toUpperCase()}` : 'WSD-0810')
      );

      setHasBalancePin(typeof profile.has_balance_pin === 'boolean' ? profile.has_balance_pin : null);
      setLegacyPinReplacementRequired(Boolean(profile.legacy_pin_replacement_required));
      setHasPasswordIdentity(
        profile.has_password_identity === true
      );
      setIsGoogleOnly(Boolean(profile.is_google_only));
      setAvatarUrl(profile.avatar_url || '');

      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(profile));
      } catch {}
      onUpdateCurrentUser?.(profile);
    } catch (error) {
      console.log('Could not fetch profile in background:', error);
    }
  };

  const resetPasswordModalState = () => {
    setCurrentPassword('');
    setPassword('');
    setConfirmPassword('');
    setReauthRequired(false);
    setReauthNonce('');
    setReauthNotice('');
    setPasswordError('');
  };

  const mapPasswordErrorToLocalized = (err: any): string => {
    const code = err?.code;
    if (code === 'CURRENT_PASSWORD_REQUIRED') return t('sec_modal_pwd_err_current_req');
    if (code === 'CURRENT_PASSWORD_INVALID') return t('sec_modal_pwd_err_current_invalid');
    if (code === 'PASSWORD_TOO_SHORT') return t('sec_modal_pwd_err_len');
    if (code === 'PASSWORD_CONFIRMATION_MISMATCH') return t('sec_modal_pwd_err_match');
    if (code === 'PASSWORD_SAME_AS_CURRENT') return t('sec_modal_pwd_err_same');
    if (code === 'PASSWORD_REAUTHENTICATION_REQUIRED') return t('sec_modal_pwd_reauth_desc');
    if (code === 'PASSWORD_REAUTHENTICATION_INVALID') return t('sec_modal_pwd_reauth_invalid');
    if (code === 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY') return t('sec_pwd_google_only_desc');
    return err?.message || t('sec_modal_pwd_err_fail');
  };

  const handleRequestPasswordReauth = async () => {
    try {
      setIsReauthSending(true);
      setPasswordError('');
      setReauthNotice('');
      await api.requestPasswordReauthentication();
      setReauthRequired(true);
      setReauthNotice(t('sec_modal_pwd_reauth_sent'));
    } catch (err: any) {
      setPasswordError(mapPasswordErrorToLocalized(err));
    } finally {
      setIsReauthSending(false);
    }
  };

  const handlePasswordChange = async () => {
    if (isGoogleOnly || !hasPasswordIdentity) {
      setPasswordError(t('sec_pwd_google_only_desc'));
      return;
    }
    if (!currentPassword) {
      setPasswordError(t('sec_modal_pwd_err_current_req'));
      return;
    }
    if (password.length < 8) {
      setPasswordError(t('sec_modal_pwd_err_len'));
      return;
    }
    if (password !== confirmPassword) {
      setPasswordError(t('sec_modal_pwd_err_match'));
      return;
    }
    if (password === currentPassword) {
      setPasswordError(t('sec_modal_pwd_err_same'));
      return;
    }

    try {
      setIsPasswordLoading(true);
      setPasswordError('');
      await api.changePassword({
        current_password: currentPassword,
        new_password: password,
        confirm_password: confirmPassword,
        ...(reauthNonce.trim() ? { nonce: reauthNonce.trim() } : {}),
      });
      setShowPasswordModal(false);
      resetPasswordModalState();
      setMessage({ type: 'success', key: 'sec_modal_pwd_success' });
    } catch (err: any) {
      if (
        err?.code === 'PASSWORD_REAUTHENTICATION_REQUIRED' ||
        err?.code === 'PASSWORD_REAUTHENTICATION_INVALID'
      ) {
        setReauthRequired(true);
      }
      setPasswordError(mapPasswordErrorToLocalized(err));
    } finally {
      setIsPasswordLoading(false);
    }
  };

  const handlePinConfiguredSuccess = () => {
    setHasBalancePin(true);
    setLegacyPinReplacementRequired(false);
    setPinFlowMode(null);
    setMessage({ type: 'success', key: 'sec_modal_pin_success' });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !userId) return;

    setIsUploading(true);
    setMessage(null);

    try {
      const { publicUrl } = await api.uploadAvatar(file);
      setAvatarUrl(publicUrl);
      setMessage({ type: 'success', key: 'profile_avatar_success' });
    } catch (err: any) {
      console.error('Upload error:', err);
      setMessage({ type: 'error', text: err.message, key: !err.message ? 'profile_avatar_error' : undefined });
    } finally {
      setIsUploading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    setIsSaving(true);
    setMessage(null);

    try {
      const generatedDobCode = generateUserCodeFromDob(dateOfBirth);
      const updates: any = {
        full_name: fullName.trim(),
        latin_name: latinName.trim() || null,
        gender,
        date_of_birth: dateOfBirth && dateOfBirth.trim() !== '' ? dateOfBirth.trim() : null,
        address: address.trim() || null,
        phone_number: phoneNumber.trim() || null,
        user_code: generatedDobCode || userCode || null,
      };

      const res = await api.updateProfile(updates);

      if (res) {
        if (res.full_name) setFullName(res.full_name);
        if (res.latin_name !== undefined) setLatinName(res.latin_name || '');
        if (res.date_of_birth !== undefined) setDateOfBirth(res.date_of_birth || '');
        if (res.gender) setGender(res.gender);
        if (res.phone_number !== undefined) setPhoneNumber(res.phone_number || '');
        if (res.email !== undefined) setEmail(res.email || '');
        if (res.address !== undefined) setAddress(res.address || '');
        if (res.user_code !== undefined) {
          setUserCode(res.user_code || 'WSD-0810');
        } else if (generatedDobCode) {
          setUserCode(generatedDobCode);
        }
        onUpdateCurrentUser?.(res);
      }

      setMessage({ type: 'success', key: 'profile_save_success' });
      setIsEditable(false);
    } catch (err: any) {
      console.error('Save error:', err);
      setMessage({ type: 'error', text: err.message, key: !err.message ? 'profile_save_error' : undefined });
    } finally {
      setIsSaving(false);
    }
  };

  if (isEditingView) {
    return (
      <div className="flex flex-col h-full bg-transparent font-battambang pb-10 overflow-y-auto">
        <div className="flex items-center space-x-3 p-4 bg-white/86 dark:bg-[#111F1B]/86 backdrop-blur-xl backdrop-saturate-150 border-b border-emerald-950/[0.07] dark:border-emerald-400/10 sticky top-0 z-10 -mx-3.5 sm:mx-0 px-4">
          <button
            onClick={() => {
              setIsEditingView(false);
              setIsEditable(false);
              setMessage(null);
            }}
            className="p-2 -ml-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 text-[#12323A] dark:text-slate-300 transition-colors focus:outline-none"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h2 className="text-lg font-medium text-[#12323A] dark:text-white font-battambang">{t('profile_title')}</h2>
        </div>

        <div className="sm:p-6 w-full max-w-2xl mx-auto my-2 sm:my-0">
          <div className="bg-white dark:bg-[#10252C] -mx-3.5 sm:mx-0 rounded-none sm:rounded-2xl border-y sm:border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden">
            <div className="p-5 sm:p-8 border-b border-[#EAE6DC] dark:border-teal-900/40">
              <div className="flex items-center space-x-6">
                <div className="relative w-[84px] h-[84px] rounded-full overflow-hidden border border-[#EAE6DC] dark:border-teal-900/60 bg-slate-50 dark:bg-slate-800 flex-shrink-0">
                  {isUploading ? (
                    <div className="w-full h-full flex items-center justify-center bg-white/80 dark:bg-[#10252C]/80">
                      <Loader2 className="w-6 h-6 animate-spin text-[#163F48] dark:text-[#E2BD42]" />
                    </div>
                  ) : avatarUrl ? (
                    <img src={avatarUrl} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <UserCircle2 className="w-12 h-12 text-slate-300 dark:text-slate-600" />
                    </div>
                  )}

                  <label className="absolute bottom-0 inset-x-0 h-[20px] bg-[#12323A]/60 hover:bg-[#12323A]/80 flex items-center justify-center cursor-pointer transition-colors z-10">
                    <Camera className="w-3 h-3 text-white stroke-[2]" />
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      accept="image/*"
                      onChange={handleImageUpload}
                      disabled={isUploading}
                    />
                  </label>
                </div>

                <div className="flex-1 min-w-0">
                  <h3 className="text-[19px] sm:text-[21px] font-normal text-[#12323A] dark:text-white font-title">
                    {displayName}
                  </h3>
                  <p className="text-[13px] font-medium text-gray-500 dark:text-slate-400 mt-0.5 font-rajdhani">
                    My ID: {userCode || 'WSD-0810'}
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="p-6 sm:p-8">
              {message && (
                <div
                  className={`mb-6 rounded-lg p-3 sm:p-4 text-sm font-medium border ${
                    message.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900/60 dark:text-emerald-400'
                      : 'bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:border-red-900/60 dark:text-red-400'
                  } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
                >
                  {getMessageText(message)}
                </div>
              )}

              <h4 className="text-[15.5px] font-semibold text-[#12323A] dark:text-white mb-5 font-battambang">
                {t('profile_personal_details')}
              </h4>

              <div className="space-y-4">
                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_khmer_name')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t('profile_khmer_name_ph')}
                    className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A] dark:text-white placeholder:text-gray-400 focus:border-[#163F48] dark:focus:border-[#E2BD42] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_latin_name')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={latinName}
                    onChange={(e) => setLatinName(e.target.value)}
                    placeholder={t('profile_latin_name_ph')}
                    className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A] dark:text-white placeholder:text-gray-400 focus:border-[#163F48] dark:focus:border-[#E2BD42] outline-none transition-colors disabled:cursor-not-allowed font-rajdhani"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_dob')}
                  </label>
                  <div className="w-full relative">
                    <CustomDatePicker
                      disabled={!isEditable}
                      value={dateOfBirth}
                      onChange={(newDob) => {
                        setDateOfBirth(newDob);
                        const code = generateUserCodeFromDob(newDob);
                        if (code) setUserCode(code);
                      }}
                      placeholder={t('profile_dob_ph')}
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_gender')}
                  </label>
                  <div className="w-full relative">
                    <select
                      disabled={!isEditable}
                      value={gender === 'Female' || gender === 'ស្រី' ? 'Female' : 'Male'}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A] dark:text-white focus:border-[#163F48] dark:focus:border-[#E2BD42] outline-none transition-colors appearance-none cursor-pointer disabled:cursor-not-allowed font-battambang"
                    >
                      <option value="Male" className="bg-white dark:bg-[#10252C] text-gray-800 dark:text-white">
                        {t('profile_gender_male')}
                      </option>
                      <option value="Female" className="bg-white dark:bg-[#10252C] text-gray-800 dark:text-white">
                        {t('profile_gender_female')}
                      </option>
                    </select>
                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400">
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_address')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={t('profile_address_ph')}
                    className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A] dark:text-white placeholder:text-gray-400 focus:border-[#163F48] dark:focus:border-[#E2BD42] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-start gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang sm:pt-2.5">
                    {t('profile_email')}
                  </label>
                  <div className="w-full">
                    <input
                      disabled
                      readOnly
                      aria-readonly="true"
                      type="email"
                      value={email}
                      placeholder={t('profile_email_ph')}
                      className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A]/75 dark:text-white/75 placeholder:text-gray-400 outline-none cursor-not-allowed font-rajdhani"
                    />
                    {isEditable && (
                      <p className="mt-1 text-[12px] text-gray-500 dark:text-slate-400 font-battambang">
                        {t('profile_email_readonly_note')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-500 dark:text-slate-400 font-battambang">
                    {t('profile_phone')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder={t('profile_phone_ph')}
                    className="w-full rounded-lg border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-3.5 py-2.5 text-[14px] text-[#12323A] dark:text-white placeholder:text-gray-400 focus:border-[#163F48] dark:focus:border-[#E2BD42] outline-none transition-colors disabled:cursor-not-allowed font-rajdhani"
                  />
                </div>
              </div>

              <div className="mt-8 flex justify-end">
                {!isEditable ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setIsEditable(true);
                    }}
                    className="px-8 py-2.5 bg-[#163F48] hover:bg-[#12323A] text-white rounded-full text-[13.5px] font-medium shadow-sm transition-colors flex items-center justify-center min-w-[120px] font-battambang active:scale-[0.98]"
                  >
                    {t('profile_btn_edit')}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-8 py-2.5 bg-[#163F48] hover:bg-[#12323A] text-white rounded-full text-[14px] font-medium shadow-sm transition-colors disabled:opacity-70 flex items-center justify-center min-w-[140px] font-battambang active:scale-[0.98]"
                  >
                    {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : t('profile_btn_save')}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  if (isSecurityView) {
    return (
      <div className="flex flex-col h-full bg-transparent font-battambang pb-12 overflow-y-auto min-h-full">
        <div className="flex items-center space-x-3 p-4 bg-white/86 dark:bg-[#111F1B]/86 backdrop-blur-xl backdrop-saturate-150 border-b border-emerald-950/[0.07] dark:border-emerald-400/10 sticky top-0 z-10 -mx-3.5 sm:mx-0 px-4">
          <button
            onClick={() => {
              setIsSecurityView(false);
              setMessage(null);
            }}
            className="p-2 -ml-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 text-[#12323A] dark:text-slate-300 transition-colors focus:outline-none"
            aria-label="Back"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h2 className="text-lg font-medium text-[#12323A] dark:text-white font-battambang">{t('sec_title')}</h2>
        </div>

        <div className="sm:p-6 w-full max-w-md mx-auto my-2 sm:my-8 flex flex-col justify-center">
          {message && (
            <div
              className={`mb-4 -mx-3.5 sm:mx-0 rounded-none sm:rounded-xl p-3.5 text-sm font-medium border-y sm:border ${
                message.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800'
                  : 'bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800'
              } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
            >
              {getMessageText(message)}
            </div>
          )}

          <div className="bg-white dark:bg-[#10252C] -mx-3.5 sm:mx-0 rounded-none sm:rounded-2xl border-y sm:border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-7">
            <h3 className="text-center text-[18px] sm:text-[20px] font-semibold text-[#12323A] dark:text-white mb-5 font-battambang">
              {t('sec_title')}
            </h3>

            <hr className="border-[#EAE6DC] dark:border-teal-900/40 mb-5" />

            <div className="py-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
                  <span className="font-semibold text-[#12323A] dark:text-slate-100 text-[15px] font-battambang">
                    {t('sec_pwd_label')}
                  </span>
                </div>
                {!isGoogleOnly && hasPasswordIdentity && (
                  <button
                    onClick={() => {
                      resetPasswordModalState();
                      setShowPasswordModal(true);
                    }}
                    className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14px] font-medium hover:underline focus:outline-none cursor-pointer"
                  >
                    {t('sec_change_btn')}
                  </button>
                )}
              </div>
              <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-1.5 leading-relaxed font-battambang">
                {isGoogleOnly || !hasPasswordIdentity ? t('sec_pwd_google_only_desc') : t('sec_pwd_desc')}
              </p>
            </div>

            <hr className="border-[#EAE6DC] dark:border-teal-900/40 my-5" />

            <div className="py-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
                  <span className="font-semibold text-[#12323A] dark:text-slate-100 text-[15px] font-battambang">
                    {t('sec_pin_label')}
                  </span>
                </div>
                {(hasBalancePin === null || (!hasBalancePin && (isGoogleOnly || !hasPasswordIdentity))) ? (
                  <span className="text-[12px] font-medium text-slate-400 dark:text-slate-500 font-battambang">
                    {language === 'en' ? 'Unavailable' : 'មិនអាចកំណត់បាន'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPinFlowMode(hasBalancePin ? 'change' : 'setup');
                    }}
                    className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14px] font-medium hover:underline focus:outline-none cursor-pointer"
                  >
                    {hasBalancePin ? t('sec_change_btn') : language === 'en' ? 'Set PIN' : 'កំណត់ PIN'}
                  </button>
                )}
              </div>
              <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-1.5 leading-relaxed font-battambang">
                {hasBalancePin === null
                  ? (language === 'en' ? 'PIN status unavailable.' : 'មិនអាចពិនិត្យស្ថានភាព PIN បានទេ។')
                  : !hasBalancePin && (isGoogleOnly || !hasPasswordIdentity)
                  ? language === 'en'
                    ? 'Balance PIN setup requires password reauthentication and is currently unavailable for Google-only accounts.'
                    : 'ការកំណត់ PIN ទឹកប្រាក់ត្រូវការផ្ទៀងផ្ទាត់ពាក្យសម្ងាត់ ដូច្នេះមិនទាន់អាចប្រើបានសម្រាប់គណនី Google-only ឡើយ។'
                  : legacyPinReplacementRequired && !hasBalancePin
                  ? language === 'en'
                    ? 'Your previous PIN was retired for security. Please verify your password to set a new 4-digit PIN.'
                    : 'PIN ចាស់ត្រូវបានបិទដើម្បីសុវត្ថិភាព។ សូមផ្ទៀងផ្ទាត់ពាក្យសម្ងាត់ដើម្បីកំណត់ PIN ៤ ខ្ទង់ថ្មី។'
                  : t('sec_pin_desc')}
              </p>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {pinFlowMode && (
            <BalancePinSetupSheet
              mode={pinFlowMode}
              hasPasswordIdentity={hasPasswordIdentity}
              isGoogleOnly={isGoogleOnly}
              legacyReplacementRequired={legacyPinReplacementRequired}
              onClose={() => setPinFlowMode(null)}
              onSuccess={handlePinConfiguredSuccess}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showPasswordModal && !isGoogleOnly && hasPasswordIdentity && (
            <OverlayPortal
              onClose={() => {
                if (isPasswordLoading) return;
                setShowPasswordModal(false);
                resetPasswordModalState();
              }}
              closeOnEscape={!isPasswordLoading}
              zIndexClass="z-[9100]"
              className="flex items-end sm:items-center justify-center sm:p-4 h-[var(--wsd-vvh,100dvh)]"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  if (isPasswordLoading) return;
                  setShowPasswordModal(false);
                  resetPasswordModalState();
                }}
                className="fixed inset-0 wsd-glass-overlay"
              />
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label={t('sec_modal_pwd_title')}
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 40, opacity: 0 }}
                transition={{ type: 'spring', damping: 30, stiffness: 360 }}
                onClick={(e) => e.stopPropagation()}
                style={{
                  maxHeight:
                    'calc(var(--wsd-vvh, 100dvh) - max(0.75rem, env(safe-area-inset-top)) - 0.5rem)',
                }}
                className="relative z-10 wsd-glass-sheet rounded-t-[28px] sm:rounded-[24px] w-full sm:max-w-md mx-auto flex flex-col overflow-hidden font-battambang"
              >
                <div className="flex items-center justify-between p-4 sm:p-6 border-b border-[#EAE6DC] dark:border-teal-900/40 flex-shrink-0">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42]" />
                    <h3 className="text-[17px] font-semibold text-[#12323A] dark:text-white">
                      {t('sec_modal_pwd_title')}
                    </h3>
                  </div>
                  <button
                    onClick={() => {
                      setShowPasswordModal(false);
                      resetPasswordModalState();
                    }}
                    className="p-2 -mr-2 text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors focus:outline-none"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 sm:p-6 overflow-y-auto">
                  {passwordError && (
                    <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-medium border border-red-100 dark:border-red-800">
                      {passwordError}
                    </div>
                  )}
                  {reauthNotice && (
                    <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 rounded-xl text-sm font-medium border border-emerald-200 dark:border-emerald-800">
                      {reauthNotice}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[#12323A] dark:text-slate-300">
                        {t('sec_modal_pwd_current')}
                      </label>
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        placeholder={t('sec_modal_pwd_current_ph')}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-4 py-3 text-[#12323A] dark:text-white focus:border-[#163F48] dark:focus:border-[#E2BD42] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[#12323A] dark:text-slate-300">
                        {t('sec_modal_pwd_new')}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={password}
                        placeholder={t('sec_modal_pwd_new_ph')}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-4 py-3 text-[#12323A] dark:text-white focus:border-[#163F48] dark:focus:border-[#E2BD42] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[#12323A] dark:text-slate-300">
                        {t('sec_modal_pwd_confirm')}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        placeholder={t('sec_modal_pwd_confirm_ph')}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-4 py-3 text-[#12323A] dark:text-white focus:border-[#163F48] dark:focus:border-[#E2BD42] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>

                    {reauthRequired && (
                      <div className="pt-2 border-t border-[#EAE6DC] dark:border-teal-900/40 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-sm font-medium text-[#12323A] dark:text-slate-300">
                            {t('sec_modal_pwd_reauth_nonce_label')}
                          </label>
                          <button
                            type="button"
                            onClick={handleRequestPasswordReauth}
                            disabled={isReauthSending}
                            className="text-[13px] font-medium text-[#163F48] dark:text-[#E2BD42] hover:underline disabled:opacity-60"
                          >
                            {isReauthSending ? t('common_loading') : t('sec_modal_pwd_reauth_btn')}
                          </button>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          value={reauthNonce}
                          placeholder={t('sec_modal_pwd_reauth_nonce_ph')}
                          onChange={(e) => setReauthNonce(e.target.value)}
                          className="w-full rounded-xl border border-[#EAE6DC] dark:border-teal-900/50 bg-transparent px-4 py-3 text-[#12323A] dark:text-white focus:border-[#163F48] dark:focus:border-[#E2BD42] transition-colors duration-200 focus:outline-none font-rajdhani"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handlePasswordChange}
                    disabled={isPasswordLoading || !currentPassword || !password || !confirmPassword}
                    className="w-full mt-6 mb-[max(0.5rem,env(safe-area-inset-bottom))] py-3.5 px-4 bg-[#163F48] hover:bg-[#12323A] text-white rounded-2xl text-[15px] font-medium active:scale-[0.98] transition-all flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed shadow-sm cursor-pointer"
                  >
                    {isPasswordLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : t('sec_modal_pwd_save')}
                  </button>
                </div>
              </motion.div>
            </OverlayPortal>
          )}
        </AnimatePresence>
      </div>
    );
  }

  if (isSettingView) {
    return (
      <div className="w-full max-w-4xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 pb-20 font-battambang">
        <div className="flex items-center justify-between pb-4 sm:pb-5 mb-5 sm:mb-6 border-b border-[#EAE6DC] dark:border-teal-900/40">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              onClick={() => setIsSettingView(false)}
              className="p-2 sm:p-2.5 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 hover:bg-gray-100 dark:hover:bg-slate-800 text-[#12323A] dark:text-slate-300 transition-colors focus:outline-none"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h2 className="text-lg sm:text-xl font-semibold text-[#12323A] dark:text-white font-battambang">
                {t('profile_setting_menu')}
              </h2>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-slate-400 font-battambang mt-0.5">
                {language === 'en'
                  ? 'Manage language, appearance theme, and sound'
                  : 'កំណត់ភាសា រចនាប័ទ្មពន្លឺ និងសម្លេងជូនដំណឹង'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6">
            <div className="flex items-center gap-2.5 mb-4">
              <Globe className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
              <h3 className="text-base font-semibold text-[#12323A] dark:text-white font-battambang">
                {t('profile_setting_lang_heading')}
              </h3>
            </div>
            <div className="space-y-3">
              <div
                onClick={() => setLanguage('km')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                  language === 'km'
                    ? 'border-[#163F48] dark:border-[#E2BD42]'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-[#163F48]/40 dark:hover:border-teal-800'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#12323A] dark:text-white font-battambang">
                      {t('profile_setting_lang_km')}
                    </span>
                    {language === 'km' && (
                      <span className="text-[11px] font-normal text-[#9A7B1C] dark:text-[#E2BD42] font-battambang">
                        ({t('profile_setting_btn_used')})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                    {t('profile_setting_lang_km_desc')}
                  </p>
                </div>
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    language === 'km'
                      ? 'border-[#163F48] dark:border-[#E2BD42]'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}
                >
                  {language === 'km' && <span className="w-2 h-2 rounded-full bg-[#163F48] dark:bg-[#E2BD42]" />}
                </span>
              </div>

              <div
                onClick={() => setLanguage('en')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                  language === 'en'
                    ? 'border-[#163F48] dark:border-[#E2BD42]'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-[#163F48]/40 dark:hover:border-teal-800'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#12323A] dark:text-white font-rajdhani">
                      English
                    </span>
                    {language === 'en' && (
                      <span className="text-[11px] font-normal text-[#9A7B1C] dark:text-[#E2BD42] font-rajdhani">
                        (Active)
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                    {t('profile_setting_lang_en_desc')}
                  </p>
                </div>
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    language === 'en'
                      ? 'border-[#163F48] dark:border-[#E2BD42]'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}
                >
                  {language === 'en' && <span className="w-2 h-2 rounded-full bg-[#163F48] dark:bg-[#E2BD42]" />}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6">
            <div className="flex items-center gap-2.5 mb-4">
              <Palette className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
              <h3 className="text-base font-semibold text-[#12323A] dark:text-white font-battambang">
                {t('profile_setting_theme_heading')}
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div
                onClick={() => setCurrentTheme('light')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                  currentTheme === 'light'
                    ? 'border-[#163F48] dark:border-[#E2BD42]'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-[#163F48]/40 dark:hover:border-teal-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sun className="w-4 h-4 text-[#9A7B1C] dark:text-[#E2BD42] shrink-0" />
                    <span className="text-[14px] font-semibold text-[#12323A] dark:text-white font-battambang">
                      {t('profile_setting_theme_light')}
                    </span>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'light'
                        ? 'border-[#163F48] dark:border-[#E2BD42]'
                        : 'border-gray-300 dark:border-slate-600'
                    }`}
                  >
                    {currentTheme === 'light' && (
                      <span className="w-2 h-2 rounded-full bg-[#163F48] dark:bg-[#E2BD42]" />
                    )}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang">
                  {language === 'en' ? 'Bright and clear for daytime' : 'ភ្លឺថ្លាច្បាស់ និងងាយស្រួលអាន'}
                </p>
              </div>

              <div
                onClick={() => setCurrentTheme('dark')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                  currentTheme === 'dark'
                    ? 'border-[#163F48] dark:border-[#E2BD42]'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-[#163F48]/40 dark:hover:border-teal-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Moon className="w-4 h-4 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
                    <span className="text-[14px] font-semibold text-[#12323A] dark:text-white font-battambang">
                      {t('profile_setting_theme_dark')}
                    </span>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'dark'
                        ? 'border-[#163F48] dark:border-[#E2BD42]'
                        : 'border-gray-300 dark:border-slate-600'
                    }`}
                  >
                    {currentTheme === 'dark' && (
                      <span className="w-2 h-2 rounded-full bg-[#163F48] dark:bg-[#E2BD42]" />
                    )}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang">
                  {language === 'en' ? 'Comfortable for night reading' : 'ស្រួលភ្នែកពេលប្រើប្រាស់ពេលយប់'}
                </p>
              </div>
            </div>
          </div>

          <div className="md:col-span-2 bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Volume2 className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-[#12323A] dark:text-white font-battambang">
                    {language === 'en' ? 'Notification Sound' : 'សម្លេងជូនដំណឹង'}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang mt-0.5">
                    {language === 'en'
                      ? 'Play subtle sound when saving or updating records'
                      : 'បន្លឺសម្លេងតិចៗនៅពេលរក្សាទុក ឬកែប្រែទិន្នន័យ'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Toggle notification sound"
                onClick={() => {
                  const next = sound.toggle();
                  setIsSoundEnabled(next);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  isSoundEnabled ? 'bg-[#163F48] dark:bg-[#E2BD42]' : 'bg-gray-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    isSoundEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isAdmin = userRole === 'admin';

  const renderAppSystemMenuItems = () => (
    <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
      <button
        onClick={() => setIsAboutModalOpen(true)}
        className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
      >
        <div className="flex items-center gap-3.5">
          <Info className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
          <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
            {t('profile_about')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
      </button>

      <button
        onClick={onLogout}
        className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-rose-50/60 dark:hover:bg-rose-950/20 active:bg-rose-50 transition-colors text-left group cursor-pointer"
      >
        <div className="flex items-center gap-3.5">
          <LogOut className="w-5 h-5 text-[#C23B3B] dark:text-rose-400 stroke-[1.75]" />
          <span className="text-[14.5px] font-medium text-[#C23B3B] dark:text-rose-400 font-battambang">
            {t('profile_logout')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-rose-300 dark:text-rose-500/60 group-hover:translate-x-0.5 transition-transform" />
      </button>
    </div>
  );

  return (
    <div className={`w-full ${isAdmin ? 'max-w-5xl' : 'max-w-3xl'} mx-auto pb-16 font-battambang transition-colors duration-200`}>
      <div className={isAdmin ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : 'w-full'}>
        <div className={isAdmin ? 'lg:col-span-7 xl:col-span-7 space-y-4' : 'w-full space-y-4'}>
          {/* Group 1: Mobile Curved Emerald Profile Hero + Floating Balance Card */}
          <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-0 md:pb-0">
            <EmeraldHeaderBackdrop
              heightClassName={isAdmin ? 'h-[calc(52%+18rem)]' : 'h-[calc(100%+18rem)]'}
              roundedClassName="rounded-b-[28px]"
            />

            {/* Profile Identity: Directly on Emerald Backdrop on Mobile, Card on Desktop */}
            <div className="relative z-10 md:bg-white md:dark:bg-[#111F1B] md:border md:border-emerald-950/[0.06] md:dark:border-emerald-400/10 md:shadow-[0_2px_12px_rgba(6,95,70,0.04)] md:rounded-[20px] md:overflow-hidden">
              <div className={`px-2 pt-1 ${isAdmin ? 'pb-4' : 'pb-5'} md:p-6 flex items-center gap-4 sm:gap-5`}>
                <div className="relative w-[68px] h-[68px] sm:w-20 sm:h-20 rounded-full overflow-hidden ring-2 ring-white/45 md:ring-0 md:border md:border-emerald-950/[0.08] md:dark:border-white/[0.1] flex-shrink-0 bg-white/15 md:bg-[#F2F6F5] md:dark:bg-[#0A1311] shadow-sm">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <img
                      src="/logo.png"
                      alt="Avatar"
                      className="w-full h-full object-contain p-1.5"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  )}

                  <label className="absolute bottom-0 inset-x-0 h-5 bg-black/45 md:bg-[#065F46]/75 hover:bg-[#065F46]/90 flex items-center justify-center cursor-pointer transition-colors">
                    <Camera className="w-3 h-3 text-white" />
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*"
                      onChange={handleImageUpload}
                      disabled={isUploading}
                    />
                  </label>
                </div>

                <div className="flex-1 min-w-0">
                  <h2 className="text-[19px] sm:text-xl font-normal text-white md:text-[#0F1F1B] md:dark:text-white font-title leading-snug truncate">
                    {displayName}
                  </h2>
                  <p className="text-xs sm:text-[13px] font-medium text-emerald-100/85 md:text-slate-500 md:dark:text-slate-400 mt-0.5 font-rajdhani tabular-nums">
                    ID: {userCode || 'WSD-0810'}
                  </p>
                </div>
              </div>

              {message && (
                <div className="px-1 pb-3 md:px-5 md:pb-4">
                  <div
                    className={`rounded-xl p-3 text-sm font-medium border ${
                      message.type === 'success'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900/60 dark:text-emerald-400'
                        : 'bg-red-50 text-[#C23B3B] border-red-200 dark:bg-red-950/30 dark:border-red-900/60 dark:text-red-400'
                    } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
                  >
                    {getMessageText(message)}
                  </div>
                </div>
              )}
            </div>

            {isAdmin && !desktop && (
              <div className="relative z-10 block lg:hidden w-full mt-1 md:mt-4">
                <FinancialOverviewCard
                  userRole={userRole}
                  variant="normal"
                  className="app-card rounded-[20px] px-4 py-4 sm:px-6 sm:py-5"
                  onNavigateToSecurity={() => setIsSecurityView(true)}
                  onPinConfigured={() => {
                    setHasBalancePin(true);
                    setLegacyPinReplacementRequired(false);
                  }}
                />
              </div>
            )}
          </div>

          {/* Group 2: Account & Preferences */}
          <div className="app-card rounded-[20px] overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.06]">
            <button
              onClick={() => setIsEditingView(true)}
              className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <User className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                  {t('profile_account_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              onClick={() => setIsSecurityView(true)}
              className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <ShieldCheck className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                  {t('profile_security_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              onClick={() => setIsSettingView(true)}
              className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <Settings className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                  {t('profile_setting_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>

          {/* Group 3: Management Tools */}
          <div className="space-y-2">
            <div className="px-1.5 flex items-center gap-2">
              <span className="w-1 h-3.5 rounded-full bg-[#0A7355] dark:bg-[#34D399]" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 font-battambang">
                {t('profile_mgmt_heading')}
              </span>
            </div>
            <div className="app-card rounded-[20px] overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.06]">
              {onReports && (
                <button
                  onClick={onReports}
                  className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <BarChart3 className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                    <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                      {t('nav_reports')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {onCertificates && (
                <button
                  onClick={onCertificates}
                  className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <FileText className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                    <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                      {t('profile_certificates')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {(userRole === 'admin' || actualRole === 'admin') && onManageUsers && (
                <button
                  onClick={onManageUsers}
                  className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <Shield className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                    <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                      {language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {userRole === 'admin' && (
                <button
                  onClick={() => setShowBackupModal(true)}
                  className="w-full min-h-[54px] flex items-center justify-between px-4 sm:px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <Database className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] stroke-[1.75]" />
                    <span className="text-[14.5px] font-medium text-[#0F1F1B] dark:text-slate-100 font-battambang">
                      {language === 'en' ? 'Data Backup' : 'បម្រុងទុកទិន្នន័យ'}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}
            </div>
          </div>

          {/* Group 4: App System & Logout (mobile / non-admin) */}
          <div className={isAdmin ? 'lg:hidden app-card rounded-[20px] overflow-hidden' : 'app-card rounded-[20px] overflow-hidden'}>
            {renderAppSystemMenuItems()}
          </div>
        </div>

        {isAdmin && (
          <div className="hidden lg:flex lg:flex-col gap-5 lg:col-span-5 xl:col-span-5">
            {desktop && <FinancialOverviewCard
              userRole={userRole}
              onNavigateToSecurity={() => setIsSecurityView(true)}
              onPinConfigured={() => {
                setHasBalancePin(true);
                setLegacyPinReplacementRequired(false);
              }}
            />}

            <div className="app-card rounded-[20px] overflow-hidden">
              {renderAppSystemMenuItems()}
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {isAboutModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setIsAboutModalOpen(false)}
            className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md z-[100] flex items-end sm:items-center justify-center sm:p-4 font-battambang"
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl transition-colors duration-200 rounded-t-[28px] sm:rounded-[24px] w-full sm:max-w-md max-h-[88dvh] flex flex-col border-t sm:border border-emerald-950/[0.08] dark:border-emerald-400/15 overflow-hidden shadow-2xl pb-[env(safe-area-inset-bottom)]"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="px-5 py-3.5 sm:py-4 border-b border-[#EFECE4] dark:border-white/[0.07] flex items-center justify-between flex-shrink-0">
                <h3 className="text-[16px] font-semibold text-[#12323A] dark:text-white">
                  {t('about_tab_info')}
                </h3>
                <button
                  onClick={() => setIsAboutModalOpen(false)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 flex flex-col overflow-y-auto space-y-4">
                <div className="flex flex-col items-center text-center">
                  <div className="mb-2.5 flex items-center justify-center flex-shrink-0">
                    <Info className="w-10 h-10 text-[#163F48] dark:text-[#E2BD42]" />
                  </div>
                  <h3 className="text-lg font-title text-[#12323A] dark:text-white mb-1">
                    {t('app_title')}
                  </h3>
                  <p className="text-gray-500 dark:text-slate-400 text-xs mb-4 font-rajdhani">
                    {t('about_version')} 1.2.0
                  </p>

                  <div className="w-full text-left space-y-3.5 border-t border-[#EFECE4] dark:border-white/[0.07] pt-4">
                    <div>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 font-medium mb-1">
                        {t('about_purpose')}
                      </p>
                      <p className="text-[13.5px] text-[#12323A] dark:text-slate-200 leading-relaxed">
                        {t('about_purpose_desc')}
                      </p>
                    </div>
                    <div className="h-px bg-[#EFECE4] dark:bg-white/[0.07] w-full" />
                    <div>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 font-medium mb-1">
                        {t('about_dev')}
                      </p>
                      <p className="text-[15px] font-title text-[#163F48] dark:text-[#E2BD42]">
                        សុវណ្ណសរោ រីម រ៉ាវី
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    onClick={() => setIsAboutModalOpen(false)}
                    className="w-full h-11 px-4 bg-[#163F48] hover:bg-[#12323A] active:scale-[0.98] text-white rounded-xl text-[14px] font-medium transition-all cursor-pointer"
                  >
                    {t('about_close')}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <DataBackupModal isOpen={showBackupModal} onClose={() => setShowBackupModal(false)} />
    </div>
  );
}
