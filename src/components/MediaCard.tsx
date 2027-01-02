import React, { useState, useEffect, useMemo } from 'react';
import { 
  Play, 
  Volume2, 
  Image as ImageIcon, 
  Globe, 
  ExternalLink, 
  Maximize2, 
  Minimize2,
  Heart, 
  MessageSquare, 
  Pin, 
  MoreVertical, 
  Trash2, 
  Edit3, 
  Copy, 
  Check, 
  Eye, 
  HardDrive,
  Hash,
  Sparkles,
  Bookmark
} from 'lucide-react';
import { Category, MediaItem, UserProfile } from '../types';
import { useTranslation } from '../context/LanguageContext';
import { getDomainFromUrl, safeConfirm } from '../utils/storage';
import { ADMIN_EMAIL } from '../utils/supabase';
import {
  isPixiv,
  isTwitterOrX,
  getCardThumbnailCandidates,
  getNhentaiGalleryId,
  getTwitterStatusId,
  isGenericXPlaceholder,
  isMshotsUrl,
} from '../utils/mediaProxy';
import { getSafeExternalUrl } from '../utils/urlParser';
import { decodeHtmlEntities } from '../utils/text';
import { checkRequiresJapanVpn } from '../utils/vpnDetector';
import { OptimizedImage } from './OptimizedImage';

interface MediaCardProps {
  item: MediaItem;
  category?: Category;
  user: UserProfile;
  commentCount: number;
  isLiked?: boolean;
  isBookmarked?: boolean;
  viewMode?: 'grid' | 'large' | 'compact';
  imageFit?: 'cover' | 'contain';
  matchReason?: string;
  onToggleImageFit?: (itemId: string, newFit: 'cover' | 'contain') => void;
  onPreview: (item: MediaItem) => void;
  onLike: (itemId: string) => void;
  onToggleBookmark?: (itemId: string) => void;
  onRecordView?: (item: MediaItem) => void;
  onEdit?: (item: MediaItem) => void;
  onDelete?: (itemId: string) => void;
  onTogglePin?: (itemId: string) => void;
  onSelectTag?: (tag: string) => void;
}

const nhentaiCoverCache = new Map<string, string[]>();
const nhentaiInFlight = new Map<string, Promise<string[]>>();

function fetchNhentaiCoverCandidates(itemUrl: string, galleryId: string): Promise<string[]> {
  const mem = nhentaiCoverCache.get(galleryId);
  if (mem) return Promise.resolve(mem);
  try {
    const raw = sessionStorage.getItem(`vault_nh_cover_${galleryId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        nhentaiCoverCache.set(galleryId, parsed);
        return Promise.resolve(parsed);
      }
    }
  } catch {}
  const existing = nhentaiInFlight.get(galleryId);
  if (existing) return existing;

  const p = fetch(`/api/scrape-og?url=${encodeURIComponent(itemUrl)}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const imgs: string[] = [];
      if (data?.image && !isMshotsUrl(data.image)) imgs.push(data.image);
      if (Array.isArray(data?.candidateImages)) {
        for (const c of data.candidateImages) {
          if (typeof c === 'string' && c.startsWith('http') && !isMshotsUrl(c) && !imgs.includes(c)) {
            imgs.push(c);
          }
        }
      }
      if (imgs.length > 0) {
        nhentaiCoverCache.set(galleryId, imgs);
        try {
          sessionStorage.setItem(`vault_nh_cover_${galleryId}`, JSON.stringify(imgs));
        } catch {}
      }
      return imgs;
    })
    .catch(() => [] as string[])
    .finally(() => {
      nhentaiInFlight.delete(galleryId);
    });

  nhentaiInFlight.set(galleryId, p);
  return p;
}

const MediaCardComponent: React.FC<MediaCardProps> = ({
  item,
  category,
  user,
  commentCount,
  isLiked = false,
  isBookmarked = false,
  viewMode = 'grid',
  imageFit: imageFitProp,
  matchReason,
  onToggleImageFit,
  onPreview,
  onLike,
  onToggleBookmark,
  onRecordView,
  onEdit,
  onDelete,
  onTogglePin,
  onSelectTag,
}) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [idCopied, setIdCopied] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showAdminMenu, setShowAdminMenu] = useState(false);
  const [localImageFit, setLocalImageFit] = useState<'cover' | 'contain'>(item.imageFit || 'cover');

  const currentImageFit = imageFitProp ?? localImageFit;
  const displayId = item.itemNumber || 1;
  const cleanTitle = decodeHtmlEntities(item.title);
  const cleanDescription = decodeHtmlEntities(item.description);
  const vpnInfo = checkRequiresJapanVpn(item);

  const handleToggleFit = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextFit = currentImageFit === 'cover' ? 'contain' : 'cover';
    setLocalImageFit(nextFit);
    onToggleImageFit?.(item.id, nextFit);
  };

  const isRealAdmin = user.isLoggedIn && user.role === 'admin' && user.email?.toLowerCase().trim() === ADMIN_EMAIL.toLowerCase().trim();

  const handleCopyLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(item.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyId = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(`#${displayId}`);
    setIdCopied(true);
    setTimeout(() => setIdCopied(false), 2000);
  };

  const getMediaTypeBadge = () => {
    if (isPixiv(item.url)) {
      return {
        icon: <ImageIcon className="w-3 h-3 text-purple-300" />,
        label: 'Pixiv',
        bgColor: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
      };
    }

    if (isTwitterOrX(item.url)) {
      return {
        icon: <span className="font-bold text-[10px] leading-none">𝕏</span>,
        label: 'X (Twitter)',
        bgColor: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
      };
    }

    switch (item.mediaType) {
      case 'video':
        return {
          icon: <Play className="w-3 h-3 fill-current" />,
          label: item.embedType === 'youtube' ? 'YouTube' : t.filters.video,
          bgColor: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
        };
      case 'audio':
        return {
          icon: <Volume2 className="w-3 h-3" />,
          label: t.card.audioStream,
          bgColor: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
        };
      case 'image':
        return {
          icon: <ImageIcon className="w-3 h-3" />,
          label: t.card.visualArt,
          bgColor: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
        };
      case 'web':
      default:
        return {
          icon: <Globe className="w-3 h-3" />,
          label: t.card.webArchive,
          bgColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
        };
    }
  };

  const badge = getMediaTypeBadge();
  const nhentaiId = getNhentaiGalleryId(item.url);
  const twitterStatusId = isTwitterOrX(item.url) ? getTwitterStatusId(item.url) : null;
  const needsNhentaiResolve = Boolean(
    nhentaiId && (!item.thumbnailUrl || isMshotsUrl(item.thumbnailUrl))
  );
  const needsTweetResolve = Boolean(
    twitterStatusId &&
      (!item.thumbnailUrl || isMshotsUrl(item.thumbnailUrl) || isGenericXPlaceholder(item.thumbnailUrl))
  );
  const resolveCacheKey = nhentaiId || (twitterStatusId ? `x_status_${twitterStatusId}` : null);
  const [resolvedRemoteCovers, setResolvedRemoteCovers] = useState<string[]>(() =>
    resolveCacheKey ? nhentaiCoverCache.get(resolveCacheKey) || [] : []
  );

  useEffect(() => {
    if ((!needsNhentaiResolve && !needsTweetResolve) || !resolveCacheKey) return;
    if (resolvedRemoteCovers.length > 0) return;
    let active = true;
    fetchNhentaiCoverCandidates(item.url, resolveCacheKey).then((imgs) => {
      if (active && imgs.length > 0) setResolvedRemoteCovers(imgs);
    });
    return () => {
      active = false;
    };
  }, [needsNhentaiResolve, needsTweetResolve, resolveCacheKey, item.url, resolvedRemoteCovers.length]);

  const thumbnailCandidates = useMemo(() => {
    const base = getCardThumbnailCandidates(item.url, item.thumbnailUrl);
    if (resolvedRemoteCovers.length > 0) {
      const merged = Array.from(
        new Set([...resolvedRemoteCovers, base.primary, ...base.fallbacks].filter(Boolean))
      );
      return { primary: merged[0] || '', fallbacks: merged.slice(1) };
    }
    return base;
  }, [item.url, item.thumbnailUrl, resolvedRemoteCovers]);

  return (
    <div
      tabIndex={0}
      className={`group relative flex rounded-2xl glass-card overflow-hidden hover:border-cyan-500/40 hover:shadow-[0_10px_30px_rgba(6,182,212,0.15)] hover:-translate-y-1 focus-visible:ring-2 focus-visible:ring-cyan-400 focus:outline-none select-none transition-all duration-200 ${
        viewMode === 'compact' ? 'flex-col sm:flex-row' : 'flex-col'
      }`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false);
        setShowAdminMenu(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          onPreview(item);
        }
      }}
    >
      {/* Thumbnail & Media Action Center */}
      <div 
        className={`relative overflow-hidden cursor-pointer select-none transition-all ${
          currentImageFit === 'contain'
            ? 'bg-[#08090f] bg-[radial-gradient(ellipse_at_center,_rgba(30,41,59,0.35)_0%,_rgba(9,10,15,0.95)_100%)]'
            : 'bg-slate-950'
        } ${
          viewMode === 'compact'
            ? 'w-full sm:w-60 md:w-72 shrink-0 aspect-[16/9] sm:aspect-auto sm:min-h-[160px]'
            : viewMode === 'large'
            ? 'w-full aspect-[16/10] sm:aspect-[16/9] min-h-[220px] sm:min-h-[320px] md:min-h-[380px]'
            : currentImageFit === 'contain'
            ? 'w-full aspect-[16/10] sm:aspect-[16/10] min-h-[185px] sm:min-h-[240px]'
            : 'w-full aspect-[16/10] sm:aspect-[16/11] min-h-[175px] sm:min-h-[220px]'
        }`}
        onClick={() => onPreview(item)}
      >
        <OptimizedImage
          src={thumbnailCandidates.primary}
          alt={cleanTitle || item.title}
          fallbackSrcs={thumbnailCandidates.fallbacks}
          containerClassName="w-full h-full"
          objectFit={currentImageFit}
          referrerPolicy="no-referrer"
          className={`w-full h-full transform-gpu will-change-transform transition-all duration-300 ease-out ${
            currentImageFit === 'contain'
              ? 'relative z-10 p-2 sm:p-3'
              : 'group-hover:scale-105'
          }`}
        />

        {/* Gradient Overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#090a0f] via-transparent to-black/30 pointer-events-none z-10" />

        {/* Top-Left Badges: Post ID Tag (#45) & Pinned Tag */}
        <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 flex-wrap">
          {/* Cyberpunk Post ID Badge */}
          <button
            type="button"
            onClick={handleCopyId}
            className="group/id flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/85 hover:bg-black text-cyan-300 hover:text-cyan-200 border border-cyan-500/40 hover:border-cyan-400 text-[11px] font-mono font-bold shadow-lg transition-all active:scale-95 cursor-pointer touch-target select-none"
            title={`รหัสโพสต์ #${displayId} (คลิกเพื่อคัดลอกรหัส)`}
            aria-label={`Post ID #${displayId}`}
          >
            <Hash className="w-3 h-3 text-cyan-400 group-hover/id:rotate-12 transition-transform" />
            <span>{displayId}</span>
            {idCopied ? (
              <Check className="w-3 h-3 text-emerald-400 animate-in fade-in" />
            ) : (
              <Copy className="w-2.5 h-2.5 text-cyan-400/60 opacity-0 group-hover/id:opacity-100 transition-opacity" />
            )}
          </button>

          {item.isPinned && (
            <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[10px] font-mono shadow-md card-badge">
              <Pin className="w-3 h-3 fill-current" />
              <span>{t.card.pinned}</span>
            </div>
          )}

          {vpnInfo.requiresVpn && (
            <div 
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-950/90 text-rose-300 border border-red-500/40 text-[10px] font-mono font-bold shadow-md card-badge select-none"
              title="เว็บไซต์นี้อาจต้องใช้ VPN ประเทศญี่ปุ่น (VPN JP) เพื่อเปิดดูเนื้อหา"
            >
              <span>🇯🇵</span>
              <span>VPN JP</span>
            </div>
          )}
        </div>

        {/* Top-Right Quick Overlay Controls: Image Fit Toggle & Admin Menu */}
        <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
          {/* Image Fit Switcher Button: Toggle between full uncropped image vs fill cover */}
          <button
            type="button"
            onClick={handleToggleFit}
            className={`h-7 px-2 rounded-lg border text-[10px] font-medium flex items-center gap-1 shadow-md transition-all touch-target cursor-pointer ${
              currentImageFit === 'contain'
                ? 'bg-cyan-950/90 border-cyan-400/60 text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.3)]'
                : 'bg-black/75 hover:bg-black/90 border-white/20 text-slate-300 hover:text-white'
            }`}
            title={currentImageFit === 'contain' ? 'คลิกเพื่อย่อรูปกลับเป็นขนาดมาตรฐาน (Fill Frame)' : 'คลิกเพื่อขยายดูภาพเต็มรูปไม่ตัดขอบ (Fit Full Image)'}
            aria-label="Toggle Image Fit"
          >
            {currentImageFit === 'contain' ? (
              <>
                <Minimize2 className="w-3 h-3 text-cyan-300" />
                <span className="hidden sm:inline">เต็มรูป</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3 h-3 text-slate-300" />
                <span className="hidden sm:inline">รูปเต็ม</span>
              </>
            )}
          </button>

          {/* Admin Action Overlay Button */}
          {isRealAdmin && (
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAdminMenu(!showAdminMenu);
                }}
                className="w-7 h-7 rounded-lg bg-black/75 hover:bg-black/90 text-slate-300 hover:text-white border border-white/20 flex items-center justify-center shadow-md transition-colors touch-target cursor-pointer"
                title={t.card.adminActions}
                aria-label={t.card.adminActions}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {showAdminMenu && (
                <div 
                  className="absolute right-0 top-8 w-38 rounded-xl bg-slate-900/95 backdrop-blur-xl border border-white/15 shadow-2xl p-1 z-50 transform-gpu animate-in fade-in-50 zoom-in-95 duration-150 space-y-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onTogglePin?.(item.id);
                      setShowAdminMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-300 hover:text-amber-300 hover:bg-white/10 rounded-lg transition-colors"
                  >
                    <Pin className="w-3.5 h-3.5 text-amber-400" />
                    <span>{item.isPinned ? t.card.unpin : t.card.pinToTop}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onEdit?.(item);
                      setShowAdminMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-300 hover:text-cyan-300 hover:bg-white/10 rounded-lg transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{t.card.editLink}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (safeConfirm(t.card.deleteConfirm)) {
                        onDelete?.(item.id);
                      }
                      setShowAdminMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-rose-400 hover:bg-rose-500/15 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t.card.deleteLink}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Media Type Tag on thumbnail */}
        <div className="absolute bottom-3 left-3 flex items-center gap-1.5 pointer-events-none z-20">
          <span className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border card-badge ${badge.bgColor}`}>
            {badge.icon}
            <span>{badge.label}</span>
          </span>

          {item.source === 'upload' && item.fileSize && (
            <span className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-mono bg-[#090a0f]/85 text-slate-300 border border-white/10 card-badge">
              <HardDrive className="w-2.5 h-2.5" />
              {item.fileSize}
            </span>
          )}
        </div>

        {/* Quick Embedded Play/Preview hover overlay button */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 bg-black/40 pointer-events-none z-20">
          <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-400 text-slate-950 font-semibold text-xs shadow-lg shadow-cyan-500/30 transform-gpu translate-y-2 group-hover:translate-y-0 transition-transform duration-200 ease-out">
            <Maximize2 className="w-3.5 h-3.5" />
            <span>{t.card.openViewer}</span>
          </div>
        </div>
      </div>

      {/* Content Body */}
      <div className="p-3.5 sm:p-4.5 flex-1 flex flex-col justify-between space-y-2.5 sm:space-y-3">
        
        <div>
          {/* Domain & Category Row */}
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-1.5">
            <div className="flex items-center gap-1.5 truncate">
              {item.favicon ? (
                <img 
                  src={item.favicon} 
                  alt="" 
                  loading="lazy"
                  decoding="async"
                  className="w-3.5 h-3.5 rounded-sm object-contain shrink-0" 
                />
              ) : (
                <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <span className="font-mono text-[11px] text-slate-400 truncate">
                {item.siteName || getDomainFromUrl(item.url)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {vpnInfo.requiresVpn && (
                <span 
                  className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 flex items-center gap-1 shrink-0 select-none"
                  title="เว็บไซต์นี้อาจต้องใช้ VPN ประเทศญี่ปุ่น (VPN JP) เพื่อดูเนื้อหา"
                >
                  <span>🇯🇵</span>
                  <span>VPN JP</span>
                </span>
              )}
              {category && (
                <span 
                  className="text-[10px] px-2 py-0.5 rounded-full border shrink-0"
                  style={{ borderColor: `${category.color}40`, color: category.color, backgroundColor: `${category.color}15` }}
                >
                  {category.name}
                </span>
              )}
            </div>
          </div>

          {/* Title */}
          <h3 
            onClick={() => onPreview(item)}
            className="font-semibold text-slate-100 text-sm leading-snug line-clamp-2 hover:text-cyan-300 transition-colors cursor-pointer flex items-baseline gap-1.5"
            title={cleanTitle}
          >
            <span className="shrink-0 text-cyan-400 font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 select-all">
              #{displayId}
            </span>
            <span>{cleanTitle}</span>
          </h3>

          {/* Search match explanation badge */}
          {matchReason && (
            <div className="mt-1 flex items-center gap-1 text-[10px] sm:text-[11px] font-mono text-cyan-300/90 bg-cyan-950/40 px-2 py-0.5 rounded border border-cyan-500/25">
              <Sparkles className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="truncate">{matchReason}</span>
            </div>
          )}

          {/* Description */}
          {cleanDescription && (
            <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
              {cleanDescription}
            </p>
          )}

          {/* Tags */}
          {item.tags.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap mt-2.5">
              {item.tags.map((tg, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTag?.(tg);
                  }}
                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.04] text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors touch-target"
                >
                  #{tg}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Card Footer: Metrics & Action Buttons in Harmonious Balance */}
        <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
          
          {/* Views, Likes, Comments, Bookmarks */}
          <div className="flex items-center gap-1 sm:gap-1.5 text-xs text-slate-400 min-w-0">
            <span className="flex items-center gap-1 select-none text-slate-400 shrink-0" title={`${item.viewsCount} ${t.card.views}`}>
              <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="font-mono text-[11px]">{item.viewsCount}</span>
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLike(item.id);
              }}
              className={`h-8 inline-flex items-center gap-1 px-1.5 rounded-lg transition-all group/heart touch-target select-none cursor-pointer shrink-0 ${
                isLiked
                  ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30 font-semibold shadow-[0_0_10px_rgba(244,63,94,0.15)]'
                  : 'hover:text-rose-400 hover:bg-white/5 border border-transparent text-slate-400'
              }`}
              title={isLiked ? 'ยกเลิกการถูกใจ (Unlike)' : `${item.likesCount || 0} ${t.card.likes}`}
              aria-label={isLiked ? 'Unlike' : 'Like'}
            >
              <Heart
                className={`w-3.5 h-3.5 transition-transform duration-200 group-hover/heart:scale-125 shrink-0 ${
                  isLiked
                    ? 'text-rose-500 fill-rose-500'
                    : 'text-slate-500 group-hover/heart:text-rose-400'
                }`}
              />
              <span className={`font-mono text-[11px] ${isLiked ? 'text-rose-300 font-bold' : ''}`}>
                {Math.max(item.likesCount || 0, isLiked ? 1 : 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPreview(item);
              }}
              className="h-8 inline-flex items-center gap-1 px-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-white/5 transition-colors touch-target select-none cursor-pointer shrink-0"
              title={`${commentCount} ${t.card.comments}`}
            >
              <MessageSquare className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="font-mono text-[11px]">{commentCount}</span>
            </button>

            {onToggleBookmark && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBookmark(item.id);
                }}
                className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all group/bm touch-target select-none cursor-pointer shrink-0 ${
                  isBookmarked
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30 font-semibold shadow-[0_0_10px_rgba(245,158,11,0.15)]'
                    : 'hover:text-amber-400 hover:bg-white/5 border border-transparent text-slate-400'
                }`}
                title={isBookmarked ? 'ลบออกจากบุ๊กมาร์ก (Bookmarked)' : 'บันทึกลงบุ๊กมาร์ก (Save Bookmark)'}
                aria-label={isBookmarked ? 'Remove Bookmark' : 'Bookmark'}
              >
                <Bookmark
                  className={`w-3.5 h-3.5 transition-transform duration-200 group-hover/bm:scale-125 shrink-0 ${
                    isBookmarked
                      ? 'text-amber-400 fill-amber-400'
                      : 'text-slate-500 group-hover/bm:text-amber-400'
                  }`}
                />
              </button>
            )}
          </div>

          {/* Action Buttons: Copy Link, External Link, Preview */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Copy Link Button */}
            <button
              type="button"
              onClick={handleCopyLink}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 border border-white/5 hover:border-white/15 transition-colors touch-target cursor-pointer"
              title={copied ? t.card.copied : t.card.copyUrl}
              aria-label="Copy Link"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>

            {/* Direct External Link */}
            <a
              href={getSafeExternalUrl(item.url)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.stopPropagation();
                onRecordView?.(item);
              }}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 border border-white/5 hover:border-white/15 transition-colors touch-target cursor-pointer relative"
              title={vpnInfo.requiresVpn ? 'เปิดลิงก์ต้นทาง (หากเปิดไม่ได้ อาจต้องใช้ VPN JP)' : t.card.source}
              aria-label="Source"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {vpnInfo.requiresVpn && (
                <span 
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-rose-500 border border-slate-900 animate-pulse" 
                  title="อาจต้องใช้ VPN JP"
                />
              )}
            </a>

            {/* Embedded Preview Button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPreview(item);
              }}
              className={`h-8 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 border border-cyan-500/35 hover:border-cyan-400 transition-all shadow-sm touch-target select-none cursor-pointer ${
                viewMode === 'large' ? 'px-3' : 'w-8 px-0'
              }`}
              title={t.card.openViewer}
              aria-label="Preview"
            >
              <Maximize2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              {viewMode === 'large' && (
                <span className="hidden sm:inline whitespace-nowrap font-medium text-xs">{t.card.preview}</span>
              )}
            </button>
          </div>

        </div>

      </div>
    </div>
  );
};

export const MediaCard = React.memo(MediaCardComponent);


