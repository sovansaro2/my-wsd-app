import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Loader2, RotateCcw } from 'lucide-react';
import slideGate from '../../assets/slides/slide-06.webp';
import {
  getGoogleOAuthCallbackSnapshot,
  initiateGoogleOAuth,
  startOrJoinGoogleOAuthCallback,
  subscribeToGoogleOAuthCallback,
  type OAuthCallbackSnapshot,
} from '../../lib/googleOAuth';
import {
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
  type GoogleOAuthErrorCode,
} from '../../../shared/googleOAuth';
import type { AppRole } from '../../../shared/authSecurity';

export interface OAuthCallbackScreenProps {
  isKm: boolean;
  onSuccess: (role: AppRole) => void;
  onReturnToLogin: () => void;
}

export const OAuthCallbackScreen: React.FC<OAuthCallbackScreenProps> = ({
  isKm,
  onSuccess,
  onReturnToLogin,
}) => {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [errorCode, setErrorCode] = useState<GoogleOAuthErrorCode | null>(null);
  const [retrying, setRetrying] = useState(false);

  // Keep latest callbacks in refs so parent re-renders NEVER cancel or restart the OAuth exchange
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  const deliveredExecutionIdRef = useRef<number | null>(null);

  useEffect(() => {
    let mounted = true;

    const applySnapshot = (snapshot: OAuthCallbackSnapshot) => {
      if (!mounted) return;
      if (!snapshot.result) {
        setErrorCode(null);
        return;
      }
      if (deliveredExecutionIdRef.current === snapshot.executionId) {
        return;
      }
      deliveredExecutionIdRef.current = snapshot.executionId;
      if (isGoogleOAuthFailure(snapshot.result)) {
        setErrorCode(snapshot.result.code);
        return;
      }
      onSuccessRef.current(snapshot.result.role);
    };

    const unsubscribe = subscribeToGoogleOAuthCallback(applySnapshot);

    // Start the single-use PKCE callback exchange or join an already in-flight/settled execution
    // (safe across React StrictMode double-mount, parent re-renders, and unmount+remount).
    const promise = startOrJoinGoogleOAuthCallback();

    // Sync immediately in case the execution already settled before subscription attached
    applySnapshot(getGoogleOAuthCallbackSnapshot());

    promise
      .then((result) => {
        if (!mounted) return;
        const latest = getGoogleOAuthCallbackSnapshot();
        if (latest.result) {
          applySnapshot(latest);
          return;
        }
        if (deliveredExecutionIdRef.current === latest.executionId) {
          return;
        }
        deliveredExecutionIdRef.current = latest.executionId;
        if (isGoogleOAuthFailure(result)) {
          setErrorCode(result.code);
          return;
        }
        onSuccessRef.current(result.role);
      })
      .catch(() => {
        if (!mounted) return;
        setErrorCode('GOOGLE_OAUTH_EXCHANGE_FAILED');
      });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const handleRetryFreshOAuth = async () => {
    if (retrying) return;
    setRetrying(true);
    setErrorCode(null);
    try {
      // Always start a brand-new Google OAuth flow (never replays failed/consumed codes)
      const result = await initiateGoogleOAuth();
      if (isGoogleOAuthFailure(result)) {
        setErrorCode(result.code);
        setRetrying(false);
      }
    } catch {
      setErrorCode('GOOGLE_OAUTH_PROVIDER_ERROR');
      setRetrying(false);
    }
  };

  const headlineError = isKm ? 'ការចូលគណនីមិនបានជោគជ័យ។' : 'Sign-in could not be completed.';
  const detailMessage = errorCode ? getGoogleOAuthErrorMessage(errorCode, isKm) : null;
  const showDetailLine =
    Boolean(detailMessage) &&
    detailMessage !== headlineError &&
    detailMessage !== 'ការចូលគណនីមិនបានជោគជ័យ។ សូមសាកល្បងម្ដងទៀត។';

  return (
    <main
      id="main-content"
      className="relative min-h-[100dvh] w-full flex flex-col overflow-x-clip font-hanuman font-normal text-white"
    >
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden bg-[#141A18] dark:bg-[#0B100E]"
      >
        {!photoFailed && (
          <img
            src={slideGate}
            alt=""
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => setPhotoFailed(true)}
            className="w-full h-full object-cover object-[center_24%] blur-[12px] scale-[1.06] brightness-[0.92] dark:brightness-[0.72] gpu-layer"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/44 via-black/30 via-[44%] to-black/74 dark:from-black/62 dark:via-black/52 dark:to-black/86" />
      </div>

      <div className="relative z-10 w-full flex-1 flex flex-col items-center justify-center px-5 py-8">
        <div className="w-full max-w-[368px] mx-auto flex flex-col items-center text-center">
          <img
            src="/logo.png"
            alt={isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
            className="w-12 h-12 sm:w-14 sm:h-14 mb-2 object-contain drop-shadow-[0_4px_14px_rgba(0,0,0,0.4)] select-none"
          />
          <h1
            className={`text-white text-[19px] sm:text-[21px] leading-[1.4] mb-5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.36)] ${
              isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
            }`}
          >
            {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
          </h1>

          {errorCode ? (
            <div className="w-full space-y-3">
              <div
                role="alert"
                className="px-3.5 py-3 rounded-[14px] bg-red-950/65 backdrop-blur-xl border border-red-300/35 text-red-100 text-[13.5px] leading-[1.55] flex items-start gap-2.5 text-left"
              >
                <AlertCircle className="w-[17px] h-[17px] stroke-[1.8] text-red-200 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className={isKm ? 'font-hanuman font-normal text-white' : 'font-rajdhani font-semibold text-white'}>
                    {headlineError}
                  </p>
                  {showDetailLine && (
                    <p className={`text-red-100/90 text-[12.5px] ${isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}`}>
                      {detailMessage}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleRetryFreshOAuth}
                disabled={retrying}
                className={`wsd-glass-onboarding-primary wsd-pressable w-full min-h-[48px] px-5 rounded-[15px] text-white text-[15px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-65 disabled:cursor-not-allowed ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                }`}
              >
                {retrying ? (
                  <Loader2 className="w-[17px] h-[17px] stroke-[2] animate-spin shrink-0" />
                ) : (
                  <RotateCcw className="w-[17px] h-[17px] stroke-[1.9] shrink-0" />
                )}
                <span>{isKm ? 'សាកល្បងម្ដងទៀត' : 'Try Again'}</span>
              </button>

              <button
                type="button"
                onClick={onReturnToLogin}
                disabled={retrying}
                className={`wsd-glass-onboarding-control wsd-pressable w-full min-h-[46px] px-5 rounded-[15px] text-white/95 text-[14.5px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                }`}
              >
                <ArrowLeft className="w-[16px] h-[16px] stroke-[1.9] shrink-0" />
                <span>{isKm ? 'ត្រឡប់ទៅផ្ទាំងចូលគណនី' : 'Back to Sign In'}</span>
              </button>
            </div>
          ) : (
            <div
              role="status"
              className="px-4 py-3 rounded-[14px] wsd-glass-onboarding-control text-white/95 text-[14px] leading-[1.55] inline-flex items-center gap-2.5"
            >
              <Loader2 className="w-[18px] h-[18px] stroke-[2] animate-spin shrink-0" />
              <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}>
                {isKm ? 'កំពុងផ្ទៀងផ្ទាត់គណនី...' : 'Verifying account...'}
              </span>
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
