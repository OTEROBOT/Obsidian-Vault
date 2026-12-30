import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  Plus, 
  Search, 
  SlidersHorizontal, 
  Sparkles, 
  Inbox, 
  CheckCircle2, 
  Clock,
  Compass,
  Database,
  ArrowUpRight,
  RefreshCw
} from 'lucide-react';
import { 
  Category, 
  Comment, 
  MediaItem, 
  SearchFilters, 
  SystemConfig, 
  Tag, 
  UserProfile 
} from './types';
import { 
  clearRecentlyViewed, 
  loadCategories, 
  loadComments, 
  loadConfig, 
  loadItems, 
  loadRecentlyViewed, 
  loadTags, 
  loadUser, 
  recordRecentlyViewed, 
  removeRecentlyViewedItem,
  pruneStaleRecentlyViewed,
  loadUserLikes,
  saveUserLikes,
  loadUserBookmarks,
  saveUserBookmarks,
  loadTopTenCollapsed,
  saveTopTenCollapsed,
  resetAllData, 
  saveCategories, 
  saveComments, 
  saveConfig, 
  saveItems, 
  saveTags, 
  saveUser,
  getDeletedItemIds,
  markItemAsDeleted,
  getDeletedCategoryIds,
  markCategoryAsDeleted,
  getDeletedTagIds,
  markTagAsDeleted,
  loadCardImageFits,
  saveCardImageFits,
  loadGlobalImageFit,
  saveGlobalImageFit,
  loadSavedFilters,
  saveSavedFilters,
  loadViewMode,
  saveViewMode,
  assignSequentialItemNumbers,
  saveReadingPost,
  loadReadingPost,
  batchMarkItemsAsDeleted,
  getPendingUploadItemIds,
  markItemPendingUpload,
  clearItemPendingUpload,
  clearAllPendingUploads
} from './utils/storage';
import { 
  supabase, 
  fetchItemsFromSupabase, 
  saveItemToSupabase, 
  saveItemsBatchToSupabase,
  deleteItemFromSupabase, 
  incrementItemViewInSupabase,
  setItemLikeInSupabase,
  mapRowToItem,
  fetchCategoriesFromSupabase,
  saveCategoryToSupabase,
  deleteCategoryFromSupabase,
  fetchTagsFromSupabase,
  saveTagToSupabase,
  deleteTagFromSupabase,
  fetchConfigFromSupabase,
  saveConfigToSupabase,
  fetchCommentsFromSupabase,
  saveCommentToSupabase,
  deleteCommentFromSupabase,
  mapRowToComment,
  fetchBookmarksFromSupabase,
  setBookmarkInSupabase,
  clearAllBookmarksInSupabase,
  SYSTEM_CONFIG_ITEM_ID,
  SYSTEM_DELETED_ITEMS_ID,
  subscribeToVaultBroadcast,
  localVaultBroadcast,
  fetchCloudDeletedItemIds,
  recordCloudDeletedItemIds,
  broadcastVaultAction,
  mapSupabaseUserToProfile,
  signOutSupabaseAuth,
  verifyAdminSession,
  ADMIN_EMAIL
} from './utils/supabase';
import { INITIAL_USER, INITIAL_ITEMS } from './data/initialData';
import { fuzzySearchMedia, intelligentSearch, IntelligentSearchResult } from './utils/fuzzySearch';
import { runIntelligentSearch } from './utils/searchWorkerManager';
import { Navbar } from './components/Navbar';
import { FilterBar } from './components/FilterBar';
import { MediaCard } from './components/MediaCard';
import { MobileDrawer } from './components/MobileDrawer';
import { BottomNavBar } from './components/BottomNavBar';
import { HeroBanner } from './components/HeroBanner';
import { TopTenSlider } from './components/TopTenSlider';
import { ScrollNavigation } from './components/ScrollNavigation';
import { useTranslation } from './context/LanguageContext';
import { useTheme } from './context/ThemeContext';
import { updateBrowserFavicon } from './utils/favicon';
import { detectDuplicateClusters } from './utils/duplicateDetector';
import { auditVaultCategories } from './utils/aiCategoryClassifier';

// Dynamic Code Splitting for heavy dialogs & modals to ensure ultra-fast initial page load
const EmbeddedMediaViewer = React.lazy(() => import('./components/EmbeddedMediaViewer').then(m => ({ default: m.EmbeddedMediaViewer })));
const AddEditLinkModal = React.lazy(() => import('./components/AddEditLinkModal').then(m => ({ default: m.AddEditLinkModal })));
const AdminDashboard = React.lazy(() => import('./components/AdminDashboard').then(m => ({ default: m.AdminDashboard })));
const DuplicateLinkManager = React.lazy(() => import('./components/DuplicateLinkManager').then(m => ({ default: m.DuplicateLinkManager })));
const RecentlyViewedDrawer = React.lazy(() => import('./components/RecentlyViewedDrawer').then(m => ({ default: m.RecentlyViewedDrawer })));
const AuthModal = React.lazy(() => import('./components/AuthModal').then(m => ({ default: m.AuthModal })));
const UserProfileModal = React.lazy(() => import('./components/UserProfileModal').then(m => ({ default: m.UserProfileModal })));
const VpnGuideModal = React.lazy(() => import('./components/VpnGuideModal').then(m => ({ default: m.VpnGuideModal })));
const AiCategoryModal = React.lazy(() => import('./components/AiCategoryModal').then(m => ({ default: m.AiCategoryModal })));

export default function App() {
  const { t } = useTranslation();
  const { theme, resolvedTheme } = useTheme();

  // Core Persistent State
  const [items, setItems] = useState<MediaItem[]>(() => loadItems());
  const [categories, setCategories] = useState<Category[]>(() => loadCategories());
  const [tags, setTags] = useState<Tag[]>(() => loadTags());
  const [comments, setComments] = useState<Comment[]>(() => loadComments());
  const [user, setUser] = useState<UserProfile>(() => loadUser());
  const [recentRecords, setRecentRecords] = useState(() => loadRecentlyViewed());
  const [config, setConfig] = useState<SystemConfig>(() => loadConfig());

  // 1 Account = 1 Like per item tracking state
  const [userLikedItemIds, setUserLikedItemIds] = useState<Set<string>>(() => new Set(loadUserLikes(user)));

  // User Bookmarked item IDs
  const [userBookmarkedItemIds, setUserBookmarkedItemIds] = useState<Set<string>>(() => new Set(loadUserBookmarks(user)));

  // Top 10 Popular Posts collapsed/minimized preference state
  const [isTopTenCollapsed, setIsTopTenCollapsed] = useState(() => loadTopTenCollapsed());

  // Logout state ref to prevent stale session reactivation
  const isLoggingOutRef = useRef(false);

  // Synchronize liked & bookmarked items whenever user identity or login status changes
  useEffect(() => {
    // 1. If guest or not logged in: load only local guest likes & bookmarks
    if (!user.isLoggedIn || !user.email) {
      setUserLikedItemIds(new Set(loadUserLikes(user)));
      setUserBookmarkedItemIds(new Set(loadUserBookmarks(user)));
      return;
    }

    // 2. Logged-in account: load local cache immediately, then sync bookmarks from vault_bookmarks
    setUserLikedItemIds(new Set(loadUserLikes(user)));
    setUserBookmarkedItemIds(new Set(loadUserBookmarks(user)));

    const guestBookmarks = loadUserBookmarks(INITIAL_USER);
    let cancelled = false;

    fetchBookmarksFromSupabase(guestBookmarks).then((result) => {
      if (cancelled || !result) return;
      const syncedSet = new Set(result.bookmarks);
      setUserBookmarkedItemIds(syncedSet);
      saveUserBookmarks(user, Array.from(syncedSet));
      if (result.migratedGuest && guestBookmarks.length > 0) {
        saveUserBookmarks(INITIAL_USER, []);
      }
    }).catch((err) => {
      console.warn('Bookmarks cloud sync warning:', err);
    });

    return () => {
      cancelled = true;
    };
  }, [user.id, user.email, user.isLoggedIn]);

  // Strictly valid recently viewed records where the target item exists in repository
  const validRecentRecords = useMemo(() => {
    const itemsMap = new Map(items.map((i) => [i.id, i]));
    return recentRecords.filter((r) => itemsMap.has(r.itemId));
  }, [recentRecords, items]);

  // Automatically prune any stale records from storage if items were deleted
  useEffect(() => {
    if (items.length > 0) {
      const validIds = new Set<string>(items.map((i) => i.id));
      const pruned = pruneStaleRecentlyViewed(validIds);
      if (pruned.length !== recentRecords.length) {
        setRecentRecords(pruned);
      }
    }
  }, [items]);

  // Strict verified administrator authorization check
  const isRealAdmin = useMemo(() => {
    return (
      user.isLoggedIn &&
      user.role === 'admin' &&
      user.email?.toLowerCase().trim() === ADMIN_EMAIL.toLowerCase().trim()
    );
  }, [user]);

  const userRef = useRef(user);
  const isRealAdminRef = useRef(isRealAdmin);
  useEffect(() => {
    userRef.current = user;
    isRealAdminRef.current = isRealAdmin;
  }, [user, isRealAdmin]);

  // Search & Filter State (Restored from persistent storage)
  const [filters, setFilters] = useState<SearchFilters>(() => {
    const saved = loadSavedFilters();
    return {
      query: '',
      categoryId: saved.categoryId || 'cat-all',
      tag: saved.tag || 'all',
      mediaType: saved.mediaType || 'all',
      sortBy: saved.sortBy || 'newest',
      pinnedOnly: saved.pinnedOnly || false,
    };
  });

  // Automatically persist filter settings whenever user changes category, tag, sort, etc.
  useEffect(() => {
    saveSavedFilters(filters);
  }, [filters]);

  const [viewMode, setViewMode] = useState<'grid' | 'large' | 'compact'>(() => {
    const saved = loadViewMode();
    return saved || (config.defaultViewMode as any) || 'grid';
  });

  const handleViewModeChange = (mode: 'grid' | 'large' | 'compact') => {
    setViewMode(mode);
    saveViewMode(mode);
  };

  // Persistent Card Image Fit State (Individual card overrides + Global Expand toggle)
  const [globalImageFit, setGlobalImageFit] = useState<'cover' | 'contain'>(() => loadGlobalImageFit());
  const [cardImageFits, setCardImageFits] = useState<Record<string, 'cover' | 'contain'>>(() => loadCardImageFits());

  const handleToggleCardImageFit = useCallback((itemId: string, newFit: 'cover' | 'contain') => {
    setCardImageFits((prev) => {
      const updated = { ...prev, [itemId]: newFit };
      saveCardImageFits(updated);
      return updated;
    });
  }, []);

  const handleToggleAllCardsImageFit = useCallback(() => {
    const nextFit: 'cover' | 'contain' = globalImageFit === 'cover' ? 'contain' : 'cover';
    setGlobalImageFit(nextFit);
    saveGlobalImageFit(nextFit);

    // Apply fit to all loaded items and persist
    const updatedMap: Record<string, 'cover' | 'contain'> = {};
    for (const it of items) {
      updatedMap[it.id] = nextFit;
    }
    setCardImageFits(updatedMap);
    saveCardImageFits(updatedMap);

    showToast(
      nextFit === 'contain'
        ? 'ขยายรูปภาพในการ์ดทั้งหมดแล้ว (แสดงเต็มรูปไม่ตัดขอบทุกรายการ)'
        : 'ปรับรูปภาพในการ์ดทั้งหมดเป็นขนาดมาตรฐานแล้ว (Fill Frame)'
    );
  }, [globalImageFit, items]);

  // Modal & Drawer visibility - Restored automatically so switching tabs or leaving to other apps never loses reading progress
  const [previewItem, setPreviewItem] = useState<MediaItem | null>(() => loadReadingPost());
  const [isAddEditOpen, setIsAddEditOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MediaItem | null>(null);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isRecentOpen, setIsRecentOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [returnToProfile, setReturnToProfile] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isDuplicateCheckerOpen, setIsDuplicateCheckerOpen] = useState(false);
  const [isVpnGuideOpen, setIsVpnGuideOpen] = useState(false);
  const [isAiCategoryModalOpen, setIsAiCategoryModalOpen] = useState(false);

  // Real-time scan of duplicate link clusters in vault
  const duplicateClusters = useMemo(() => {
    return detectDuplicateClusters(items);
  }, [items]);

  // Real-time scan of category health & misclassified links
  const categoryHealthReport = useMemo(() => {
    return auditVaultCategories(items, categories);
  }, [items, categories]);

  // Floating Toast Notification
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState<number>(() => getPendingUploadItemIds().size);
  const [isInitialCloudHydrating, setIsInitialCloudHydrating] = useState<boolean>(() => loadItems().length === 0);

  // Two-way Full Cloud Synchronization (PC <-> iPad <-> Mobile)
  const handleSyncWithCloud = useCallback(async (manual = false) => {
    setIsCloudSyncing(true);
    try {
      const canWriteAdmin = isRealAdminRef.current && (await verifyAdminSession());

      // 1. Pull cloud tombstones (deleted records from any device)
      const cloudDeleted = await fetchCloudDeletedItemIds();
      if (cloudDeleted && cloudDeleted.length > 0) {
        batchMarkItemsAsDeleted(cloudDeleted);
      }

      // 2. Fetch remote items from Supabase
      const remoteItems = await fetchItemsFromSupabase();
      if (remoteItems) {
        const deletedIds = getDeletedItemIds();
        const validRemote = remoteItems.filter((r) => !deletedIds.has(r.id));
        const pendingIds = getPendingUploadItemIds();
        const activeUser = userRef.current;

        // Purge any remotely existing items that were marked deleted locally (admin only)
        if (canWriteAdmin) {
          deletedIds.forEach((delId) => {
            if (remoteItems.some((r) => r.id === delId)) {
              deleteItemFromSupabase(delId).catch(() => {});
            }
          });
        }

        let estimatedCount = validRemote.length;
        setItems((currentLocalItems) => {
          const validLocal = currentLocalItems.filter((loc) => !deletedIds.has(loc.id));
          const remoteMap = new Map(validRemote.map((r) => [r.id, r]));
          const localMap = new Map<string, MediaItem>(validLocal.map((l) => [l.id, l]));
          const userLikes = new Set(loadUserLikes(activeUser));

          // Use server counts as authoritative source of truth
          const mergedRemote = validRemote.map((r) => ({
            ...r,
            likesCount: r.likesCount || 0,
            viewsCount: r.viewsCount || 0,
          }));

          // Only upload items that are truly marked as pending local uploads on THIS device (admin only)
          const localOnly = canWriteAdmin
            ? validLocal.filter((loc) => pendingIds.has(loc.id) && !remoteMap.has(loc.id))
            : [];

          if (localOnly.length > 0) {
            localOnly.forEach((item) => {
              saveItemToSupabase(item).then((ok) => {
                if (ok) {
                  clearItemPendingUpload(item.id);
                  setUnsyncedCount(getPendingUploadItemIds().size);
                }
              }).catch(() => {});
            });
          }

          validRemote.forEach((r) => clearItemPendingUpload(r.id));
          setUnsyncedCount(getPendingUploadItemIds().size);

          const combined = [...mergedRemote, ...localOnly];
          combined.sort((a, b) => {
            if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });

          const numbered = assignSequentialItemNumbers(combined);
          saveItems(numbered);
          estimatedCount = numbered.length;
          return numbered;
        });

        // Also sync categories, tags, and config
        const [remoteCats, remoteTags, remoteCfg] = await Promise.all([
          fetchCategoriesFromSupabase(),
          fetchTagsFromSupabase(),
          fetchConfigFromSupabase(),
        ]);
        if (remoteCats && remoteCats.length > 0) {
          setCategories(remoteCats);
          saveCategories(remoteCats);
        }
        if (remoteTags && remoteTags.length > 0) {
          setTags(remoteTags);
          saveTags(remoteTags);
        }
        if (remoteCfg && Object.keys(remoteCfg).length > 0) {
          setConfig((currentCfg) => {
            const merged = { ...currentCfg, ...remoteCfg };
            saveConfig(merged);
            return merged;
          });
        }

        if (manual) {
          showToast(`☁️ ซิงค์ Cloud สำเร็จ! (${estimatedCount} รายการ) ข้อมูลบน iPad, PC, มือถือ ตรงกันสมบูรณ์ 100%`);
        }
      }
    } catch (e) {
      console.warn('Sync error:', e);
      if (manual) {
        showToast('⚠️ ไม่สามารถเชื่อมต่อกับ Cloud ได้ กรุณาตรวจสอบอินเทอร์เน็ต');
      }
    } finally {
      setIsCloudSyncing(false);
    }
  }, []);

  const handleSyncWithCloudRef = useRef(handleSyncWithCloud);
  useEffect(() => {
    handleSyncWithCloudRef.current = handleSyncWithCloud;
  }, [handleSyncWithCloud]);

  // Force push ALL items from this device up to Supabase Cloud (Admin only)
  const handleForcePushLocalToCloud = useCallback(async () => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const verified = await verifyAdminSession();
    if (!verified) {
      showToast('⚠️ กรุณาเข้าสู่ระบบบัญชีแอดมินอีกครั้งก่อนอัปโหลดขึ้น Cloud');
      return;
    }
    setIsCloudSyncing(true);
    showToast(`⏳ กำลังอัปโหลดรายการทั้งหมด ${items.length} รายการขึ้น Cloud...`);
    try {
      const ok = await saveItemsBatchToSupabase(items);
      if (ok) {
        showToast(`✅ อัปโหลดสำเร็จแล้ว! ทั้งหมด ${items.length} รายการอยู่บน Cloud แล้ว (เครื่องอื่นกดซิงค์แล้วจะเห็นตรงกันทันที)`);
      } else {
        showToast(`⚠️ เกิดข้อผิดพลาดในการอัปโหลด กรุณาลองใหม่อีกครั้ง`);
      }
    } catch (e) {
      console.warn('Force push error:', e);
      showToast(`⚠️ อัปโหลดไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต`);
    } finally {
      setIsCloudSyncing(false);
    }
  }, [isRealAdmin, items, t.toasts.permissionDenied]);

  // Import JSON Backup & Push to Cloud (Admin only)
  const handleImportBackupJson = useCallback(async (data: { items: MediaItem[]; categories?: Category[]; tags?: Tag[] }) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    if (!data.items || !Array.isArray(data.items)) {
      showToast('⚠️ รูปแบบไฟล์สำรองไม่ถูกต้อง');
      return;
    }

    showToast(`⏳ กำลังนำเข้า ${data.items.length} รายการ และซิงค์ขึ้น Cloud...`);
    setIsCloudSyncing(true);

    try {
      const numbered = assignSequentialItemNumbers(data.items);
      setItems(numbered);
      saveItems(numbered);

      if (data.categories && Array.isArray(data.categories)) {
        setCategories(data.categories);
        saveCategories(data.categories);
        data.categories.forEach((cat) => saveCategoryToSupabase(cat).catch(() => {}));
      }

      if (data.tags && Array.isArray(data.tags)) {
        setTags(data.tags);
        saveTags(data.tags);
        data.tags.forEach((tag) => saveTagToSupabase(tag).catch(() => {}));
      }

      await saveItemsBatchToSupabase(numbered);
      showToast(`✨ นำเข้าและซิงค์ Cloud สำเร็จ! ทั้งหมด ${numbered.length} รายการตรงกันทุกเครื่องแล้ว`);
    } catch (e) {
      console.warn('Import backup error:', e);
      showToast('⚠️ นำเข้าไฟล์ไม่สำเร็จ');
    } finally {
      setIsCloudSyncing(false);
    }
  }, [isRealAdmin, t.toasts.permissionDenied]);

  const handleFilterVpnLinks = () => {
    setFilters((prev) => ({
      ...prev,
      query: 'VPN JP',
    }));
    showToast('🔍 กำหนดการค้นหาสำหรับลิงก์ที่เกี่ยวข้องกับ VPN JP');
  };

  // Restore post when returning from another tab, Facebook, or other apps
  useEffect(() => {
    const handleTabResume = () => {
      setPreviewItem((current) => {
        if (current) return current;
        return loadReadingPost();
      });
    };

    const handleVisibilityResume = () => {
      if (!document.hidden) handleTabResume();
    };

    window.addEventListener('focus', handleTabResume, { passive: true });
    window.addEventListener('pageshow', handleTabResume, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityResume, { passive: true });

    return () => {
      window.removeEventListener('focus', handleTabResume);
      window.removeEventListener('pageshow', handleTabResume);
      document.removeEventListener('visibilitychange', handleVisibilityResume);
    };
  }, []);

  // Keep active preview post synchronized with latest items data without unmounting
  useEffect(() => {
    if (previewItem) {
      const match = items.find((i) => i.id === previewItem.id);
      if (match && (match.likesCount !== previewItem.likesCount || match.viewsCount !== previewItem.viewsCount || match.title !== previewItem.title)) {
        setPreviewItem((prev) => {
          if (!prev) return null;
          const merged = { ...prev, ...match };
          saveReadingPost(merged);
          return merged;
        });
      }
    }
  }, [items]);

  // Keyboard shortcut listener for fast search (Ctrl + K or '/')
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        const searchInput = document.querySelector('input[type="text"]') as HTMLInputElement;
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Listen for Supabase Authentication State Changes & Sync Data
  useEffect(() => {
    const { data: authListener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (isLoggingOutRef.current) return;
        if (session?.user) {
          const profile = mapSupabaseUserToProfile(session.user);
          if (profile) {
            setUser(profile);
            saveUser(profile);
            showToast(`${t.toasts.welcome}, ${profile.name}`);
            setIsAuthOpen(false);
          }
        } else if (event === 'SIGNED_OUT') {
          setUser(INITIAL_USER);
          saveUser(INITIAL_USER);
          setUserLikedItemIds(new Set());
          setUserBookmarkedItemIds(new Set());
        }
      }
    );

    // Hydrate remote links from Supabase cloud database with bidirectional merge
    // Prevents deleted items from resurrecting and prevents locally added links from disappearing
    fetchCloudDeletedItemIds()
      .then((cloudDeleted) => {
        if (cloudDeleted && cloudDeleted.length > 0) {
          batchMarkItemsAsDeleted(cloudDeleted);
        }
        return fetchItemsFromSupabase();
      })
      .then((remoteItems) => {
        if (remoteItems) {
          const deletedIds = getDeletedItemIds();
          const validRemote = remoteItems.filter((r) => !deletedIds.has(r.id));
          const pendingIds = getPendingUploadItemIds();

          // Ensure any deleted items that still exist on Supabase are permanently deleted (admin only)
          if (isRealAdminRef.current) {
            verifyAdminSession().then((ok) => {
              if (!ok) return;
              deletedIds.forEach((delId) => {
                if (remoteItems.some((r) => r.id === delId)) {
                  deleteItemFromSupabase(delId).catch(() => {});
                }
              });
            }).catch(() => {});
          }

          setItems((currentLocalItems) => {
            // Filter local items by deletedIds
            const validLocal = currentLocalItems.filter((loc) => !deletedIds.has(loc.id));
            const remoteMap = new Map(validRemote.map((r) => [r.id, r]));
            const localMap = new Map<string, MediaItem>(validLocal.map((l) => [l.id, l]));
            const userLikes = new Set(loadUserLikes(userRef.current));

            // Use server counts as authoritative source of truth
            const mergedRemote = validRemote.map((r) => ({
              ...r,
              likesCount: r.likesCount || 0,
              viewsCount: r.viewsCount || 0,
            }));

            // Only consider items that are truly marked as pending local uploads on THIS device (admin only)
            const localOnly = isRealAdminRef.current
              ? validLocal.filter((loc) => pendingIds.has(loc.id) && !remoteMap.has(loc.id))
              : [];

            // Automatically sync any custom local-only items up to Supabase
            if (localOnly.length > 0 && isRealAdminRef.current) {
              localOnly.forEach((item) => {
                saveItemToSupabase(item).then((ok) => {
                  if (ok) {
                    clearItemPendingUpload(item.id);
                    setUnsyncedCount(getPendingUploadItemIds().size);
                  }
                }).catch(() => {});
              });
            }

            validRemote.forEach((r) => clearItemPendingUpload(r.id));
            setUnsyncedCount(getPendingUploadItemIds().size);

            // Combine remote items with custom local items
            const combined = [...mergedRemote, ...localOnly];

            // Maintain sorting & pinning
            combined.sort((a, b) => {
              if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
              return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            });

            const numbered = assignSequentialItemNumbers(combined);
            saveItems(numbered);
            return numbered;
          });
        } else {
          setItems((prev) => {
            if (prev.length === 0) {
              const init = assignSequentialItemNumbers(INITIAL_ITEMS);
              saveItems(init);
              return init;
            }
            return prev;
          });
        }
        setIsInitialCloudHydrating(false);
      })
      .catch((err) => {
        console.warn('Supabase remote fetch warning:', err);
        setIsInitialCloudHydrating(false);
      });

    return () => {
      authListener?.subscription.unsubscribe();
    };
  }, [t]);

  // Dynamically update browser tab favicon, apple-touch-icon, and title from config (with Safari cache-busting)
  useEffect(() => {
    const iconUrl = config.faviconUrl || config.logoUrl;
    updateBrowserFavicon(iconUrl);
    if (config.vaultName) {
      document.title = config.vaultName;
    }
  }, [config.faviconUrl, config.logoUrl, config.vaultName]);

  // Hydrate categories, tags, and config from Supabase cloud database
  useEffect(() => {
    // 1. Categories sync - Supabase is the cloud source of truth
    fetchCategoriesFromSupabase()
      .then((remoteCats) => {
        if (remoteCats && remoteCats.length > 0) {
          const deletedCats = getDeletedCategoryIds();
          const validRemote = remoteCats.filter((c) => !deletedCats.has(c.id));

          // Ensure any locally deleted categories that still exist in Supabase are purged (admin only)
          if (isRealAdminRef.current) {
            deletedCats.forEach((delId) => {
              if (remoteCats.some((c) => c.id === delId)) {
                deleteCategoryFromSupabase(delId).catch(() => {});
              }
            });
          }

          // Supabase is authoritative: never re-upload localOnly back to Supabase
          setCategories(validRemote);
          saveCategories(validRemote);
        }
      })
      .catch((err) => console.warn('Categories sync warning:', err));

    // 2. Tags sync - Supabase is the cloud source of truth
    fetchTagsFromSupabase()
      .then((remoteTags) => {
        if (remoteTags && remoteTags.length > 0) {
          const deletedTags = getDeletedTagIds();
          const validRemote = remoteTags.filter((t) => !deletedTags.has(t.id));

          // Ensure any locally deleted tags that still exist in Supabase are purged (admin only)
          if (isRealAdminRef.current) {
            deletedTags.forEach((delId) => {
              if (remoteTags.some((t) => t.id === delId)) {
                deleteTagFromSupabase(delId).catch(() => {});
              }
            });
          }

          // Supabase is authoritative: never re-upload localOnly back to Supabase
          setTags(validRemote);
          saveTags(validRemote);
        }
      })
      .catch((err) => console.warn('Tags sync warning:', err));

    // 3. Visual & System Config sync across all devices
    fetchConfigFromSupabase()
      .then((remoteCfg) => {
        if (remoteCfg && Object.keys(remoteCfg).length > 0) {
          setConfig((currentCfg) => {
            const merged = { ...currentCfg, ...remoteCfg };
            saveConfig(merged);
            return merged;
          });
        } else if (isRealAdminRef.current) {
          const localStored = loadConfig();
          if (localStored && (localStored.bannerSlides?.length || localStored.bannerBgUrl || localStored.bannerSubtitle)) {
            verifyAdminSession().then((ok) => {
              if (ok) saveConfigToSupabase(localStored).catch(() => {});
            }).catch(() => {});
          }
        }
      })
      .catch((err) => console.warn('Config fetch warning:', err));

    // 4. Comments sync from Supabase cloud database
    fetchCommentsFromSupabase()
      .then((remoteComments) => {
        if (remoteComments && remoteComments.length > 0) {
          setComments((localComments) => {
            const commentMap = new Map<string, Comment>();
            localComments.forEach((c) => commentMap.set(c.id, c));
            remoteComments.forEach((c) => commentMap.set(c.id, c));
            const merged = Array.from(commentMap.values()).sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            saveComments(merged);
            return merged;
          });
        }
      })
      .catch((err) => console.warn('Comments fetch warning:', err));

    // 5. Supabase Realtime Live Synchronization (PC <-> iPad <-> Brave <-> Mobile)
    const realtimeItemsChannel = supabase
      .channel('vault_realtime_items_and_config')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vault_items' },
        (payload) => {
          const newRow = payload.new as any;
          if (newRow && newRow.id === SYSTEM_CONFIG_ITEM_ID) {
            try {
              if (newRow.description) {
                const parsedConfig = JSON.parse(newRow.description);
                if (parsedConfig && typeof parsedConfig === 'object') {
                  setConfig((currentCfg) => {
                    const merged = { ...currentCfg, ...parsedConfig };
                    saveConfig(merged);
                    return merged;
                  });
                  showToast('🔄 ซิงค์การตั้งค่าแบนเนอร์และระบบล่าสุดจาก Cloud แล้ว (Live Synced)');
                }
              }
            } catch (err) {
              console.warn('Realtime config parse error:', err);
            }
          } else if (newRow && typeof newRow.id === 'string' && newRow.id.startsWith('user_data_')) {
            // Legacy user_data_ rows ignored; bookmarks now use vault_bookmarks
            return;
          } else if (newRow && newRow.id === SYSTEM_DELETED_ITEMS_ID) {
            try {
              if (newRow.description) {
                const deletedList = JSON.parse(newRow.description);
                if (Array.isArray(deletedList) && deletedList.length > 0) {
                  batchMarkItemsAsDeleted(deletedList);
                  const delSet = new Set<string>(deletedList);
                  setItems((current) => {
                    const next = current.filter((it) => !delSet.has(it.id));
                    const numbered = assignSequentialItemNumbers(next);
                    saveItems(numbered);
                    return numbered;
                  });
                }
              }
            } catch (err) {
              console.warn('Realtime deleted ids parse error:', err);
            }
          } else if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as any;
            if (oldRow && oldRow.id) {
              markItemAsDeleted(oldRow.id);
              setItems((currentItems) => {
                const next = currentItems.filter((i) => i.id !== oldRow.id);
                const numbered = assignSequentialItemNumbers(next);
                saveItems(numbered);
                return numbered;
              });
            }
          } else if (newRow && typeof newRow.id === 'string' && !newRow.id.startsWith('user_data_') && newRow.id !== SYSTEM_CONFIG_ITEM_ID && newRow.id !== SYSTEM_DELETED_ITEMS_ID) {
            const incoming = mapRowToItem(newRow);
            const deletedIds = getDeletedItemIds();
            if (deletedIds.has(incoming.id)) return;

            setItems((currentItems) => {
              const existingIdx = currentItems.findIndex((i) => i.id === incoming.id);
              let next: MediaItem[];
              if (existingIdx >= 0) {
                next = [...currentItems];
                next[existingIdx] = { ...currentItems[existingIdx], ...incoming };
              } else {
                next = [incoming, ...currentItems];
              }
              next.sort((a, b) => {
                if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
              });
              const numbered = assignSequentialItemNumbers(next);
              saveItems(numbered);
              return numbered;
            });
          }
        }
      )
      .subscribe();

    const realtimeConfigTableChannel = supabase
      .channel('vault_realtime_config_table')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vault_config' },
        () => {
          fetchConfigFromSupabase().then((remoteCfg) => {
            if (remoteCfg) {
              setConfig((currentCfg) => {
                const merged = { ...currentCfg, ...remoteCfg };
                saveConfig(merged);
                return merged;
              });
              showToast('🔄 ซิงค์การตั้งค่าแบนเนอร์ล่าสุดจาก Cloud แล้ว (Live Synced)');
            }
          });
        }
      )
      .subscribe();

    const realtimeCommentsChannel = supabase
      .channel('vault_realtime_comments')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vault_comments' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const row = payload.new as any;
            if (row) {
              const newComment = mapRowToComment(row);
              setComments((prev) => {
                if (prev.some((c) => c.id === newComment.id)) return prev;
                const next = [newComment, ...prev];
                saveComments(next);
                return next;
              });
            }
          } else if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as any;
            if (oldRow?.id) {
              setComments((prev) => {
                const next = prev.filter((c) => c.id !== oldRow.id);
                saveComments(next);
                return next;
              });
            }
          }
        }
      )
      .subscribe();

    // 6. Unified Instant Realtime Sync Handler (Sub-50ms cross-device + 0ms local tabs)
    const handleIncomingSync = (payload: any) => {
      if (!payload) return;
      if (payload.action === 'batch_update') {
        const { updatedItems = [], deletedItemIds = [] } = payload;
        const deletedSet = new Set<string>(deletedItemIds);
        batchMarkItemsAsDeleted(deletedItemIds);

        setItems((prevItems) => {
          let nextItems = prevItems.filter((it) => !deletedSet.has(it.id));
          const updatedMap = new Map((updatedItems as MediaItem[]).map((u) => [u.id, u]));
          nextItems = nextItems.map((it) => updatedMap.get(it.id) || it);
          const numbered = assignSequentialItemNumbers(nextItems);
          saveItems(numbered);
          return numbered;
        });
        showToast('⚡ ซิงค์การจัดการลิงก์ซ้ำจากอุปกรณ์อื่นเรียบร้อย (Real-time Live)');
      } else if (payload.action === 'delete_item') {
        const { itemId } = payload;
        if (itemId) {
          markItemAsDeleted(itemId);
          setItems((prevItems) => {
            const nextItems = prevItems.filter((i) => i.id !== itemId);
            const numbered = assignSequentialItemNumbers(nextItems);
            saveItems(numbered);
            return numbered;
          });
          showToast('🗑️ ซิงค์การลบรายการจากอุปกรณ์อื่นเรียบร้อย (Live)');
        }
      } else if (payload.action === 'save_item') {
        const { item } = payload;
        if (item) {
          setItems((prevItems) => {
            const existingIdx = prevItems.findIndex((i) => i.id === item.id);
            let next: MediaItem[];
            if (existingIdx >= 0) {
              next = [...prevItems];
              next[existingIdx] = { ...prevItems[existingIdx], ...item };
            } else {
              next = [item, ...prevItems];
            }
            const numbered = assignSequentialItemNumbers(next);
            saveItems(numbered);
            return numbered;
          });
          showToast('✨ ซิงค์รายการใหม่จากอุปกรณ์อื่นแล้ว (Live)');
        }
      } else if (payload.action === 'config_update') {
        if (payload.config) {
          setConfig((currentCfg) => {
            const merged = { ...currentCfg, ...payload.config };
            saveConfig(merged);
            return merged;
          });
        }
      }
    };

    // A. Listen via Supabase Realtime Broadcast (single deduplicated binding)
    const unsubscribeBroadcast = subscribeToVaultBroadcast((payload) => {
      handleIncomingSync(payload);
    });

    // B. Listen via Browser BroadcastChannel (Instant sync across tabs in Chrome / Brave / Safari)
    if (localVaultBroadcast) {
      localVaultBroadcast.onmessage = (e) => {
        handleIncomingSync(e.data);
      };
    }

    // 7. Auto re-validate on Tab Focus / iPad screen wakeup
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleSyncWithCloudRef.current(false);
      }
    };
    const handleWindowFocus = () => {
      handleSyncWithCloudRef.current(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);

    // 8. 15-second heartbeat sync for background updates (impervious to shield blocks)
    const syncInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        handleSyncWithCloudRef.current(false);
      }
    }, 15000);

    return () => {
      unsubscribeBroadcast();
      if (localVaultBroadcast) {
        localVaultBroadcast.onmessage = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      clearInterval(syncInterval);
      supabase.removeChannel(realtimeItemsChannel);
      supabase.removeChannel(realtimeConfigTableChannel);
      supabase.removeChannel(realtimeCommentsChannel);
    };
  }, [user.email]);

  // Intelligent Google-grade Search offloaded to Web Worker to keep main thread at 60-120 FPS
  const [searchResult, setSearchResult] = useState<IntelligentSearchResult>(() => {
    return {
      items,
      matchReasons: {},
      exactIdMatch: null,
      totalMatches: items.length,
    };
  });

  useEffect(() => {
    let isCancelled = false;
    const q = filters.query.trim();

    if (!q) {
      setSearchResult({
        items,
        matchReasons: {},
        exactIdMatch: null,
        totalMatches: items.length,
      });
      return;
    }

    runIntelligentSearch(items, q).then((res) => {
      if (!isCancelled) {
        setSearchResult(res);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [items, filters.query]);

  // Filtered & Fuzzy Searched Items Memo
  const filteredItems = useMemo(() => {
    let result = filters.query.trim() ? [...searchResult.items] : [...items];

    // 2. Category filter
    if (filters.categoryId !== 'all' && filters.categoryId !== 'cat-all') {
      result = result.filter((item) => item.categoryId === filters.categoryId);
    }

    // 3. Media type filter
    if (filters.mediaType !== 'all') {
      result = result.filter((item) => item.mediaType === filters.mediaType);
    }

    // 4. Tag filter
    if (filters.tag !== 'all') {
      result = result.filter((item) => item.tags.includes(filters.tag));
    }

    // 5. Pinned only filter
    if (filters.pinnedOnly) {
      result = result.filter((item) => item.isPinned);
    }

    // 6. Sorting logic
    result.sort((a, b) => {
      // If user typed an exact ID number (e.g. 45 or #45), that card ALWAYS stays #1 at top!
      if (searchResult.exactIdMatch) {
        if (a.id === searchResult.exactIdMatch.id) return -1;
        if (b.id === searchResult.exactIdMatch.id) return 1;
      }

      // When search query is active and default sort ('newest') is active,
      // preserve intelligent relevance score order!
      if (filters.query.trim() && filters.sortBy === 'newest') {
        return 0;
      }

      // In normal view without search query, pinned items rise to the top
      if (!filters.query.trim() && a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }

      switch (filters.sortBy) {
        case 'newest':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'views':
          return (b.viewsCount || 0) - (a.viewsCount || 0);
        case 'likes':
          return (b.likesCount || 0) - (a.likesCount || 0);
        case 'title':
          return a.title.localeCompare(b.title);
        default:
          return 0;
      }
    });

    return result;
  }, [items, filters, searchResult]);

  // Virtualized progressive windowing with persistence for smooth return
  const [visibleCount, setVisibleCount] = useState(() => {
    try {
      const saved = localStorage.getItem('vault_main_visible_count');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= 18) {
          return parsed;
        }
      }
    } catch (e) {}
    return 18;
  });
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Sync visibleCount to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('vault_main_visible_count', String(visibleCount));
    } catch (e) {}
  }, [visibleCount]);

  // Reset pagination window only when user changes search or category filter
  useEffect(() => {
    setVisibleCount(18);
  }, [filters]);

  // Infinite progressive loading via IntersectionObserver
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((prev) => Math.min(prev + 12, filteredItems.length));
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filteredItems.length]);

  const renderedItems = useMemo(() => {
    return filteredItems.slice(0, visibleCount);
  }, [filteredItems, visibleCount]);

  // Track and remember main page scroll position across tab switches, closes, and reloads
  useEffect(() => {
    let timeoutId: any = null;
    const handleScroll = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        try {
          const y = window.scrollY || document.documentElement.scrollTop;
          sessionStorage.setItem('vault_main_scroll_y', String(y));
          localStorage.setItem('vault_main_scroll_y', String(y));
        } catch (e) {}
      }, 80);
    };

    const handleSaveScroll = () => {
      try {
        const y = window.scrollY || document.documentElement.scrollTop;
        sessionStorage.setItem('vault_main_scroll_y', String(y));
        localStorage.setItem('vault_main_scroll_y', String(y));
      } catch (e) {}
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('pagehide', handleSaveScroll);
    window.addEventListener('beforeunload', handleSaveScroll);

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('pagehide', handleSaveScroll);
      window.removeEventListener('beforeunload', handleSaveScroll);
    };
  }, []);

  // Restore main page scroll position once items have rendered
  const hasRestoredMainScrollRef = useRef(false);
  useEffect(() => {
    if (hasRestoredMainScrollRef.current || renderedItems.length === 0) return;

    const savedYStr = sessionStorage.getItem('vault_main_scroll_y') || localStorage.getItem('vault_main_scroll_y');
    if (savedYStr) {
      const savedY = parseInt(savedYStr, 10);
      if (!isNaN(savedY) && savedY > 0) {
        hasRestoredMainScrollRef.current = true;
        if ('scrollRestoration' in window.history) {
          window.history.scrollRestoration = 'manual';
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.scrollTo({ top: savedY, behavior: 'instant' });
          });
        });
      }
    }
  }, [renderedItems.length]);

  // Category counts memo
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    items.forEach((item) => {
      counts[item.categoryId] = (counts[item.categoryId] || 0) + 1;
    });
    return counts;
  }, [items]);

  // Comment counts map
  const commentCountsMap = useMemo(() => {
    const counts: Record<string, number> = {};
    comments.forEach((c) => {
      counts[c.itemId] = (counts[c.itemId] || 0) + 1;
    });
    return counts;
  }, [comments]);

  // Handlers - Intelligent Viewing & Interaction Tracker (Memoized for zero scroll jitter)
  const handleRecordView = useCallback((item: MediaItem) => {
    // 1. Record recently viewed with incremental viewCount & chronological ordering
    const updatedRecords = recordRecentlyViewed(item.id);
    setRecentRecords(updatedRecords);

    // 2. Increment via Supabase RPC (deduplicated per tab/session) and sync authoritative server count
    const currentViews = item.viewsCount || 0;
    incrementItemViewInSupabase(item.id).then((serverViews) => {
      if (typeof serverViews === 'number') {
        setItems((prevItems) => {
          const updated = prevItems.map((i) =>
            i.id === item.id ? { ...i, viewsCount: serverViews } : i
          );
          saveItems(updated);
          return updated;
        });
        setPreviewItem((prev) => {
          if (!prev || prev.id !== item.id) return prev;
          const merged = { ...prev, viewsCount: serverViews };
          saveReadingPost(merged);
          return merged;
        });
      }
    }).catch(() => {});

    return currentViews;
  }, []);

  const handleOpenPreview = useCallback((item: MediaItem) => {
    const newViewsCount = handleRecordView(item);
    const updated = { ...item, viewsCount: newViewsCount };
    setPreviewItem(updated);
    saveReadingPost(updated);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', item.id);
      window.history.replaceState(null, '', url.toString());
    } catch {}
  }, [handleRecordView]);

  // 1 Account / Guest Browser = 1 Like Toggle System (via Supabase set_vault_like RPC)
  const handleLikeItem = useCallback((itemId: string) => {
    const isCurrentlyLiked = userLikedItemIds.has(itemId);
    const nextLiked = !isCurrentlyLiked;
    const prevLikesSet = new Set<string>(userLikedItemIds);
    const nextLikesSet = new Set<string>(userLikedItemIds);

    if (nextLiked) {
      nextLikesSet.add(itemId);
      showToast('❤️ กดถูกใจรายการแล้ว (+1)');
    } else {
      nextLikesSet.delete(itemId);
      showToast('🤍 ยกเลิกการถูกใจแล้ว (-1)');
    }

    setUserLikedItemIds(nextLikesSet);
    saveUserLikes(user, Array.from(nextLikesSet));

    const targetItem = items.find((i) => i.id === itemId);
    const previousCount = targetItem?.likesCount || 0;
    const optimisticCount = nextLiked
      ? Math.max(1, previousCount + 1)
      : Math.max(0, previousCount - 1);

    setItems((prevItems) => {
      const updated = prevItems.map((i) =>
        i.id === itemId ? { ...i, likesCount: optimisticCount } : i
      );
      saveItems(updated);
      return updated;
    });

    setPreviewItem((prev) => {
      if (!prev || prev.id !== itemId) return prev;
      return { ...prev, likesCount: optimisticCount };
    });

    setItemLikeInSupabase(itemId, nextLiked).then((serverCount) => {
      if (typeof serverCount === 'number') {
        setItems((prevItems) => {
          const updated = prevItems.map((i) =>
            i.id === itemId ? { ...i, likesCount: serverCount } : i
          );
          saveItems(updated);
          return updated;
        });
        setPreviewItem((prev) => {
          if (!prev || prev.id !== itemId) return prev;
          return { ...prev, likesCount: serverCount };
        });
      } else {
        // Roll back optimistic toggle if RPC failed
        setUserLikedItemIds(prevLikesSet);
        saveUserLikes(user, Array.from(prevLikesSet));
        setItems((prevItems) => {
          const reverted = prevItems.map((i) =>
            i.id === itemId ? { ...i, likesCount: previousCount } : i
          );
          saveItems(reverted);
          return reverted;
        });
        setPreviewItem((prev) => {
          if (!prev || prev.id !== itemId) return prev;
          return { ...prev, likesCount: previousCount };
        });
        showToast('⚠️ ไม่สามารถอัปเดตยอดไลก์ได้ กรุณาลองใหม่อีกครั้ง');
      }
    }).catch((e) => {
      console.warn('Supabase likes count update notice:', e);
    });
  }, [user, items, userLikedItemIds]);

  // Toggle Bookmark Handler (Logged-in -> public.vault_bookmarks, Guest -> localStorage)
  const handleToggleBookmark = useCallback((itemId: string) => {
    const isBookmarked = userBookmarkedItemIds.has(itemId);
    const nextSaved = !isBookmarked;
    const prevSet = new Set<string>(userBookmarkedItemIds);
    const nextSet = new Set<string>(userBookmarkedItemIds);
    if (nextSaved) {
      nextSet.add(itemId);
      showToast('🔖 บันทึกลงบุ๊กมาร์กเรียบร้อยแล้ว');
    } else {
      nextSet.delete(itemId);
      showToast('🔖 ยกเลิกการบุ๊กมาร์กแล้ว');
    }

    setUserBookmarkedItemIds(nextSet);
    saveUserBookmarks(user, Array.from(nextSet));

    if (user.isLoggedIn) {
      setBookmarkInSupabase(itemId, nextSaved).then((ok) => {
        if (!ok) {
          setUserBookmarkedItemIds(prevSet);
          saveUserBookmarks(user, Array.from(prevSet));
          showToast('⚠️ บันทึกบุ๊กมาร์กขึ้น Cloud ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        }
      }).catch((e) => console.warn('Supabase cloud bookmarks sync error:', e));
    }
  }, [user, userBookmarkedItemIds]);

  const handleClearAllUserLikes = useCallback(() => {
    setUserLikedItemIds(new Set());
    saveUserLikes(user, []);
    showToast('ล้างรายการถูกใจที่จำไว้ในเครื่องนี้เรียบร้อยแล้ว');
  }, [user]);

  const handleClearAllUserBookmarks = useCallback(() => {
    const prevSet = new Set<string>(userBookmarkedItemIds);
    setUserBookmarkedItemIds(new Set());
    saveUserBookmarks(user, []);
    if (user.isLoggedIn) {
      clearAllBookmarksInSupabase().then((ok) => {
        if (!ok) {
          setUserBookmarkedItemIds(prevSet);
          saveUserBookmarks(user, Array.from(prevSet));
          showToast('⚠️ ล้างบุ๊กมาร์กบน Cloud ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        }
      }).catch(() => {});
    }
    showToast('ล้างรายการบุ๊กมาร์กทั้งหมดของบัญชีนี้เรียบร้อยแล้ว');
  }, [user, userBookmarkedItemIds]);

  // Stable handlers for editing and tags to ensure MediaCard memoization
  const handleEditItem = useCallback((it: MediaItem) => {
    setEditingItem(it);
    setIsAddEditOpen(true);
  }, []);

  const handleSelectTag = useCallback((tg: string) => {
    setFilters((prev) => ({ ...prev, tag: tg }));
  }, []);

  // Toggle Top 10 Popular Posts Slider (minimize/collapse to prevent clutter)
  const handleToggleTopTenCollapse = () => {
    setIsTopTenCollapsed((prev) => {
      const next = !prev;
      saveTopTenCollapsed(next);
      showToast(next ? 'ซ่อนแถบ 10 อันดับโพสต์ยอดนิยมแล้ว' : 'แสดงแถบ 10 อันดับโพสต์ยอดนิยม');
      return next;
    });
  };

  const handleRemoveRecentItem = (itemId: string) => {
    const updated = removeRecentlyViewedItem(itemId);
    setRecentRecords(updated);
    showToast('ลบรายการออกจากประวัติแล้ว');
  };

  const handleClearHistory = () => {
    clearRecentlyViewed();
    setRecentRecords([]);
    showToast('ล้างประวัติการเข้าชมทั้งหมดแล้ว');
  };

  const handleTogglePin = useCallback((itemId: string) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const target = items.find((i) => i.id === itemId);
    if (!target) return;
    const updatedItem: MediaItem = {
      ...target,
      isPinned: !target.isPinned,
      updatedAt: new Date().toISOString(),
    };
    setItems((prevItems) => {
      const updated = prevItems.map((i) =>
        i.id === itemId ? updatedItem : i
      );
      saveItems(updated);
      return updated;
    });
    saveItemToSupabase(updatedItem).catch((e) => console.warn('Supabase pin sync notice:', e));
    broadcastVaultAction('save_item', { item: updatedItem });
    showToast(t.toasts.pinUpdated);
  }, [isRealAdmin, items, t.toasts.permissionDenied, t.toasts.pinUpdated]);

  const handleDeleteItem = useCallback((itemId: string) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    markItemAsDeleted(itemId);
    recordCloudDeletedItemIds([itemId]).catch((e) => console.warn('Cloud tombstone error:', e));
    setItems((prevItems) => {
      const updated = prevItems.filter((i) => i.id !== itemId);
      saveItems(updated);
      return updated;
    });
    deleteItemFromSupabase(itemId).catch((e) => console.warn('Supabase delete sync notice:', e));
    broadcastVaultAction('delete_item', { itemId });
    setPreviewItem((prev) => (prev?.id === itemId ? null : prev));
    showToast(t.toasts.entryRemoved);
  }, [isRealAdmin, t.toasts.permissionDenied, t.toasts.entryRemoved]);

  const handleBatchUpdateItems = useCallback((updatedItems: MediaItem[], deletedItemIds: string[]) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const deletedSet = new Set(deletedItemIds);
    batchMarkItemsAsDeleted(deletedItemIds);
    recordCloudDeletedItemIds(deletedItemIds).catch((e) => console.warn('Cloud tombstone error:', e));

    setItems((prevItems) => {
      // 1. Remove deleted items
      let nextItems = prevItems.filter((it) => !deletedSet.has(it.id));

      // 2. Update master / updated items
      const updatedMap = new Map(updatedItems.map((u) => [u.id, u]));
      nextItems = nextItems.map((it) => updatedMap.get(it.id) || it);

      const numbered = assignSequentialItemNumbers(nextItems);
      saveItems(numbered);
      return numbered;
    });

    // Background sync to Supabase
    deletedItemIds.forEach((id) => {
      deleteItemFromSupabase(id).catch((e) => console.warn('Supabase batch delete error:', e));
    });
    updatedItems.forEach((item) => {
      saveItemToSupabase(item).catch((e) => console.warn('Supabase batch update error:', e));
    });

    // Broadcast instant update across all devices (PC <-> iPad <-> mobile)
    broadcastVaultAction('batch_update', { updatedItems, deletedItemIds });

    // If currently previewing an item that got deleted, update or close preview
    setPreviewItem((prev) => {
      if (!prev) return null;
      if (deletedSet.has(prev.id)) {
        return updatedItems[0] || null;
      }
      const updated = updatedItems.find((u) => u.id === prev.id);
      return updated || prev;
    });

    showToast('⚡ จัดการและหลอมรวมข้อมูลลิงก์ซ้ำสำเร็จแล้ว (ซิงค์ทุกอุปกรณ์ทันที)');
  }, [isRealAdmin, t.toasts.permissionDenied]);

  const handleSaveLink = (data: Partial<MediaItem>) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }

    if (editingItem) {
      // Update existing
      const updatedItem: MediaItem = {
        ...editingItem,
        ...data,
        itemNumber: editingItem.itemNumber || data.itemNumber || 1,
        updatedAt: new Date().toISOString(),
      };
      const updated = items.map((i) => (i.id === editingItem.id ? updatedItem : i));
      const numbered = assignSequentialItemNumbers(updated);
      setItems(numbered);
      saveItems(numbered);
      saveItemToSupabase(updatedItem).catch((e) => console.warn('Supabase update sync notice:', e));
      broadcastVaultAction('save_item', { item: updatedItem });
      showToast(t.toasts.linkUpdated);
    } else {
      // Create new with sequential itemNumber
      const nextItemNumber = Math.max(0, ...items.map((i) => i.itemNumber || 0)) + 1;
      const newItem: MediaItem = {
        id: `vault-item-${Date.now()}`,
        itemNumber: data.itemNumber || nextItemNumber,
        title: data.title || 'Untitled Bookmark',
        description: data.description || '',
        url: data.url || '',
        mediaType: data.mediaType || 'web',
        thumbnailUrl: data.thumbnailUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=800&q=80',
        mediaUrl: data.mediaUrl,
        embedType: data.embedType || 'none',
        embedId: data.embedId,
        categoryId: data.categoryId || categories[1]?.id || categories[0]?.id || 'cat-all',
        tags: data.tags || [],
        siteName: data.siteName,
        favicon: data.favicon,
        viewsCount: 1,
        likesCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isPinned: data.isPinned || false,
        source: data.source || 'url',
        fileName: data.fileName,
        fileSize: data.fileSize,
      };

      markItemPendingUpload(newItem.id);
      setUnsyncedCount(getPendingUploadItemIds().size);

      const updated = [newItem, ...items];
      const numbered = assignSequentialItemNumbers(updated);
      setItems(numbered);
      saveItems(numbered);

      saveItemToSupabase(newItem).then((ok) => {
        if (ok) {
          clearItemPendingUpload(newItem.id);
          setUnsyncedCount(getPendingUploadItemIds().size);
        }
      }).catch((e) => console.warn('Supabase insert sync notice:', e));

      broadcastVaultAction('save_item', { item: newItem });
      showToast(t.toasts.newLinkVaulted);
    }

    setIsAddEditOpen(false);
    setEditingItem(null);
  };

  const handleAddComment = (itemId: string, content: string, guestNickname?: string) => {
    if (!user.isLoggedIn && config.allowGuestComments === false) {
      showToast('กรุณาเข้าสู่ระบบก่อนแสดงความคิดเห็น');
      setIsAuthOpen(true);
      return;
    }

    const commentId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `cmt-${Date.now()}`;

    const newComment: Comment = {
      id: commentId,
      itemId,
      authorName: user.isLoggedIn ? user.name : (guestNickname || 'Guest Explorer'),
      authorAvatar: user.isLoggedIn ? user.avatar : `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(guestNickname || 'Guest')}`,
      authorEmail: user.isLoggedIn ? user.email : undefined,
      isGoogleUser: Boolean(user.isLoggedIn && user.isGoogleAuth),
      isAdmin: isRealAdmin,
      content,
      createdAt: new Date().toISOString(),
      likes: 0,
    };

    const previousComments = comments;
    const updated = [newComment, ...comments];
    setComments(updated);
    saveComments(updated);
    saveCommentToSupabase(newComment).then((res) => {
      if (res.success) {
        showToast(t.toasts.commentPublished);
      } else {
        setComments(previousComments);
        saveComments(previousComments);
        showToast('⚠️ ส่งความคิดเห็นไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      }
    }).catch((err) => {
      console.warn('Supabase comment insert notice:', err);
      setComments(previousComments);
      saveComments(previousComments);
      showToast('⚠️ ส่งความคิดเห็นไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    });
  };

  const handleDeleteComment = (commentId: string) => {
    const target = comments.find((c) => c.id === commentId);
    const canDelete =
      isRealAdmin ||
      (user.isLoggedIn &&
        target?.authorEmail &&
        user.email.toLowerCase().trim() === target.authorEmail.toLowerCase().trim());

    if (!canDelete) {
      showToast(t.toasts.permissionDenied);
      return;
    }

    const previousComments = comments;
    const updated = comments.filter((c) => c.id !== commentId);
    setComments(updated);
    saveComments(updated);
    deleteCommentFromSupabase(commentId).then((ok) => {
      if (ok) {
        showToast(t.toasts.commentDeleted);
      } else {
        setComments(previousComments);
        saveComments(previousComments);
        showToast('⚠️ ลบความคิดเห็นไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      }
    }).catch((err) => {
      console.warn('Supabase comment delete notice:', err);
      setComments(previousComments);
      saveComments(previousComments);
    });
  };

  const handleAddCategory = (catData: Omit<Category, 'id'>) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const newCategory: Category = {
      ...catData,
      id: `cat-${Date.now()}`,
    };
    const updated = [...categories, newCategory];
    setCategories(updated);
    saveCategories(updated);
    showToast(`Category "${newCategory.name}" created`);
    saveCategoryToSupabase(newCategory).catch(() => {});
  };

  const handleUpdateCategory = (cat: Category) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const updated = categories.map((c) => (c.id === cat.id ? cat : c));
    setCategories(updated);
    saveCategories(updated);
    showToast(`Category "${cat.name}" updated`);
    saveCategoryToSupabase(cat).catch(() => {});
  };

  const handleDeleteCategory = (catId: string) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    if (catId === 'cat-all') {
      showToast('Default category cannot be removed');
      return;
    }
    markCategoryAsDeleted(catId);
    const updated = categories.filter((c) => c.id !== catId);
    setCategories(updated);
    saveCategories(updated);
    if (filters.categoryId === catId) {
      setFilters((prev) => ({ ...prev, categoryId: 'cat-all' }));
    }
    showToast('Category deleted');
    deleteCategoryFromSupabase(catId).catch(() => {});
  };

  const handleAddTag = (tagData: Omit<Tag, 'id'>) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const newTag: Tag = {
      ...tagData,
      id: `tag-${Date.now()}`,
    };
    const updated = [...tags, newTag];
    setTags(updated);
    saveTags(updated);
    showToast(`Tag #${newTag.name} created`);
    saveTagToSupabase(newTag).catch(() => {});
  };

  const handleUpdateTag = (tag: Tag) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const updated = tags.map((t) => (t.id === tag.id ? tag : t));
    setTags(updated);
    saveTags(updated);
    showToast(`Tag #${tag.name} updated`);
    saveTagToSupabase(tag).catch(() => {});
  };

  const handleDeleteTag = (tagId: string) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    markTagAsDeleted(tagId);
    const targetTag = tags.find((t) => t.id === tagId);
    const updated = tags.filter((t) => t.id !== tagId);
    setTags(updated);
    saveTags(updated);
    if (targetTag && filters.tag === targetTag.name) {
      setFilters((prev) => ({ ...prev, tag: 'all' }));
    }
    showToast('Tag deleted');
    deleteTagFromSupabase(tagId).catch(() => {});
  };

  const handleSaveConfig = async (newConfig: SystemConfig) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    setConfig(newConfig);
    saveConfig(newConfig);
    broadcastVaultAction('config_update', { config: newConfig });
    showToast('กำลังบันทึกและซิงค์ข้อมูลขึ้น Cloud...');
    try {
      const ok = await saveConfigToSupabase(newConfig);
      if (ok) {
        showToast('✅ ซิงค์การตั้งค่าขึ้น Cloud เรียบร้อยแล้ว (เชื่อมต่อทุกอุปกรณ์)');
      } else {
        showToast('บันทึกในเครื่องเรียบร้อย (ระบบจะซิงค์ให้อัตโนมัติ)');
      }
    } catch (e) {
      console.warn('saveConfig error:', e);
    }
  };

  const handleUpdateSlidePosition = (slideId: string, posX: number, posY: number, scale?: number) => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    const currentSlides = config.bannerSlides && config.bannerSlides.length > 0
      ? config.bannerSlides
      : [
          {
            id: 'slide-1',
            imageUrl: config.bannerBgUrl || 'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&w=1600&q=80',
            title: config.bannerTitle || config.vaultName || 'OBSIDIAN VAULT',
            subtitle: config.bannerSubtitle || config.vaultTagline || '',
            badge: config.bannerBadge || 'คลังไซเบอร์ความเร็วสูง',
            positionX: 50,
            positionY: 50,
            scale: 1.0,
            fitMode: 'cover',
            overlayOpacity: config.bannerOverlayOpacity ?? 0.70,
          },
        ];

    const updatedSlides = currentSlides.map((s) =>
      s.id === slideId ? { ...s, positionX: posX, positionY: posY, ...(scale ? { scale } : {}) } : s
    );

    const updatedConfig: SystemConfig = {
      ...config,
      bannerSlides: updatedSlides,
      ...(updatedSlides[0]?.id === slideId
        ? {
            bannerBgUrl: updatedSlides[0].imageUrl,
            bannerTitle: updatedSlides[0].title,
            bannerSubtitle: updatedSlides[0].subtitle,
            bannerBadge: updatedSlides[0].badge,
          }
        : {}),
    };

    handleSaveConfig(updatedConfig);
  };

  const handleResetSampleData = () => {
    if (!isRealAdmin) {
      showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
      return;
    }
    resetAllData();
    setItems(loadItems());
    setCategories(loadCategories());
    setTags(loadTags());
    setComments(loadComments());
    setConfig(loadConfig());
    showToast('Vault restored to default showcase state');
  };

  const handleLogin = (newUser: UserProfile) => {
    setUser(newUser);
    saveUser(newUser);
    const userLikes = new Set(loadUserLikes(newUser));
    const userBookmarks = new Set(loadUserBookmarks(newUser));
    setUserLikedItemIds(userLikes);
    setUserBookmarkedItemIds(userBookmarks);
    showToast(`Welcome back, ${newUser.name}`);
  };

  const handleLogout = () => {
    isLoggingOutRef.current = true;

    // 1. Immediately reset state synchronously in React
    setUser(INITIAL_USER);
    saveUser(INITIAL_USER);
    setUserLikedItemIds(new Set());
    setUserBookmarkedItemIds(new Set());

    // 2. Close all open overlays
    setIsProfileOpen(false);
    setIsAdminOpen(false);
    setIsMobileMenuOpen(false);
    setIsAuthOpen(false);

    // 3. Clear Supabase auth in background
    signOutSupabaseAuth()
      .catch((e) => console.warn('Logout background error:', e))
      .finally(() => {
        setTimeout(() => {
          isLoggingOutRef.current = false;
        }, 1500);
      });

    showToast(t.nav?.signOut || 'ออกจากระบบเรียบร้อยแล้ว (Signed Out)');
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const focusSearchInput = () => {
    const input = document.querySelector('input[type="text"]') as HTMLInputElement;
    if (input) {
      input.focus();
      input.select();
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#090a0f] text-slate-100 flex flex-col selection:bg-cyan-500/30 selection:text-cyan-200">
      
      {/* Sleek Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-2xl glass-panel border border-cyan-500/50 shadow-2xl text-xs font-semibold text-cyan-300 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Navigation Bar */}
      <Navbar
        user={user}
        onOpenAuth={() => setIsAuthOpen(true)}
        onLogout={handleLogout}
        onOpenProfile={() => setIsProfileOpen(true)}
        onOpenAddLink={() => {
          if (isRealAdmin) {
            setEditingItem(null);
            setIsAddEditOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenAdmin={() => {
          if (isRealAdmin) {
            setIsAdminOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenRecent={() => setIsRecentOpen(true)}
        onOpenDuplicateChecker={() => {
          if (isRealAdmin) {
            setIsDuplicateCheckerOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenVpnGuide={() => setIsVpnGuideOpen(true)}
        onOpenAiCategory={() => {
          if (isRealAdmin) {
            setIsAiCategoryModalOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        misclassifiedCategoryCount={categoryHealthReport.misclassifiedCount}
        onSyncCloud={() => handleSyncWithCloud(true)}
        isCloudSyncing={isCloudSyncing}
        cloudSyncItemCount={unsyncedCount}
        duplicateCount={duplicateClusters.length}
        recentCount={validRecentRecords.length}
        searchQuery={filters.query}
        onSearchChange={(q) => setFilters({ ...filters, query: q })}
        vaultName={config.vaultName}
        logoUrl={config.logoUrl}
        onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
      />

      {/* Main Container Area - Responsive for Mobile, Tablet, Laptop, Desktop, and Smart TVs */}
      <main className="flex-1 w-full max-w-7xl 2xl:max-w-[1700px] 3xl:max-w-[2000px] mx-auto px-2.5 sm:px-6 lg:px-8 pt-20 sm:pt-24 pb-28 sm:pb-24 lg:pb-8 space-y-3.5 sm:space-y-6 overflow-x-hidden">
        
        {/* Top Hero Banner Slider with Free Mouse Drag Repositioning & Smooth Transitions */}
        {config.showBanner !== false && (
          <HeroBanner
            config={config}
            isRealAdmin={isRealAdmin}
            onOpenAdmin={() => setIsAdminOpen(true)}
            onOpenAddLink={() => {
              setEditingItem(null);
              setIsAddEditOpen(true);
            }}
            onUpdateSlidePosition={handleUpdateSlidePosition}
          />
        )}

        {/* 10 อันดับโพสต์ยอดนิยม (Top 10 Most Liked Posts with Toggle/Collapse) */}
        <TopTenSlider
          items={items}
          categories={categories}
          user={user}
          userLikedItemIds={userLikedItemIds}
          userBookmarkedItemIds={userBookmarkedItemIds}
          isCollapsed={isTopTenCollapsed}
          onToggleCollapse={handleToggleTopTenCollapse}
          onPreview={handleOpenPreview}
          onLike={handleLikeItem}
          onToggleBookmark={handleToggleBookmark}
        />

        {/* Multi-Filters & Taxonomy Bar */}
        <FilterBar
          categories={categories}
          tags={tags}
          filters={filters}
          onFilterChange={setFilters}
          categoryCounts={categoryCounts}
          totalItemCount={items.length}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          allCardsExpanded={globalImageFit === 'contain'}
          onToggleAllCardsImageFit={handleToggleAllCardsImageFit}
        />

        {/* Intelligent Search Feedback Bar: ID Match, Did-you-mean, Auto-correct, and Typo Handling */}
        {filters.query.trim() && (
          <div className="rounded-2xl bg-[#0d131f]/90 border border-cyan-500/30 p-3 sm:p-4 text-xs space-y-2 backdrop-blur-md shadow-lg animate-in fade-in slide-in-from-top-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 animate-pulse" />
                <span className="text-slate-300">
                  {t.filters.searchResultsFor}{' '}
                  <strong className="font-mono text-cyan-200 font-semibold bg-white/5 px-2 py-0.5 rounded border border-white/10">
                    "{filters.query}"
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-cyan-400 font-medium">
                  {filteredItems.length} {t.filters.matchesFound}
                </span>
                <button
                  onClick={() => setFilters({ ...filters, query: '' })}
                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                >
                  ล้างค้นหา
                </button>
              </div>
            </div>

            {/* Exact ID Match Notification */}
            {searchResult.exactIdMatch && (
              <div className="flex items-center gap-2 pt-1 border-t border-white/5 text-[11px] sm:text-xs text-emerald-300 font-mono">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold">
                  🎯 รหัส #{searchResult.exactIdMatch.itemNumber}
                </span>
                <span className="truncate">
                  พบการ์ดตรงกับรหัสโพสต์ #{searchResult.exactIdMatch.itemNumber} นำขึ้นแสดงเป็นอันดับ 1 ทันที
                </span>
              </div>
            )}

            {/* Google-grade "Did you mean?" suggestion */}
            {searchResult.suggestedQuery && !searchResult.isAutoCorrected && (
              <div className="flex items-center gap-2 pt-1 border-t border-white/5 text-xs text-amber-300">
                <span>คุณหมายถึง:</span>
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, query: searchResult.suggestedQuery! })}
                  className="font-bold underline text-cyan-300 hover:text-cyan-200 transition-colors cursor-pointer"
                >
                  {searchResult.suggestedQuery}
                </button>
                <span className="text-slate-400">ใช่หรือไม่?</span>
              </div>
            )}

            {/* Auto-corrected fallback notification */}
            {searchResult.isAutoCorrected && searchResult.suggestedQuery && (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/5 text-xs text-slate-300">
                <span className="text-cyan-300">แสดงผลลัพธ์ใกล้เคียงสำหรับ:</span>
                <strong className="font-bold text-cyan-200 font-mono">
                  {searchResult.suggestedQuery}
                </strong>
                <span className="text-slate-400">
                  (ไม่พบคำว่า "{filters.query}" ตรงตัว จึงค้นหาคำที่ใกล้เคียงที่สุดให้โดยอัตโนมัติ)
                </span>
              </div>
            )}
          </div>
        )}

        {/* Media Bookmarks Grid / List - Fluid Cross-Device Breakpoints */}
        {isInitialCloudHydrating && items.length === 0 ? (
          <div className="rounded-3xl glass-panel p-10 sm:p-16 text-center flex flex-col items-center justify-center space-y-4 border border-cyan-500/30">
            <RefreshCw className="w-8 h-8 text-cyan-400 animate-spin" />
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-200">กำลังเชื่อมต่อและโหลดคลังลิงก์จาก Cloud...</h3>
              <p className="text-xs text-slate-400 max-w-sm">
                กำลังซิงค์ข้อมูลให้ตรงกันทุกอุปกรณ์แบบเรียลไทม์ (iPad, PC, Brave, Chrome)
              </p>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-3xl glass-panel p-8 sm:p-12 text-center flex flex-col items-center justify-center space-y-4 border border-white/10">
            <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
              <Inbox className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-200">{t.empty.noEntries}</h3>
              <p className="text-xs text-slate-400 max-w-sm">
                {t.empty.noEntriesDesc}
              </p>
            </div>
            <button
              onClick={() => setFilters({
                query: '',
                categoryId: 'cat-all',
                tag: 'all',
                mediaType: 'all',
                sortBy: 'newest',
                pinnedOnly: false,
              })}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-slate-200 transition-colors touch-target"
            >
              {t.empty.resetFilters}
            </button>
          </div>
        ) : (
          <>
            <div className={
              viewMode === 'large'
                ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-3 gap-4 sm:gap-8'
                : viewMode === 'grid'
                ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-4 gap-3.5 sm:gap-6'
                : 'space-y-3 sm:space-y-4'
            }>
              {renderedItems.map((item) => {
                const category = categories.find((c) => c.id === item.categoryId);
                const itemImageFit = cardImageFits[item.id] ?? globalImageFit;
                return (
                  <div key={item.id} className="virtual-card-item">
                    <MediaCard
                      item={item}
                      category={category}
                      user={user}
                      commentCount={commentCountsMap[item.id] || 0}
                      isLiked={userLikedItemIds.has(item.id)}
                      isBookmarked={userBookmarkedItemIds.has(item.id)}
                      viewMode={viewMode}
                      imageFit={itemImageFit}
                      matchReason={searchResult.matchReasons[item.id]}
                      onToggleImageFit={handleToggleCardImageFit}
                      onPreview={handleOpenPreview}
                      onLike={handleLikeItem}
                      onToggleBookmark={handleToggleBookmark}
                      onRecordView={handleRecordView}
                      onEdit={handleEditItem}
                      onDelete={handleDeleteItem}
                      onTogglePin={handleTogglePin}
                      onSelectTag={handleSelectTag}
                    />
                  </div>
                );
              })}
            </div>

            {/* Virtualization Sentinel & Progressive Loader */}
            {renderedItems.length < filteredItems.length && (
              <div 
                ref={sentinelRef}
                className="w-full py-8 flex flex-col items-center justify-center space-y-2 text-xs text-slate-400"
              >
                <div className="w-5 h-5 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin" />
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] text-slate-500">
                    {renderedItems.length} / {filteredItems.length} {t.filters.matchesFound}
                  </span>
                  <button
                    onClick={() => setVisibleCount(filteredItems.length)}
                    className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 underline"
                  >
                    Load all
                  </button>
                </div>
              </div>
            )}
          </>
        )}

      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/5 py-8 mt-8 text-center text-xs text-slate-500 space-y-2 pb-24 md:pb-8">
        <p className="font-mono text-[11px] text-slate-400">
          {config.vaultName || t.common.appName} • {t.footer.rights}
        </p>
        <p className="text-[11px] text-slate-600 max-w-xl mx-auto px-4">
          {t.footer.tagline}
        </p>
      </footer>

      {/* Mobile Bottom Navigation Bar (Smartphones & Handhelds) */}
      <BottomNavBar
        user={user}
        onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        onOpenRecent={() => setIsRecentOpen(true)}
        onOpenProfile={() => setIsProfileOpen(true)}
        onOpenAddLink={() => {
          if (isRealAdmin) {
            setEditingItem(null);
            setIsAddEditOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenAdmin={() => {
          if (isRealAdmin) {
            setIsAdminOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onScrollToTop={scrollToTop}
        onFocusSearch={focusSearchInput}
        recentCount={validRecentRecords.length}
      />

      {/* Mobile Slide-out Drawer */}
      <MobileDrawer
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        user={user}
        onOpenAuth={() => setIsAuthOpen(true)}
        onOpenProfile={() => setIsProfileOpen(true)}
        onLogout={handleLogout}
        onOpenAddLink={() => {
          if (isRealAdmin) {
            setEditingItem(null);
            setIsAddEditOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenAdmin={() => {
          if (isRealAdmin) {
            setIsAdminOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenRecent={() => setIsRecentOpen(true)}
        onOpenDuplicateChecker={() => {
          if (isRealAdmin) {
            setIsDuplicateCheckerOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        onOpenVpnGuide={() => setIsVpnGuideOpen(true)}
        onOpenAiCategory={() => {
          if (isRealAdmin) {
            setIsAiCategoryModalOpen(true);
          } else {
            showToast(`${t.toasts.permissionDenied} (${ADMIN_EMAIL})`);
          }
        }}
        misclassifiedCategoryCount={categoryHealthReport.misclassifiedCount}
        onSyncCloud={() => handleSyncWithCloud(true)}
        isCloudSyncing={isCloudSyncing}
        cloudSyncItemCount={unsyncedCount}
        duplicateCount={duplicateClusters.length}
        recentCount={validRecentRecords.length}
      />

      {/* Embedded Media Viewer Modal */}
      <React.Suspense fallback={null}>
        {previewItem && (
          <EmbeddedMediaViewer
            item={previewItem}
            allItems={items}
            user={user}
            comments={comments.filter((c) => c.itemId === previewItem.id)}
            isLiked={userLikedItemIds.has(previewItem.id)}
            isBookmarked={userBookmarkedItemIds.has(previewItem.id)}
            onSelectRelatedItem={(it) => handleOpenPreview(it)}
            onClose={() => {
              setPreviewItem(null);
              saveReadingPost(null);
              try {
                const url = new URL(window.location.href);
                url.searchParams.delete('view');
                window.history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
              } catch {}
              if (returnToProfile) {
                setReturnToProfile(false);
                setIsProfileOpen(true);
              }
            }}
            onLike={handleLikeItem}
            onToggleBookmark={handleToggleBookmark}
            onAddComment={handleAddComment}
            onDeleteComment={isRealAdmin ? handleDeleteComment : undefined}
            onOpenAuth={() => setIsAuthOpen(true)}
          />
        )}

        {/* Add / Edit Link Modal (Restricted strictly to verified Admin) */}
        {isAddEditOpen && isRealAdmin && (
          <AddEditLinkModal
            initialItem={editingItem}
            categories={categories}
            tags={tags}
            currentUser={user}
            onSave={handleSaveLink}
            onClose={() => {
              setIsAddEditOpen(false);
              setEditingItem(null);
            }}
          />
        )}

        {/* Admin Command Nexus Dashboard (Restricted strictly to verified Admin) */}
        {isAdminOpen && isRealAdmin && (
          <AdminDashboard
            isOpen={isAdminOpen}
            onClose={() => setIsAdminOpen(false)}
            currentUser={user}
            items={items}
            categories={categories}
            tags={tags}
            comments={comments}
            config={config}
            onSaveConfig={handleSaveConfig}
            onAddNewLink={() => {
              setEditingItem(null);
              setIsAddEditOpen(true);
            }}
            onEditLink={(it) => {
              setEditingItem(it);
              setIsAddEditOpen(true);
            }}
            onDeleteLink={handleDeleteItem}
            onBatchUpdateItems={handleBatchUpdateItems}
            onPreviewItem={handleOpenPreview}
            onTogglePin={handleTogglePin}
            onAddCategory={handleAddCategory}
            onUpdateCategory={handleUpdateCategory}
            onDeleteCategory={handleDeleteCategory}
            onAddTag={handleAddTag}
            onUpdateTag={handleUpdateTag}
            onDeleteTag={handleDeleteTag}
            onDeleteComment={handleDeleteComment}
            onResetSampleData={handleResetSampleData}
            onLogout={handleLogout}
            onForcePushLocalToCloud={handleForcePushLocalToCloud}
            onSyncCloud={() => handleSyncWithCloud(true)}
            onImportBackupJson={handleImportBackupJson}
          />
        )}

        {/* Dedicated Duplicate Links Inspector & Auto-Resolution Modal (Admin only) */}
        {isDuplicateCheckerOpen && isRealAdmin && (
          <div 
            className="fixed inset-0 z-[65] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/85 backdrop-blur-md overflow-y-auto"
            onClick={() => setIsDuplicateCheckerOpen(false)}
          >
            <div 
              className="relative w-full max-w-6xl max-h-[92vh] overflow-y-auto bg-[#090c15] border border-cyan-500/30 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl space-y-6 animate-in fade-in zoom-in-95 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              <React.Suspense fallback={<div className="p-12 text-center text-cyan-400 font-mono">กำลังโหลดระบบตรวจสอบลิงก์ซ้ำ...</div>}>
                <DuplicateLinkManager
                  items={items}
                  categories={categories}
                  onBatchUpdateItems={handleBatchUpdateItems}
                  onEditItem={(it) => {
                    setEditingItem(it);
                    setIsAddEditOpen(true);
                  }}
                  onPreviewItem={handleOpenPreview}
                  onClose={() => setIsDuplicateCheckerOpen(false)}
                />
              </React.Suspense>
            </div>
          </div>
        )}

        {/* Japan VPN Guide & Advisory Modal */}
        {isVpnGuideOpen && (
          <VpnGuideModal
            isOpen={isVpnGuideOpen}
            onClose={() => setIsVpnGuideOpen(false)}
            onFilterVpnLinks={handleFilterVpnLinks}
          />
        )}

        {/* AI Auto-Categorize Modal (Admin only) */}
        {isAiCategoryModalOpen && isRealAdmin && (
          <React.Suspense fallback={null}>
            <AiCategoryModal
              isOpen={isAiCategoryModalOpen}
              onClose={() => setIsAiCategoryModalOpen(false)}
              items={items}
              categories={categories}
              onBatchUpdateItems={handleBatchUpdateItems}
              onAddCategory={handleAddCategory}
            />
          </React.Suspense>
        )}

        {/* Recently Viewed Links Drawer */}
        {isRecentOpen && (
          <RecentlyViewedDrawer
            isOpen={isRecentOpen}
            onClose={() => setIsRecentOpen(false)}
            recentRecords={validRecentRecords}
            allItems={items}
            onPreview={handleOpenPreview}
            onRecordView={handleRecordView}
            onRemoveItem={handleRemoveRecentItem}
            onClearHistory={handleClearHistory}
          />
        )}

        {/* Identity / Authentication Modal */}
        {isAuthOpen && (
          <AuthModal
            isOpen={isAuthOpen}
            onClose={() => setIsAuthOpen(false)}
            currentUser={user}
            onLogin={handleLogin}
            onLogout={handleLogout}
          />
        )}

        {/* User Profile & Activity Modal (Liked, Bookmarked, Comments) */}
        {isProfileOpen && (
          <UserProfileModal
            isOpen={isProfileOpen}
            onClose={() => {
              setIsProfileOpen(false);
              setReturnToProfile(false);
            }}
            user={user}
            items={items}
            comments={comments}
            userLikedItemIds={userLikedItemIds}
            userBookmarkedItemIds={userBookmarkedItemIds}
            onPreview={(item) => {
              setReturnToProfile(true);
              handleOpenPreview(item);
            }}
            onPreviewItem={(item) => {
              setReturnToProfile(true);
              handleOpenPreview(item);
            }}
            onLike={handleLikeItem}
            onUnlike={handleLikeItem}
            onToggleBookmark={handleToggleBookmark}
            onUnbookmark={handleToggleBookmark}
            onDeleteComment={handleDeleteComment}
            onClearLikes={handleClearAllUserLikes}
            onClearBookmarks={handleClearAllUserBookmarks}
            onLogout={handleLogout}
            onOpenAuth={() => {
              setIsProfileOpen(false);
              setIsAuthOpen(true);
            }}
          />
        )}
      </React.Suspense>

      {/* Floating Scroll Navigation (Scroll to Top / Scroll to Bottom / Menu) */}
      <ScrollNavigation onOpenMobileMenu={() => setIsMobileMenuOpen(true)} />

    </div>
  );
}
