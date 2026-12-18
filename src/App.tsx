import { inbox, noticeKey } from './lib/inbox';
import { offlineScope } from './lib/offlineScope';
import { cachedProfile as readOwnedProfile, scopedStorage } from './lib/offlineScope';
import { useState, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense, type ComponentType } from 'react';
import {
  Home,
  List,
  CircleDollarSign,
  User,
  HeartHandshake,
  FileText,
  Bell,
  Award,
  LogOut,
  Globe,
  Sun,
  Moon,
  Trash2,
  Shield,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Users as UsersIcon,
  Network,
  Landmark,
  Images,
  MoreHorizontal,
  Pencil,
} from 'lucide-react';

import { motion, AnimatePresence } from 'motion/react';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { NatureWaterBackdrop } from './components/ui/NatureWaterBackdrop';
import { WaterRippleOverlay } from './components/ui/WaterRippleOverlay';
import { NativePullToRefresh } from './components/ui/NativePullToRefresh';
import { NativeEdgeSwipeBack } from './components/ui/NativeEdgeSwipeBack';
import { ModalSheet, useActiveOverlayCount } from './components/ui/ModalOverlay';
import AuthComponent from './components/Auth';
import { OAuthCallbackScreen } from './components/auth/OAuthCallbackScreen';
import Dashboard from './components/Dashboard';
import InstallPrompt from './components/InstallPrompt';
import { NetworkStatusBadge } from './components/NetworkStatusBadge';
import { OfflineOutboxModal } from './components/OfflineOutboxModal';
import { syncEngine } from './lib/syncEngine';
import { toKhmerNumber } from './lib/khmerCalendar';
import { haptic } from './lib/haptics';

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  moduleName: string
) {
  return lazy(async () => {
    const storageKey = `lazy_retry_reloaded_${moduleName}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const mod = await factory();
        try {
          sessionStorage.removeItem(storageKey);
        } catch {}
        return mod;
      } catch (err) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          continue;
        }
        const message = err instanceof Error ? err.message : String(err);
        const isChunkFetchError =
          /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(
            message
          );
        if (isChunkFetchError && typeof window !== 'undefined') {
          let alreadyReloaded = false;
          try {
            alreadyReloaded = sessionStorage.getItem(storageKey) === '1';
            if (!alreadyReloaded) {
              sessionStorage.setItem(storageKey, '1');
            }
          } catch {}
          if (!alreadyReloaded) {
            window.location.reload();
            return new Promise<{ default: T }>(() => {});
          }
        }
        throw err;
      }
    }
    return factory();
  });
}

const preloadBuddhistCalendar = () => import('./components/BuddhistCalendar');
const preloadAccountProfile = () => import('./components/AccountProfile');
const preloadCertificates = () => import('./components/Certificates');
const preloadRecords = () => import('./components/Records');
const preloadReports = () => import('./components/Reports');
const preloadNameLists = () => import('./components/NameLists');
const preloadAdminPanel = () => import('./components/AdminPanel');
const preloadInvitationLetter = () => import('./components/InvitationLetter');
const preloadDonationsPage = () => import('./components/DonationsPage');
const preloadBenefactorsPage = () => import('./components/BenefactorsPage');
const preloadMonasteryStructure = () => import('./components/MonasteryStructure');
const preloadMonasteryHistory = () => import('./components/MonasteryHistory');
const preloadPhotoGallery = () => import('./components/PhotoGallery');

const BuddhistCalendar = lazyWithRetry(preloadBuddhistCalendar, 'BuddhistCalendar');
const AccountProfile = lazyWithRetry(preloadAccountProfile, 'AccountProfile');
const Certificates = lazyWithRetry(preloadCertificates, 'Certificates');
const RecordsComponent = lazyWithRetry(preloadRecords, 'Records');
const Reports = lazyWithRetry(preloadReports, 'Reports');
const NameLists = lazyWithRetry(preloadNameLists, 'NameLists');
const AdminPanel = lazyWithRetry(preloadAdminPanel, 'AdminPanel');
const InvitationLetter = lazyWithRetry(preloadInvitationLetter, 'InvitationLetter');
const DonationsPage = lazyWithRetry(preloadDonationsPage, 'DonationsPage');
const BenefactorsPage = lazyWithRetry(preloadBenefactorsPage, 'BenefactorsPage');
const MonasteryStructure = lazyWithRetry(preloadMonasteryStructure, 'MonasteryStructure');
const MonasteryHistory = lazyWithRetry(preloadMonasteryHistory, 'MonasteryHistory');
const PhotoGallery = lazyWithRetry(preloadPhotoGallery, 'PhotoGallery');
import type { GalleryHeaderOverride } from './components/PhotoGallery';
import {
  api,
  handleCrossTabAuthStorageEvent,
  isStoredAccessTokenLocallyUsable,
  notifyClientSessionEstablished,
} from './lib/apiClient';
import { consumeRootOAuthFallbackError } from './lib/googleOAuth';
import { isValidAppRole } from '../shared/authSecurity';
import {
  isOAuthCallbackPathname,
  parseRootOAuthFallbackError,
  type GoogleOAuthErrorCode,
} from '../shared/googleOAuth';
import { useLanguage } from './contexts/LanguageContext';
import { useTheme } from './contexts/ThemeContext';

type Tab = 'home' | 'records' | 'reports' | 'invitation' | 'categories' | 'donations' | 'benefactors' | 'structure' | 'calendar' | 'history' | 'gallery' | 'account' | 'manage_financials' | 'manage_name_lists' | 'certificates' | 'users' | 'admin_panel';
type Role = 'admin' | 'user' | null;

const ROOT_TABS: Tab[] = ['home', 'records', 'categories', 'donations', 'account'];

const getReportsParentTab = (stack: Tab[]): 'home' | 'account' =>
  stack[0] === 'account' ? 'account' : 'home';

const getDefaultParentTab = (tab: Tab): Tab => {
  if (tab === 'calendar' || tab === 'history' || tab === 'benefactors' || tab === 'structure' || tab === 'gallery' || tab === 'reports') return 'home';
  if (tab === 'certificates' || tab === 'admin_panel' || tab === 'users' || tab === 'invitation') return 'account';
  return 'home';
};

export default function App() {
  const { t, language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const [isOAuthCallbackRoute, setIsOAuthCallbackRoute] = useState<boolean>(
    () => typeof window !== 'undefined' && isOAuthCallbackPathname(window.location.pathname)
  );
  const [oauthFallbackErrorCode, setOauthFallbackErrorCode] = useState<GoogleOAuthErrorCode | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      if (isStoredAccessTokenLocallyUsable(localStorage.getItem('access_token'))) {
        return null;
      }
    } catch {}
    const parsed = parseRootOAuthFallbackError(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    return parsed.detected ? parsed.code : null;
  });

  const [activeTab, setActiveTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem('active_tab') as Tab;
      const validTabs: Tab[] = [
        'home', 
        'records', 
        'reports', 
        'categories', 
        'donations',
        'benefactors',
        'structure',
        'calendar',
        'history',
        'gallery',
        'account', 
        'manage_financials', 
        'manage_name_lists', 
        'certificates', 
        'users',
        'admin_panel'
      ];
      if (saved && validTabs.includes(saved)) {
        return saved;
      }
    } catch {}
    return 'home';
  });

  const mirror = scopedStorage();
  const readUsableCachedProfile = (): any | null => {
    try {
      const token = localStorage.getItem('access_token');
      if (!isStoredAccessTokenLocallyUsable(token)) {
        return null;
      }
      const cached = readOwnedProfile();
      if (!cached) return null;
      const parsed = JSON.parse(cached);
      if (!parsed || !isValidAppRole(parsed.role)) return null;
      return parsed;
    } catch {
      return null;
    }
  };

  const [actualRole, setActualRole] = useState<Role>(() => {
    const p = readUsableCachedProfile();
    return p ? (p.role as Role) : null;
  });

  const [userRole, setUserRole] = useState<Role>(() => {
    const p = readUsableCachedProfile();
    return p ? (p.role as Role) : null;
  });

  const [currentUser, setCurrentUser] = useState<any>(() => readUsableCachedProfile());

  const [isInitializing, setIsInitializing] = useState(() => {
    try {
      const token = localStorage.getItem('access_token');
      if (!token) return false;
      if (readUsableCachedProfile()) return false;
    } catch {}
    return true;
  });
  const [calendarYear, setCalendarYear] = useState<number>(() => new Date().getFullYear());
  const [visitedTabs, setVisitedTabs] = useState<Tab[]>(() => [activeTab]);
  const [navStack, setNavStack] = useState<Tab[]>(() =>
    ROOT_TABS.includes(activeTab) ? [activeTab] : [getDefaultParentTab(activeTab), activeTab]
  );
  const [navDirection, setNavDirection] = useState<'tab' | 'push' | 'pop'>('tab');
  const [isHeaderScrolled, setIsHeaderScrolled] = useState(false);
  const [galleryHeaderOverride, setGalleryHeaderOverride] = useState<GalleryHeaderOverride | null>(null);
  const [accountHeaderOverride, setAccountHeaderOverride] = useState<{ title: string; onBack: () => void } | null>(null);
  const [showMobileGalleryMenu, setShowMobileGalleryMenu] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const activeOverlayCount = useActiveOverlayCount();

  const tabScrollPositionsRef = useRef<Partial<Record<Tab, number>>>({});
  const activeTabRef = useRef<Tab>(activeTab);
  const navStackRef = useRef<Tab[]>(navStack);
  const galleryHeaderOverrideRef = useRef<GalleryHeaderOverride | null>(galleryHeaderOverride);
  const accountHeaderOverrideRef = useRef<{ title: string; onBack: () => void } | null>(accountHeaderOverride);
  activeTabRef.current = activeTab;
  navStackRef.current = navStack;
  galleryHeaderOverrideRef.current = galleryHeaderOverride;
  accountHeaderOverrideRef.current = accountHeaderOverride;

  useEffect(() => {
    setShowMobileGalleryMenu(false);
  }, [galleryHeaderOverride, activeTab]);

  useEffect(() => {
    if (!showMobileGalleryMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('[data-mobile-gallery-menu="true"]')) return;
      setShowMobileGalleryMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [showMobileGalleryMenu]);

  // Passive scroll listener for subtle native header elevation when scrolling down
  useEffect(() => {
    const onScroll = () => {
      const scrolled = window.scrollY > 10;
      setIsHeaderScrolled((prev) => (prev === scrolled ? prev : scrolled));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Workbox precaches route assets. Import route code only when the tab is visited.
  const pendingScrollYRef = useRef<number | null>(null);

  // Restore or reset scroll position synchronously BEFORE browser paint so tabs never twitch for 1 frame
  useLayoutEffect(() => {
    if (pendingScrollYRef.current !== null) {
      const targetY = pendingScrollYRef.current;
      pendingScrollYRef.current = null;
      window.scrollTo(0, targetY);
      setIsHeaderScrolled(targetY > 10);
    }
  }, [activeTab]);

  const navigateToTab = (tab: Tab, options?: { fromHistoryPop?: boolean; silentHaptic?: boolean }) => {
    const current = activeTabRef.current;

    if (tab === current) {
      if (!options?.silentHaptic) haptic.selection();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (!options?.silentHaptic) {
      haptic.selection();
    }

    // Preserve scroll position of the screen we are leaving
    tabScrollPositionsRef.current[current] = window.scrollY;

    try {
      localStorage.setItem('active_tab', tab);
    } catch {}

    const targetIsRoot = ROOT_TABS.includes(tab);
    const currentIsRoot = ROOT_TABS.includes(current);

    if (targetIsRoot) {
      pendingScrollYRef.current = tabScrollPositionsRef.current[tab] ?? 0;
      setNavDirection(currentIsRoot ? 'tab' : 'pop');
      setNavStack([tab]);
      setVisitedTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
      setActiveTab(tab);
    } else {
      pendingScrollYRef.current = 0;
      setNavDirection('push');
      setNavStack((prev) => (prev[prev.length - 1] === tab ? prev : [...prev, tab]));
      setVisitedTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
      setActiveTab(tab);

      if (!options?.fromHistoryPop) {
        try {
          window.history.pushState({ wsdNativeStack: true, tab }, '');
        } catch {}
      }
    }
  };

  const handleGoBack = (fromHistoryPop = false) => {
    const current = activeTabRef.current;
    if (current === 'gallery' && galleryHeaderOverrideRef.current) {
      galleryHeaderOverrideRef.current.onBack();
      return;
    }
    if (current === 'account' && accountHeaderOverrideRef.current) {
      accountHeaderOverrideRef.current.onBack();
      return;
    }
    const stack = navStackRef.current;
    const parentTab: Tab =
      stack.length > 1 ? stack[stack.length - 2] : getDefaultParentTab(current);

    haptic.selection();
    tabScrollPositionsRef.current[current] = 0;
    pendingScrollYRef.current = tabScrollPositionsRef.current[parentTab] ?? 0;

    setNavDirection('pop');
    setNavStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : [parentTab]));
    setVisitedTabs((prev) => (prev.includes(parentTab) ? prev : [...prev, parentTab]));
    setActiveTab(parentTab);

    try {
      localStorage.setItem('active_tab', parentTab);
    } catch {}

    if (!fromHistoryPop && window.history.state?.wsdNativeStack) {
      try {
        window.history.replaceState({}, '');
      } catch {}
    }
  };

  // Native Android/Browser hardware Back button pops pushed stack screens smoothly
  useEffect(() => {
    const onPopState = () => {
      if (!ROOT_TABS.includes(activeTabRef.current)) {
        handleGoBack(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('active_tab', activeTab);
    } catch {}
    setVisitedTabs((prev) => (prev.includes(activeTab) ? prev : [...prev, activeTab]));
  }, [activeTab]);

  const handleMobileTabClick = (tab: Tab) => {
    const reportsParent = getReportsParentTab(navStackRef.current);
    // If tapping Home while on a pushed Home child, pop cleanly to Home
    if (
      tab === 'home' &&
      (['calendar', 'history', 'benefactors', 'structure', 'gallery'].includes(activeTab) ||
        (activeTab === 'reports' && reportsParent === 'home'))
    ) {
      handleGoBack();
      return;
    }
    // If tapping Account while on a pushed Account child, pop cleanly to Account
    if (
      tab === 'account' &&
      (['certificates', 'admin_panel', 'users', 'invitation'].includes(activeTab) ||
        (activeTab === 'reports' && reportsParent === 'account'))
    ) {
      handleGoBack();
      return;
    }
    navigateToTab(tab);
  };
  
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedNotification, setSelectedNotification] = useState<any>(null);
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const [showDesktopMenu, setShowDesktopMenu] = useState(false);
  const desktopMenuRef = useRef<HTMLDivElement>(null);
  const clearAccountViews = () => {
    setNotifications([]);
    setSelectedNotification(null);
    setShowNotifications(false);
    setUnreadCount(0);
    setShowOutboxModal(false);
    setSyncToast(null);
  };
  const [syncToast, setSyncToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (desktopMenuRef.current && !desktopMenuRef.current.contains(event.target as Node)) {
        setShowDesktopMenu(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowDesktopMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    const onSyncCompleted = (e: any) => {
      const { success, failed } = e.detail || {};
      if (success > 0 && failed === 0) {
        setSyncToast({
          message: language === 'en'
            ? `Successfully synced ${success} item${success > 1 ? 's' : ''}`
            : `បានបញ្ជូនទិន្នន័យ ${success} ទៅកាន់ម៉ាស៊ីនមេដោយជោគជ័យ`,
          type: 'success'
        });
        setTimeout(() => setSyncToast(null), 4000);
      } else if (failed > 0) {
        setSyncToast({
          message: language === 'en'
            ? `Sync completed: ${success} synced, ${failed} failed`
            : `បញ្ជូនទិន្នន័យ៖ ជោគជ័យ ${success}, មិនទាន់ជោគជ័យ ${failed}`,
          type: 'error'
        });
        setTimeout(() => setSyncToast(null), 5000);
      }
    };

    window.addEventListener('wsd-sync-completed', onSyncCompleted);
    return () => {
      window.removeEventListener('wsd-sync-completed', onSyncCompleted);
    };
  }, [language]);

  // Open Buddhist Calendar page directly when user taps a Lock Screen notification
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('open') === 'calendar') {
        params.delete('open');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
        navigateToTab('calendar', { silentHaptic: true });
      }
    } catch {}

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_CALENDAR') {
        navigateToTab('calendar', { silentHaptic: true });
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    // Quietly check today/tomorrow Seil & monastery events for local OS alerts if enabled (lazy-loaded)
    const timer = setTimeout(() => {
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        localStorage.getItem('wsd_calendar_push_enabled') === '1'
      ) {
        Promise.all([api.getEvents(), import('./lib/pushNotifications')])
          .then(([evList, pushMod]) => {
            if (Array.isArray(evList)) {
              pushMod.checkAndNotifyUpcomingLocally(evList);
            }
          })
          .catch(() => {});
      }
    }, 5000);

    return () => {
      clearTimeout(timer);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, []);

  useEffect(() => {
    let hasValidSession = false;
    try {
      hasValidSession = isStoredAccessTokenLocallyUsable(localStorage.getItem('access_token'));
    } catch {}

    const consumed = consumeRootOAuthFallbackError({
      hasValidAuthenticatedSession: hasValidSession,
    });
    if (consumed.detected) {
      setOauthFallbackErrorCode(consumed.ignoredForAuthenticatedSession ? null : consumed.code);
    }
  }, []);

  useEffect(() => {
    const onAuthExpired = () => {
      clearAccountViews();
      setCurrentUser(null);
      setActualRole(null);
      setUserRole(null);
    };
    window.addEventListener('auth-token-expired', onAuthExpired);

    // Cross-tab logout and account-switch coordination
    const onStorageChange = (event: StorageEvent) => {
      const action = handleCrossTabAuthStorageEvent({
        key: event.key,
        oldValue: event.oldValue,
        newValue: event.newValue,
      });
      if (!event.key || action === 'logout' || action === 'account_changed') {
        clearAccountViews();
        setCurrentUser(null);
        setActualRole(null);
        setUserRole(null);
      }
      if (action === 'account_changed') {
        fetchUserRole();
      }
    };
    window.addEventListener('storage', onStorageChange);

    // Sync active Supabase project scope from non-secret /api/health metadata (preserves pending offline outbox)
    import('./lib/envIsolation')
      .then(({ syncProjectScopeWithBackend }) =>
        import('./lib/offlineStore').then(({ clearAllCache }) =>
          syncProjectScopeWithBackend(clearAllCache)
        )
      )
      .catch(() => {});

    // Defer background offline prewarm until after initial UI settles so startup stays instant
    const prewarmTimer = setTimeout(() => {
      api.prewarmOfflineDatabase().catch(() => {});
    }, 8000);

    const handleOnlinePrewarm = () => {
      api.prewarmOfflineDatabase().catch(() => {});
    };
    window.addEventListener('online', handleOnlinePrewarm);

    let token: string | null = null;
    try {
      token = localStorage.getItem('access_token');
    } catch {}
    if (token) {
      fetchUserRole();
    } else {
      setIsInitializing(false);
    }
    return () => {
      clearTimeout(prewarmTimer);
      window.removeEventListener('auth-token-expired', onAuthExpired);
      window.removeEventListener('storage', onStorageChange);
      window.removeEventListener('online', handleOnlinePrewarm);
    };
  }, []);

  const inboxRequest = useRef(0);
  useEffect(() => {
    if (!currentUser?.id) return;
    const refresh = () => void fetchNotifications();
    const onRead = (event: StorageEvent) => {
      if (event.key?.startsWith(offlineScope()) && event.key.includes('notifications')) refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('wsd-data-refreshed', refresh);
    window.addEventListener('storage', onRead);
    const interval = setInterval(refresh, 180000);
    return () => {
      inboxRequest.current++;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('wsd-data-refreshed', refresh);
      window.removeEventListener('storage', onRead);
      clearInterval(interval);
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (currentUser?.id) return syncEngine.startBackgroundSyncListener();
  }, [currentUser?.id]);

  const fetchUserRole = async () => {
    try {
      const data = await api.getMe();
      if (!data || !isValidAppRole(data.role)) {
        // Never retain stale/expired admin privileges if server verification fails or token was cleared
        const token = localStorage.getItem('access_token');
        if (!token || !isStoredAccessTokenLocallyUsable(token)) {
          setCurrentUser(null);
          setActualRole(null);
          setUserRole(null);
        }
        return;
      }
      setCurrentUser(data);
      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(data));
      } catch {}
      const role = data.role as Role;
      setActualRole(role);
      setUserRole(role);
    } catch {
      const token = localStorage.getItem('access_token');
      if (!token || !isStoredAccessTokenLocallyUsable(token)) {
        setCurrentUser(null);
        setActualRole(null);
        setUserRole(null);
      }
    } finally {
      setIsInitializing(false);
    }
  };

  const fetchNotifications = async () => {
    const scope = offlineScope();
    const notificationStorage = scopedStorage(scope);
    const request = ++inboxRequest.current;
    try {
      const data = await api.getNotifications();
      if (scope !== offlineScope() || request !== inboxRequest.current || !Array.isArray(data)) return;
      const result = inbox(data, notificationStorage.getItem('cleared_notifications_at'),
        notificationStorage.getItem('read_notifications'), notificationStorage.getItem('last_read_notifications'));
      setNotifications(result.items);
      setUnreadCount(result.unread);
    } catch (err: any) {
      console.warn('Notifications temporarily unavailable:', err);
    }
  };

  useEffect(() => {
    if (!showNotifications || !notifications.length) return;
    const keys = JSON.stringify(notifications.map(noticeKey));
    if (mirror.getItem('read_notifications') !== keys) mirror.setItem('read_notifications', keys);
    setUnreadCount(0);
  }, [showNotifications, notifications]);

  const handleOpenNotifications = () => {
    haptic.selection();
    setShowNotifications(true);
    void fetchNotifications();
  };

  const handleNativeRefresh = async () => {
    window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
    await fetchUserRole();
  };

  const handleClearAllNotifications = async () => {
    try {
      const now = new Date().toISOString();
      mirror.setItem('cleared_notifications_at', now);
      mirror.setItem('last_read_notifications', now);
      setNotifications([]);
      setUnreadCount(0);

      // Only verified admins can globally delete server-side notification records
      if (actualRole === 'admin') {
        await api.clearNotifications().catch((err: any) => {
          console.warn('Backend clear notifications warning:', err);
        });
      }
    } catch (error) {
      console.error('Failed to clear notifications:', error);
      setNotifications([]);
      setUnreadCount(0);
    }
  };

  const handleNotificationClick = (notif: any) => {
    setSelectedNotification(notif);
  };

  const handleLogout = async () => {
    clearAccountViews();
    await api.logout();
    localStorage.removeItem('active_tab');
    localStorage.removeItem('account_subview');
    setActualRole(null);
    setUserRole(null);
    setCurrentUser(null);
    setActiveTab('home');
    setNavStack(['home']);
    setVisitedTabs(['home']);
    tabScrollPositionsRef.current = {};
  };

  const toggleLanguage = () => {
    setLanguage(language === 'km' ? 'en' : 'km');
  };

  const toggleTheme = () => {
    setTheme(theme === 'light' ? 'dark' : 'light');
  };

  const handleLogin = (role: 'admin' | 'user') => {
    notifyClientSessionEstablished();
    setOauthFallbackErrorCode(null);
    setUserRole(role);
    setActualRole(role);
    fetchUserRole();
    api.prewarmOfflineDatabase().catch(() => {});
  };

  const handleOAuthCallbackSuccess = useCallback((role: 'admin' | 'user') => {
    notifyClientSessionEstablished();
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        window.history.replaceState({}, document.title, '/');
      } catch {}
    }

    // Hydrate verified user profile immediately from single session store so Home renders cleanly
    try {
      const cachedRaw = readOwnedProfile();
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed && typeof parsed === 'object') {
          setCurrentUser(parsed);
        }
      }
      localStorage.setItem('active_tab', 'home');
    } catch {}

    // Explicitly navigate to the Home Page and exit callback route
    setOauthFallbackErrorCode(null);
    setActiveTab('home');
    setNavStack(['home']);
    setVisitedTabs((prev) => (prev.includes('home') ? prev : [...prev, 'home']));
    setIsOAuthCallbackRoute(false);
    setIsInitializing(false);
    handleLogin(role);
  }, []);

  const handleOAuthCallbackReturn = useCallback(() => {
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        window.history.replaceState({}, document.title, '/');
      } catch {}
    }
    setIsOAuthCallbackRoute(false);
    setIsInitializing(false);
  }, []);

  const handleClearOAuthFallbackError = useCallback(() => {
    setOauthFallbackErrorCode(null);
  }, []);

  if (isOAuthCallbackRoute) {
    return (
      <OAuthCallbackScreen
        isKm={language === 'km'}
        onSuccess={handleOAuthCallbackSuccess}
        onReturnToLogin={handleOAuthCallbackReturn}
      />
    );
  }

  if (isInitializing) {
    return <LoadingScreen />;
  }

  if (!userRole) {
    return (
      <>
        <AuthComponent
          onLogin={handleLogin}
          oauthFallbackErrorCode={oauthFallbackErrorCode}
          onClearOAuthFallbackError={handleClearOAuthFallbackError}
        />
        <WaterRippleOverlay />
        <InstallPrompt />
      </>
    );
  }

  const reportsParentTab = getReportsParentTab(navStack);

  const desktopPrimaryLinks: Array<{ id: Tab; label: string; active: boolean }> = [
    {
      id: 'home',
      label: t('nav_home'),
      active:
        ['home', 'history', 'calendar', 'benefactors', 'structure', 'gallery'].includes(activeTab) ||
        (activeTab === 'reports' && reportsParentTab === 'home'),
    },
    {
      id: 'records',
      label: t('nav_finance'),
      active: activeTab === 'records',
    },
    {
      id: 'categories',
      label: t('nav_list'),
      active: activeTab === 'categories',
    },
    {
      id: 'donations',
      label: language === 'en' ? 'Donations' : 'បរិច្ចាគ',
      active: activeTab === 'donations',
    },
    {
      id: 'account',
      label: t('nav_account'),
      active:
        ['account', 'users', 'certificates', 'admin_panel', 'invitation'].includes(activeTab) ||
        (activeTab === 'reports' && reportsParentTab === 'account'),
    },
  ];

  const isAdminUser = actualRole === 'admin' || userRole === 'admin';
  const accountDisplayName = currentUser?.full_name || currentUser?.username || t('nav_account');

  const mobileHeaderTitle = (() => {
    if (language === 'en') {
      switch (activeTab) {
        case 'home': return 'WSD Management';
        case 'records': return 'Finance';
        case 'categories': return 'Name Lists';
        case 'benefactors': return 'Benefactors';
        case 'structure': return 'Structure';
        case 'donations': return 'Donations';
        case 'calendar': return `Khmer Calendar ${calendarYear}`;
        case 'history': return 'About Wat Snay Duoc';
        case 'gallery': return 'Photo Gallery';
        case 'reports': return 'Reports';
        case 'invitation': return 'Invitation Letter';
        case 'certificates': return 'Certificates';
        case 'account': return 'Account';
        case 'admin_panel':
        case 'users': return 'Management';
        default: return 'WSD Management';
      }
    }
    switch (activeTab) {
      case 'home': return 'កម្មវិធីគ្រប់គ្រង វ.ស.ដ';
      case 'records': return 'ហិរញ្ញវត្ថុ';
      case 'categories': return 'បញ្ជីផ្សេងៗ';
      case 'benefactors': return 'សប្បុរសជន';
      case 'structure': return 'រចនាសម្ព័ន្ធវត្ត';
      case 'donations': return 'ចូលរួមបរិច្ចាគ';
      case 'calendar': return `ប្រតិទិនខ្មែរ ឆ្នាំ${toKhmerNumber(calendarYear)}`;
      case 'history': return 'ប្រវត្តិវត្តស្នាយដួច';
      case 'gallery': return 'កម្រងរូបភាព';
      case 'reports': return 'របាយការណ៍';
      case 'invitation': return 'លិខិតអញ្ជើញ';
      case 'certificates': return 'វិញ្ញាបនបត្រ';
      case 'account': return 'គណនី';
      case 'admin_panel':
      case 'users': return 'ផ្ទាំងគ្រប់គ្រង';
      default: return 'កម្មវិធីគ្រប់គ្រង វ.ស.ដ';
    }
  })();

  return (
    <div key={currentUser?.id ?? "guest"} className="relative flex flex-col min-h-[100dvh] bg-transparent text-[var(--wsd-text)] overflow-x-clip w-full max-w-full">
      <NatureWaterBackdrop />
      <WaterRippleOverlay />

      {/* Desktop & Tablet Liquid Glass Top Navigation Bar (Hidden while Full-Screen Photo Viewer is Open) */}
      <header
        className={`hidden md:block sticky top-0 z-40 w-full wsd-glass-header gpu-layer transition-opacity duration-150 ${
          isLightboxOpen ? 'opacity-0 pointer-events-none invisible' : ''
        }`}
      >
        <div className="max-w-6xl mx-auto px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateToTab('home')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer group wsd-pressable"
          >
            <img
              src="/logo.png"
              alt={t('app_title')}
              className="w-8 h-8 object-contain shrink-0"
            />
            <span
              className={`text-[var(--wsd-heading)] group-hover:text-[var(--wsd-accent)] transition-colors whitespace-nowrap shrink-0 ${
                language === 'en'
                  ? 'font-rajdhani font-bold text-xl tracking-wide'
                  : 'font-title text-[18px] leading-[1.6]'
              }`}
            >
              {language === 'en' ? 'WSD Management' : 'កម្មវិធីគ្រប់គ្រង វ.ស.ដ'}
            </span>
          </button>

          {/* Zone 2: 5 Core Destinations */}
          <nav
            aria-label={language === 'en' ? 'Primary navigation' : 'ម៉ឺនុយរុករកចម្បង'}
            className="flex items-center gap-6 lg:gap-8 h-full"
          >
            {desktopPrimaryLinks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                aria-current={item.active ? 'page' : undefined}
                className={`relative h-full inline-flex items-center text-[14.5px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  item.active
                    ? 'text-[var(--wsd-accent)] font-semibold'
                    : 'text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] font-normal'
                }`}
              >
                {item.label}
                {item.active && (
                  <motion.span
                    layoutId="wsd-desktop-nav-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute bottom-0 inset-x-0 h-[2px] rounded-full bg-[var(--wsd-accent)]"
                  />
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: Notifications & Account Menu */}
          <div className="flex items-center gap-2 shrink-0">
            <NetworkStatusBadge
              className="text-[var(--wsd-accent)]"
              onClick={() => setShowOutboxModal(true)}
            />

            <button
              type="button"
              onClick={handleOpenNotifications}
              className="relative w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)] transition-colors cursor-pointer shrink-0 wsd-pressable"
              title="ការជូនដំណឹង"
              aria-label="ការជូនដំណឹង"
            >
              <Bell className="w-[19px] h-[19px] stroke-[1.75]" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 min-w-[16px] h-4 bg-[var(--wsd-danger)] rounded-full flex items-center justify-center text-[10px] text-white font-rajdhani font-bold px-1">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            <div className="relative" ref={desktopMenuRef}>
              <button
                type="button"
                onClick={() => setShowDesktopMenu((prev) => !prev)}
                aria-expanded={showDesktopMenu}
                aria-haspopup="menu"
                className={`inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-[14px] wsd-glass-control text-[13.5px] transition-colors cursor-pointer whitespace-nowrap shrink-0 wsd-pressable ${
                  showDesktopMenu
                    ? 'text-[var(--wsd-accent)]'
                    : 'text-[var(--wsd-text)] hover:text-[var(--wsd-accent)]'
                }`}
              >
                <User className="w-4 h-4 stroke-[1.75] shrink-0 text-[var(--wsd-accent)]" />
                <span className="max-w-[120px] truncate">{accountDisplayName}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--wsd-text-muted)] transition-transform duration-200 ${
                    showDesktopMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {showDesktopMenu && (
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute right-0 mt-2 w-60 wsd-glass-sheet rounded-[20px] py-1.5 z-50 overflow-hidden"
                  >
                    {[
                      { id: 'account' as Tab, label: t('nav_account'), icon: User },
                      { id: 'benefactors' as Tab, label: language === 'en' ? 'Benefactors' : 'សប្បុរសជន', icon: UsersIcon },
                      { id: 'structure' as Tab, label: language === 'en' ? 'Structure' : 'រចនាសម្ព័ន្ធ', icon: Network },
                      { id: 'history' as Tab, label: language === 'en' ? 'About Wat' : 'ប្រវត្តិវត្ត', icon: Landmark },
                      { id: 'gallery' as Tab, label: language === 'en' ? 'Photo Gallery' : 'កម្រងរូបភាព', icon: Images },
                      { id: 'reports' as Tab, label: t('nav_reports'), icon: FileText },
                      ...(isAdminUser
                        ? [{ id: 'invitation' as Tab, label: language === 'en' ? 'Invitation Letter' : 'លិខិតអញ្ជើញ', icon: Pencil }]
                        : []),
                      { id: 'certificates' as Tab, label: t('profile_certificates'), icon: Award },
                      ...(isAdminUser
                        ? [{ id: 'admin_panel' as Tab, label: language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង', icon: ShieldCheck }]
                        : []),
                    ].map((menuItem) => {
                      const ItemIcon = menuItem.icon;
                      const isItemActive =
                        activeTab === menuItem.id ||
                        (menuItem.id === 'admin_panel' && activeTab === 'users');
                      return (
                        <button
                          key={menuItem.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            navigateToTab(menuItem.id);
                            setShowDesktopMenu(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-[13.5px] text-left transition-colors cursor-pointer ${
                            isItemActive
                              ? 'text-[var(--wsd-accent)] font-semibold bg-[var(--wsd-accent-soft)]'
                              : 'text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)]/60'
                          }`}
                        >
                          <ItemIcon className="w-4 h-4 stroke-[1.75] shrink-0" />
                          <span className="truncate">{menuItem.label}</span>
                        </button>
                      );
                    })}

                    <div className="my-1.5 h-px bg-[var(--wsd-hairline)]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        toggleLanguage();
                        setShowDesktopMenu(false);
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-[13.5px] text-left text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)]/60 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <Globe className="w-4 h-4 stroke-[1.75] shrink-0 text-[var(--wsd-text-secondary)]" />
                        <span>{t('profile_change_lang')}</span>
                      </span>
                      <span className="text-xs font-rajdhani font-semibold text-[var(--wsd-accent)]">
                        {language === 'km' ? 'KM' : 'EN'}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        toggleTheme();
                        setShowDesktopMenu(false);
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-[13.5px] text-left text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)]/60 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        {theme === 'dark' ? (
                          <Sun className="w-4 h-4 stroke-[1.75] shrink-0 text-[var(--wsd-text-secondary)]" />
                        ) : (
                          <Moon className="w-4 h-4 stroke-[1.75] shrink-0 text-[var(--wsd-text-secondary)]" />
                        )}
                        <span>{theme === 'dark' ? t('profile_theme_light_label') : t('profile_theme_dark_label')}</span>
                      </span>
                    </button>

                    <div className="my-1.5 h-px bg-[var(--wsd-hairline)]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowDesktopMenu(false);
                        handleLogout();
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-[13.5px] text-left text-[var(--wsd-danger)] hover:bg-[var(--wsd-danger-soft)] transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4 stroke-[1.75] shrink-0" />
                      <span>{t('profile_logout')}</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Integrated Edge-to-Edge Native App Bar (Hidden while Full-Screen Photo Viewer is Open) */}
      {!isLightboxOpen && (
        <header
          className={`md:hidden fixed top-0 left-0 right-0 z-50 wsd-native-bar-top pt-[env(safe-area-inset-top)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] transition-shadow duration-200 gpu-layer ${
            isHeaderScrolled
              ? 'shadow-[0_4px_16px_-8px_rgba(22,28,26,0.12)] dark:shadow-[0_4px_16px_-6px_rgba(0,0,0,0.45)]'
              : ''
          }`}
        >
          {(() => {
            const activeGalleryDetail =
              activeTab === 'gallery' ? galleryHeaderOverride : null;
            const activeAccountSub =
              activeTab === 'account' ? accountHeaderOverride : null;
            const activeSubHeader = activeGalleryDetail || activeAccountSub;

            return (
              <div className="h-[52px] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {activeSubHeader || !ROOT_TABS.includes(activeTab) ? (
                    <button
                      type="button"
                      onClick={() =>
                        activeSubHeader
                          ? activeSubHeader.onBack()
                          : handleGoBack()
                      }
                      aria-label={language === 'en' ? 'Back' : 'ត្រឡប់ក្រោយ'}
                      className="-ml-2 w-11 h-11 rounded-full text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)] wsd-pressable flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChevronLeft className="w-[20px] h-[20px] stroke-[2]" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigateToTab('home')}
                      aria-label={t('app_title')}
                      className="-ml-1.5 w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer wsd-pressable"
                    >
                      <img
                        src="/logo.png"
                        alt={t('app_title')}
                        className="w-7 h-7 rounded-full object-contain border border-[var(--wsd-border)]"
                      />
                    </button>
                  )}

                  <div className="flex items-center gap-1.5 min-w-0">
                    <h1
                      className={`text-[var(--wsd-heading)] select-none truncate ${
                        language === 'en'
                          ? 'font-rajdhani font-bold text-[17px] tracking-wide'
                          : 'font-title text-[16px] leading-[1.55] py-0.5'
                      }`}
                    >
                      {activeSubHeader ? activeSubHeader.title : mobileHeaderTitle}
                    </h1>
                    {!activeGalleryDetail && (
                      <NetworkStatusBadge
                        className="text-[var(--wsd-accent)]"
                        onClick={() => setShowOutboxModal(true)}
                      />
                    )}
                  </div>
                </div>

                {activeGalleryDetail ? (
                  activeGalleryDetail.onEdit || activeGalleryDetail.onDelete ? (
                    <div
                      className="relative shrink-0 flex items-center"
                      data-mobile-gallery-menu="true"
                    >
                      <button
                        type="button"
                        onClick={() => setShowMobileGalleryMenu((prev) => !prev)}
                        aria-label={language === 'en' ? 'Album actions' : 'ជម្រើសអាល់ប៊ុម'}
                        aria-expanded={showMobileGalleryMenu}
                        className="w-11 h-11 rounded-full text-[var(--wsd-text)] hover:text-[var(--wsd-accent)] wsd-pressable flex items-center justify-center cursor-pointer"
                      >
                        <MoreHorizontal className="w-[19px] h-[19px] stroke-[1.9]" />
                      </button>

                      <AnimatePresence>
                        {showMobileGalleryMenu && (
                          <motion.div
                            role="menu"
                            initial={{ opacity: 0, y: 6, scale: 0.96 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 4, scale: 0.96 }}
                            transition={{ duration: 0.14 }}
                            className="absolute right-0 top-full mt-1.5 w-44 wsd-glass-sheet rounded-[16px] py-1 z-50 overflow-hidden"
                          >
                            {activeGalleryDetail.onEdit && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setShowMobileGalleryMenu(false);
                                  activeGalleryDetail.onEdit?.();
                                }}
                                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-left text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)] cursor-pointer"
                              >
                                <Pencil className="w-4 h-4 text-[var(--wsd-accent)] stroke-[1.8]" />
                                <span>{language === 'en' ? 'Edit Album' : 'កែអាល់ប៊ុម'}</span>
                              </button>
                            )}
                            {activeGalleryDetail.onEdit && activeGalleryDetail.onDelete && (
                              <div className="my-0.5 h-px bg-[var(--wsd-hairline)]" />
                            )}
                            {activeGalleryDetail.onDelete && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setShowMobileGalleryMenu(false);
                                  activeGalleryDetail.onDelete?.();
                                }}
                                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-left text-[var(--wsd-danger)] hover:bg-[var(--wsd-danger-soft)] cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4 stroke-[1.8]" />
                                <span>{language === 'en' ? 'Delete' : 'លុប'}</span>
                              </button>
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ) : (
                    <div className="w-3 shrink-0" />
                  )
                ) : (
                  <div className="relative shrink-0 flex items-center">
                    <button
                      type="button"
                      onClick={handleOpenNotifications}
                      aria-label="ការជូនដំណឹង"
                      className="min-w-[44px] h-11 px-1.5 rounded-full text-[var(--wsd-text)] hover:text-[var(--wsd-accent)] wsd-pressable inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Bell className="w-[19px] h-[19px] stroke-[1.75]" />
                      {unreadCount > 0 && (
                        <span className="text-[13px] text-[var(--wsd-danger)] font-rajdhani font-bold tabular-nums leading-none">
                          {unreadCount > 9 ? '9+' : unreadCount}
                        </span>
                      )}
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </header>
      )}

      {/* Native Mobile Pull-to-Refresh & Left-Edge Swipe-Back Gestures */}
      <NativePullToRefresh
        onRefresh={handleNativeRefresh}
        disabled={
          isLightboxOpen ||
          activeOverlayCount > 0 ||
          showNotifications ||
          !!selectedNotification ||
          showOutboxModal
        }
      />
      <NativeEdgeSwipeBack
        enabled={
          !isLightboxOpen &&
          activeOverlayCount === 0 &&
          !ROOT_TABS.includes(activeTab) &&
          !showNotifications &&
          !selectedNotification &&
          !showOutboxModal
        }
        onBack={() => handleGoBack()}
      />

      {/* Notifications Bottom Sheet (Centralized Portal Liquid Glass Sheet) */}
      <AnimatePresence>
        {showNotifications && (
          <ModalSheet
            onClose={() => setShowNotifications(false)}
            ariaLabel="ការជូនដំណឹង"
            closeLabel="បិទ"
            maxWidthClass="sm:max-w-md"
            zIndexClass="z-[9000]"
            draggable
            title={
              <h3 className="font-title text-[16px] text-[var(--wsd-text)] flex items-center gap-2 leading-[1.55]">
                ការជូនដំណឹង
                {unreadCount > 0 && (
                  <span className="text-[var(--wsd-danger)] text-xs font-bold font-rajdhani tabular-nums">
                    ({unreadCount})
                  </span>
                )}
              </h3>
            }
            headerExtra={
              notifications.length > 0 ? (
                <button
                  type="button"
                  onClick={handleClearAllNotifications}
                  className="w-11 h-11 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-danger)] rounded-full transition-colors flex items-center justify-center cursor-pointer"
                  title="លុបទាំងអស់"
                  aria-label="លុបទាំងអស់"
                >
                  <Trash2 className="w-[18px] h-[18px] stroke-[1.75]" />
                </button>
              ) : undefined
            }
            bodyClassName="pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <div className="divide-y divide-[var(--wsd-hairline)]">
              {notifications.length > 0 ? (
                notifications.map((notif: any) => (
                  <button
                    type="button"
                    key={notif.id}
                    onClick={() => handleNotificationClick(notif)}
                    className="w-full text-left px-5 py-3.5 hover:bg-[var(--wsd-accent-soft)]/50 active:bg-[var(--wsd-accent-soft)] transition-colors cursor-pointer"
                  >
                    <div className="flex items-start gap-3">
                      <Bell className="w-4 h-4 mt-1 text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-[14px] font-medium text-[var(--wsd-text)] leading-[1.6] mb-0.5">
                          {notif.title}
                        </p>
                        <p className="text-[13px] text-[var(--wsd-text-secondary)] leading-[1.6]">
                          {notif.message}
                        </p>
                        <p className="text-[11px] text-[var(--wsd-text-muted)] mt-1.5 flex items-center gap-1.5 font-rajdhani tabular-nums">
                          <span>{new Date(notif.created_at).toLocaleDateString('km-KH')}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {new Date(notif.created_at).toLocaleTimeString('km-KH', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </p>
                      </div>
                    </div>
                  </button>
                ))
              ) : (
                <div className="py-14 px-4 text-center">
                  <Bell className="w-7 h-7 text-[var(--wsd-text-muted)] stroke-[1.5] mx-auto mb-2.5" />
                  <p className="text-[var(--wsd-text-secondary)] text-[14px]">
                    មិនមានការជូនដំណឹងថ្មីទេ
                  </p>
                </div>
              )}
            </div>
          </ModalSheet>
        )}
      </AnimatePresence>

      {/* Notification Detail Sheet (Centralized Portal Liquid Glass Sheet) */}
      <AnimatePresence>
        {selectedNotification && (
          <ModalSheet
            onClose={() => setSelectedNotification(null)}
            ariaLabel={selectedNotification.title}
            closeLabel="បិទ"
            maxWidthClass="sm:max-w-sm"
            zIndexClass="z-[9050]"
            draggable
            title={
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell
                  className={`w-[18px] h-[18px] stroke-[1.75] shrink-0 ${
                    selectedNotification.type === 'expense'
                      ? 'text-[var(--wsd-danger)]'
                      : 'text-[var(--wsd-accent)]'
                  }`}
                />
                <h3 className="font-title text-[var(--wsd-text)] text-[16px] leading-[1.55] truncate">
                  {selectedNotification.title}
                </h3>
              </div>
            }
            bodyClassName="p-5"
            footer={
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedNotification(null)}
                  className="flex-1 min-h-[44px] rounded-[14px] text-sm text-[var(--wsd-text)] wsd-glass-control wsd-pressable cursor-pointer"
                >
                  បិទ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedNotification.target_tab === 'calendar') {
                      navigateToTab('calendar');
                    } else if (selectedNotification.target_tab === 'manage_name_lists') {
                      navigateToTab(actualRole === 'admin' ? 'manage_name_lists' : 'categories');
                    } else if (ROOT_TABS.includes(selectedNotification.target_tab)) {
                      navigateToTab(selectedNotification.target_tab as Tab);
                    }
                    setShowNotifications(false);
                    setSelectedNotification(null);
                  }}
                  className="flex-1 min-h-[44px] rounded-[14px] text-sm font-medium text-[var(--wsd-accent-fg)] bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] wsd-pressable cursor-pointer"
                >
                  ទៅកាន់ទំព័រ
                </button>
              </div>
            }
          >
            <p className="text-[14.5px] text-[var(--wsd-text-secondary)] leading-[1.7] mb-4">
              {selectedNotification.message}
            </p>

            <p className="text-xs text-[var(--wsd-text-muted)] font-rajdhani tabular-nums">
              ពេលវេលា៖ {new Date(selectedNotification.created_at).toLocaleDateString('km-KH')} ·{' '}
              {new Date(selectedNotification.created_at).toLocaleTimeString('km-KH', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </ModalSheet>
        )}
      </AnimatePresence>

      {/* Main Content Shell with Safe-Area Clearance Below Floating Header */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 pt-[calc(54px+env(safe-area-inset-top))] pb-[calc(66px+env(safe-area-inset-bottom))] md:pt-0 md:pb-0">
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-1.5 pb-4 md:py-6">
          <div className="h-full">
            <Suspense
              fallback={
                <div className="py-24 flex flex-col items-center justify-center gap-3">
                  <div className="w-6 h-6 border-2 border-[var(--wsd-accent)] border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs text-[var(--wsd-text-secondary)]">កំពុងដំណើរការ...</span>
                </div>
              }
            >
              {/* Keep-Alive Primary Tabs: Stay mounted once visited with preserved scroll & native transitions */}
              {visitedTabs.includes('home') && (
                <div
                  className={
                    activeTab === 'home'
                      ? navDirection === 'pop'
                        ? 'animate-stack-pop'
                        : 'animate-tab-enter'
                      : 'hidden'
                  }
                  aria-hidden={activeTab !== 'home'}
                >
                  <Dashboard
                    isActive={activeTab === 'home'}
                    onNavigateTab={(tab) => navigateToTab(tab)}
                    onOpenCalendar={() => navigateToTab('calendar')}
                    userRole={userRole}
                  />
                </div>
              )}

              {visitedTabs.includes('records') && (
                <div
                  className={
                    activeTab === 'records'
                      ? navDirection === 'pop'
                        ? 'animate-stack-pop'
                        : 'animate-tab-enter'
                      : 'hidden'
                  }
                  aria-hidden={activeTab !== 'records'}
                >
                  <RecordsComponent userRole={userRole} />
                </div>
              )}

              {visitedTabs.includes('categories') && (
                <div
                  className={
                    activeTab === 'categories'
                      ? navDirection === 'pop'
                        ? 'animate-stack-pop'
                        : 'animate-tab-enter'
                      : 'hidden'
                  }
                  aria-hidden={activeTab !== 'categories'}
                >
                  <NameLists userRole={userRole} />
                </div>
              )}

              {visitedTabs.includes('donations') && (
                <div
                  className={
                    activeTab === 'donations'
                      ? navDirection === 'pop'
                        ? 'animate-stack-pop'
                        : 'animate-tab-enter'
                      : 'hidden'
                  }
                  aria-hidden={activeTab !== 'donations'}
                >
                  <DonationsPage
                    userRole={userRole}
                    currentUser={currentUser}
                    isActive={activeTab === 'donations'}
                    onNavigateTab={(tab) => navigateToTab(tab)}
                  />
                </div>
              )}

              {activeTab === 'account' && (
                <div
                  className={
                    activeTab === 'account'
                      ? navDirection === 'pop'
                        ? 'animate-stack-pop'
                        : 'animate-tab-enter'
                      : 'hidden'
                  }
                  aria-hidden={activeTab !== 'account'}
                >
                  <AccountProfile
                    key={currentUser?.id}
                    currentUser={currentUser}
                    onUpdateCurrentUser={setCurrentUser}
                    userRole={userRole}
                    actualRole={actualRole}
                    onLogout={handleLogout}
                    onManageUsers={() => navigateToTab('admin_panel')}
                    onCertificates={() => navigateToTab('certificates')}
                    onReports={() => navigateToTab('reports')}
                    onInvitationLetter={() => navigateToTab('invitation')}
                    onMobileHeaderChange={setAccountHeaderOverride}
                  />
                </div>
              )}

              {visitedTabs.includes('calendar') && (
                <div className={activeTab === 'calendar' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'calendar'}>
                  <BuddhistCalendar
                    key={userRole}
                    userRole={userRole}
                    onYearChange={setCalendarYear}
                    onBack={() => handleGoBack()}
                  />
                </div>
              )}

              {visitedTabs.includes('benefactors') && (
                <div className={activeTab === 'benefactors' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'benefactors'}>
                  <BenefactorsPage
                    userRole={userRole}
                    onBack={() => handleGoBack()}
                  />
                </div>
              )}

              {visitedTabs.includes('structure') && (
                <div className={activeTab === 'structure' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'structure'}>
                  <MonasteryStructure
                    userRole={userRole}
                    isActive={activeTab === 'structure'}
                    onBack={() => handleGoBack()}
                  />
                </div>
              )}

              {visitedTabs.includes('history') && (
                <div className={activeTab === 'history' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'history'}>
                  <MonasteryHistory
                    onBack={() => handleGoBack()}
                    onNavigateTab={(tab) => navigateToTab(tab)}
                    onOpenCalendar={() => navigateToTab('calendar')}
                  />
                </div>
              )}

              {visitedTabs.includes('gallery') && (
                <div className={activeTab === 'gallery' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'gallery'}>
                  <PhotoGallery
                    key={userRole}
                    userRole={userRole}
                    isActive={activeTab === 'gallery'}
                    onBack={() => handleGoBack()}
                    onHeaderOverrideChange={setGalleryHeaderOverride}
                    onLightboxOpenChange={setIsLightboxOpen}
                  />
                </div>
              )}

              {/* On-Demand Secondary Stack Views with Native Push Transition */}
              {activeTab === 'reports' && (
                <div className="animate-stack-push">
                  <Reports userRole={userRole} onBack={() => handleGoBack()} />
                </div>
              )}

              {activeTab === 'invitation' && (
                <div className="animate-stack-push">
                  {(actualRole === 'admin' || userRole === 'admin') ? (
                    <InvitationLetter />
                  ) : (
                    <div className="wsd-matte-card rounded-[20px] p-8 sm:p-10 text-center max-w-md mx-auto my-8">
                      <Shield className="w-10 h-10 text-[var(--wsd-ink)] stroke-[1.6] mx-auto mb-3.5" />
                      <h3 className="font-title text-lg text-[var(--wsd-ink)] mb-2">
                        {language === 'en' ? 'Administrator Access Only' : 'សម្រាប់តែអ្នកគ្រប់គ្រង'}
                      </h3>
                      <p className="text-[var(--wsd-ink-muted)] text-sm mb-6 leading-[1.7]">
                        {language === 'en'
                          ? 'Please sign in with an administrator account to access invitation letters.'
                          : 'គណនីនេះគ្មានសិទ្ធិអ្នកគ្រប់គ្រងទេ។ សូមចូលប្រើដោយគណនីអ្នកគ្រប់គ្រង។'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleGoBack()}
                        className="min-h-[42px] px-5 rounded-[12px] border border-[var(--wsd-border)] text-[var(--wsd-ink)] text-sm cursor-pointer"
                      >
                        {language === 'en' ? 'Go Back' : 'ត្រឡប់ក្រោយ'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'certificates' && (
                <div className="animate-stack-push">
                  <Certificates userRole={userRole} onBack={() => handleGoBack()} />
                </div>
              )}

              {(activeTab === 'admin_panel' || activeTab === 'users') && (
                <div className="animate-stack-push">
                  {(actualRole === 'admin' || userRole === 'admin') ? (
                    <AdminPanel
                      initialTab="users"
                      onNavigateTab={(tab) => navigateToTab(tab as Tab)}
                      onBack={() => handleGoBack()}
                    />
                  ) : (
                    <div className="wsd-glass-card rounded-[24px] p-8 sm:p-10 text-center max-w-md mx-auto my-8">
                      <Shield className="w-11 h-11 text-[var(--wsd-accent)] stroke-[1.6] mx-auto mb-3.5" />
                      <h3 className="font-title text-lg text-[var(--wsd-text)] mb-2">
                        {language === 'en' ? 'Administrator Access Only' : 'សម្រាប់តែអ្នកគ្រប់គ្រង'}
                      </h3>
                      <p className="text-[var(--wsd-text-secondary)] text-sm mb-6 leading-[1.7]">
                        {language === 'en'
                          ? 'You do not have administrative permissions to view or manage this section. Please sign in with an administrator account.'
                          : 'គណនីនេះគ្មានសិទ្ធិអ្នកគ្រប់គ្រងទេ។ សូមចូលប្រើដោយគណនីអ្នកគ្រប់គ្រង។'}
                      </p>
                      <div className="flex gap-2.5 justify-center">
                        <button
                          type="button"
                          onClick={() => navigateToTab('home')}
                          className="min-h-[44px] px-5 rounded-[14px] wsd-glass-control text-[var(--wsd-text)] text-sm wsd-pressable cursor-pointer"
                        >
                          {language === 'en' ? 'Back to Home' : 'ត្រឡប់ទៅទំព័រដើម'}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateToTab('account')}
                          className="min-h-[44px] px-5 rounded-[14px] bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-sm font-medium wsd-pressable cursor-pointer"
                        >
                          {language === 'en' ? 'Go to Account' : 'ទៅកាន់គណនី'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Suspense>
          </div>
        </main>

        {/* Quiet Minimal Desktop Footer */}
        <footer className="hidden md:block border-t border-[var(--wsd-hairline)] bg-[var(--wsd-surface)]/70 backdrop-blur-md mt-auto">
          <div className="max-w-6xl mx-auto px-6 lg:px-8 py-5 flex items-center justify-between gap-6 text-xs text-[var(--wsd-text-secondary)]">
            <div className="flex items-center gap-2.5">
              <img src="/logo.png" alt={t('app_title')} className="w-6 h-6 object-contain shrink-0" />
              <span>
                © <span className="font-rajdhani">{new Date().getFullYear()}</span>{' '}
                {language === 'en' ? 'Wat Veary Bakaram · Wat Snay Duoc' : 'វត្តវារីបាការាម ហៅវត្តស្នាយដួច'}
              </span>
            </div>

            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={toggleLanguage}
                className="hover:text-[var(--wsd-text)] transition-colors cursor-pointer"
              >
                {language === 'km' ? 'ភាសាខ្មែរ · English' : 'English · ភាសាខ្មែរ'}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="hover:text-[var(--wsd-text)] transition-colors cursor-pointer"
              >
                {theme === 'dark' ? t('profile_theme_light_label') : t('profile_theme_dark_label')}
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Integrated Edge-to-Edge Native Bottom Tab Bar (Hidden while Full-Screen Photo Viewer is Open) */}
      {!isLightboxOpen && (
        <nav
          aria-label={language === 'en' ? 'Primary navigation' : 'ម៉ឺនុយរុករកចម្បង'}
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 wsd-native-bar-bottom pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] gpu-layer"
        >
          {(() => {
            const mobileNavItems = [
              {
                id: 'home' as const,
                label: t('nav_home'),
                ariaLabel: t('nav_home'),
                icon: Home,
                active:
                  activeTab === 'home' ||
                  activeTab === 'history' ||
                  activeTab === 'calendar' ||
                  activeTab === 'benefactors' ||
                  activeTab === 'structure' ||
                  activeTab === 'gallery' ||
                  (activeTab === 'reports' && reportsParentTab === 'home'),
              },
              {
                id: 'records' as const,
                label: t('nav_finance'),
                ariaLabel: t('nav_finance'),
                icon: CircleDollarSign,
                active: activeTab === 'records',
              },
              {
                id: 'categories' as const,
                label: t('nav_list'),
                ariaLabel: t('nav_list'),
                icon: List,
                active: activeTab === 'categories',
              },
              {
                id: 'donations' as const,
                label: language === 'en' ? 'Donate' : 'បរិច្ចាគ',
                ariaLabel: language === 'en' ? 'Donations' : 'បរិច្ចាគ',
                icon: HeartHandshake,
                active: activeTab === 'donations',
              },
              {
                id: 'account' as const,
                label: t('nav_account'),
                ariaLabel: t('nav_account'),
                icon: User,
                active:
                  ['account', 'users', 'certificates', 'admin_panel', 'invitation'].includes(activeTab) ||
                  (activeTab === 'reports' && reportsParentTab === 'account'),
              },
            ];

            return (
              <div className="grid grid-cols-5 items-stretch h-[58px] px-1">
                {mobileNavItems.map((tabItem) => {
                  const Icon = tabItem.icon;
                  return (
                    <button
                      key={tabItem.id}
                      type="button"
                      onClick={() => handleMobileTabClick(tabItem.id)}
                      aria-label={tabItem.ariaLabel}
                      aria-current={tabItem.active ? 'page' : undefined}
                      className="relative flex flex-col items-center justify-center min-h-[44px] px-1 wsd-pressable cursor-pointer select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--wsd-accent)]"
                    >
                      {tabItem.active && (
                        <motion.span
                          layoutId="wsd-mobile-nav-indicator"
                          transition={{
                            type: 'spring',
                            stiffness: 420,
                            damping: 32,
                            mass: 0.6,
                          }}
                          className="absolute top-0 left-[24%] right-[24%] h-[2.5px] rounded-b-full bg-emerald-700 dark:bg-emerald-400 pointer-events-none"
                        />
                      )}
                      <Icon
                        className={`relative z-10 h-[19px] w-[19px] transition-colors duration-150 ${
                          tabItem.active
                            ? 'text-emerald-700 dark:text-emerald-400 stroke-[2.1]'
                            : 'text-[var(--wsd-text-muted)] stroke-[1.65]'
                        }`}
                      />
                      <span
                        className={`relative z-10 text-[10px] mt-0.5 whitespace-nowrap leading-[1.3] transition-colors ${
                          tabItem.active
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-[var(--wsd-text-muted)] font-normal'
                        }`}
                      >
                        {tabItem.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </nav>
      )}

      <InstallPrompt />
      <OfflineOutboxModal
        isOpen={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
      />

      {syncToast && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-[16px] wsd-glass-sheet text-xs select-none">
          {syncToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[var(--wsd-success)] shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[var(--wsd-warning)] shrink-0" />
          )}
          <span className="text-[var(--wsd-text)] font-medium">{syncToast.message}</span>
        </div>
      )}
    </div>
  );
}
