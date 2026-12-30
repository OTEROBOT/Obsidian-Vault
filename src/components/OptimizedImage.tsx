import React, { useState, useEffect, useRef, useMemo } from 'react';
import { getOptimizedImageUrl, generateResponsiveSrcSet } from '../utils/imageOptimizer';

export interface OptimizedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  alt: string;
  priority?: boolean;
  aspectRatio?: string;
  fallbackSrc?: string;
  fallbackSrcs?: string[];
  containerClassName?: string;
  objectFit?: 'cover' | 'contain' | 'fill' | 'none';
  enableBlurUp?: boolean;
  sizes?: string;
}

export const OptimizedImage: React.FC<OptimizedImageProps> = ({
  src,
  alt,
  priority = false,
  aspectRatio,
  fallbackSrc,
  fallbackSrcs,
  containerClassName = '',
  className = '',
  objectFit = 'cover',
  enableBlurUp = true,
  sizes = '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw',
  onError,
  onLoad,
  ...props
}) => {
  // Build a deduplicated, ordered list of image candidates so errors
  // advance strictly forward and NEVER loop back to a failed URL.
  const candidates = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (u?: string | null) => {
      const clean = (u || '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      list.push(clean);
    };
    pushUnique(src);
    if (Array.isArray(fallbackSrcs)) {
      for (const fb of fallbackSrcs) pushUnique(fb);
    }
    pushUnique(fallbackSrc);
    return list;
  }, [src, fallbackSrc, fallbackSrcs]);

  const candidatesKey = candidates.join('|');
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(candidates.length === 0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Reset attempt state whenever the candidate list changes
  useEffect(() => {
    setAttemptIndex(0);
    setHasError(candidates.length === 0);
    setIsLoaded(false);
  }, [candidatesKey, candidates.length]);

  const currentSrc = candidates[attemptIndex] || '';
  const defaultOptimizedUrl = getOptimizedImageUrl(currentSrc, { width: priority ? 1200 : 800 });
  const srcSet = generateResponsiveSrcSet(currentSrc, [400, 800, 1200]);

  // Immediately mark cached images as loaded if the browser already completed decoding them
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !currentSrc) return;
    if (img.complete) {
      if (img.naturalWidth > 0) {
        setIsLoaded(true);
        setHasError(false);
      } else {
        // Cached broken image: advance immediately instead of stalling on skeleton
        if (attemptIndex + 1 < candidates.length) {
          setAttemptIndex((prev) => prev + 1);
          setIsLoaded(false);
        } else {
          setHasError(true);
          setIsLoaded(true);
        }
      }
    }
  }, [currentSrc, attemptIndex, candidates.length]);

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    setIsLoaded(true);
    setHasError(false);
    onLoad?.(e);
  };

  const handleImageError = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    // Strictly advance to the next untested candidate; never bounce back to src
    if (attemptIndex + 1 < candidates.length) {
      setAttemptIndex((prev) => prev + 1);
      setIsLoaded(false);
      return;
    }
    setHasError(true);
    setIsLoaded(true); // Stop skeleton pulsing immediately
    onError?.(e);
  };

  return (
    <div
      className={`relative overflow-hidden ${containerClassName}`}
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      {/* 1. Shimmer Skeleton while actively loading */}
      {enableBlurUp && !isLoaded && !hasError && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-0 bg-[#0d1017] bg-gradient-to-r from-slate-900/80 via-slate-800/40 to-slate-900/80 animate-pulse pointer-events-none"
        >
          <div className="w-full h-full flex items-center justify-center opacity-20">
            <svg
              className="w-8 h-8 text-cyan-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
            </svg>
          </div>
        </div>
      )}

      {/* 2. Error Fallback Card when all candidates fail */}
      {hasError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-900/95 text-slate-500 p-3 text-center select-none">
          <svg
            className="w-8 h-8 text-cyan-500/40 mb-1.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
            <circle cx="9" cy="9" r="2" />
            <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
          </svg>
          <span className="text-[10px] text-slate-400 font-mono line-clamp-2 max-w-[180px]">
            {alt || 'Image Preview'}
          </span>
        </div>
      )}

      {/* 3. Main Image Element (no fake AVIF/WebP <source> wrappers) */}
      {currentSrc && !hasError && (
        <img
          key={currentSrc}
          ref={imgRef}
          src={defaultOptimizedUrl || currentSrc}
          srcSet={srcSet || undefined}
          sizes={srcSet ? sizes : undefined}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          fetchPriority={priority ? 'high' : 'auto'}
          onLoad={handleImageLoad}
          onError={handleImageError}
          className={`w-full h-full transition-opacity duration-300 ease-out ${
            isLoaded && !hasError ? 'opacity-100' : 'opacity-0'
          } ${
            objectFit === 'contain'
              ? 'object-contain'
              : objectFit === 'fill'
              ? 'object-fill'
              : 'object-cover'
          } ${className}`}
          {...props}
        />
      )}
    </div>
  );
};
