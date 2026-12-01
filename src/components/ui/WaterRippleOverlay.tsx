import { useEffect, useState } from 'react';

interface TapRipple {
  id: number;
  x: number;
  y: number;
}

/**
 * Lightweight, GPU-only subtle water-drop tap ripple feedback across interactive elements.
 * Uses a single passive pointerdown listener so scroll performance is completely unaffected.
 */
export function WaterRippleOverlay() {
  const [ripples, setRipples] = useState<TapRipple[]>([]);

  useEffect(() => {
    let nextId = 1;

    const handlePointerDown = (e: PointerEvent) => {
      // Only trigger for primary touch/mouse taps on interactive controls
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const interactive = target.closest(
        'button, a, [role="button"], [role="tab"], .app-card, .rn-pressable'
      );
      if (!interactive) return;

      const id = nextId++;
      const x = e.clientX;
      const y = e.clientY;

      setRipples((prev) => [...prev.slice(-2), { id, x, y }]);

      window.setTimeout(() => {
        setRipples((prev) => prev.filter((item) => item.id !== id));
      }, 420);
    };

    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, []);

  if (ripples.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[120] pointer-events-none overflow-hidden"
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          style={{
            left: r.x,
            top: r.y,
          }}
          className="water-tap-ripple"
        />
      ))}
    </div>
  );
}
