import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense, type ComponentType } from 'react';
import { 
  Home, 
  List, 
  CircleDollarSign, 
  User, 
  FileText, 
  Bell, 
  X, 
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
  ChevronLeft
} from 'lucide-react';
import { BiDonateHeart } from 'react-icons/bi';

import { motion, AnimatePresence } from 'motion/react';
import { systemLogger } from './lib/logger';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { NatureWaterBackdrop } from './components/ui/NatureWaterBackdrop';
import { WaterRippleOverlay } from './components/ui/WaterRippleOverlay';
import { NativePullToRefresh } from './components/ui/NativePullToRefresh';
import { NativeEdgeSwipeBack } from './components/ui/NativeEdgeSwipeBack';
import AuthComponent from './components/Auth';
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
const preloadDonationsPage = () => import('./components/DonationsPage');
const preloadBenefactorsPage = () => import('./components/BenefactorsPage');
const preloadMonasteryStructure = () => import('./components/MonasteryStructure');
const preloadMonasteryHistory = () => import('./components/MonasteryHistory');

const BuddhistCalendar = lazyWithRetry(preloadBuddhistCalendar, 'BuddhistCalendar');
const AccountProfile = lazyWithRetry(preloadAccountProfile, 'AccountProfile');
const Certificates = lazyWithRetry(preloadCertificates, 'Certificates');
const RecordsComponent = lazyWithRetry(preloadRecords, 'Records');
const Reports = lazyWithRetry(preloadReports, 'Reports');
const NameLists = lazyWithRetry(preloadNameLists, 'NameLists');
const AdminPanel = lazyWithRetry(preloadAdminPanel, 'AdminPanel');
const DonationsPage = lazyWithRetry(preloadDonationsPage, 'DonationsPage');
const BenefactorsPage = lazyWithRetry(preloadBenefactorsPage, 'BenefactorsPage');
const MonasteryStructure = lazyWithRetry(preloadMonasteryStructure, 'MonasteryStructure');
const MonasteryHistory = lazyWithRetry(preloadMonasteryHistory, 'MonasteryHistory');
import { api } from './lib/apiClient';
import { useLanguage } from './contexts/LanguageContext';
import { useTheme } from './contexts/ThemeContext';

type Tab = 'home' | 'records' | 'reports' | 'categories' | 'donations' | 'benefactors' | 'structure' | 'calendar' | 'history' | 'account' | 'manage_financials' | 'manage_name_lists' | 'certificates' | 'users' | 'admin_panel';
type Role = 'admin' | 'user' | null;

const ROOT_TABS: Tab[] = ['home', 'records', 'categories', 'donations', 'account'];

const getDefaultParentTab = (tab: Tab): Tab => {
  if (tab === 'calendar' || tab === 'history' || tab === 'benefactors' || tab === 'structure') return 'home';
  if (tab === 'reports' || tab === 'certificates' || tab === 'admin_panel' || tab === 'users') return 'account';
  return 'home';
};

export default function App() {
  const { t, language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();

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

  const [actualRole, setActualRole] = useState<Role>(() => {
    try {
      const cached = localStorage.getItem('cached_user_profile');
      if (cached) {
        const p = JSON.parse(cached);
        return (p?.role as Role) || null;
      }
    } catch {}
    return null;
  });

  const [userRole, setUserRole] = useState<Role>(() => {
    try {
      const cached = localStorage.getItem('cached_user_profile');
      if (cached) {
        const p = JSON.parse(cached);
        return (p?.role as Role) || null;
      }
    } catch {}
    return null;
  });

  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      const cached = localStorage.getItem('cached_user_profile');
      if (cached) {
        return JSON.parse(cached);
      }
    } catch {}
    return null;
  });

  const [isInitializing, setIsInitializing] = useState(() => {
    try {
      const token = localStorage.getItem('access_token');
      const cached = localStorage.getItem('cached_user_profile');
      if (token && cached) return false;
      if (!token) return false;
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

  const tabScrollPositionsRef = useRef<Partial<Record<Tab, number>>>({});
  const activeTabRef = useRef<Tab>(activeTab);
  const navStackRef = useRef<Tab[]>(navStack);
  activeTabRef.current = activeTab;
  navStackRef.current = navStack;

  // Passive scroll listener for subtle native header elevation when scrolling down
  useEffect(() => {
    const onScroll = () => {
      const scrolled = window.scrollY > 10;
      setIsHeaderScrolled((prev) => (prev === scrolled ? prev : scrolled));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Background idle prefetch of main tab chunks so first navigation is instant without spinner flash
  useEffect(() => {
    if (!currentUser) return;
    const prefetchAll = () => {
      preloadRecords().catch(() => {});
      preloadNameLists().catch(() => {});
      preloadDonationsPage().catch(() => {});
      preloadBenefactorsPage().catch(() => {});
      preloadMonasteryStructure().catch(() => {});
      preloadAccountProfile().catch(() => {});
      preloadBuddhistCalendar().catch(() => {});
      preloadMonasteryHistory().catch(() => {});
      preloadReports().catch(() => {});
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetchAll, { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetchAll, 700);
    return () => window.clearTimeout(timer);
  }, [currentUser]);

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
    // If tapping Home while on a pushed Home child (Calendar / History), pop cleanly to Home
    if (tab === 'home' && (activeTab === 'calendar' || activeTab === 'history')) {
      handleGoBack();
      return;
    }
    // If tapping Account while on a pushed Account child (Reports / Certificates / Admin), pop cleanly to Account
    if (
      tab === 'account' &&
      ['reports', 'certificates', 'admin_panel', 'users'].includes(activeTab)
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
        setActiveTab('calendar');
        params.delete('open');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {}

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_CALENDAR') {
        setActiveTab('calendar');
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
    const handleGlobalError = (event: ErrorEvent) => {
      const msg = event.error?.message || event.message || '';
      if (msg.includes('WebSocket') || msg.includes('vite') || msg.includes('ResizeObserver')) return;
      systemLogger.error(msg, event.error?.stack);
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const msg = typeof event.reason === 'string' ? event.reason : (event.reason?.message || '');
      if (msg.includes('WebSocket') || msg.includes('vite') || msg.includes('ResizeObserver')) return;
      systemLogger.error('Unhandled Promise Rejection', event.reason?.stack || event.reason);
    };

    window.addEventListener('error', handleGlobalError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleGlobalError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    const onAuthExpired = () => {
      setCurrentUser(null);
      setActualRole(null);
      setUserRole(null);
    };
    window.addEventListener('auth-token-expired', onAuthExpired);

    // Defer background offline prewarm until after initial UI settles so startup stays instant
    const prewarmTimer = setTimeout(() => {
      api.prewarmOfflineDatabase().catch(() => {});
    }, 8000);

    const handleOnlinePrewarm = () => {
      api.prewarmOfflineDatabase().catch(() => {});
    };
    window.addEventListener('online', handleOnlinePrewarm);

    const token = localStorage.getItem('access_token');
    if (token) {
      fetchUserRole();
      fetchNotifications();
      const stopSync = syncEngine.startBackgroundSyncListener();
      
      const onFocus = () => fetchNotifications();
      window.addEventListener('focus', onFocus);
      
      const interval = setInterval(fetchNotifications, 180000);
      
      return () => {
        clearTimeout(prewarmTimer);
        window.removeEventListener('auth-token-expired', onAuthExpired);
        window.removeEventListener('online', handleOnlinePrewarm);
        window.removeEventListener('focus', onFocus);
        clearInterval(interval);
        stopSync();
      };
    } else {
      setIsInitializing(false);
      return () => {
        clearTimeout(prewarmTimer);
        window.removeEventListener('auth-token-expired', onAuthExpired);
        window.removeEventListener('online', handleOnlinePrewarm);
      };
    }
  }, []);

  const fetchUserRole = async () => {
    try {
      const data = await api.getMe();
      if (!data) {
        // Fallback to local profile cache if available
        const cached = localStorage.getItem('cached_user_profile');
        if (cached) {
          try {
            const parsed = JSON.parse(cached);
            setCurrentUser(parsed);
            const role = (parsed?.role as Role) || 'user';
            setActualRole(role);
            setUserRole(role);
            return;
          } catch {}
        }
        return;
      }
      setCurrentUser(data);
      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(data));
      } catch {}
      const role = (data?.role as Role) || 'user';
      setActualRole(role);
      setUserRole(role);
    } catch {
      // In case of network errors or offline, retain cached profile
      const cached = localStorage.getItem('cached_user_profile');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          setCurrentUser(parsed);
          const role = (parsed?.role as Role) || 'user';
          setActualRole(role);
          setUserRole(role);
        } catch {}
      }
    } finally {
      setIsInitializing(false);
    }
  };

  const fetchNotifications = async () => {
    try {
      const data = await api.getNotifications();
      const clearedAt = localStorage.getItem('cleared_notifications_at');
      
      const list = Array.isArray(data) ? data : [];
      const activeNotifications = clearedAt 
        ? list.filter((n: any) => new Date(n.created_at).getTime() > new Date(clearedAt).getTime())
        : list;

      setNotifications(activeNotifications);
      const lastRead = localStorage.getItem('last_read_notifications');
      
      if (activeNotifications.length > 0) {
        if (!lastRead) {
          setUnreadCount(activeNotifications.length);
        } else {
          const unread = activeNotifications.filter((n: any) => new Date(n.created_at).getTime() > new Date(lastRead).getTime());
          setUnreadCount(unread.length);
        }
      } else {
        setUnreadCount(0);
      }
    } catch (err: any) {
      console.warn('Notifications temporarily unavailable:', err);
    }
  };

  const handleOpenNotifications = () => {
    haptic.selection();
    setShowNotifications(true);
    setUnreadCount(0);
    if (notifications.length > 0) {
      localStorage.setItem('last_read_notifications', notifications[0].created_at);
    }
  };

  const handleNativeRefresh = async () => {
    window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
    await Promise.allSettled([fetchNotifications(), fetchUserRole()]);
  };

  const handleClearAllNotifications = async () => {
    try {
      const now = new Date().toISOString();
      localStorage.setItem('cleared_notifications_at', now);
      localStorage.setItem('last_read_notifications', now);
      setNotifications([]);
      setUnreadCount(0);

      await api.clearNotifications().catch((err: any) => {
        console.warn('Backend clear notifications warning:', err);
      });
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
    localStorage.removeItem('access_token');
    localStorage.removeItem('cached_user_profile');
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

  if (isInitializing) {
    return <LoadingScreen />;
  }

  const handleLogin = (role: 'admin' | 'user') => {
    setUserRole(role);
    setActualRole(role);
    fetchUserRole();
    fetchNotifications();
    api.prewarmOfflineDatabase().catch(() => {});
  };

  if (!userRole) {
    return (
      <>
        <AuthComponent onLogin={handleLogin} />
        <WaterRippleOverlay />
        <InstallPrompt />
      </>
    );
  }

  const desktopPrimaryLinks: Array<{ id: Tab; label: string }> = [
    { id: 'home', label: t('nav_home') },
    { id: 'records', label: t('nav_finance') },
    { id: 'categories', label: t('nav_list') },
    { id: 'benefactors', label: language === 'en' ? 'Benefactors' : 'សប្បុរសជន' },
    { id: 'structure', label: language === 'en' ? 'Structure' : 'រចនាសម្ព័ន្ធ' },
    { id: 'donations', label: language === 'en' ? 'Donations' : 'បរិច្ចាគ' },
    { id: 'history', label: language === 'en' ? 'About Wat' : 'ប្រវត្តិវត្ត' },
  ];

  const isAdminUser = actualRole === 'admin' || userRole === 'admin';
  const accountDisplayName = currentUser?.full_name || currentUser?.username || t('nav_account');

  const mobileHeaderTitle = (() => {
    if (language === 'en') {
      switch (activeTab) {
        case 'home': return 'Data Management';
        case 'records': return 'Finance';
        case 'categories': return 'Name Lists';
        case 'benefactors': return 'Benefactors';
        case 'structure': return 'Structure';
        case 'donations': return 'Donations';
        case 'calendar': return `Khmer Calendar ${calendarYear}`;
        case 'history': return 'About Wat Snay Duoc';
        case 'reports': return 'Reports';
        case 'certificates': return 'Certificates';
        case 'account': return 'Account';
        case 'admin_panel':
        case 'users': return 'Management';
        default: return 'Wat Snay Duoc';
      }
    }
    switch (activeTab) {
      case 'home': return 'កម្មវិធីគ្រប់គ្រងទិន្នន័យ';
      case 'records': return 'ហិរញ្ញវត្ថុ';
      case 'categories': return 'បញ្ជីផ្សេងៗ';
      case 'benefactors': return 'សប្បុរសជន';
      case 'structure': return 'រចនាសម្ព័ន្ធវត្ត';
      case 'donations': return 'ចូលរួមបរិច្ចាគ';
      case 'calendar': return `ប្រតិទិនខ្មែរ ឆ្នាំ${toKhmerNumber(calendarYear)}`;
      case 'history': return 'ប្រវត្តិវត្តស្នាយដួច';
      case 'reports': return 'របាយការណ៍';
      case 'certificates': return 'វិញ្ញាបនបត្រ';
      case 'account': return 'គណនី';
      case 'admin_panel':
      case 'users': return 'ផ្ទាំងគ្រប់គ្រង';
      default: return 'វត្តស្នាយដួច';
    }
  })();

  return (
    <div className="relative flex flex-col min-h-[100dvh] bg-transparent overflow-x-clip w-full max-w-full">
      <NatureWaterBackdrop />
      <WaterRippleOverlay />
      
      {/* Desktop Website Top Navigation Bar */}
      <header className="hidden md:block sticky top-0 z-40 w-full bg-white/82 dark:bg-[#0B1C1D]/82 backdrop-blur-lg border-b border-teal-900/[0.08] dark:border-teal-300/[0.08] gpu-layer">
        <div className="max-w-7xl mx-auto px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateToTab('home')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <img
              src="/logo.png"
              alt={t('app_title')}
              className="w-8 h-8 object-contain shrink-0"
            />
            <span className={`text-[#0F1F1B] dark:text-white group-hover:text-[#0A7355] dark:group-hover:text-[#34D399] transition-colors whitespace-nowrap shrink-0 ${
              language === 'en'
                ? 'font-rajdhani font-bold text-xl tracking-wide'
                : 'font-title text-lg lg:text-xl pt-0.5'
            }`}>
              {language === 'en' ? 'Wat Snay Duoc' : 'វត្តស្នាយដួច'}
            </span>
          </button>

          {/* Zone 2: Horizontal Website Navigation Links */}
          <nav aria-label="Primary" className="flex items-center gap-5 lg:gap-7 h-full overflow-x-auto no-scrollbar">
            {desktopPrimaryLinks.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToTab(item.id)}
                  className={`relative h-full inline-flex items-center text-[14px] lg:text-[15px] font-battambang whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[#0A7355] dark:border-[#34D399] text-[#0A7355] dark:text-[#34D399] font-semibold'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white font-medium'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Notifications & Account Menu */}
          <div className="flex items-center gap-2 lg:gap-3 shrink-0">
            <NetworkStatusBadge className="text-[#0A7355] dark:text-[#34D399]" onClick={() => setShowOutboxModal(true)} />

            <button
              type="button"
              onClick={handleOpenNotifications}
              className="relative p-2 text-slate-600 dark:text-slate-300 hover:text-[#0A7355] dark:hover:text-white transition-colors cursor-pointer shrink-0"
              title="ការជូនដំណឹង"
              aria-label="ការជូនដំណឹង"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-0.5 min-w-4 h-4 bg-[#EF4444] rounded-full flex items-center justify-center text-[10px] text-white font-rajdhani font-bold px-1">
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
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs lg:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 font-battambang ${
                  ['account', 'certificates', 'reports', 'admin_panel', 'users'].includes(activeTab)
                    ? 'border-[#0A7355] dark:border-[#34D399] text-[#0A7355] dark:text-[#34D399]'
                    : 'border-slate-200 dark:border-white/[0.12] text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-white/25'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span className="max-w-[120px] truncate">{accountDisplayName}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${showDesktopMenu ? 'rotate-180' : ''}`} />
              </button>

              {showDesktopMenu && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 bg-white/94 dark:bg-[#111F1B]/94 backdrop-blur-xl backdrop-saturate-150 border border-emerald-950/[0.08] dark:border-emerald-400/15 rounded-2xl shadow-xl py-1.5 z-50 font-battambang"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      navigateToTab('account');
                      setShowDesktopMenu(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left transition-colors cursor-pointer ${
                      activeTab === 'account'
                        ? 'text-[#0A7355] dark:text-[#34D399] font-semibold'
                        : 'text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <User className="w-4 h-4 shrink-0" />
                    <span>{t('nav_account')}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      navigateToTab('reports');
                      setShowDesktopMenu(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left transition-colors cursor-pointer ${
                      activeTab === 'reports'
                        ? 'text-[#0A7355] dark:text-[#34D399] font-semibold'
                        : 'text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span>{t('nav_reports')}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      navigateToTab('certificates');
                      setShowDesktopMenu(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left transition-colors cursor-pointer ${
                      activeTab === 'certificates'
                        ? 'text-[#0A7355] dark:text-[#34D399] font-semibold'
                        : 'text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <Award className="w-4 h-4 shrink-0" />
                    <span>{t('profile_certificates')}</span>
                  </button>

                  {isAdminUser && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        navigateToTab('admin_panel');
                        setShowDesktopMenu(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left transition-colors cursor-pointer ${
                        activeTab === 'admin_panel' || activeTab === 'users'
                          ? 'text-[#0A7355] dark:text-[#34D399] font-semibold'
                          : 'text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>{language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}</span>
                    </button>
                  )}

                  <div className="my-1.5 border-t border-slate-100 dark:border-white/[0.06]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleLanguage();
                      setShowDesktopMenu(false);
                    }}
                    className="w-full flex items-center justify-between px-4 py-2 text-sm text-left text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Globe className="w-4 h-4 shrink-0" />
                      <span>{t('profile_change_lang')}</span>
                    </span>
                    <span className="text-xs font-rajdhani font-semibold text-[#0A7355] dark:text-[#34D399]">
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
                    className="w-full flex items-center justify-between px-4 py-2 text-sm text-left text-[#0F1F1B] dark:text-slate-200 hover:bg-emerald-50/50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      {theme === 'dark' ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
                      <span>{theme === 'dark' ? t('profile_theme_light_label') : t('profile_theme_dark_label')}</span>
                    </span>
                  </button>

                  <div className="my-1.5 border-t border-slate-100 dark:border-white/[0.06]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowDesktopMenu(false);
                      handleLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left text-[#C23B3B] dark:text-rose-400 hover:bg-rose-50/70 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>{t('profile_logout')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Signature Nature & Water Top Header (Native Stack Bar) */}
      <header
        className={`md:hidden fixed top-0 left-0 right-0 pt-[env(safe-area-inset-top)] z-50 transition-all duration-200 gpu-layer ${
          isHeaderScrolled || !['home', 'records', 'categories', 'donations', 'benefactors', 'structure', 'account', 'history', 'calendar'].includes(activeTab)
            ? 'bg-[#2B8E81]/90 dark:bg-[#144B46]/90 backdrop-blur-xl border-b border-white/15 dark:border-teal-300/12 shadow-[0_4px_18px_rgba(32,126,114,0.18)] dark:shadow-[0_4px_18px_rgba(0,0,0,0.42)]'
            : 'bg-[#2B8E81] dark:bg-[#144B46] shadow-none'
        }`}
      >
        <div className="h-[4rem] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] flex items-center justify-between gap-2.5 relative overflow-hidden">
          {/* Subtle water-ripple & botanical leaf watermark on header */}
          <svg
            viewBox="0 0 220 64"
            fill="none"
            aria-hidden="true"
            className="absolute right-4 top-0 h-full w-auto text-white opacity-[0.17] pointer-events-none select-none"
          >
            <path d="M12 50C54 38 92 58 136 46C170 36 196 48 220 42" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.65" />
            <path d="M196 8C166 22 144 38 128 60" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M178 18C158 12 140 22 136 38C154 40 170 32 178 18Z" fill="currentColor" fillOpacity="0.42" />
            <path d="M162 38C182 34 198 42 201 56C182 58 168 50 162 38Z" fill="currentColor" fillOpacity="0.32" />
          </svg>

          <div className="flex items-center gap-2.5 min-w-0 flex-1 relative z-10">
            {!ROOT_TABS.includes(activeTab) ? (
              <button
                type="button"
                onClick={() => handleGoBack()}
                aria-label={language === 'en' ? 'Back' : 'ត្រឡប់ក្រោយ'}
                className="-ml-2 w-11 h-11 rounded-full text-white active:scale-90 active:bg-white/15 transition-all flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-full bg-white p-0.5 shadow-sm flex items-center justify-center shrink-0">
                <img
                  src="/logo.png"
                  alt={t('app_title')}
                  className="w-full h-full object-contain rounded-full"
                />
              </div>
            )}
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className={`text-white select-none truncate ${
                  language === 'en'
                    ? 'font-rajdhani font-bold text-[17px] tracking-wide'
                    : 'font-title text-[15.5px] tracking-normal'
                }`}>
                  {mobileHeaderTitle}
                </h1>
                <NetworkStatusBadge className="text-[#FDE047]" onClick={() => setShowOutboxModal(true)} />
              </div>
              <p className="text-[11px] text-teal-50/90 font-battambang truncate -mt-0.5">
                {language === 'en' ? 'Wat Veary Bakaram · Wat Snay Duoc' : 'វត្តវារីបាការាម · វត្តស្នាយដួច'}
              </p>
            </div>
          </div>
          <div className="relative shrink-0 flex items-center z-10">
            <button 
              onClick={handleOpenNotifications}
              aria-label="ការជូនដំណឹង"
              className="relative w-11 h-11 text-white active:scale-90 active:bg-white/15 rounded-full transition-all flex items-center justify-center cursor-pointer"
            >
              <Bell className="w-[21px] h-[21px] stroke-[1.85]" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 min-w-4 h-4 bg-[#EF4444] rounded-full flex items-center justify-center text-[9px] text-white font-rajdhani font-bold border-[1.5px] border-[#2B8E81] dark:border-[#144B46] px-1">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Native Mobile Pull-to-Refresh & Left-Edge Swipe-Back Gestures */}
      <NativePullToRefresh
        onRefresh={handleNativeRefresh}
        disabled={showNotifications || !!selectedNotification || showOutboxModal}
      />
      <NativeEdgeSwipeBack
        enabled={!ROOT_TABS.includes(activeTab) && !showNotifications && !selectedNotification && !showOutboxModal}
        onBack={() => handleGoBack()}
      />

      <AnimatePresence>
        {showNotifications && (
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4">
            <motion.div 
              initial={{ opacity: 0 }} 
              animate={{ opacity: 1 }} 
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setShowNotifications(false)}
              className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
            />
            <motion.div 
              initial={{ opacity: 0, y: 60 }} 
              animate={{ opacity: 1, y: 0 }} 
              exit={{ opacity: 0, y: 60 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              drag="y"
              dragConstraints={{ top: 0 }}
              dragElastic={{ top: 0.04, bottom: 0.35 }}
              onDragEnd={(_, info) => {
                if (info.offset.y > 85 || info.velocity.y > 480) {
                  haptic.selection();
                  setShowNotifications(false);
                }
              }}
              className="relative w-full sm:max-w-md max-h-[82dvh] bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl border-t sm:border border-emerald-950/[0.08] dark:border-emerald-400/15 z-10 shadow-2xl rounded-t-[28px] sm:rounded-[24px] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 cursor-grab active:cursor-grabbing">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-slate-100 dark:border-white/[0.07]">
                <h3 className="font-title text-base sm:text-lg text-[#0F1F1B] dark:text-white flex items-center gap-2">
                  ការជូនដំណឹង
                  {unreadCount > 0 && (
                    <span className="text-[#C23B3B] dark:text-rose-400 text-xs font-bold font-rajdhani tabular-nums">
                      ({unreadCount})
                    </span>
                  )}
                </h3>
                <div className="flex items-center gap-1">
                  {notifications.length > 0 && (
                    <button 
                      onClick={handleClearAllNotifications}
                      className="w-9 h-9 hover:text-[#C23B3B] text-slate-400 rounded-full transition-colors flex items-center justify-center cursor-pointer"
                      title="លុបទាំងអស់"
                      aria-label="លុបទាំងអស់"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button 
                    onClick={() => setShowNotifications(false)}
                    aria-label="បិទ"
                    className="w-9 h-9 text-slate-500 hover:text-[#0F1F1B] dark:text-slate-400 dark:hover:text-white transition-colors flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto ios-scroll bg-[#F2F6F5]/45 dark:bg-[#0A1311]/50">
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {notifications.length > 0 ? (
                    notifications.map((notif: any) => (
                      <div 
                        key={notif.id}
                        onClick={() => handleNotificationClick(notif)}
                        className="px-5 py-3.5 hover:bg-emerald-50/40 dark:hover:bg-white/[0.03] active:bg-emerald-50/70 transition-colors cursor-pointer bg-white dark:bg-transparent"
                      >
                        <div className="flex items-start gap-3">
                          <div className="pt-0.5 text-[#0A7355] dark:text-[#34D399] shrink-0">
                            <Bell className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[14px] font-medium text-[#0F1F1B] dark:text-white font-battambang leading-snug mb-1">{notif.title}</p>
                            <p className="text-[13px] text-slate-500 dark:text-slate-400 font-battambang leading-relaxed">{notif.message}</p>
                            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2 flex items-center gap-1.5 font-rajdhani tabular-nums">
                              <span>{new Date(notif.created_at).toLocaleDateString('km-KH')}</span>
                              <span aria-hidden="true">·</span>
                              <span>{new Date(notif.created_at).toLocaleTimeString('km-KH', {hour: '2-digit', minute:'2-digit'})}</span>
                            </p>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="py-14 px-4 text-center">
                      <Bell className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2.5" />
                      <p className="text-slate-500 dark:text-slate-400 text-[14px] font-battambang">មិនមានការជូនដំណឹងថ្មីទេ</p>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedNotification && (
          <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:p-4">
            <motion.div 
              initial={{ opacity: 0 }} 
              animate={{ opacity: 1 }} 
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setSelectedNotification(null)}
              className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
            />
            <motion.div 
              initial={{ opacity: 0, y: 50 }} 
              animate={{ opacity: 1, y: 0 }} 
              exit={{ opacity: 0, y: 50 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              drag="y"
              dragConstraints={{ top: 0 }}
              dragElastic={{ top: 0.04, bottom: 0.35 }}
              onDragEnd={(_, info) => {
                if (info.offset.y > 80 || info.velocity.y > 460) {
                  haptic.selection();
                  setSelectedNotification(null);
                }
              }}
              className="relative w-full sm:max-w-sm bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl border-t sm:border border-emerald-950/[0.08] dark:border-emerald-400/15 z-10 shadow-2xl rounded-t-[28px] sm:rounded-[24px] overflow-hidden flex flex-col pb-[env(safe-area-inset-bottom)]"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 cursor-grab active:cursor-grabbing">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="px-5 py-4 border-b border-slate-100 dark:border-white/[0.07] flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Bell className={`w-5 h-5 shrink-0 ${
                    selectedNotification.type === 'income' ? 'text-[#0A7355] dark:text-[#34D399]' : 
                    selectedNotification.type === 'expense' ? 'text-[#C23B3B] dark:text-rose-400' : 
                    'text-[#0A7355] dark:text-[#34D399]'
                  }`} />
                  <h3 className="font-title text-[#0F1F1B] dark:text-white text-base sm:text-lg truncate">
                    {selectedNotification.title}
                  </h3>
                </div>
                <button 
                  onClick={() => setSelectedNotification(null)}
                  className="w-9 h-9 text-slate-500 hover:text-[#0F1F1B] dark:text-slate-400 dark:hover:text-white transition-colors flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-5">
                <p className="text-[14.5px] text-slate-600 dark:text-slate-300 font-battambang leading-relaxed mb-5">
                  {selectedNotification.message}
                </p>
                
                <p className="text-xs text-slate-400 dark:text-slate-500 font-rajdhani tabular-nums">
                  ពេលវេលា៖ {new Date(selectedNotification.created_at).toLocaleDateString('km-KH')} · {new Date(selectedNotification.created_at).toLocaleTimeString('km-KH', {hour: '2-digit', minute:'2-digit'})}
                </p>
                
                <div className="mt-6 flex gap-2.5">
                  <button
                    onClick={() => setSelectedNotification(null)}
                    className="flex-1 h-11 rounded-xl text-sm text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.1] hover:bg-slate-50 dark:hover:bg-white/[0.04] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    បិទ
                  </button>
                  <button
                    onClick={() => {
                      if (selectedNotification.target_tab === 'calendar') {
                        navigateToTab('calendar');
                      } else if (selectedNotification.target_tab) {
                        navigateToTab(selectedNotification.target_tab as Tab);
                      }
                      setShowNotifications(false);
                      setSelectedNotification(null);
                    }}
                    className="flex-1 h-11 rounded-xl text-sm font-medium text-white bg-[#0A7355] hover:bg-[#065F46] active:scale-[0.98] transition-all shadow-sm cursor-pointer"
                  >
                    ទៅកាន់ទំព័រ
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="relative z-10 flex-1 flex flex-col min-w-0 pt-[calc(4rem+env(safe-area-inset-top))] pb-[calc(6.25rem+env(safe-area-inset-bottom))] md:pt-0 md:pb-0">
        <main className="flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-4 md:py-7">
          <div className="h-full">
            <Suspense fallback={
              <div className="py-24 flex flex-col items-center justify-center gap-3">
                <div className="w-7 h-7 border-[2.5px] border-[#0A7355] dark:border-[#34D399] border-t-transparent rounded-full animate-spin" />
                <span className="text-xs text-slate-500 dark:text-slate-400 font-battambang">កំពុងដំណើរការ...</span>
              </div>
            }>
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

              {visitedTabs.includes('account') && (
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
                    currentUser={currentUser}
                    onUpdateCurrentUser={setCurrentUser}
                    userRole={userRole}
                    actualRole={actualRole}
                    onLogout={handleLogout}
                    onManageUsers={() => navigateToTab('admin_panel')}
                    onCertificates={() => navigateToTab('certificates')}
                    onReports={() => navigateToTab('reports')}
                  />
                </div>
              )}

              {visitedTabs.includes('calendar') && (
                <div className={activeTab === 'calendar' ? 'animate-stack-push' : 'hidden'} aria-hidden={activeTab !== 'calendar'}>
                  <BuddhistCalendar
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

              {/* On-Demand Secondary Stack Views with Native Push Transition */}
              {activeTab === 'reports' && (
                <div className="animate-stack-push">
                  <Reports userRole={userRole} onBack={() => handleGoBack()} />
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
                    <div className="bg-white dark:bg-[#111F1B] rounded-[24px] p-8 sm:p-12 text-center max-w-lg mx-auto shadow-sm border border-emerald-950/[0.08] dark:border-emerald-400/15 my-8">
                      <Shield className="w-12 h-12 text-[#0A7355] dark:text-[#34D399] mx-auto mb-3.5" />
                      <h3 className="font-title text-xl text-[#0F1F1B] dark:text-white mb-2">
                        {language === 'en' ? 'Administrator Access Only' : 'សម្រាប់តែអ្នកគ្រប់គ្រង'}
                      </h3>
                      <p className="text-slate-500 dark:text-slate-400 text-sm font-battambang mb-6 leading-relaxed">
                        {language === 'en'
                          ? 'You do not have administrative permissions to view or manage this section. Please sign in with an administrator account.'
                          : 'គណនីនេះគ្មានសិទ្ធិអ្នកគ្រប់គ្រងទេ។ សូមចូលប្រើដោយគណនីអ្នកគ្រប់គ្រង។'}
                      </p>
                      <div className="flex gap-3 justify-center">
                        <button
                          onClick={() => navigateToTab('home')}
                          className="px-5 py-2.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04] font-battambang text-sm transition-colors cursor-pointer"
                        >
                          {language === 'en' ? 'Back to Home' : 'ត្រឡប់ទៅទំព័រដើម'}
                        </button>
                        <button
                          onClick={() => navigateToTab('account')}
                          className="px-5 py-2.5 rounded-xl bg-[#0A7355] hover:bg-[#065F46] text-white font-battambang text-sm transition-colors shadow-sm cursor-pointer"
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

        {/* Desktop Website Footer */}
        <footer className="hidden md:block border-t border-emerald-950/[0.07] dark:border-emerald-400/[0.08] bg-white dark:bg-[#101C18] mt-auto transition-colors duration-200">
          <div className="max-w-7xl mx-auto px-6 lg:px-8 py-7">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="flex items-center gap-3">
                <img src="/logo.png" alt={t('app_title')} className="w-8 h-8 object-contain shrink-0" />
                <div>
                  <p className="font-title text-base text-[#0F1F1B] dark:text-white leading-tight">
                    {language === 'en' ? 'Wat Snay Duoc' : 'វត្តវារីបាការាម · វត្តស្នាយដួច'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-battambang mt-0.5">
                    {language === 'en'
                      ? 'Temple financial records, donor directory & Buddhist calendar'
                      : 'ប្រព័ន្ធគ្រប់គ្រងបច្ច័យ បញ្ជីសប្បុរសជន និងកាលវិភាគកម្មវិធីបុណ្យ'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs lg:text-sm font-battambang text-slate-500 dark:text-slate-300">
                {desktopPrimaryLinks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateToTab(item.id)}
                    className={`hover:text-[#0A7355] dark:hover:text-[#34D399] transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === item.id ? 'text-[#0A7355] dark:text-[#34D399] font-semibold' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => navigateToTab('certificates')}
                  className={`hover:text-[#0A7355] dark:hover:text-[#34D399] transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'certificates' ? 'text-[#0A7355] dark:text-[#34D399] font-semibold' : ''
                  }`}
                >
                  {t('profile_certificates')}
                </button>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 font-battambang">
              <span>
                © <span className="font-rajdhani">{new Date().getFullYear()}</span> {language === 'en' ? 'Wat Snay Duoc' : 'វត្តស្នាយដួច'}
              </span>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={toggleLanguage}
                  className="hover:text-[#0F1F1B] dark:hover:text-slate-300 transition-colors cursor-pointer"
                >
                  {language === 'km' ? 'ភាសាខ្មែរ · English' : 'English · ភាសាខ្មែរ'}
                </button>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="hover:text-[#0F1F1B] dark:hover:text-slate-300 transition-colors cursor-pointer"
                >
                  {theme === 'dark' ? t('profile_theme_light_label') : t('profile_theme_dark_label')}
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>

      {/* Soft Bottom Mist Backdrop behind Floating Dock (Mobile) */}
      <div
        aria-hidden="true"
        className="md:hidden pointer-events-none fixed bottom-0 left-0 right-0 h-[calc(6.75rem+env(safe-area-inset-bottom))] z-30 bg-gradient-to-t from-[#EDF6F5]/95 via-[#EDF6F5]/55 to-transparent dark:from-[#071516]/95 dark:via-[#071516]/60 dark:to-transparent"
      />

      {/* Mobile Floating Frosted-Glass Bottom Navigation Dock (Pure GPU Sliding Indicator) */}
      <div className="md:hidden pointer-events-none fixed bottom-0 left-0 right-0 z-40 px-3.5 pb-[max(0.75rem,calc(env(safe-area-inset-bottom)+0.45rem))] pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))]">
        <nav
          aria-label={language === 'en' ? 'Primary navigation' : 'ម៉ឺនុយរុករកចម្បង'}
          className="pointer-events-auto relative max-w-md mx-auto rounded-[28px] bg-white/76 dark:bg-[#0D1E1F]/78 backdrop-blur-2xl backdrop-saturate-150 border border-white/85 dark:border-teal-200/[0.15] ring-1 ring-teal-900/[0.06] dark:ring-black/30 shadow-[0_14px_38px_-6px_rgba(14,116,102,0.20),0_4px_14px_-2px_rgba(15,31,27,0.06),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_16px_42px_-6px_rgba(0,0,0,0.62),0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden gpu-layer"
        >
          {/* Subtle Top Luminous Glass Sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-teal-400/45 dark:via-teal-300/35 to-transparent"
          />

          {(() => {
            const mobileNavItems = [
              {
                id: 'home' as const,
                label: t('nav_home'),
                ariaLabel: t('nav_home'),
                icon: Home,
                active: activeTab === 'home' || activeTab === 'history' || activeTab === 'calendar' || activeTab === 'benefactors' || activeTab === 'structure',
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
                icon: BiDonateHeart,
                active: activeTab === 'donations',
              },
              {
                id: 'account' as const,
                label: t('nav_account'),
                ariaLabel: t('nav_account'),
                icon: User,
                active: ['account', 'users', 'certificates', 'reports', 'admin_panel'].includes(activeTab),
              },
            ];
            const activeIdx = Math.max(0, mobileNavItems.findIndex((item) => item.active));
            return (
              <div className="relative grid grid-cols-5 items-center px-1.5">
                {/* Pure GPU Sliding Indicator + Soft Water-Light Glow */}
                <div
                  aria-hidden="true"
                  style={{ transform: `translate3d(${activeIdx * 100}%, 0, 0)` }}
                  className="pointer-events-none absolute top-0 left-1.5 w-[calc((100%-0.75rem)/5)] flex flex-col items-center transition-transform duration-240 ease-out gpu-layer"
                >
                  <span className="w-7 h-[3px] rounded-b-full bg-gradient-to-r from-[#0E7466] via-[#14B8A6] to-[#0E7466] dark:from-[#2DD4BF] dark:via-[#5EEAD4] dark:to-[#2DD4BF] shadow-[0_2px_8px_rgba(20,184,166,0.55)]" />
                  <span className="w-12 h-8 -mt-1 rounded-full bg-teal-400/[0.14] dark:bg-teal-300/[0.14] blur-lg" />
                </div>

                {mobileNavItems.map((tabItem) => {
                  const Icon = tabItem.icon;
                  return (
                    <button
                      key={tabItem.id}
                      type="button"
                      onClick={() => handleMobileTabClick(tabItem.id)}
                      aria-label={tabItem.ariaLabel}
                      aria-current={tabItem.active ? 'page' : undefined}
                      className="flex flex-col items-center justify-center min-h-[60px] pt-2 pb-1.5 px-0.5 active:scale-90 transition-transform duration-100 relative cursor-pointer select-none"
                    >
                      <Icon
                        className={`h-[21px] w-[21px] transition-all duration-150 ${
                          tabItem.id === 'donations'
                            ? tabItem.active
                              ? 'text-[#0E7466] dark:text-[#2DD4BF] stroke-none stroke-0 -translate-y-[1.5px] scale-[1.08]'
                              : 'text-slate-500/75 dark:text-slate-400/75 stroke-none stroke-0'
                            : tabItem.active
                              ? 'text-[#0E7466] dark:text-[#2DD4BF] stroke-[2.25] -translate-y-[1.5px] scale-[1.08]'
                              : 'text-slate-500/80 dark:text-slate-400/80 stroke-[1.65]'
                        }`}
                      />
                      <span
                        className={`text-[10.5px] font-battambang mt-1 whitespace-nowrap leading-[1.55] transition-colors ${
                          tabItem.active
                            ? 'text-[#0E7466] dark:text-[#2DD4BF] font-semibold'
                            : 'text-slate-500 dark:text-slate-400 font-normal'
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
      </div>
      
      <InstallPrompt />
      <OfflineOutboxModal 
        isOpen={showOutboxModal} 
        onClose={() => setShowOutboxModal(false)} 
      />

      {syncToast && (
        <div className="fixed bottom-[calc(5.65rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white/90 dark:bg-[#111F1B]/90 backdrop-blur-xl shadow-xl border border-emerald-950/[0.08] dark:border-emerald-400/15 animate-slide-up text-xs font-battambang select-none">
          {syncToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
          )}
          <span className="text-[#0F1F1B] dark:text-white font-medium">{syncToast.message}</span>
        </div>
      )}
    </div>
  );
}
