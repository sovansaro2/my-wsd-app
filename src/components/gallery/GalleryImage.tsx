import { memo, forwardRef, useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';
import { api } from '../../lib/apiClient';
import { offlineScope } from '../../lib/offlineScope';

const modules = import.meta.glob<string>(
  '../../assets/slides/*.{webp,jpg,jpeg,png,avif,WEBP,JPG,JPEG,PNG,AVIF}',
  { eager: true, import: 'default' },
);
const slides = Object.keys(modules)
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  .map((k) => modules[k]);
const local = (src: string) => slides[Number(src.slice(6)) % slides.length] || '/logo.png';

export async function galleryBlob(src: string, signal?: AbortSignal): Promise<Blob> {
  if (src.startsWith('slide:')) {
    const response = await fetch(local(src), { signal });
    if (!response.ok) throw Error('Missing slide');
    return response.blob();
  }
  if (!src.startsWith('/api/gallery/media/')) throw Error('Unknown gallery source');
  return api.gallery(src, { signal });
}

// Only the mounted preview owns the object URL. Never write draft bytes to browser storage.
export const GalleryImage = memo(
  forwardRef<HTMLImageElement, ImgHTMLAttributes<HTMLImageElement> & { src: string; small?: boolean }>(
    function GalleryImage({ src, small, ...props }, forwarded) {
      const ref = useRef<HTMLImageElement | null>(null);
      const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
      const bundled = src.startsWith('slide:');
      const key = bundled ? src : offlineScope() + src;
      const source = bundled ? local(src) : undefined;
      const preview = source?.replace('/assets/slide-', '/assets/thumb-slide-');
      const [fallback, setFallback] = useState('');
      useEffect(() => {
        if (bundled) return;
        const controller = new AbortController();
        let url: string | undefined;
        const load = () =>
          galleryBlob(src, controller.signal)
            .then((blob) => {
              if (controller.signal.aborted) return;
              url = URL.createObjectURL(blob);
              setLoaded({ key, url });
            })
            .catch(() => {
              if (!controller.signal.aborted) setLoaded({ key, url: '/logo.png' });
            });
        let observer: IntersectionObserver | undefined;
        if (props.loading === 'lazy' && ref.current && typeof IntersectionObserver !== 'undefined') {
          observer = new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                observer?.disconnect();
                void load();
              }
            },
            { rootMargin: '300px' },
          );
          observer.observe(ref.current);
        } else void load();
        return () => {
          observer?.disconnect();
          controller.abort();
          if (url) URL.revokeObjectURL(url);
        };
      }, [src, key, bundled, props.loading]);
      return (
        <img
          {...props}
          ref={(node) => {
            ref.current = node;
            if (typeof forwarded === 'function') forwarded(node);
            else if (forwarded) forwarded.current = node;
          }}
          onError={() => {
            if (bundled) setFallback(src);
          }}
          src={
            bundled
              ? import.meta.env.PROD && (small || fallback === src)
                ? preview
                : source
              : loaded?.key === key
                ? loaded.url
                : undefined
          }
        />
      );
    },
  ),
);
