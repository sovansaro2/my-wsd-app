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
  ChevronLeft,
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
import DataBackupModal from './DataBackupModal';
import CustomDatePicker from './ui/CustomDatePicker';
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
  onInvitationLetter?: () => void;
  onMobileHeaderChange?: (header: { title: string; onBack: () => void } | null) => void;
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
  onInvitationLetter,
  onMobileHeaderChange,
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

  useEffect(() => {
    if (!onMobileHeaderChange) return;
    if (isSettingView) {
      onMobileHeaderChange({
        title: t('profile_setting_menu'),
        onBack: () => setIsSettingView(false),
      });
    } else if (isSecurityView) {
      onMobileHeaderChange({
        title: t('sec_title'),
        onBack: () => {
          setIsSecurityView(false);
          setMessage(null);
        },
      });
    } else if (isEditingView) {
      onMobileHeaderChange({
        title: t('profile_title'),
        onBack: () => {
          setIsEditingView(false);
          setIsEditable(false);
          setMessage(null);
        },
      });
    } else {
      onMobileHeaderChange(null);
    }
    return () => {
      onMobileHeaderChange(null);
    };
  }, [isSettingView, isSecurityView, isEditingView, language, onMobileHeaderChange]);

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
        <div className="hidden md:flex items-center space-x-2 py-3 bg-[var(--wsd-bg)]/95 backdrop-blur-md border-b border-[var(--wsd-hairline)] sticky top-0 z-10 mb-4">
          <button
            onClick={() => {
              setIsEditingView(false);
              setIsEditable(false);
              setMessage(null);
            }}
            aria-label="Back"
            className="p-1.5 -ml-1 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors focus:outline-none cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">{t('profile_title')}</h2>
        </div>

        <div className="w-full max-w-2xl mx-auto">
          <div className="wsd-matte-card rounded-[18px] overflow-hidden">
            <div className="p-5 sm:p-7 border-b border-[var(--wsd-hairline)]">
              <div className="flex items-center space-x-5">
                <div className="relative w-[78px] h-[78px] rounded-full overflow-hidden border border-[var(--wsd-border)] bg-transparent flex-shrink-0">
                  {isUploading ? (
                    <div className="w-full h-full flex items-center justify-center bg-[var(--wsd-bg)]/80">
                      <Loader2 className="w-6 h-6 animate-spin text-[var(--wsd-heading)]" />
                    </div>
                  ) : avatarUrl ? (
                    <img src={avatarUrl} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <UserCircle2 className="w-12 h-12 text-[var(--wsd-text-muted)]" />
                    </div>
                  )}

                  <label className="absolute bottom-0 inset-x-0 h-[20px] bg-black/55 hover:bg-black/75 flex items-center justify-center cursor-pointer transition-colors z-10">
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
                  <h3 className="text-[18px] sm:text-[20px] font-title text-[var(--wsd-heading)] truncate">
                    {displayName}
                  </h3>
                  <p className="text-[13px] font-medium text-[var(--wsd-text-muted)] mt-0.5 font-rajdhani tabular-nums">
                    My ID: {userCode || 'WSD-0810'}
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="p-5 sm:p-7">
              {message && (
                <div
                  className={`mb-5 rounded-xl p-3 text-sm font-medium border ${
                    message.type === 'success'
                      ? 'border-emerald-600/35 text-emerald-700 dark:text-emerald-400'
                      : 'border-rose-500/35 text-rose-600 dark:text-rose-400'
                  } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
                >
                  {getMessageText(message)}
                </div>
              )}

              <h4 className="text-[15px] font-title text-[var(--wsd-heading)] mb-4">
                {t('profile_personal_details')}
              </h4>

              <div className="space-y-4">
                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
                    {t('profile_khmer_name')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t('profile_khmer_name_ph')}
                    className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed font-battambang"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
                    {t('profile_latin_name')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={latinName}
                    onChange={(e) => setLatinName(e.target.value)}
                    placeholder={t('profile_latin_name_ph')}
                    className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed font-rajdhani"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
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
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
                    {t('profile_gender')}
                  </label>
                  <div className="w-full relative">
                    <select
                      disabled={!isEditable}
                      value={gender === 'Female' || gender === 'ស្រី' ? 'Female' : 'Male'}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] outline-none transition-colors appearance-none cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed font-battambang"
                    >
                      <option value="Male" className="bg-[var(--wsd-surface)] text-[var(--wsd-heading)]">
                        {t('profile_gender_male')}
                      </option>
                      <option value="Female" className="bg-[var(--wsd-surface)] text-[var(--wsd-heading)]">
                        {t('profile_gender_female')}
                      </option>
                    </select>
                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--wsd-text-muted)]">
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
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
                    {t('profile_address')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={t('profile_address_ph')}
                    className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed font-battambang"
                  />
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-start gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang sm:pt-2.5">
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
                      className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-text-muted)] placeholder:text-[var(--wsd-text-muted)] outline-none cursor-not-allowed font-rajdhani"
                    />
                    {isEditable && (
                      <p className="mt-1 text-[12px] text-[var(--wsd-text-muted)] font-battambang">
                        {t('profile_email_readonly_note')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-[var(--wsd-text-muted)] font-battambang">
                    {t('profile_phone')}
                  </label>
                  <input
                    disabled={!isEditable}
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder={t('profile_phone_ph')}
                    className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-3.5 py-2.5 text-[14px] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] outline-none transition-colors disabled:opacity-75 disabled:cursor-not-allowed font-rajdhani"
                  />
                </div>
              </div>

              <div className="mt-7 flex justify-end">
                {!isEditable ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setIsEditable(true);
                    }}
                    className="px-7 py-2.5 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl text-[13.5px] font-medium transition-colors flex items-center justify-center min-w-[120px] font-battambang active:scale-[0.98] cursor-pointer"
                  >
                    {t('profile_btn_edit')}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-7 py-2.5 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl text-[14px] font-medium transition-colors disabled:opacity-70 flex items-center justify-center min-w-[140px] font-battambang active:scale-[0.98] cursor-pointer"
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
        <div className="hidden md:flex items-center space-x-2 py-3 bg-[var(--wsd-bg)]/95 backdrop-blur-md border-b border-[var(--wsd-hairline)] sticky top-0 z-10 mb-4">
          <button
            onClick={() => {
              setIsSecurityView(false);
              setMessage(null);
            }}
            className="p-1.5 -ml-1 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors focus:outline-none cursor-pointer"
            aria-label="Back"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">{t('sec_title')}</h2>
        </div>

        <div className="w-full max-w-md mx-auto my-2 sm:my-6 flex flex-col justify-center">
          {message && (
            <div
              className={`mb-4 rounded-xl p-3.5 text-sm font-medium border ${
                message.type === 'success'
                  ? 'border-emerald-600/35 text-emerald-700 dark:text-emerald-400'
                  : 'border-rose-500/35 text-rose-600 dark:text-rose-400'
              } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
            >
              {getMessageText(message)}
            </div>
          )}

          <div className="wsd-matte-card rounded-[18px] p-5 sm:p-6">
            <h3 className="text-center text-[17px] sm:text-[18px] font-title text-[var(--wsd-heading)] mb-4">
              {t('sec_title')}
            </h3>

            <hr className="border-[var(--wsd-hairline)] mb-5" />

            <div className="py-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4 text-[var(--wsd-text-secondary)] shrink-0" />
                  <span className="font-semibold text-[var(--wsd-heading)] text-[14.5px] font-battambang">
                    {t('sec_pwd_label')}
                  </span>
                </div>
                {!isGoogleOnly && hasPasswordIdentity && (
                  <button
                    onClick={() => {
                      resetPasswordModalState();
                      setShowPasswordModal(true);
                    }}
                    className="text-[var(--wsd-heading)] text-[13.5px] font-semibold hover:underline focus:outline-none cursor-pointer"
                  >
                    {t('sec_change_btn')}
                  </button>
                )}
              </div>
              <p className="text-[13px] text-[var(--wsd-text-muted)] mt-1.5 leading-relaxed font-battambang">
                {isGoogleOnly || !hasPasswordIdentity ? t('sec_pwd_google_only_desc') : t('sec_pwd_desc')}
              </p>
            </div>

            <hr className="border-[var(--wsd-hairline)] my-5" />

            <div className="py-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[var(--wsd-text-secondary)] shrink-0" />
                  <span className="font-semibold text-[var(--wsd-heading)] text-[14.5px] font-battambang">
                    {t('sec_pin_label')}
                  </span>
                </div>
                {(hasBalancePin === null || (!hasBalancePin && (isGoogleOnly || !hasPasswordIdentity))) ? (
                  <span className="text-[12px] font-medium text-[var(--wsd-text-muted)] font-battambang">
                    {language === 'en' ? 'Unavailable' : 'មិនអាចកំណត់បាន'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPinFlowMode(hasBalancePin ? 'change' : 'setup');
                    }}
                    className="text-[var(--wsd-heading)] text-[13.5px] font-semibold hover:underline focus:outline-none cursor-pointer"
                  >
                    {hasBalancePin ? t('sec_change_btn') : language === 'en' ? 'Set PIN' : 'កំណត់ PIN'}
                  </button>
                )}
              </div>
              <p className="text-[13px] text-[var(--wsd-text-muted)] mt-1.5 leading-relaxed font-battambang">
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
                <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[var(--wsd-hairline)] flex-shrink-0">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-5 h-5 text-[var(--wsd-heading)]" />
                    <h3 className="text-[16px] font-title text-[var(--wsd-heading)]">
                      {t('sec_modal_pwd_title')}
                    </h3>
                  </div>
                  <button
                    onClick={() => {
                      setShowPasswordModal(false);
                      resetPasswordModalState();
                    }}
                    className="p-2 -mr-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors focus:outline-none cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 sm:p-6 overflow-y-auto">
                  {passwordError && (
                    <div className="mb-4 p-3 border border-rose-500/35 text-rose-600 dark:text-rose-400 rounded-xl text-sm font-medium">
                      {passwordError}
                    </div>
                  )}
                  {reauthNotice && (
                    <div className="mb-4 p-3 border border-emerald-600/35 text-emerald-700 dark:text-emerald-400 rounded-xl text-sm font-medium">
                      {reauthNotice}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--wsd-text-secondary)]">
                        {t('sec_modal_pwd_current')}
                      </label>
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        placeholder={t('sec_modal_pwd_current_ph')}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--wsd-text-secondary)]">
                        {t('sec_modal_pwd_new')}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={password}
                        placeholder={t('sec_modal_pwd_new_ph')}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--wsd-text-secondary)]">
                        {t('sec_modal_pwd_confirm')}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        placeholder={t('sec_modal_pwd_confirm_ph')}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] transition-colors duration-200 focus:outline-none font-rajdhani"
                      />
                    </div>

                    {reauthRequired && (
                      <div className="pt-2 border-t border-[var(--wsd-hairline)] space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-sm font-medium text-[var(--wsd-text-secondary)]">
                            {t('sec_modal_pwd_reauth_nonce_label')}
                          </label>
                          <button
                            type="button"
                            onClick={handleRequestPasswordReauth}
                            disabled={isReauthSending}
                            className="text-[13px] font-medium text-[var(--wsd-heading)] hover:underline disabled:opacity-60 cursor-pointer"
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
                          className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] focus:border-[var(--wsd-accent)] transition-colors duration-200 focus:outline-none font-rajdhani"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handlePasswordChange}
                    disabled={isPasswordLoading || !currentPassword || !password || !confirmPassword}
                    className="w-full mt-6 mb-[max(0.5rem,env(safe-area-inset-bottom))] py-3.5 px-4 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl text-[15px] font-medium active:scale-[0.98] transition-all flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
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
      <div className="w-full max-w-2xl mx-auto pb-20 font-battambang animate-view-enter">
        {/* Desktop Sub-Page Header (Mobile uses integrated top native bar) */}
        <div className="hidden md:flex items-center gap-2 py-3 bg-[var(--wsd-bg)]/95 backdrop-blur-md border-b border-[var(--wsd-hairline)] sticky top-0 z-10 mb-5">
          <button
            type="button"
            onClick={() => setIsSettingView(false)}
            className="p-1.5 -ml-1 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors focus:outline-none cursor-pointer"
            aria-label="Back"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">
            {t('profile_setting_menu')}
          </h2>
        </div>

        <div className="space-y-6">
          {/* Section 1: Visual Appearance Preview Picker */}
          <section className="space-y-2.5">
            <div className="px-1 flex items-center justify-between">
              <span className="text-[12.5px] font-title text-[var(--wsd-text-secondary)]">
                {t('profile_setting_theme_heading')}
              </span>
              <span className="text-[11px] text-[var(--wsd-text-muted)]">
                {currentTheme === 'light' ? t('profile_setting_theme_light') : t('profile_setting_theme_dark')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {/* Light Theme Visual Tile */}
              <button
                type="button"
                onClick={() => setCurrentTheme('light')}
                className={`group text-left rounded-[18px] p-3 border transition-all active:scale-[0.98] cursor-pointer ${
                  currentTheme === 'light'
                    ? 'border-[var(--wsd-accent)] border-[1.5px]'
                    : 'border-[var(--wsd-border)] hover:border-[var(--wsd-accent)]/45'
                }`}
              >
                {/* Mini Light Screen Preview */}
                <div className="w-full aspect-[16/10] rounded-[11px] bg-[#F4F3EE] border border-[#242B29]/12 p-2.5 flex flex-col justify-between overflow-hidden mb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#242B29]/80" />
                      <span className="w-10 h-1.5 rounded-full bg-[#242B29]/65" />
                    </div>
                    <span className="w-2 h-2 rounded-full border border-[#242B29]/30" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="h-4 rounded-[5px] border border-[#242B29]/15 px-1.5 flex items-center justify-between">
                      <span className="w-8 h-1 rounded-full bg-[#242B29]/45" />
                      <span className="w-4 h-1 rounded-full bg-[#242B29]/75" />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="h-3.5 rounded-[4px] border border-[#242B29]/12" />
                      <div className="h-3.5 rounded-[4px] border border-[#242B29]/12" />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <Sun className="w-4 h-4 text-[var(--wsd-heading)] shrink-0" strokeWidth={1.8} />
                    <span className="text-[13.5px] font-medium text-[var(--wsd-heading)]">
                      {t('profile_setting_theme_light')}
                    </span>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'light'
                        ? 'border-[var(--wsd-accent)]'
                        : 'border-[var(--wsd-border)]'
                    }`}
                  >
                    {currentTheme === 'light' && (
                      <span className="w-2 h-2 rounded-full bg-[var(--wsd-accent)]" />
                    )}
                  </span>
                </div>
              </button>

              {/* Dark Theme Visual Tile */}
              <button
                type="button"
                onClick={() => setCurrentTheme('dark')}
                className={`group text-left rounded-[18px] p-3 border transition-all active:scale-[0.98] cursor-pointer ${
                  currentTheme === 'dark'
                    ? 'border-[var(--wsd-accent)] border-[1.5px]'
                    : 'border-[var(--wsd-border)] hover:border-[var(--wsd-accent)]/45'
                }`}
              >
                {/* Mini Dark Screen Preview */}
                <div className="w-full aspect-[16/10] rounded-[11px] bg-[#111514] border border-white/15 p-2.5 flex flex-col justify-between overflow-hidden mb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#E2E6E4]/85" />
                      <span className="w-10 h-1.5 rounded-full bg-[#E2E6E4]/65" />
                    </div>
                    <span className="w-2 h-2 rounded-full border border-white/30" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="h-4 rounded-[5px] border border-white/15 px-1.5 flex items-center justify-between">
                      <span className="w-8 h-1 rounded-full bg-white/40" />
                      <span className="w-4 h-1 rounded-full bg-[#E2E6E4]/80" />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="h-3.5 rounded-[4px] border border-white/12" />
                      <div className="h-3.5 rounded-[4px] border border-white/12" />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <Moon className="w-4 h-4 text-[var(--wsd-heading)] shrink-0" strokeWidth={1.8} />
                    <span className="text-[13.5px] font-medium text-[var(--wsd-heading)]">
                      {t('profile_setting_theme_dark')}
                    </span>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'dark'
                        ? 'border-[var(--wsd-accent)]'
                        : 'border-[var(--wsd-border)]'
                    }`}
                  >
                    {currentTheme === 'dark' && (
                      <span className="w-2 h-2 rounded-full bg-[var(--wsd-accent)]" />
                    )}
                  </span>
                </div>
              </button>
            </div>
          </section>

          {/* Section 2: Unified General Preferences List */}
          <section className="space-y-2.5">
            <div className="px-1">
              <span className="text-[12.5px] font-title text-[var(--wsd-text-secondary)]">
                {language === 'en' ? 'Preferences' : 'ការកំណត់ទូទៅ'}
              </span>
            </div>

            <div className="wsd-matte-card rounded-[18px] overflow-hidden divide-y divide-[var(--wsd-hairline)]">
              {/* Inline Segmented Language Selector */}
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Globe className="w-[18px] h-[18px] text-[var(--wsd-text-secondary)] shrink-0 stroke-[1.75]" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-[var(--wsd-heading)] leading-snug">
                      {t('profile_setting_lang_heading')}
                    </p>
                    <p className="text-[11.5px] text-[var(--wsd-text-muted)] truncate mt-0.5">
                      {language === 'km' ? 'ភាសាខ្មែរ (លំនាំដើម)' : 'English Interface'}
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center p-0.5 rounded-xl border border-[var(--wsd-border)] shrink-0">
                  <button
                    type="button"
                    onClick={() => setLanguage('km')}
                    className={`px-3 py-1 rounded-[9px] text-xs font-medium transition-colors cursor-pointer ${
                      language === 'km'
                        ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                        : 'text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
                    }`}
                  >
                    ខ្មែរ
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`px-3 py-1 rounded-[9px] text-xs font-rajdhani font-semibold transition-colors cursor-pointer ${
                      language === 'en'
                        ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)]'
                        : 'text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              {/* Notification Sound Toggle Row */}
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Volume2 className="w-[18px] h-[18px] text-[var(--wsd-text-secondary)] shrink-0 stroke-[1.75]" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-[var(--wsd-heading)] leading-snug">
                      {language === 'en' ? 'Notification Sound' : 'សម្លេងជូនដំណឹង'}
                    </p>
                    <p className="text-[11.5px] text-[var(--wsd-text-muted)] truncate mt-0.5">
                      {language === 'en'
                        ? 'Subtle tone when saving records'
                        : 'បន្លឺសម្លេងតិចៗពេលរក្សាទុកទិន្នន័យ'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={isSoundEnabled}
                  aria-label="Toggle notification sound"
                  onClick={() => {
                    const next = sound.toggle();
                    setIsSoundEnabled(next);
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    isSoundEnabled ? 'bg-[var(--wsd-accent)]' : 'bg-black/15 dark:bg-white/15'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#111514] transition duration-200 ease-in-out ${
                      isSoundEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Section 3: App Version Metadata */}
          <section className="space-y-2.5">
            <div className="px-1">
              <span className="text-[12.5px] font-title text-[var(--wsd-text-secondary)]">
                {language === 'en' ? 'Application' : 'កម្មវិធី'}
              </span>
            </div>

            <div className="wsd-matte-card rounded-[18px] px-4 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Info className="w-[18px] h-[18px] text-[var(--wsd-text-secondary)] shrink-0 stroke-[1.75]" />
                <span className="text-[14px] font-medium text-[var(--wsd-heading)]">
                  {language === 'en' ? 'App Version' : 'កំណែកម្មវិធី'}
                </span>
              </div>
              <span className="font-rajdhani text-xs font-semibold text-[var(--wsd-text-muted)] tracking-wide">
                Version 1.2.0
              </span>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const isAdmin = userRole === 'admin';

  const renderAppSystemMenuItems = () => (
    <div className="divide-y divide-[var(--wsd-hairline)]">
      <button
        onClick={() => setIsAboutModalOpen(true)}
        className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
      >
        <div className="flex items-center gap-3.5">
          <Info className="w-[18px] h-[18px] text-cyan-600 dark:text-cyan-400 stroke-[1.85]" />
          <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
            {t('profile_about')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
      </button>

      <button
        onClick={onLogout}
        className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-rose-500/[0.05] active:bg-rose-500/[0.08] transition-colors text-left group cursor-pointer"
      >
        <div className="flex items-center gap-3.5">
          <LogOut className="w-[18px] h-[18px] text-rose-600 dark:text-rose-400 stroke-[1.75]" />
          <span className="text-[14px] font-medium text-rose-600 dark:text-rose-400 font-battambang">
            {t('profile_logout')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-rose-400/70 group-hover:translate-x-0.5 transition-transform" />
      </button>
    </div>
  );

  return (
    <div className={`w-full ${isAdmin ? 'max-w-5xl' : 'max-w-3xl'} mx-auto pb-16 font-battambang transition-colors duration-200`}>
      <div className={isAdmin ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-start' : 'w-full'}>
        <div className={isAdmin ? 'lg:col-span-7 xl:col-span-7 space-y-4' : 'w-full space-y-4'}>
          {/* Group 1: Profile Identity + Balance Card */}
          <div className="space-y-3.5">
            <div className="wsd-matte-card rounded-[18px] overflow-hidden">
              <div className="p-4 sm:p-5 flex items-center gap-4">
                <div className="relative w-[64px] h-[64px] sm:w-[72px] sm:h-[72px] rounded-full overflow-hidden border border-[var(--wsd-border)] flex-shrink-0 bg-transparent">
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

                  <label className="absolute bottom-0 inset-x-0 h-5 bg-black/55 hover:bg-black/75 flex items-center justify-center cursor-pointer transition-colors">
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
                  <h2 className="text-[18px] sm:text-xl font-title text-[var(--wsd-heading)] leading-snug truncate">
                    {displayName}
                  </h2>
                  <p className="text-xs sm:text-[13px] font-medium text-[var(--wsd-text-muted)] mt-0.5 font-rajdhani tabular-nums">
                    ID: {userCode || 'WSD-0810'}
                  </p>
                </div>
              </div>

              {message && (
                <div className="px-4 pb-4 sm:px-5">
                  <div
                    className={`rounded-xl p-3 text-sm font-medium border ${
                      message.type === 'success'
                        ? 'border-emerald-600/35 text-emerald-700 dark:text-emerald-400'
                        : 'border-rose-500/35 text-rose-600 dark:text-rose-400'
                    } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}
                  >
                    {getMessageText(message)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Group 2: Account & Preferences */}
          <div className="wsd-matte-card rounded-[18px] overflow-hidden divide-y divide-[var(--wsd-hairline)]">
            <button
              onClick={() => setIsEditingView(true)}
              className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <User className="w-[18px] h-[18px] text-sky-600 dark:text-sky-400 stroke-[1.85]" />
                <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                  {t('profile_account_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              onClick={() => setIsSecurityView(true)}
              className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <ShieldCheck className="w-[18px] h-[18px] text-emerald-600 dark:text-emerald-400 stroke-[1.85]" />
                <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                  {t('profile_security_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              onClick={() => setIsSettingView(true)}
              className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <Settings className="w-[18px] h-[18px] text-indigo-600 dark:text-indigo-400 stroke-[1.85]" />
                <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                  {t('profile_setting_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>

          {/* Group 3: Management Tools */}
          <div className="space-y-2">
            <div className="px-1">
              <span className="text-[12.5px] font-title text-[var(--wsd-text-secondary)]">
                {t('profile_mgmt_heading')}
              </span>
            </div>
            <div className="wsd-matte-card rounded-[18px] overflow-hidden divide-y divide-[var(--wsd-hairline)]">
              {onReports && (
                <button
                  onClick={onReports}
                  className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <BarChart3 className="w-[18px] h-[18px] text-teal-600 dark:text-teal-400 stroke-[1.85]" />
                    <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                      {t('nav_reports')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {(userRole === 'admin' || actualRole === 'admin') && onInvitationLetter && (
                <button
                  onClick={onInvitationLetter}
                  className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <FileText className="w-[18px] h-[18px] text-amber-600 dark:text-amber-400 stroke-[1.85]" />
                    <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                      {language === 'en' ? 'Invitation Letter' : 'លិខិតអញ្ជើញ'}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {onCertificates && (
                <button
                  onClick={onCertificates}
                  className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <FileText className="w-[18px] h-[18px] text-orange-600 dark:text-orange-400 stroke-[1.85]" />
                    <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                      {t('profile_certificates')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {(userRole === 'admin' || actualRole === 'admin') && onManageUsers && (
                <button
                  onClick={onManageUsers}
                  className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <Shield className="w-[18px] h-[18px] text-violet-600 dark:text-violet-400 stroke-[1.85]" />
                    <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                      {language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}

              {userRole === 'admin' && (
                <button
                  onClick={() => setShowBackupModal(true)}
                  className="w-full min-h-[52px] flex items-center justify-between px-4 sm:px-5 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04] dark:active:bg-white/[0.05] transition-colors text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3.5">
                    <Database className="w-[18px] h-[18px] text-blue-600 dark:text-blue-400 stroke-[1.85]" />
                    <span className="text-[14px] font-medium text-[var(--wsd-heading)] font-battambang">
                      {language === 'en' ? 'Data Backup' : 'បម្រុងទុកទិន្នន័យ'}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                </button>
              )}
            </div>
          </div>

          {/* Group 4: App System & Logout (mobile / non-admin) */}
          <div className={isAdmin ? 'lg:hidden wsd-matte-card rounded-[18px] overflow-hidden' : 'wsd-matte-card rounded-[18px] overflow-hidden'}>
            {renderAppSystemMenuItems()}
          </div>
        </div>

        {isAdmin && (
          <div className="hidden lg:flex lg:flex-col gap-4 lg:col-span-5 xl:col-span-5">
            <div className="wsd-matte-card rounded-[18px] overflow-hidden">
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
            className="fixed inset-0 bg-black/55 backdrop-blur-sm z-[100] flex items-end sm:items-center justify-center sm:p-4 font-battambang"
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--wsd-surface)] transition-colors duration-200 rounded-t-[24px] sm:rounded-[20px] w-full sm:max-w-md max-h-[88dvh] flex flex-col border-t sm:border border-[var(--wsd-border)] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
                <span className="w-10 h-1 rounded-full bg-[var(--wsd-border)]" />
              </div>
              <div className="px-5 py-3.5 sm:py-4 border-b border-[var(--wsd-hairline)] flex items-center justify-between flex-shrink-0">
                <h3 className="text-[16px] font-title text-[var(--wsd-heading)]">
                  {t('about_tab_info')}
                </h3>
                <button
                  onClick={() => setIsAboutModalOpen(false)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 flex flex-col overflow-y-auto space-y-4">
                <div className="flex flex-col items-center text-center">
                  <div className="mb-2.5 flex items-center justify-center flex-shrink-0">
                    <Info className="w-9 h-9 text-[var(--wsd-heading)]" strokeWidth={1.75} />
                  </div>
                  <h3 className="text-lg font-title text-[var(--wsd-heading)] mb-1">
                    {t('app_title')}
                  </h3>
                  <p className="text-[var(--wsd-text-muted)] text-xs mb-4 font-rajdhani">
                    {t('about_version')} 1.2.0
                  </p>

                  <div className="w-full text-left space-y-3.5 border-t border-[var(--wsd-hairline)] pt-4">
                    <div>
                      <p className="text-[12px] text-[var(--wsd-text-muted)] font-medium mb-1">
                        {t('about_purpose')}
                      </p>
                      <p className="text-[13.5px] text-[var(--wsd-text)] leading-relaxed">
                        {t('about_purpose_desc')}
                      </p>
                    </div>
                    <div className="h-px bg-[var(--wsd-hairline)] w-full" />
                    <div>
                      <p className="text-[12px] text-[var(--wsd-text-muted)] font-medium mb-1">
                        {t('about_dev')}
                      </p>
                      <p className="text-[15px] font-title text-[var(--wsd-heading)]">
                        សុវណ្ណសរោ រីម រ៉ាវី
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    onClick={() => setIsAboutModalOpen(false)}
                    className="w-full h-11 px-4 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] active:scale-[0.98] text-[var(--wsd-accent-fg)] rounded-xl text-[14px] font-medium transition-all cursor-pointer"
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
