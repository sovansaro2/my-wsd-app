import React, { useState, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { api } from '../lib/apiClient';
import { FRONTEND_GOOGLE_OAUTH_ENABLED } from '../lib/envIsolation';
import { initiateGoogleOAuth } from '../lib/googleOAuth';
import {
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
  type GoogleOAuthErrorCode,
} from '../../shared/googleOAuth';
import { isSyntheticLegacyEmail } from '../../shared/authSecurity';
import { playSuccessSound, playFailSound } from '../lib/sound';
import { haptic } from '../lib/haptics';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { LiquidGlassOnboarding } from './auth/LiquidGlassOnboarding';
import {
  LiquidGlassAuthScreen,
  type AuthViewMode,
} from './auth/LiquidGlassAuthScreen';

const generateEmailFromUsername = (identifier: string) => {
  const normalized = identifier.trim().toLowerCase();

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return normalized;
  }

  const spaced = normalized.replace(/\s+/g, ' ');
  const hex = Array.from(new TextEncoder().encode(spaced))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex}@wsd.local`;
};

export default function AuthComponent({
  onLogin,
  oauthFallbackErrorCode = null,
  onClearOAuthFallbackError,
}: {
  onLogin: (role: 'admin' | 'user') => void;
  oauthFallbackErrorCode?: GoogleOAuthErrorCode | null;
  onClearOAuthFallbackError?: () => void;
}) {
  const { language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const isKm = language === 'km';

  const [showMobileOnboarding, setShowMobileOnboarding] = useState(() => {
    if (oauthFallbackErrorCode) return false;
    try {
      return localStorage.getItem('has_seen_welcome_v1') !== 'true';
    } catch {
      return true;
    }
  });

  const [currentSlide, setCurrentSlide] = useState(0);
  const [authMode, setAuthMode] = useState<AuthViewMode>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [loginIdentifier, setLoginIdentifier] = useState(() => {
    try {
      return localStorage.getItem('saved_login_identifier') || '';
    } catch {
      return '';
    }
  });

  const [khmerName, setKhmerName] = useState('');
  const [latinName, setLatinName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (oauthFallbackErrorCode) {
      setShowMobileOnboarding(false);
      setAuthMode('login');
    }
  }, [oauthFallbackErrorCode]);

  useEffect(() => {
    if (error) {
      playFailSound();
    }
  }, [error]);

  const handleSlideChange = (idx: number) => {
    if (idx !== currentSlide) haptic.selection();
    setCurrentSlide(idx);
  };

  const finishOnboarding = (targetMode: 'login' | 'register' = 'login') => {
    haptic.light();
    try {
      localStorage.setItem('has_seen_welcome_v1', 'true');
    } catch {}
    setAuthMode(targetMode);
    setError(null);
    setSuccess(null);
    setShowMobileOnboarding(false);
  };

  const handleReopenOnboarding = () => {
    haptic.selection();
    setCurrentSlide(0);
    setShowMobileOnboarding(true);
  };

  const handleModeChange = (nextMode: AuthViewMode) => {
    if (authMode === nextMode) return;
    haptic.selection();
    setAuthMode(nextMode);
    setError(null);
    setSuccess(null);
    setGoogleNotice(null);
    onClearOAuthFallbackError?.();
  };

  const handleGoogleSignIn = async () => {
    if (isLoading || isGoogleLoading) return;
    haptic.selection();
    setError(null);
    setSuccess(null);
    setGoogleNotice(null);
    onClearOAuthFallbackError?.();
    setIsGoogleLoading(true);
    try {
      const result = await initiateGoogleOAuth();
      if (isGoogleOAuthFailure(result)) {
        setGoogleNotice(getGoogleOAuthErrorMessage(result.code, isKm));
        setIsGoogleLoading(false);
      }
      // On success, browser navigates top-level to Supabase/Google OAuth consent page.
    } catch {
      setGoogleNotice(getGoogleOAuthErrorMessage('GOOGLE_OAUTH_PROVIDER_ERROR', isKm));
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authMode === 'recovery') return;

    setIsLoading(true);
    setError(null);
    setSuccess(null);
    onClearOAuthFallbackError?.();

    try {
      if (authMode === 'login') {
        if (loginIdentifier.trim().length < 2) {
          setError(isKm ? 'សូមបញ្ចូលអ៊ីម៉ែល ឬឈ្មោះគណនី។' : 'Enter a valid email or username.');
          setIsLoading(false);
          return;
        }
        if (password.length < 6) {
          setError(isKm ? 'ពាក្យសម្ងាត់យ៉ាងតិច ៦ តួអក្សរ។' : 'Password must be 6+ characters.');
          setIsLoading(false);
          return;
        }

        const loginEmail = generateEmailFromUsername(loginIdentifier);
        const data = await api.login(loginEmail, password);
        const verifiedRole: 'admin' | 'user' = data.user?.role === 'admin' ? 'admin' : 'user';
        localStorage.setItem('access_token', data.access_token);
        if (data.refresh_token) {
          localStorage.setItem('refresh_token', data.refresh_token);
        }
        if (data.user) {
          try {
            localStorage.setItem('cached_user_profile', JSON.stringify({ ...data.user, role: verifiedRole }));
          } catch {}
        }

        if (rememberMe) {
          try {
            localStorage.setItem('saved_login_identifier', loginIdentifier.trim());
          } catch {}
        } else {
          try {
            localStorage.removeItem('saved_login_identifier');
          } catch {}
        }

        playSuccessSound();
        onLogin(verifiedRole);
      } else {
        if (khmerName.trim().length < 2) {
          setError(isKm ? 'ឈ្មោះខ្មែរយ៉ាងតិច ២ តួអក្សរ។' : 'Khmer name must be 2+ characters.');
          setIsLoading(false);
          return;
        }
        if (latinName.trim().length < 2) {
          setError(isKm ? 'ឈ្មោះឡាតាំងយ៉ាងតិច ២ តួអក្សរ។' : 'Latin name must be 2+ characters.');
          setIsLoading(false);
          return;
        }
        if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
          setError(isKm ? 'អ៊ីម៉ែលមិនត្រឹមត្រូវ។' : 'Invalid email address.');
          setIsLoading(false);
          return;
        }
        if (isSyntheticLegacyEmail(email)) {
          setError(
            isKm
              ? 'សូមប្រើអ៊ីមែលពិតដែលអាចផ្ទៀងផ្ទាត់បាន។'
              : 'Please enter a valid real email address.'
          );
          setIsLoading(false);
          return;
        }
        if (password.length < 8) {
          setError(
            isKm
              ? 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។'
              : 'Password must be at least 8 characters.'
          );
          setIsLoading(false);
          return;
        }

        const signupResult = await api.signup(
          email.trim().toLowerCase(),
          password,
          khmerName.trim(),
          latinName.trim()
        );
        playSuccessSound();
        setSuccess(
          signupResult?.requires_email_verification
            ? isKm
              ? 'ប្រសិនបើអ៊ីមែលនេះអាចចុះឈ្មោះបាន សូមពិនិត្យប្រអប់សំបុត្ររបស់អ្នកដើម្បីផ្ទៀងផ្ទាត់អ៊ីមែលមុនពេលចូលគណនី។'
              : 'If this email can be registered, please check your inbox to verify your email before signing in.'
            : isKm
              ? 'បង្កើតគណនីបានជោគជ័យ! សូមចូលគណនី។'
              : 'Account created. Please sign in.'
        );
        setLoginIdentifier(email.trim().toLowerCase());
        setAuthMode('login');
        setPassword('');
        setIsLoading(false);
      }
    } catch (err) {
      const errorMsg =
        err instanceof Error
          ? err.message
          : isKm
            ? 'មានបញ្ហា សូមព្យាយាមម្តងទៀត។'
            : 'Something went wrong. Please try again.';

      if (
        errorMsg.includes('Invalid login credentials') ||
        errorMsg.includes('អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ')
      ) {
        setError(isKm ? 'អ៊ីម៉ែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ។' : 'Incorrect email or password.');
      } else {
        setError(errorMsg);
      }
      setIsLoading(false);
    }
  };

  const handleToggleLanguage = () => {
    haptic.selection();
    setLanguage(isKm ? 'en' : 'km');
  };

  const handleToggleTheme = () => {
    haptic.selection();
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <>
      <AnimatePresence>
        {showMobileOnboarding && (
          <LiquidGlassOnboarding
            isKm={isKm}
            theme={theme}
            currentSlide={currentSlide}
            onSlideChange={handleSlideChange}
            onToggleLanguage={handleToggleLanguage}
            onToggleTheme={handleToggleTheme}
            onFinish={finishOnboarding}
          />
        )}
      </AnimatePresence>

      <LiquidGlassAuthScreen
        mode={authMode}
        isKm={isKm}
        theme={theme}
        loginIdentifier={loginIdentifier}
        khmerName={khmerName}
        latinName={latinName}
        email={email}
        password={password}
        showPassword={showPassword}
        rememberMe={rememberMe}
        isLoading={isLoading}
        error={
          error ||
          (oauthFallbackErrorCode
            ? getGoogleOAuthErrorMessage(oauthFallbackErrorCode, isKm)
            : null)
        }
        success={success}
        onModeChange={handleModeChange}
        onIdentifierChange={(val) => {
          setLoginIdentifier(val);
          if (error) setError(null);
          if (googleNotice) setGoogleNotice(null);
          if (oauthFallbackErrorCode) onClearOAuthFallbackError?.();
        }}
        onKhmerNameChange={(val) => {
          setKhmerName(val);
          if (error) setError(null);
          if (googleNotice) setGoogleNotice(null);
          if (oauthFallbackErrorCode) onClearOAuthFallbackError?.();
        }}
        onLatinNameChange={(val) => {
          setLatinName(val);
          if (error) setError(null);
          if (googleNotice) setGoogleNotice(null);
          if (oauthFallbackErrorCode) onClearOAuthFallbackError?.();
        }}
        onEmailChange={(val) => {
          setEmail(val);
          if (error) setError(null);
          if (googleNotice) setGoogleNotice(null);
          if (oauthFallbackErrorCode) onClearOAuthFallbackError?.();
        }}
        onPasswordChange={(val) => {
          setPassword(val);
          if (error) setError(null);
          if (googleNotice) setGoogleNotice(null);
          if (oauthFallbackErrorCode) onClearOAuthFallbackError?.();
        }}
        onToggleShowPassword={() => {
          haptic.selection();
          setShowPassword((prev) => !prev);
        }}
        onRememberMeChange={(checked) => {
          haptic.selection();
          setRememberMe(checked);
        }}
        onSubmit={handleSubmit}
        onReopenOnboarding={handleReopenOnboarding}
        onToggleLanguage={handleToggleLanguage}
        onToggleTheme={handleToggleTheme}
        googleOAuthEnabled={FRONTEND_GOOGLE_OAUTH_ENABLED}
        isGoogleLoading={isGoogleLoading}
        googleNotice={googleNotice}
        onGoogleSignIn={handleGoogleSignIn}
        onClearGoogleNotice={() => setGoogleNotice(null)}
      />
    </>
  );
}
