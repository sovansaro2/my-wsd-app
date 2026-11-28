import React from 'react';
import { motion, AnimatePresence } from 'motion/react';

import { useState, useEffect, useRef } from 'react';
import { LogOut, Camera, UserCircle2, KeyRound, Loader2, Save, ChevronRight, ArrowLeft, FileText, BarChart3, Globe, Palette, Info, X, Copy, ShieldCheck, Check, User, Sun, Moon, Mail, Phone, ExternalLink, Send, Shield, Settings, HardDrive, Smartphone, Download, Share, CheckCircle2, AlertCircle, Database, Volume2, VolumeX, Terminal, Landmark } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import SystemLogs from './SystemLogs';
import PinPad from './PinPad';
import FinancialOverviewCard from './FinancialOverviewCard';
import DataBackupModal from './DataBackupModal';
import CustomDatePicker from './ui/CustomDatePicker';
import Button from './ui/Button';
import { api } from '../lib/apiClient';
import { systemLogger } from '../lib/logger';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { useFontSize } from '../contexts/FontSizeContext';
import { sound, playSuccessSound, playFailSound } from '../lib/sound';

interface AccountProfileProps {
  userRole?: 'admin' | 'user' | null;
  actualRole?: 'admin' | 'user' | null;
  currentUser?: any;
  onUpdateCurrentUser?: (user: any) => void;
  onViewModeChange?: (mode: 'admin' | 'user') => void;
  onLogout: () => void;
  initialSystemLogsOpen?: boolean;
  onClearInitialSystemLogsOpen?: () => void;
  
  onManageFinancials?: () => void;
  onManageNameLists?: () => void;
  onManageUsers?: () => void;
  onCertificates?: () => void;
  onReports?: () => void;
  onHistory?: () => void;
}

export default function AccountProfile({ 
  userRole, 
  actualRole, 
  currentUser,
  onUpdateCurrentUser,
  onViewModeChange, 
  onLogout, 
  initialSystemLogsOpen,
  onClearInitialSystemLogsOpen,
  onManageFinancials, 
  onManageNameLists, 
  onManageUsers, 
  onCertificates,
  onReports,
  onHistory
}: AccountProfileProps) {
  const { language, setLanguage, t } = useLanguage();
  const { fontSize, setFontSize } = useFontSize();

  const getInitialProfile = () => {
    if (currentUser) return currentUser;
    try {
      const saved = localStorage.getItem('cached_user_profile');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  };
  const cachedProfile = getInitialProfile();

  const [showBackupModal, setShowBackupModal] = useState(false);
  const [userId, setUserId] = useState<string | null>(cachedProfile?.id || null);
  const [userKey, setUserKey] = useState<string | null>(cachedProfile?.id || null);
  const [fullName, setFullName] = useState(cachedProfile?.full_name || '');
  const [latinName, setLatinName] = useState(cachedProfile?.latin_name || '');
  const [password, setPassword] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(cachedProfile?.avatar_url || '');

  const [familyName, setFamilyName] = useState(cachedProfile?.family_name || '');
  const [givenName, setGivenName] = useState(cachedProfile?.given_name || '');
  const [gender, setGender] = useState(cachedProfile?.gender || 'Male');
  const [dateOfBirth, setDateOfBirth] = useState(cachedProfile?.date_of_birth || '');
  const [address, setAddress] = useState(cachedProfile?.address || '');
  const [phoneNumber, setPhoneNumber] = useState(cachedProfile?.phone_number || '');
  const [email, setEmail] = useState(cachedProfile?.email || '');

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
  const [userCode, setUserCode] = useState(cachedProfile?.user_code || initialDobCode || (cachedProfile?.id ? `WSD-${cachedProfile.id.replace(/-/g, '').substring(0, 4).toUpperCase()}` : 'WSD-0810'));

  const [hasBalancePin, setHasBalancePin] = useState(!!cachedProfile?.has_balance_pin);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [pinSetupStep, setPinSetupStep] = useState<'verify_current' | 'enter_new' | 'confirm_new' | 'forgot_pin_verify'>('enter_new');
  const [authPassword, setAuthPassword] = useState('');
  const [tempNewPin, setTempNewPin] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [pinSetupError, setPinSetupError] = useState('');
  const [isPinSettingLoading, setIsPinSettingLoading] = useState(false);
  
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isEditingView, setIsEditingView] = useState(false);
  const [isEditable, setIsEditable] = useState(false);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [aboutModalTab, setAboutModalTab] = useState<'about' | 'introduced'>('about');
  const [introducedPlatformTab, setIntroducedPlatformTab] = useState<'android' | 'ios'>('android');
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [isInstallingPWA, setIsInstallingPWA] = useState(false);
  const [isPwaLinkCopied, setIsPwaLinkCopied] = useState(false);
  const [isSettingView, setIsSettingView] = useState(() => {
    try {
      return localStorage.getItem('account_subview') === 'settings';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      if (isSettingView) {
        localStorage.setItem('account_subview', 'settings');
      } else {
        localStorage.removeItem('account_subview');
      }
    } catch {}
  }, [isSettingView]);

  const isProfileIncomplete = !dateOfBirth || !phoneNumber || !address;
  
  const displayName = language === 'en' 
    ? (latinName || fullName || 'Wat Snay Duoc') 
    : (fullName || latinName || 'វត្តស្នាយដួច');
  const [isSystemLogsView, setIsSystemLogsView] = useState(false);

  useEffect(() => {
    if (initialSystemLogsOpen) {
      setIsSystemLogsView(true);
      onClearInitialSystemLogsOpen?.();
    }
  }, [initialSystemLogsOpen, onClearInitialSystemLogsOpen]);
  const [isCopied, setIsCopied] = useState(false);
  const { theme: currentTheme, setTheme: setCurrentTheme } = useTheme();
  
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [isSecurityView, setIsSecurityView] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [isPasswordLoading, setIsPasswordLoading] = useState(false);

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailError, setEmailError] = useState('');
  const [isEmailLoading, setIsEmailLoading] = useState(false);

  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [newPhoneInput, setNewPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [isPhoneLoading, setIsPhoneLoading] = useState(false);

  const [showAdminContactModal, setShowAdminContactModal] = useState(false);
  const [isAdminContactCopied, setIsAdminContactCopied] = useState(false);
  const [clearStorageStatus, setClearStorageStatus] = useState<'idle' | 'confirm' | 'success'>('idle');
  const [storageUsage, setStorageUsage] = useState(systemLogger.getStorageUsage());
  const [isSoundEnabled, setIsSoundEnabled] = useState(sound.isEnabled());

  const handlePasswordChange = async () => {
    if (password.length < 6) {
      setPasswordError(t('sec_modal_pwd_err_len'));
      return;
    }
    if (password !== confirmPassword) {
      setPasswordError(t('sec_modal_pwd_err_match'));
      return;
    }
    
    try {
      setIsPasswordLoading(true);
      setPasswordError('');
      await api.updateProfile({ password });
      setShowPasswordModal(false);
      setPassword('');
      setConfirmPassword('');
      setMessage({ type: 'success', key: 'sec_modal_pwd_success' });
    } catch (err: any) {
      setPasswordError(err.message || t('sec_modal_pwd_err_fail'));
    } finally {
      setIsPasswordLoading(false);
    }
  };

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmailInput || !newEmailInput.includes('@')) {
      setEmailError(t('sec_modal_email_err_invalid'));
      return;
    }
    try {
      setIsEmailLoading(true);
      setEmailError('');
      await api.updateProfile({ email: newEmailInput.trim() });
      setEmail(newEmailInput.trim());
      setShowEmailModal(false);
      setMessage({ type: 'success', key: 'sec_modal_email_success' });
    } catch (err: any) {
      setEmailError(err.message || t('sec_modal_email_err_fail'));
    } finally {
      setIsEmailLoading(false);
    }
  };

  const handlePhoneChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhoneInput.trim()) {
      setPhoneError(t('sec_modal_phone_err_req'));
      return;
    }
    try {
      setIsPhoneLoading(true);
      setPhoneError('');
      await api.updateProfile({ phone_number: newPhoneInput.trim() });
      setPhoneNumber(newPhoneInput.trim());
      setShowPhoneModal(false);
      setMessage({ type: 'success', key: 'sec_modal_phone_success' });
    } catch (err: any) {
      setPhoneError(err.message || t('sec_modal_phone_err_fail'));
    } finally {
      setIsPhoneLoading(false);
    }
  };

  const [message, setMessage] = useState<{ type: 'success' | 'error', text?: string, key?: string } | null>(null);

  const getMessageText = (msg: { type: 'success' | 'error', text?: string, key?: string } | null) => {
    if (!msg) return '';
    if (msg.key) return t(msg.key as any);
    return msg.text || '';
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (clearStorageStatus === 'success') {
      playSuccessSound();
    }
  }, [clearStorageStatus]);

  
  const handlePinSetupComplete = async (pin: string) => {
    if (pinSetupStep === 'verify_current') {
      try {
        setIsPinSettingLoading(true);
        setPinSetupError('');
        await api.verifyBalancePin(pin);
        setCurrentPin(pin);
        setPinSetupStep('enter_new');
      } catch (err: any) {
        setPinSetupError(err.message || t('sec_modal_pin_err_incorrect'));
      } finally {
        setIsPinSettingLoading(false);
      }
    } else if (pinSetupStep === 'enter_new') {
      setTempNewPin(pin);
      setPinSetupStep('confirm_new');
    } else if (pinSetupStep === 'confirm_new') {
      if (pin !== tempNewPin) {
        setPinSetupError(t('sec_modal_pin_err_match'));
        setPinSetupStep('enter_new');
        setTempNewPin('');
        return;
      }
      
      try {
        setIsPinSettingLoading(true);
        setPinSetupError('');
        
        if (currentPin) {
          await api.updateBalancePin(pin, currentPin);
        } else if (authPassword) {
          await api.resetBalancePin(pin, authPassword);
        } else {
          await api.updateBalancePin(pin);
        }
        
        setHasBalancePin(true);
        setShowPinSetup(false);
        setMessage({ type: 'success', key: 'sec_modal_pin_success' });
        setAuthPassword('');
        setCurrentPin('');
      } catch (err: any) {
        setPinSetupError(err.message || t('sec_modal_pin_err_fail'));
      } finally {
        setIsPinSettingLoading(false);
      }
    }
  };

  const fetchProfile = async () => {
    try {
      const profile = await api.getMe();
      if (!profile) return;
      
      setUserId(profile.id);
      setUserKey(profile.id);
      
      setFullName(profile.full_name || '');
      setLatinName(profile.latin_name || '');
      setFamilyName(profile.family_name || '');
      setGivenName(profile.given_name || '');
      setGender(profile.gender || 'Male');
      setDateOfBirth(profile.date_of_birth || '');
      setAddress(profile.address || '');
      setPhoneNumber(profile.phone_number || '');
      setEmail(profile.email || '');
      const dobCode = generateUserCodeFromDob(profile.date_of_birth);
      setUserCode(profile.user_code || dobCode || (profile.id ? `WSD-${profile.id.replace(/-/g, '').substring(0, 4).toUpperCase()}` : 'WSD-0810'));

      setHasBalancePin(!!profile.has_balance_pin);
      setAvatarUrl(profile.avatar_url || '');

      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(profile));
      } catch {}
      onUpdateCurrentUser?.(profile);
    } catch (error) {
      console.log('Could not fetch profile in background:', error);
    } finally {
      setIsLoading(false);
    }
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
      const combinedFullName = [familyName.trim(), givenName.trim()].filter(Boolean).join(' ') || fullName.trim();
      const generatedDobCode = generateUserCodeFromDob(dateOfBirth);
      const updates: any = {
        full_name: fullName.trim() || combinedFullName,
        latin_name: latinName.trim() || null,
        family_name: familyName.trim() || null,
        given_name: givenName.trim() || null,
        gender: gender,
        date_of_birth: dateOfBirth && dateOfBirth.trim() !== '' ? dateOfBirth.trim() : null,
        address: address.trim() || null,
        phone_number: phoneNumber.trim() || null,
        email: email.trim() || null,
        user_code: generatedDobCode || userCode || null
      };

      if (password && password.trim() !== '') {
        updates.password = password;
      }
      
      const res = await api.updateProfile(updates);

      if (res) {
        if (res.full_name) {
          setFullName(res.full_name);
        } else if (combinedFullName) {
          setFullName(combinedFullName);
        }
        if (res.latin_name !== undefined) setLatinName(res.latin_name || '');
        if (res.family_name !== undefined) setFamilyName(res.family_name || '');
        if (res.given_name !== undefined) setGivenName(res.given_name || '');
        if (res.date_of_birth !== undefined) setDateOfBirth(res.date_of_birth || '');
        if (res.gender) setGender(res.gender);
        if (res.phone_number !== undefined) setPhoneNumber(res.phone_number || '');
        if (res.address !== undefined) setAddress(res.address || '');
        if (res.user_code !== undefined) {
          setUserCode(res.user_code || 'WSD-0810');
        } else if (generatedDobCode) {
          setUserCode(generatedDobCode);
        }
      }

      setMessage({ type: 'success', key: 'profile_save_success' });
      setIsEditable(false);
      setPassword('');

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
        <div className="flex items-center space-x-3 p-4 bg-white dark:bg-[#10252C] border-b border-[#EAE6DC] dark:border-teal-900/40 sticky top-0 z-10 -mx-3.5 sm:mx-0 px-4 sm:px-4">
          <button 
            onClick={() => {
              setIsEditingView(false);
              setIsEditable(false);
              setMessage(null);
            }}
            className="p-2 -ml-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-700 dark:text-slate-300 transition-colors focus:outline-none"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h2 className="text-lg text-gray-900 dark:text-white font-battambang">{t('profile_title')}</h2>
        </div>

        <div className="sm:p-6 w-full max-w-2xl mx-auto my-2 sm:my-0">
          <div className="bg-white dark:bg-[#10252C] -mx-3.5 sm:mx-0 rounded-none sm:rounded-2xl border-y sm:border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden">
            <div className="p-5 sm:p-8 border-b border-[#EAE6DC] dark:border-teal-900/40">
              <div className="flex items-center space-x-6">
                <div className="relative w-[88px] h-[88px] rounded-full overflow-hidden border border-gray-200 dark:border-slate-700 bg-gray-100 dark:bg-slate-800 flex-shrink-0 group">
                  {isUploading ? (
                    <div className="w-full h-full flex items-center justify-center bg-white/80 dark:bg-[#10252C]/80">
                      <Loader2 className="w-6 h-6 animate-spin text-[#163F48] dark:text-[#E2BD42]" />
                    </div>
                  ) : avatarUrl ? (
                    <img src={avatarUrl} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-zinc-100 dark:bg-slate-800">
                      <UserCircle2 className="w-12 h-12 text-zinc-300" />
                    </div>
                  )}
                  
                  <label className="absolute bottom-0 inset-x-0 h-[19px] bg-slate-900/45 hover:bg-slate-900/60 flex items-center justify-center cursor-pointer transition-colors z-10">
                    <Camera className="w-3 h-3 text-white drop-shadow-sm stroke-[2]" />
                    <input type="file" className="hidden" accept="image/*" onChange={handleImageUpload} disabled={isUploading} />
                  </label>
                </div>
                
                <div className="flex-1 min-w-0">
                  <h3 className="text-[20px] sm:text-[22px] font-normal text-gray-900 dark:text-white font-title">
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
                <div className={`mb-6 rounded-lg p-3 sm:p-4 text-sm font-medium border ${
                  message.type === 'success' 
                    ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:border-green-900/60 dark:text-green-400' 
                    : 'bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:border-red-900/60 dark:text-red-400'
                } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}>
                  {getMessageText(message)}
                </div>
              )}

              {isProfileIncomplete && (
                <div className="mb-6 flex items-start gap-2.5 p-3.5 rounded-xl border border-amber-200/80 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-900/60 text-amber-700 dark:text-amber-400 text-[13.5px] font-battambang">
                  <AlertCircle className="w-5 h-5 shrink-0 text-amber-500 stroke-[2.5] mt-0.5" />
                  <span className="leading-relaxed">
                    {t('profile_unverified_desc')}
                  </span>
                </div>
              )}
              
              <h4 className="text-[16px] text-gray-900 dark:text-white mb-6 font-battambang">{t('profile_personal_details')}</h4>
              
              <div className="space-y-4">
                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_khmer_name')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="text" value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={t('profile_khmer_name_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_latin_name')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="text" value={latinName}
                      onChange={(e) => setLatinName(e.target.value)}
                      placeholder={t('profile_latin_name_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-rajdhani"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_family_name')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="text" value={familyName}
                      onChange={(e) => setFamilyName(e.target.value)}
                      placeholder={t('profile_family_name_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_given_name')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="text" value={givenName}
                      onChange={(e) => setGivenName(e.target.value)}
                      placeholder={t('profile_given_name_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_dob')}</label>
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
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_gender')}</label>
                  <div className="w-full relative">
                    <select disabled={!isEditable} value={gender === 'Female' || gender === 'ស្រី' ? 'Female' : 'Male'}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white focus:border-[#163F48] outline-none transition-colors appearance-none cursor-pointer disabled:cursor-not-allowed font-battambang"
                    >
                      <option value="Male" className="bg-white dark:bg-[#10252C] text-gray-800 dark:text-white">{t('profile_gender_male')}</option>
                      <option value="Female" className="bg-white dark:bg-[#10252C] text-gray-800 dark:text-white">{t('profile_gender_female')}</option>
                    </select>
                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_address')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="text" value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder={t('profile_address_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-battambang"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_email')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="email" value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('profile_email_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-rajdhani"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:grid sm:grid-cols-[130px_1fr] sm:items-center gap-1.5 sm:gap-4">
                  <label className="text-[13px] text-gray-400 dark:text-slate-400 font-battambang">{t('profile_phone')}</label>
                  <div className="w-full">
                    <input disabled={!isEditable} type="tel" value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder={t('profile_phone_ph')}
                      className="w-full rounded-md border border-gray-200 dark:border-slate-700 bg-transparent px-3.5 py-2.5 text-[14px] text-gray-700 dark:text-white placeholder:text-gray-400 focus:border-[#163F48] outline-none transition-colors disabled:cursor-not-allowed font-rajdhani"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-8 flex justify-end">
                {!isEditable ? (
                  <button 
                    type="button" 
                    onClick={(e) => { e.preventDefault(); setIsEditable(true); }}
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
        <div className="flex items-center space-x-3 p-4 bg-white dark:bg-[#10252C] border-b border-[#EAE6DC] dark:border-teal-900/40 sticky top-0 z-10 -mx-3.5 sm:mx-0 px-4 sm:px-4">
          <button 
            onClick={() => {
              setIsSecurityView(false);
              setMessage(null);
            }}
            className="p-2 -ml-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-700 dark:text-slate-300 transition-colors focus:outline-none"
            aria-label="Back"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h2 className="text-lg font-medium text-gray-900 dark:text-white font-battambang">{t('sec_title')}</h2>
        </div>

        <div className="sm:p-6 w-full max-w-md mx-auto my-2 sm:my-auto flex flex-col justify-center">
          {message && (
            <div className={`mb-4 -mx-3.5 sm:mx-0 rounded-none sm:rounded-xl p-3.5 text-sm font-medium border-y sm:border ${
              message.type === 'success' 
                ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:text-green-400 dark:border-green-800' 
                : 'bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800'
            } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}>
              {getMessageText(message)}
            </div>
          )}

          <div className="bg-white dark:bg-[#10252C] -mx-3.5 sm:mx-0 rounded-none sm:rounded-2xl border-y sm:border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-8">
            
            <h3 className="text-center text-[19px] sm:text-[21px] font-semibold text-gray-900 dark:text-white mb-5 font-battambang">
              {t('sec_title')}
            </h3>
            
            <hr className="border-[#EAE6DC] dark:border-teal-900/40 mb-5" />

            <div className="py-1">
              <div className="flex items-center gap-1.5">
                <span className="text-red-500 font-bold text-sm leading-none">*</span>
                <span className="font-semibold text-gray-800 dark:text-slate-100 text-[15px] font-battambang">{t('sec_pwd_label')}</span>
                <button
                  onClick={() => {
                    setPassword('');
                    setConfirmPassword('');
                    setPasswordError('');
                    setShowPasswordModal(true);
                  }}
                  className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14.5px] ml-2 font-normal hover:underline focus:outline-none"
                >
                  {t('sec_change_btn')}
                </button>
              </div>
              <p className="text-[13.5px] text-gray-600 dark:text-slate-400 mt-1.5 leading-relaxed font-battambang">
                {t('sec_pwd_desc')}
              </p>
            </div>

            <hr className="border-[#EAE6DC] dark:border-teal-900/40 my-4" />

            <div className="py-1">
              <div className="flex items-center gap-1.5">
                <span className="text-red-500 font-bold text-sm leading-none">*</span>
                <span className="font-semibold text-gray-800 dark:text-slate-100 text-[15px] font-battambang">{t('sec_pin_label')}</span>
                <button
                  onClick={() => {
                    if (hasBalancePin) {
                      setPinSetupStep('verify_current');
                    } else {
                      setPinSetupStep('enter_new');
                    }
                    setTempNewPin('');
                    setCurrentPin('');
                    setPinSetupError('');
                    setShowPinSetup(true);
                  }}
                  className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14.5px] ml-2 font-normal hover:underline focus:outline-none"
                >
                  {t('sec_change_btn')}
                </button>
              </div>
              <p className="text-[13.5px] text-gray-600 dark:text-slate-400 mt-1.5 leading-relaxed font-battambang">
                {t('sec_pin_desc')}
              </p>
            </div>

            <hr className="border-[#EAE6DC] dark:border-teal-900/40 my-4" />

            <div className="py-1">
              <div className="flex items-center gap-1.5">
                <span className="text-red-500 font-bold text-sm leading-none">*</span>
                <span className="font-semibold text-gray-800 dark:text-slate-100 text-[15px] font-battambang">{t('sec_email_label')}</span>
                <button
                  onClick={() => {
                    setNewEmailInput(email || '');
                    setEmailError('');
                    setShowEmailModal(true);
                  }}
                  className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14.5px] ml-2 font-normal hover:underline focus:outline-none cursor-pointer"
                >
                  {t('sec_change_btn')}
                </button>
              </div>
              <p className="text-[14px] text-gray-700 dark:text-slate-300 mt-1.5 font-rajdhani font-medium break-all">
                {email || '—'}
              </p>
            </div>

            <hr className="border-[#EAE6DC] dark:border-teal-900/40 my-4" />

            <div className="py-1">
              <div className="flex items-center gap-1.5">
                <span className="text-red-500 font-bold text-sm leading-none">*</span>
                <span className="font-semibold text-gray-800 dark:text-slate-100 text-[15px] font-battambang">{t('sec_phone_label')}</span>
                <button
                  onClick={() => {
                    setNewPhoneInput(phoneNumber || '');
                    setPhoneError('');
                    setShowPhoneModal(true);
                  }}
                  className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] text-[14.5px] ml-2 font-normal hover:underline focus:outline-none cursor-pointer"
                >
                  {t('sec_change_cap_btn')}
                </button>
              </div>
              <p className="text-[14px] text-gray-700 dark:text-slate-300 mt-1.5 font-rajdhani font-medium tabular-nums">
                {phoneNumber || '—'}
              </p>

              <div className="mt-5 text-[13.5px] text-gray-600 dark:text-slate-400 flex items-center gap-1.5">
                <span className="font-battambang">{t('sec_contact_label')}</span>
                <button
                  type="button"
                  onClick={() => setShowAdminContactModal(true)}
                  className="text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] hover:underline font-normal cursor-pointer focus:outline-none"
                >
                  admin
                </button>
              </div>
            </div>

          </div>
        </div>

        {showPinSetup && (
          <div>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setShowPinSetup(false);
                setPinSetupStep('enter_new');
                setTempNewPin('');
                setCurrentPin('');
                setPinSetupError('');
              }}
              className="fixed inset-0 bg-black/55 z-[100]"
            />
            <motion.div
              initial={{ opacity: 0, y: "100%" }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              className="fixed bottom-0 left-0 right-0 z-[101] bg-white dark:bg-[#10252C] rounded-t-[2rem] shadow-2xl pt-8 pb-10 px-4 font-battambang"
            >
              <PinPad
                title={pinSetupStep === 'verify_current' ? t('sec_modal_pin_verify_title') : pinSetupStep === 'enter_new' ? t('sec_modal_pin_new_title') : t('sec_modal_pin_confirm_title')}
                subtitle={pinSetupStep === 'verify_current' ? t('sec_modal_pin_verify_sub') : pinSetupStep === 'enter_new' ? t('sec_modal_pin_new_sub') : t('sec_modal_pin_confirm_sub')}
                error={pinSetupError}
                onComplete={handlePinSetupComplete}
                onCancel={() => {
                  setShowPinSetup(false);
                  setPinSetupStep('enter_new');
                  setTempNewPin('');
                  setCurrentPin('');
                  setPinSetupError('');
                }}
                isLoading={isPinSettingLoading}
              />
            </motion.div>
          </div>
        )}

        <AnimatePresence>
        {showPasswordModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowPasswordModal(false)}
            className="fixed inset-0 bg-black/50 z-[100] flex flex-col justify-end sm:justify-center sm:p-4"
          >
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#10252C] transition-colors duration-200 rounded-t-3xl sm:rounded-3xl w-full max-w-md mx-auto max-h-[90vh] flex flex-col shadow-2xl font-battambang"
            >
              <div className="flex items-center justify-between p-4 sm:p-6 border-b border-[#F0ECE2] dark:border-teal-900/40 flex-shrink-0">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42]" />
                  <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">{t('sec_modal_pwd_title')}</h3>
                </div>
                <button 
                  onClick={() => setShowPasswordModal(false)}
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
                
                <div className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-300">{t('sec_modal_pwd_new')}</label>
                    <input
                      type="password"
                      value={password}
                      placeholder={t('sec_modal_pwd_new_ph')}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-gray-300 dark:border-slate-700 bg-transparent px-4 py-3 text-gray-900 dark:text-white focus:border-blue-500 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-rajdhani"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-300">{t('sec_modal_pwd_confirm')}</label>
                    <input
                      type="password"
                      value={confirmPassword}
                      placeholder={t('sec_modal_pwd_confirm_ph')}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-xl border border-gray-300 dark:border-slate-700 bg-transparent px-4 py-3 text-gray-900 dark:text-white focus:border-blue-500 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-rajdhani"
                    />
                  </div>
                </div>
                
                <button
                  onClick={handlePasswordChange}
                  disabled={isPasswordLoading || !password || !confirmPassword}
                  className="w-full mt-6 py-3.5 px-4 bg-[#163F48] hover:bg-[#12323A] text-white rounded-2xl text-[15px] font-medium active:scale-[0.98] transition-all flex items-center justify-center disabled:opacity-70 disabled:cursor-not-allowed shadow-sm"
                >
                  {isPasswordLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : t('sec_modal_pwd_save')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>

        <AnimatePresence>
        {showEmailModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowEmailModal(false)}
            className="fixed inset-0 bg-black/50 z-[100] flex flex-col justify-end sm:justify-center sm:p-4"
          >
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#10252C] transition-colors duration-200 rounded-t-3xl sm:rounded-3xl w-full max-w-md mx-auto max-h-[90vh] flex flex-col shadow-2xl font-battambang"
            >
              <div className="flex items-center justify-between p-4 sm:p-6 border-b border-[#F0ECE2] dark:border-teal-900/40 flex-shrink-0">
                <div className="flex items-center gap-2.5">
                  <Mail className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42]" />
                  <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">{t('sec_modal_email_title')}</h3>
                </div>
                <button 
                  onClick={() => setShowEmailModal(false)}
                  className="p-2 -mr-2 text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors focus:outline-none"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <form onSubmit={handleEmailChange} className="p-4 sm:p-6 overflow-y-auto">
                {emailError && (
                  <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-medium border border-red-100 dark:border-red-800">
                    {emailError}
                  </div>
                )}
                
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-300">{t('sec_modal_email_label')}</label>
                  <input
                    type="email"
                    value={newEmailInput}
                    placeholder={t('sec_modal_email_ph')}
                    required
                    onChange={(e) => setNewEmailInput(e.target.value)}
                    className="w-full rounded-xl border border-gray-300 dark:border-slate-700 bg-transparent px-4 py-3 text-gray-900 dark:text-white focus:border-blue-500 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-rajdhani"
                  />
                </div>
                
                <button
                  type="submit"
                  disabled={isEmailLoading || !newEmailInput.trim()}
                  className="w-full mt-6 py-3.5 px-4 bg-[#163F48] hover:bg-[#12323A] text-white rounded-2xl text-[15px] font-medium active:scale-[0.98] transition-all flex items-center justify-center disabled:opacity-70 disabled:cursor-not-allowed shadow-sm"
                >
                  {isEmailLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : t('sec_modal_email_save')}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>

        <AnimatePresence>
        {showPhoneModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowPhoneModal(false)}
            className="fixed inset-0 bg-black/50 z-[100] flex flex-col justify-end sm:justify-center sm:p-4"
          >
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#10252C] transition-colors duration-200 rounded-t-3xl sm:rounded-3xl w-full max-w-md mx-auto max-h-[90vh] flex flex-col shadow-2xl font-battambang"
            >
              <div className="flex items-center justify-between p-4 sm:p-6 border-b border-[#F0ECE2] dark:border-teal-900/40 flex-shrink-0">
                <div className="flex items-center gap-2.5">
                  <Phone className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42]" />
                  <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">{t('sec_modal_phone_title')}</h3>
                </div>
                <button 
                  onClick={() => setShowPhoneModal(false)}
                  className="p-2 -mr-2 text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors focus:outline-none"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <form onSubmit={handlePhoneChange} className="p-4 sm:p-6 overflow-y-auto">
                {phoneError && (
                  <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-medium border border-red-100 dark:border-red-800">
                    {phoneError}
                  </div>
                )}
                
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-slate-300">{t('sec_modal_phone_label')}</label>
                  <input
                    type="tel"
                    value={newPhoneInput}
                    placeholder={t('sec_modal_phone_ph')}
                    required
                    onChange={(e) => setNewPhoneInput(e.target.value)}
                    className="w-full rounded-xl border border-gray-300 dark:border-slate-700 bg-transparent px-4 py-3 text-gray-900 dark:text-white focus:border-blue-500 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-rajdhani tabular-nums"
                  />
                </div>
                
                <button
                  type="submit"
                  disabled={isPhoneLoading || !newPhoneInput.trim()}
                  className="w-full mt-6 py-3.5 px-4 bg-[#163F48] hover:bg-[#12323A] text-white rounded-2xl text-[15px] font-medium active:scale-[0.98] transition-all flex items-center justify-center disabled:opacity-70 disabled:cursor-not-allowed shadow-sm"
                >
                  {isPhoneLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : t('sec_modal_phone_save')}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>

        <AnimatePresence>
        {showAdminContactModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowAdminContactModal(false)}
            className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4 font-battambang"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#10252C] rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-[#F0ECE2] dark:border-teal-900/40 relative"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{t('sec_modal_admin_title')}</h3>
                <button 
                  onClick={() => setShowAdminContactModal(false)}
                  className="p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-2xl p-4 border border-gray-200 dark:border-slate-700/60 mb-5">
                <p className="text-xs text-gray-500 dark:text-slate-400 mb-1">{t('sec_modal_admin_tg')}</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[15px] text-[#163F48] dark:text-[#E2BD42] font-rajdhani select-all">
                    @wsd-data-management-admin
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText('@wsd-data-management-admin');
                      setIsAdminContactCopied(true);
                      setTimeout(() => setIsAdminContactCopied(false), 2000);
                    }}
                    className="p-1.5 rounded-lg bg-white dark:bg-slate-700 text-gray-600 dark:text-slate-200 hover:bg-gray-100 shadow-xs border border-gray-200 dark:border-slate-600 transition-colors"
                    title={isAdminContactCopied ? t('sec_modal_admin_copied') : t('sec_modal_admin_copy')}
                  >
                    {isAdminContactCopied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4 text-gray-500 dark:text-slate-300" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <a
                  href="https://t.me/wsd_data_management_admin"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-[#163F48] hover:bg-[#12323A] text-white rounded-2xl text-[14px] font-medium transition-colors shadow-sm"
                >
                  <Send className="w-4 h-4" />
                  <span>{t('sec_modal_admin_open_tg')}</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                </a>

                <button
                  type="button"
                  onClick={() => setShowAdminContactModal(false)}
                  className="w-full py-2.5 px-4 bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 rounded-2xl text-[14px] hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
                >
                  {t('sec_modal_admin_close')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>
      </div>
    );
  }

  
  if (isSystemLogsView) {
    return <SystemLogs onBack={() => setIsSystemLogsView(false)} />;
  }

  if (isSettingView) {
    return (
      <div className="w-full max-w-5xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 pb-20 font-battambang">
        <div className="flex items-center justify-between pb-4 sm:pb-6 mb-5 sm:mb-6 border-b border-[#EAE6DC] dark:border-teal-900/40">
          <div className="flex items-center gap-3 sm:gap-4">
            <button 
              onClick={() => setIsSettingView(false)}
              className="p-2 sm:p-2.5 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-700 dark:text-slate-300 transition-colors focus:outline-none"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h2 className="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-white font-battambang">
                {t('profile_setting_menu')}
              </h2>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-slate-400 font-battambang mt-0.5">
                {language === 'en' 
                  ? 'Manage language, appearance themes, font scaling, and system preferences' 
                  : 'កំណត់ជម្រើសភាសា រចនាប័ទ្មពន្លឺ ទំហំអក្សរ និងប្រព័ន្ធទិន្នន័យនៃកម្មវិធី'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-4">
                <Globe className="w-5 h-5 text-gray-500 dark:text-slate-400 shrink-0" />
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                  {t('profile_setting_lang_heading')}
                </h3>
              </div>
              <div className="space-y-3">
                <div 
                  onClick={() => setLanguage('km')}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                    language === 'km'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                        {t('profile_setting_lang_km')}
                      </span>
                      {language === 'km' && (
                        <span className="text-[11px] font-normal text-gray-500 dark:text-slate-400 font-battambang">
                          ({t('profile_setting_btn_used')})
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                      {t('profile_setting_lang_km_desc')}
                    </p>
                  </div>
                  <span className={`w-4.5 h-4.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    language === 'km'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {language === 'km' && <span className="w-2.5 h-2.5 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>

                <div 
                  onClick={() => setLanguage('en')}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                    language === 'en'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-rajdhani">
                        English
                      </span>
                      {language === 'en' && (
                        <span className="text-[11px] font-normal text-gray-500 dark:text-slate-400 font-rajdhani">
                          (Active)
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                      {t('profile_setting_lang_en_desc')}
                    </p>
                  </div>
                  <span className={`w-4.5 h-4.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    language === 'en'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {language === 'en' && <span className="w-2.5 h-2.5 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-4">
                <Palette className="w-5 h-5 text-gray-500 dark:text-slate-400 shrink-0" />
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                  {t('profile_setting_theme_heading')}
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div 
                  onClick={() => setCurrentTheme('dark')}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-3 ${
                    currentTheme === 'dark'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Moon className="w-4 h-4 text-gray-500 dark:text-slate-400 shrink-0" />
                      <span className="text-[14.5px] font-semibold text-gray-900 dark:text-white font-battambang">
                        {t('profile_setting_theme_dark')}
                      </span>
                    </div>
                    <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'dark'
                        ? 'border-gray-800 dark:border-slate-200'
                        : 'border-gray-300 dark:border-slate-600'
                    }`}>
                      {currentTheme === 'dark' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang">
                    រចនាប័ទ្មងងឹត សន្សំសំចៃថាមពល និងស្រួលភ្នែកពេលយប់
                  </p>
                </div>

                <div 
                  onClick={() => setCurrentTheme('light')}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-3 ${
                    currentTheme === 'light'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sun className="w-4 h-4 text-gray-500 dark:text-slate-400 shrink-0" />
                      <span className="text-[14.5px] font-semibold text-gray-900 dark:text-white font-battambang">
                        {t('profile_setting_theme_light')}
                      </span>
                    </div>
                    <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      currentTheme === 'light'
                        ? 'border-gray-800 dark:border-slate-200'
                        : 'border-gray-300 dark:border-slate-600'
                    }`}>
                      {currentTheme === 'light' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang">
                    រចនាប័ទ្មភ្លឺ ភ្លឺថ្លាច្បាស់ និងងាយស្រួលអានពេលថ្ងៃ
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="md:col-span-2 bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                  {t('profile_setting_fontsize_heading')}
                </h3>
              </div>
              <span className="text-xs text-gray-400 dark:text-slate-500 font-rajdhani font-medium">
                {fontSize === 'sm' ? 'Scale 90%' : fontSize === 'md' ? 'Scale 100%' : fontSize === 'lg' ? 'Scale 110%' : 'Scale 120%'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div 
                onClick={() => setFontSize('sm')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2 ${
                  fontSize === 'sm'
                    ? 'border-gray-800 dark:border-slate-200'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_fontsize_sm')}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-slate-500 font-rajdhani font-medium">
                      90%
                    </span>
                  </div>
                  <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    fontSize === 'sm'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {fontSize === 'sm' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                  {t('profile_setting_fontsize_sm_desc')}
                </p>
              </div>

              <div 
                onClick={() => setFontSize('md')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2 ${
                  fontSize === 'md'
                    ? 'border-gray-800 dark:border-slate-200'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_fontsize_md')}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-slate-500 font-rajdhani font-medium">
                      100%
                    </span>
                  </div>
                  <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    fontSize === 'md'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {fontSize === 'md' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                  {t('profile_setting_fontsize_md_desc')}
                </p>
              </div>

              <div 
                onClick={() => setFontSize('lg')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2 ${
                  fontSize === 'lg'
                    ? 'border-gray-800 dark:border-slate-200'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_fontsize_lg')}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-slate-500 font-rajdhani font-medium">
                      110%
                    </span>
                  </div>
                  <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    fontSize === 'lg'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {fontSize === 'lg' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                  {t('profile_setting_fontsize_lg_desc')}
                </p>
              </div>

              <div 
                onClick={() => setFontSize('xl')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between gap-2 ${
                  fontSize === 'xl'
                    ? 'border-gray-800 dark:border-slate-200'
                    : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_fontsize_xl')}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-slate-500 font-rajdhani font-medium">
                      120%
                    </span>
                  </div>
                  <span className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    fontSize === 'xl'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {fontSize === 'xl' && <span className="w-2 h-2 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                  {t('profile_setting_fontsize_xl_desc')}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-4">
                <Shield className="w-5 h-5 text-gray-500 dark:text-slate-400 shrink-0" />
                <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                  {t('profile_setting_role_heading')}
                </h3>
              </div>
              <div className="space-y-3">
                <div 
                  onClick={() => {
                    if (actualRole === 'admin' && onViewModeChange) {
                      onViewModeChange('admin');
                    }
                  }}
                  className={`p-3.5 rounded-xl border transition-all select-none flex items-start justify-between gap-3 ${
                    actualRole === 'admin' ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
                  } ${
                    userRole === 'admin'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                        {t('profile_setting_role_admin')}
                      </span>
                      {userRole === 'admin' && (
                        <span className="text-[11px] font-normal text-gray-500 dark:text-slate-400 font-battambang">
                          ({t('profile_setting_btn_used')})
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                      {t('profile_role_admin_desc')}
                    </p>
                  </div>
                  <span className={`w-4.5 h-4.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    userRole === 'admin'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {userRole === 'admin' && <span className="w-2.5 h-2.5 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>

                <div 
                  onClick={() => {
                    if (onViewModeChange) {
                      onViewModeChange('user');
                    }
                  }}
                  className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                    userRole === 'user'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-[#EAE6DC] dark:border-teal-900/40 hover:border-gray-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-gray-900 dark:text-white font-battambang">
                        {t('profile_setting_role_user')}
                      </span>
                      {userRole === 'user' && (
                        <span className="text-[11px] font-normal text-gray-500 dark:text-slate-400 font-battambang">
                          ({t('profile_setting_btn_used')})
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                      {t('profile_role_user_desc')}
                    </p>
                  </div>
                  <span className={`w-4.5 h-4.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                    userRole === 'user'
                      ? 'border-gray-800 dark:border-slate-200'
                      : 'border-gray-300 dark:border-slate-600'
                  }`}>
                    {userRole === 'user' && <span className="w-2.5 h-2.5 rounded-full bg-gray-800 dark:bg-slate-200" />}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Sound Notification Settings Card */}
          <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2.5">
                  <Volume2 className="w-5 h-5 text-gray-500 dark:text-slate-400 shrink-0" />
                  <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                    សម្លេងជូនដំណឹង
                  </h3>
                </div>
                <span className="text-xs text-gray-500 dark:text-slate-400 font-rajdhani font-semibold">
                  {isSoundEnabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <div className="p-4 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[14.5px] font-semibold text-gray-900 dark:text-white font-battambang block">
                      សម្លេងនៅពេលជោគជ័យ
                    </span>
                  </div>
                  <button
                    type="button"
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
                <div className="pt-2 border-t border-[#F0ECE2] dark:border-teal-900/40 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      sound.playSuccess();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 font-battambang transition-colors cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    សាកល្បងសម្លេងជោគជ័យ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sound.playFail();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 font-battambang transition-colors cursor-pointer"
                  >
                    <VolumeX className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                    សាកល្បងសម្លេងបរាជ័យ
                  </button>
                </div>
              </div>
            </div>
          </div>

          {userRole === 'admin' && (
            <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 p-5 sm:p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <HardDrive className="w-5 h-5 text-gray-500 dark:text-slate-400 shrink-0" />
                    <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_storage_heading')}
                    </h3>
                  </div>
                  <span className="text-xs text-gray-500 dark:text-slate-400 font-rajdhani font-semibold">
                    {storageUsage.formatted}
                  </span>
                </div>
                <div className="p-4 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14.5px] font-semibold text-gray-900 dark:text-white font-battambang">
                      {t('profile_setting_storage_label')}
                    </span>
                    {clearStorageStatus === 'success' ? (
                      <span className="inline-flex items-center gap-1 text-[13.5px] font-medium text-emerald-600 dark:text-emerald-400 font-battambang">
                        {t('profile_setting_storage_cleaned')} <Check className="w-4 h-4 stroke-[2.5]" />
                      </span>
                    ) : clearStorageStatus === 'confirm' ? (
                      <button 
                        onClick={() => {
                          systemLogger.clearLogs();
                          try {
                            const keysToKeep = ['access_token', 'theme', 'language', 'balance_visibility', 'last_read_notifications', 'cleared_notifications_at'];
                            for (let i = localStorage.length - 1; i >= 0; i--) {
                              const k = localStorage.key(i);
                              if (k && !keysToKeep.includes(k) && !k.startsWith('pin_')) {
                                localStorage.removeItem(k);
                              }
                            }
                          } catch (e) {
                            console.error(e);
                          }
                          setStorageUsage(systemLogger.getStorageUsage());
                          setClearStorageStatus('success');
                          setTimeout(() => setClearStorageStatus('idle'), 2000);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 font-battambang transition-colors cursor-pointer"
                      >
                        {t('profile_setting_storage_confirm')}
                      </button>
                    ) : (
                      <button 
                        onClick={() => {
                          setClearStorageStatus('confirm');
                          setTimeout(() => {
                            setClearStorageStatus(prev => prev === 'confirm' ? 'idle' : prev);
                          }, 3000);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-slate-700 text-xs font-medium text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 font-battambang transition-colors cursor-pointer"
                      >
                        {t('profile_setting_storage_clean_btn')}
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang leading-relaxed">
                    {t('profile_setting_storage_desc')}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const isAdmin = userRole === 'admin';

  const renderAppSystemMenuItems = () => (
    <>
      <button
        onClick={() => {
          setAboutModalTab('introduced');
          setIntroducedPlatformTab(isIOS ? 'ios' : 'android');
          setIsAboutModalOpen(true);
        }}
        className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
      >
        <div className="flex items-center gap-3.5">
          <Smartphone className="w-5 h-5 text-gray-700 dark:text-slate-200" />
          <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
            {t('profile_introduced')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
      </button>

      <button
        onClick={() => {
          setAboutModalTab('about');
          setIsAboutModalOpen(true);
        }}
        className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
      >
        <div className="flex items-center gap-3.5">
          <Info className="w-5 h-5 text-gray-700 dark:text-slate-200" />
          <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
            {t('profile_about')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
      </button>

      {(userRole === 'admin' || actualRole === 'admin') && (
        <button
          onClick={() => setIsSystemLogsView(true)}
          className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <Terminal className="w-5 h-5 text-gray-700 dark:text-slate-200" />
            <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
              {t('profile_syslog_menu')}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
        </button>
      )}

      <div className="h-[1px] bg-gray-200/80 dark:bg-slate-800 w-full my-1" />

      <button
        onClick={onLogout}
        className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-red-50/70 dark:hover:bg-red-950/20 transition-colors text-left group"
      >
        <div className="flex items-center gap-3.5">
          <LogOut className="w-5 h-5 text-red-600 dark:text-red-400" />
          <span className="text-[15px] text-red-600 dark:text-red-400 font-battambang">
            {t('profile_logout')}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-red-400 group-hover:text-red-600 transition-colors" />
      </button>
    </>
  );

  return (
    <div className={`w-full ${isAdmin ? 'max-w-5xl' : 'max-w-3xl'} mx-auto pb-16 font-battambang transition-colors duration-200`}>
      <div className={isAdmin ? "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start" : "w-full"}>
        <div className={isAdmin ? "lg:col-span-7 xl:col-span-7" : "w-full"}>
          <div className="bg-white dark:bg-[#10252C] -mx-3.5 sm:mx-0 rounded-none sm:rounded-2xl overflow-hidden transition-all border-y sm:border border-[#EAE6DC] dark:border-teal-900/40">
            <div className="p-5 sm:p-8 flex items-center gap-4 sm:gap-6">
              <div className="relative w-20 h-20 sm:w-28 sm:h-28 rounded-full overflow-hidden border border-gray-200 dark:border-slate-700 flex-shrink-0 bg-slate-100 dark:bg-slate-800">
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
                
                <label className="absolute bottom-0 inset-x-0 h-6 sm:h-7 bg-white/75 dark:bg-black/55 hover:bg-white/90 dark:hover:bg-black/70 flex items-center justify-center cursor-pointer transition-colors border-t border-white/20">
                  <Camera className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-gray-800 dark:text-gray-200" />
                  <input type="file" className="hidden" accept="image/*" onChange={handleImageUpload} disabled={isUploading} />
                </label>
              </div>

              <div className="flex-1 min-w-0">
                <h2 className="text-2xl sm:text-3xl font-normal text-gray-900 dark:text-white font-title leading-normal">
                  {displayName}
                </h2>
                <p className="text-[13px] sm:text-sm font-medium text-gray-500 dark:text-slate-400 mt-0.5 font-rajdhani">
                  My ID: {userCode || 'WSD-0810'}
                </p>
              </div>
            </div>

            {message && (
              <div className="px-5 sm:px-8 pb-4">
                <div className={`rounded-xl p-3.5 text-sm font-medium border ${
                  message.type === 'success' 
                    ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:border-green-900/60 dark:text-green-400' 
                    : 'bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:border-red-900/60 dark:text-red-400'
                } ${language === 'en' ? 'font-rajdhani text-[15px]' : 'font-battambang'}`}>
                  {getMessageText(message)}
                </div>
              </div>
            )}

            {isAdmin && (
              <div className="block lg:hidden w-full border-t border-[#F0ECE2] dark:border-teal-900/40">
                <FinancialOverviewCard 
                  userRole={userRole}
                  variant="embedded"
                  className="rounded-none border-0 bg-transparent px-4 py-3 sm:px-6 sm:py-4"
                  onNavigateToSecurity={() => setIsSecurityView(true)}
                />
              </div>
            )}

            <div className="h-[1px] bg-gray-200 dark:bg-slate-800 w-full" />

        <div className="py-1">
          <div>
            <button
              onClick={() => setIsEditingView(true)}
              className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
            >
              <div className="flex items-center gap-3.5">
                <User className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {t('profile_account_menu')}
                </span>
                {isProfileIncomplete && (
                  <span className="inline-flex items-center text-amber-500" title={t('profile_unverified_desc')}>
                    <AlertCircle className="w-4 h-4 stroke-[2.5]" />
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isProfileIncomplete && (
                  <span className="text-[12.5px] text-amber-600 dark:text-amber-400 font-battambang font-medium">
                    {t('profile_unverified')}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 dark:group-hover:text-slate-200 transition-colors" />
              </div>
            </button>

            <button
              onClick={() => setIsSecurityView(true)}
              className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
            >
              <div className="flex items-center gap-3.5">
                <ShieldCheck className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {t('profile_security_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 dark:group-hover:text-slate-200 transition-colors" />
            </button>

            <button
              onClick={() => setIsSettingView(true)}
              className="w-full flex items-center justify-between px-6 py-3.5 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
            >
              <div className="flex items-center gap-3.5">
                <Settings className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {t('profile_setting_menu')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 dark:group-hover:text-slate-200 transition-colors" />
            </button>
          </div>

          <div className="h-[1px] bg-gray-200/80 dark:bg-slate-800 w-full my-1.5" />

          <div className="px-6 pt-2 pb-1">
            <span className="text-[13.5px] text-[#163F48] dark:text-[#E2BD42] font-battambang">
              {t('profile_mgmt_heading')}
            </span>
          </div>

          {onHistory && (
            <button
              onClick={onHistory}
              className="w-full flex items-center justify-between px-6 py-3 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <Landmark className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {language === 'en' ? 'About the Monastery' : 'ប្រវត្តិ និងអំពីវត្ត'}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
            </button>
          )}

          {onReports && (
            <button
              onClick={onReports}
              className="w-full flex items-center justify-between px-6 py-3 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <BarChart3 className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {t('nav_reports')}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
            </button>
          )}

          <button
            onClick={onCertificates}
            className="w-full flex items-center justify-between px-6 py-3 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <FileText className="w-5 h-5 text-gray-700 dark:text-slate-200" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                {t('profile_certificates')}
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
          </button>

          {(userRole === 'admin' || actualRole === 'admin') && (
            <button
              onClick={onManageUsers}
              className="w-full flex items-center justify-between px-6 py-3 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
            >
              <div className="flex items-center gap-3.5">
                <Shield className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
            </button>
          )}

          {userRole === 'admin' && (
            <button
              onClick={() => setShowBackupModal(true)}
              className="w-full flex items-center justify-between px-6 py-3 border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors text-left group"
            >
              <div className="flex items-center gap-3.5">
                <Database className="w-5 h-5 text-gray-700 dark:text-slate-200" />
                <span className="text-[15px] font-medium text-gray-800 dark:text-slate-200 font-battambang">
                  {language === 'en' ? 'Data Backup' : 'បម្រុងទុកទិន្នន័យ'}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-gray-600 transition-colors" />
            </button>
          )}

          <div className={isAdmin ? "lg:hidden" : "block"}>
            <div className="h-[1px] bg-gray-200/80 dark:bg-slate-800 w-full my-1.5" />
            {renderAppSystemMenuItems()}
          </div>
        </div>
      </div>
    </div>

        {isAdmin && (
          <div className="hidden lg:flex lg:flex-col gap-6 lg:col-span-5 xl:col-span-5">
            <FinancialOverviewCard 
              userRole={userRole}
              onNavigateToSecurity={() => setIsSecurityView(true)}
            />

            <div className="bg-white dark:bg-[#10252C] rounded-2xl overflow-hidden transition-all border border-[#EAE6DC] dark:border-teal-900/40 py-1">
              {renderAppSystemMenuItems()}
            </div>
          </div>
        )}
      </div>

      <>
      {isAboutModalOpen && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setIsAboutModalOpen(false)}
          className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4 font-battambang"
        >
          <motion.div 
            initial={{ scale: 0.95, opacity: 0, y: 15 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 15 }}
            transition={{ type: "spring", duration: 0.45, bounce: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#10252C] transition-colors duration-200 rounded-2xl w-full max-w-md max-h-[90vh] flex flex-col border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-[#F0ECE2] dark:border-teal-900/40 flex items-center justify-between flex-shrink-0">
              <h3 className="text-[16px] font-semibold text-gray-900 dark:text-white">
                {aboutModalTab === 'about' ? t('about_tab_info') : t('about_tab_introduced')}
              </h3>
              <button
                onClick={() => setIsAboutModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex border-b border-[#F0ECE2] dark:border-teal-900/40 w-full px-5 pt-2 flex-shrink-0">
              <button
                onClick={() => setAboutModalTab('about')}
                className={`flex-1 pb-3 text-center text-[14px] transition-colors border-b-2 ${
                  aboutModalTab === 'about'
                    ? 'border-[#163F48] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200 font-medium'
                }`}
              >
                {t('about_tab_info')}
              </button>
              <button
                onClick={() => {
                  setAboutModalTab('introduced');
                  setIntroducedPlatformTab(isIOS ? 'ios' : 'android');
                }}
                className={`flex-1 pb-3 text-center text-[14px] transition-colors border-b-2 ${
                  aboutModalTab === 'introduced'
                    ? 'border-[#163F48] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200 font-medium'
                }`}
              >
                {t('about_tab_introduced')}
              </button>
            </div>

            <div className="p-5 sm:p-6 flex flex-col overflow-y-auto space-y-4">
              {aboutModalTab === 'about' ? (
                <div className="flex flex-col items-center text-center">
                  <div className="mb-2.5 flex items-center justify-center flex-shrink-0">
                    <Info className="w-10 h-10 text-[#163F48] dark:text-[#E2BD42]" />
                  </div>
                  <h3 className="text-lg font-title text-gray-900 dark:text-white mb-1">
                    {t('app_title')}
                  </h3>
                  <p className="text-gray-500 dark:text-slate-400 text-xs mb-4 flex-shrink-0">
                    {t('about_version')} 1.2.0
                  </p>
                  
                  <div className="w-full text-left space-y-3.5 flex-shrink-0 border-t border-[#F0ECE2] dark:border-teal-900/40 pt-4">
                    <div>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 font-medium mb-1">{t('about_purpose')}</p>
                      <p className="text-[13.5px] text-gray-800 dark:text-slate-200 leading-relaxed">{t('about_purpose_desc')}</p>
                    </div>
                    <div className="h-px bg-gray-100 dark:bg-slate-800 w-full"></div>
                    <div>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 font-medium mb-1">{t('about_dev')}</p>
                      <p className="text-[15px] font-title text-[#163F48] dark:text-[#E2BD42]">សុវណ្ណសរោ រីម រ៉ាវី</p>
                    </div>
                    <div className="h-px bg-gray-100 dark:bg-slate-800 w-full"></div>
                    <div>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 font-medium mb-2">{t('about_tech')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">React</span>
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">Tailwind CSS</span>
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">TypeScript</span>
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">Vite PWA</span>
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">Supabase</span>
                        <span className="text-[12px] text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 px-2 py-0.5 rounded-md">Express</span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-left">
                  <div className="bg-gray-100 dark:bg-slate-800/70 p-1 rounded-xl flex gap-1">
                    <button
                      onClick={() => setIntroducedPlatformTab('android')}
                      className={`flex-1 py-2 px-3 text-[13.5px] rounded-lg transition-all text-center flex items-center justify-center gap-2 ${
                        introducedPlatformTab === 'android'
                          ? 'bg-white dark:bg-[#10252C] text-gray-900 dark:text-white shadow-sm font-semibold'
                          : 'text-gray-500 hover:text-gray-800 dark:text-slate-400 font-medium'
                      }`}
                    >
                      <Smartphone className="w-4 h-4 text-[#163F48] dark:text-[#E2BD42]" />
                      <span>Android</span>
                    </button>

                    <button
                      onClick={() => setIntroducedPlatformTab('ios')}
                      className={`flex-1 py-2 px-3 text-[13.5px] rounded-lg transition-all text-center flex items-center justify-center gap-2 ${
                        introducedPlatformTab === 'ios'
                          ? 'bg-white dark:bg-[#10252C] text-gray-900 dark:text-white shadow-sm font-semibold'
                          : 'text-gray-500 hover:text-gray-800 dark:text-slate-400 font-medium'
                      }`}
                    >
                      <Share className="w-4 h-4 text-blue-500" />
                      <span>iOS</span>
                    </button>
                  </div>

                  {introducedPlatformTab === 'android' ? (
                    <div className="space-y-4">
                      {isInstalled ? (
                        <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400 py-1">
                          <CheckCircle2 className="w-5 h-5 shrink-0" />
                          <span className="text-[13.5px] font-medium">{t('install_already_installed')}</span>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-[13.5px] text-gray-600 dark:text-slate-300 leading-relaxed">
                            {t('install_android_desc')}
                          </p>

                          <Button
                            onClick={async () => {
                              setIsInstallingPWA(true);
                              try {
                                await install();
                              } finally {
                                setIsInstallingPWA(false);
                              }
                            }}
                            disabled={isInstallingPWA}
                          >
                            <Download className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                            <span>{isInstallingPWA ? t('install_btn_installing') : t('install_btn_install')}</span>
                          </Button>
                        </div>
                      )}

                      <div className="border-t border-[#F0ECE2] dark:border-teal-900/40 pt-3.5 space-y-2.5">
                        <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white">
                          {t('install_android_steps_title')}
                        </h5>
                        <ol className="space-y-2.5 text-[13px] text-gray-700 dark:text-slate-300 leading-relaxed">
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0 font-rajdhani">01</span>
                            <span>{t('install_android_step_1_prefix')}<strong>Google Chrome</strong>{t('install_android_step_1_or')}<strong>Samsung Internet</strong></span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0 font-rajdhani">02</span>
                            <span>{t('install_android_step_2')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0 font-rajdhani">03</span>
                            <span>{t('install_android_step_3')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0 font-rajdhani">04</span>
                            <span>{t('install_android_step_4')}</span>
                          </li>
                        </ol>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-[13.5px] text-gray-600 dark:text-slate-300 leading-relaxed">
                        {t('install_ios_desc')}
                      </p>

                      <div className="border-t border-[#F0ECE2] dark:border-teal-900/40 pt-3.5 space-y-2.5">
                        <h5 className="text-[13px] font-semibold text-gray-900 dark:text-white">
                          {t('install_ios_steps_title')}
                        </h5>
                        <ol className="space-y-2.5 text-[13px] text-gray-700 dark:text-slate-300 leading-relaxed">
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0">01</span>
                            <span>{t('install_ios_step_1')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0">02</span>
                            <span>{t('install_ios_step_2')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0">03</span>
                            <span>{t('install_ios_step_3')}</span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <span className="text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] pt-0.5 w-4 shrink-0">04</span>
                            <span>{t('install_ios_step_4')}</span>
                          </li>
                        </ol>
                      </div>

                      <div className="pt-1">
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(window.location.origin);
                            setIsPwaLinkCopied(true);
                            setTimeout(() => setIsPwaLinkCopied(false), 2000);
                          }}
                          className="w-full py-2.5 px-4 bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-800 dark:text-slate-200 rounded-xl text-[13.5px] font-medium transition-colors flex items-center justify-center gap-2"
                        >
                          {isPwaLinkCopied ? (
                            <>
                              <Check className="w-4 h-4 text-emerald-600" />
                              <span className="text-emerald-600 dark:text-emerald-400">{t('install_ios_copied')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4 text-gray-600 dark:text-slate-400" />
                              <span>{t('install_ios_copy_btn')}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2">
                <button
                  onClick={() => setIsAboutModalOpen(false)}
                  className="w-full py-2.5 px-4 bg-gray-100 dark:bg-slate-800/80 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-300 rounded-xl text-[14px] font-medium transition-colors"
                >
                  {t('about_close')}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}

      <DataBackupModal
        isOpen={showBackupModal}
        onClose={() => setShowBackupModal(false)}
      />
      </>
    </div>
  );
}
