import React, { useState, useRef, useEffect } from 'react';
import { 
  Compass, 
  Search, 
  Clock, 
  Plus, 
  Shield, 
  User, 
  Globe,
  Sun,
  Moon,
  Laptop,
  Check,
  Menu,
  X,
  ChevronDown,
  LogOut,
  Layers,
  Sparkles,
  Cloud,
  RefreshCw
} from 'lucide-react';
import { UserProfile } from '../types';
import { useTranslation } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { ADMIN_EMAIL } from '../utils/supabase';
import { PWAInstallButton } from './PWAInstallButton';

interface NavbarProps {
  user: UserProfile;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenProfile?: () => void;
  onOpenAddLink: () => void;
  onOpenAdmin: () => void;
  onOpenRecent: () => void;
  onOpenDuplicateChecker?: () => void;
  duplicateCount?: number;
  onOpenVpnGuide?: () => void;
  onOpenAiCategory?: () => void;
  misclassifiedCategoryCount?: number;
  onSyncCloud?: () => void;
  isCloudSyncing?: boolean;
  cloudSyncItemCount?: number;
  recentCount: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  vaultName: string;
  logoUrl?: string;
  onOpenMobileMenu?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  onOpenAuth,
  onLogout,
  onOpenProfile,
  onOpenAddLink,
  onOpenAdmin,
  onOpenRecent,
  onOpenDuplicateChecker,
  duplicateCount = 0,
  onOpenVpnGuide,
  onOpenAiCategory,
  misclassifiedCategoryCount = 0,
  onSyncCloud,
  isCloudSyncing = false,
  cloudSyncItemCount,
  recentCount,
  searchQuery,
  onSearchChange,
  vaultName,
  logoUrl,
  onOpenMobileMenu,
}) => {
  const { t, language, setLanguage, languages } = useTranslation();
  const { theme, resolvedTheme, setTheme } = useTheme();

  const [isLangOpen, setIsLangOpen] = useState(false);
  const [isThemeOpen, setIsThemeOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);

  const langRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isRealAdmin = user.isLoggedIn && user.role === 'admin' && user.email?.toLowerCase().trim() === ADMIN_EMAIL.toLowerCase().trim();

  // Smart Auto-Hiding Navbar: Hide on scroll down, show immediately on scroll up
  const [isVisible, setIsVisible] = useState(true);
  const [isScrolled, setIsScrolled] = useState(false);
  const lastScrollYRef = useRef(0);
  const tickingRef = useRef(false);

  useEffect(() => {
    const handleScroll = () => {
      if (tickingRef.current) return;
      tickingRef.current = true;

      requestAnimationFrame(() => {
        const currentScrollY = window.scrollY || document.documentElement.scrollTop;
        const diff = currentScrollY - lastScrollYRef.current;

        // Top of page: always visible
        if (currentScrollY <= 30) {
          setIsVisible(true);
          setIsScrolled(false);
        } else {
          setIsScrolled(true);

          // Handle boundary checks for Safari rubber-banding
          const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
          if (currentScrollY > 0 && currentScrollY < maxScroll) {
            // Scrolling down by more than 10px -> hide navbar
            if (diff > 10 && currentScrollY > 70) {
              if (!isLangOpen && !isThemeOpen && !isMobileSearchOpen) {
                setIsVisible(false);
              }
            } 
            // Scrolling up even slightly (diff < -5px) -> immediately reveal navbar
            else if (diff < -5) {
              setIsVisible(true);
            }
          }
        }

        lastScrollYRef.current = currentScrollY;
        tickingRef.current = false;
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isLangOpen, isThemeOpen, isMobileSearchOpen]);

  // Keyboard shortcut Ctrl+K or Cmd+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setIsLangOpen(false);
      }
      if (themeRef.current && !themeRef.current.contains(e.target as Node)) {
        setIsThemeOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const currentLangObj = languages.find((l) => l.code === language) || languages[0];

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-40 w-full max-w-full overflow-x-clip border-b transition-all duration-300 ease-out will-change-transform ${
          isVisible ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
        } ${
          isScrolled
            ? 'bg-[#090a0f]/95 dark:bg-[#090a0f]/95 border-white/15 backdrop-blur-2xl shadow-xl shadow-black/50'
            : 'bg-[#090a0f]/85 dark:bg-[#090a0f]/85 border-white/10 backdrop-blur-xl'
        }`}
      >
      <div className="w-full max-w-7xl 2xl:max-w-[1700px] mx-auto px-2.5 sm:px-4 lg:px-8 h-16 sm:h-18 flex items-center justify-between gap-1.5 sm:gap-3 overflow-x-clip">
        
        {/* Brand Logo */}
        <div 
          className="flex items-center gap-2 sm:gap-3 cursor-pointer select-none group shrink-0 min-w-0" 
          onClick={() => onSearchChange('')}
          title={vaultName || t.common.appName}
        >
          <div className="relative flex items-center justify-center w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 via-slate-900 to-purple-600/20 border border-cyan-500/30 shadow-[0_0_20px_rgba(6,182,212,0.2)] group-hover:border-cyan-400/60 transition-all duration-300 overflow-hidden shrink-0">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={vaultName || 'Logo'}
                className="w-full h-full object-cover rounded-xl"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = 'none';
                }}
              />
            ) : (
              <>
                <Compass className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 group-hover:rotate-45 transition-transform duration-500" />
                <div className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
              </>
            )}
          </div>
          <div className="shrink-0 flex flex-col justify-center min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-display font-bold text-xs sm:text-base lg:text-lg tracking-wider text-slate-100 group-hover:text-cyan-300 transition-colors truncate max-w-[130px] sm:max-w-[200px] md:max-w-none">
                {vaultName || t.common.appName}
              </span>
              <span className="text-[10px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 hidden 2xl:inline-block">
                v2.5
              </span>
            </div>
            <p className="text-[10px] sm:text-[11px] text-slate-400 hidden 2xl:block truncate max-w-[200px]">
              {t.nav.brandTagline}
            </p>
          </div>
        </div>

        {/* Global Fast Search Bar (Desktop / Tablet) */}
        <div className="hidden md:flex flex-1 min-w-0 max-w-[160px] sm:max-w-[200px] md:max-w-[220px] lg:max-w-xs xl:max-w-md 2xl:max-w-2xl mx-1 sm:mx-2 lg:mx-4">
          <div className="relative w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t.nav.searchPlaceholder}
              className="w-full pl-9 pr-10 lg:pr-20 py-2 rounded-xl text-xs sm:text-sm glass-input text-slate-100 placeholder-slate-500 focus:text-white"
            />
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {searchQuery ? (
                <button
                  onClick={() => onSearchChange('')}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-slate-800 text-slate-400 hover:text-white"
                >
                  ESC
                </button>
              ) : (
                <span className="hidden xl:inline-block px-2 py-0.5 text-[10px] font-mono rounded bg-white/5 border border-white/10 text-slate-400">
                  {t.nav.searchKbd}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Navigation & Action Buttons */}
        <div className="flex items-center gap-1 sm:gap-1.5 lg:gap-2.5 shrink-0">
          
          {/* Mobile Search Button (shows/hides quick input on small screens) */}
          <button
            onClick={() => setIsMobileSearchOpen(!isMobileSearchOpen)}
            className="md:hidden p-1.5 sm:p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/5 border border-transparent hover:border-white/10"
            aria-label={t.common.search}
          >
            <Search className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* 🌐 Language Switcher Dropdown (in Drawer on mobile/tablet to save space) */}
          <div className="relative hidden xl:block" ref={langRef}>
            <button
              onClick={() => {
                setIsLangOpen(!isLangOpen);
                setIsThemeOpen(false);
              }}
              className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2.5 lg:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-300 hover:text-white hover:bg-white/5 border border-white/10 transition-all active:scale-95"
              aria-label={t.nav.language}
              title={t.nav.language}
            >
              <span className="text-sm sm:text-base leading-none">{currentLangObj.flag}</span>
              <span className="hidden sm:inline font-mono uppercase font-semibold">{currentLangObj.code}</span>
              <ChevronDown className={`w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 transition-transform duration-200 ${isLangOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Language Menu */}
            {isLangOpen && (
              <div className="absolute right-0 mt-2 w-48 py-1.5 rounded-2xl bg-slate-900/95 dark:bg-slate-900/95 border border-white/15 shadow-2xl backdrop-blur-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-400 border-b border-white/10">
                  {t.nav.language} / Select Language
                </div>
                {languages.map((lang) => (
                  <button
                    key={lang.code}
                    onClick={() => {
                      setLanguage(lang.code);
                      setIsLangOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3.5 py-2 text-xs text-left transition-colors ${
                      language === lang.code
                        ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                        : 'text-slate-300 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="text-base">{lang.flag}</span>
                      <span>{lang.nativeName}</span>
                      <span className="text-[10px] text-slate-500 uppercase font-mono">({lang.name})</span>
                    </span>
                    {language === lang.code && (
                      <Check className="w-3.5 h-3.5 text-cyan-400" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 🌓 Theme Mode Toggle (Dark / Light / System) - In Drawer on mobile/tablet */}
          <div className="relative hidden xl:block" ref={themeRef}>
            <button
              onClick={() => {
                setIsThemeOpen(!isThemeOpen);
                setIsLangOpen(false);
              }}
              className="flex items-center justify-center p-2 sm:px-2.5 sm:py-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/5 border border-white/10 transition-all active:scale-95"
              aria-label={t.theme.mode}
              title={t.theme.mode}
            >
              {theme === 'dark' && <Moon className="w-4 h-4 text-cyan-400" />}
              {theme === 'light' && <Sun className="w-4 h-4 text-amber-400" />}
              {theme === 'system' && <Laptop className="w-4 h-4 text-purple-400" />}
            </button>

            {/* Theme Dropdown */}
            {isThemeOpen && (
              <div className="absolute right-0 mt-2 w-44 py-1.5 rounded-2xl bg-slate-900/95 dark:bg-slate-900/95 border border-white/15 shadow-2xl backdrop-blur-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-400 border-b border-white/10">
                  {t.theme.mode}
                </div>
                <button
                  onClick={() => {
                    setTheme('dark');
                    setIsThemeOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 text-xs text-left transition-colors ${
                    theme === 'dark'
                      ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Moon className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{t.theme.dark}</span>
                  </span>
                  {theme === 'dark' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                </button>

                <button
                  onClick={() => {
                    setTheme('light');
                    setIsThemeOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 text-xs text-left transition-colors ${
                    theme === 'light'
                      ? 'bg-amber-500/15 text-amber-300 font-semibold'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t.theme.light}</span>
                  </span>
                  {theme === 'light' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                </button>

                <button
                  onClick={() => {
                    setTheme('system');
                    setIsThemeOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 text-xs text-left transition-colors ${
                    theme === 'system'
                      ? 'bg-purple-500/15 text-purple-300 font-semibold'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Laptop className="w-3.5 h-3.5 text-purple-400" />
                    <span>{t.theme.system}</span>
                  </span>
                  {theme === 'system' && <Check className="w-3.5 h-3.5 text-purple-400" />}
                </button>
              </div>
            )}
          </div>

          {/* Recently Viewed Trigger */}
          <button
            onClick={onOpenRecent}
            title={t.nav.recent}
            className="hidden xl:flex relative items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-300 hover:text-white hover:bg-white/5 border border-transparent hover:border-white/10 transition-all active:scale-95"
          >
            <Clock className="w-4 h-4 text-cyan-400" />
            <span>{t.nav.recent}</span>
            {recentCount > 0 && (
              <span className="px-1.5 py-0.2 text-[10px] font-mono rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                {recentCount}
              </span>
            )}
          </button>

          {/* Duplicate Links Inspector Button (Admin only) */}
          {isRealAdmin && onOpenDuplicateChecker && (
            <button
              onClick={onOpenDuplicateChecker}
              title="ตรวจสอบและจัดการลิงก์ซ้ำ"
              className={`hidden xl:flex relative items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium transition-all active:scale-95 cursor-pointer touch-target ${
                duplicateCount > 0
                  ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 shadow-[0_0_12px_rgba(245,158,11,0.2)]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5 border border-transparent hover:border-white/10'
              }`}
            >
              <Layers className="w-4 h-4 text-cyan-400" />
              <span>ตรวจลิงก์ซ้ำ</span>
              {duplicateCount > 0 && (
                <span className="px-1.5 py-0.2 text-[10px] font-mono font-bold rounded-full bg-rose-500 text-white animate-pulse">
                  {duplicateCount}
                </span>
              )}
            </button>
          )}

          {/* AI Auto-Categorize Button (Admin only) */}
          {isRealAdmin && onOpenAiCategory && (
            <button
              onClick={onOpenAiCategory}
              title="AI จัดหมวดหมู่อัตโนมัติ: ตรวจสอบและแก้ไขหมวดหมู่ให้ตรงกับลิงก์ต้นทางแท้จริง (เช่น X -> หมวดหมู่ X)"
              className={`hidden xl:flex relative items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium transition-all active:scale-95 cursor-pointer touch-target ${
                misclassifiedCategoryCount > 0
                  ? 'text-cyan-300 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 shadow-[0_0_12px_rgba(6,182,212,0.25)]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5 border border-transparent hover:border-white/10'
              }`}
            >
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <span>AI จัดหมวดหมู่</span>
              {misclassifiedCategoryCount > 0 && (
                <span className="px-1.5 py-0.2 text-[10px] font-mono font-bold rounded-full bg-cyan-400 text-slate-950 animate-pulse">
                  {misclassifiedCategoryCount}
                </span>
              )}
            </button>
          )}

          {/* Cloud Sync Button */}
          {onSyncCloud && (
            <button
              onClick={onSyncCloud}
              disabled={isCloudSyncing}
              title={
                cloudSyncItemCount && cloudSyncItemCount > 0
                  ? `ซิงค์ Cloud: มี ${cloudSyncItemCount} รายการรอการซิงค์`
                  : 'ซิงค์ข้อมูล Cloud: ข้อมูลบน iPad, PC, มือถือ ตรงกันสมบูรณ์ 100%'
              }
              className={`flex items-center gap-1.5 px-2 py-1.5 sm:px-2.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium transition-all active:scale-95 cursor-pointer touch-target shadow-sm disabled:opacity-50 shrink-0 ${
                cloudSyncItemCount && cloudSyncItemCount > 0
                  ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                  : 'text-cyan-300 hover:text-white bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/25 hover:border-cyan-500/40'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 shrink-0 ${isCloudSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden xl:inline">{isCloudSyncing ? 'กำลังซิงค์...' : 'ซิงค์ Cloud'}</span>
              {cloudSyncItemCount !== undefined && cloudSyncItemCount > 0 ? (
                <span className="px-1.5 py-0.2 text-[10px] font-mono font-bold rounded-full bg-amber-500/25 text-amber-300 border border-amber-500/40 shrink-0">
                  {cloudSyncItemCount}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-mono shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span className="hidden 2xl:inline">ตรงกัน</span>
                </span>
              )}
            </button>
          )}

          {/* Japan VPN Guide & Notice Trigger */}
          {onOpenVpnGuide && (
            <button
              onClick={onOpenVpnGuide}
              title="คำแนะนำ: ทำไมบางลิงก์เปิดไม่ได้? (VPN JP)"
              className="hidden 2xl:flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium text-rose-300 hover:text-white bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 hover:border-rose-500/40 transition-all active:scale-95 cursor-pointer touch-target shadow-sm"
            >
              <span className="text-sm select-none">🇯🇵</span>
              <span className="hidden xl:inline">คู่มือ VPN JP</span>
            </button>
          )}

          {/* Admin Dashboard Trigger - ONLY for authenticated oterobot@gmail.com */}
          {isRealAdmin && (
            <button
              onClick={onOpenAdmin}
              title={t.nav.admin}
              className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs sm:text-sm font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 transition-all shadow-[0_0_15px_rgba(245,158,11,0.1)] active:scale-95 shrink-0"
            >
              <Shield className="w-4 h-4 text-amber-400" />
              <span className="hidden xl:inline">{t.nav.admin}</span>
            </button>
          )}

          {/* Add Link Button (Admin only) */}
          {isRealAdmin && (
            <button
              onClick={onOpenAddLink}
              title={t.nav.addLink}
              className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-950 bg-gradient-to-r from-cyan-400 to-teal-300 hover:from-cyan-300 hover:to-teal-200 shadow-[0_0_20px_rgba(6,182,212,0.3)] transition-all transform active:scale-95 shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span className="hidden xl:inline">{t.nav.addLink}</span>
            </button>
          )}

          {/* PWA Install Button (Chromium, Android & iOS Safari) */}
          <PWAInstallButton compact={true} className="hidden 2xl:flex" />

          {/* User Profile / Auth Toggle */}
          {user.isLoggedIn ? (
            <div className="flex items-center gap-1 sm:gap-2 pl-0 sm:pl-2 border-l-0 sm:border-l border-white/10">
              <button
                onClick={onOpenProfile || onOpenAuth}
                className="flex items-center gap-2 text-left group hover:opacity-90 transition-opacity"
                title="ดูโปรไฟล์และประวัติการกดถูกใจ/บุ๊กมาร์ก/คอมเมนต์"
              >
                <img
                  src={user.avatar}
                  alt={user.name}
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover ring-1 ring-cyan-500/40 group-hover:ring-cyan-400 transition-all"
                />
                <div className="hidden 2xl:block text-left">
                  <p className="text-xs font-medium text-slate-200 group-hover:text-cyan-300 transition-colors truncate max-w-[100px]">
                    {user.name}
                  </p>
                  <span className={`text-[10px] uppercase font-mono px-1 py-0.2 rounded ${
                    user.role === 'admin' ? 'text-amber-400 bg-amber-500/10' : 'text-cyan-400 bg-cyan-500/10'
                  }`}>
                    {user.role}
                  </span>
                </div>
              </button>

              {/* Direct Logout Button in Navbar - Hidden on tablet/mobile screens (in Drawer & Profile) */}
              <button
                type="button"
                onClick={onLogout}
                title={t.nav.signOut || 'ออกจากระบบ'}
                className="hidden xl:flex items-center gap-1.5 px-2 py-1.5 sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-semibold text-rose-300 hover:text-rose-100 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 transition-all active:scale-95 touch-target shadow-sm"
                aria-label={t.nav.signOut || 'ออกจากระบบ'}
              >
                <LogOut className="w-3.5 h-3.5 text-rose-400" />
                <span>{t.nav.signOut || 'ออกจากระบบ'}</span>
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-all"
            >
              <User className="w-4 h-4" />
              <span className="hidden sm:inline">{t.nav.signIn}</span>
            </button>
          )}

          {/* Mobile & Tablet Drawer Hamburger (visible on smartphones & iPad) */}
          {onOpenMobileMenu && (
            <button
              onClick={onOpenMobileMenu}
              className="xl:hidden p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/5 border border-white/10 transition-all active:scale-95 touch-target flex items-center justify-center"
              aria-label={t.nav.menu}
              title={t.nav.menu}
            >
              <Menu className="w-5 h-5 text-cyan-400" />
            </button>
          )}

        </div>
      </div>

      {/* Mobile Search Dropdown Bar */}
      {isMobileSearchOpen && (
        <div className="md:hidden px-4 py-2.5 border-t border-white/10 bg-[#090a0f] animate-in fade-in slide-in-from-top-1">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t.nav.searchPlaceholder}
              autoFocus
              className="w-full pl-9 pr-16 py-2 rounded-xl text-xs glass-input text-slate-100 placeholder-slate-500"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 hover:text-white px-2 py-0.5 rounded bg-slate-800"
              >
                {t.common.reset}
              </button>
            )}
          </div>
        </div>
      )}
    </header>

    {/* Spacer to preserve natural document flow below the fixed navbar */}
    <div className="h-16 sm:h-18 w-full shrink-0 pointer-events-none" aria-hidden="true" />
    </>
  );
};
