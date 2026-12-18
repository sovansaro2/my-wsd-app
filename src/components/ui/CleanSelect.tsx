import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export interface CleanSelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

interface CleanSelectProps<T extends string | number> {
  value: T;
  options: CleanSelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  triggerClassName?: string;
  menuAlign?: 'left' | 'right';
}

export function CleanSelect<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  triggerClassName = '',
  menuAlign = 'left',
}: CleanSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-full sm:w-auto">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full sm:w-auto h-10 px-3 flex items-center justify-between gap-2 rounded-[12px] bg-transparent border transition-colors cursor-pointer select-none ${
          open
            ? 'border-[var(--wsd-accent)]'
            : 'border-[var(--wsd-border)] hover:border-[var(--wsd-accent)]/50'
        } text-xs sm:text-sm text-[var(--wsd-text)] ${triggerClassName}`}
      >
        <span className="truncate">{selected?.label ?? String(value)}</span>
        <ChevronDown
          className={`w-4 h-4 text-[var(--wsd-text-muted)] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[var(--wsd-accent)]' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute top-full mt-1.5 min-w-full w-max max-w-[calc(100vw-2rem)] z-50 rounded-[14px] bg-[var(--wsd-bg)]/95 backdrop-blur-xl border border-[var(--wsd-border)] shadow-[0_0_20px_0_rgba(22,28,26,0.14)] dark:shadow-[0_0_24px_0_rgba(0,0,0,0.58)] divide-y divide-[var(--wsd-hairline)] overflow-hidden ${
              menuAlign === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <li key={String(opt.value)} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs sm:text-sm transition-colors cursor-pointer ${
                      isSelected
                        ? 'text-[var(--wsd-accent)] font-semibold'
                        : 'text-[var(--wsd-text)] hover:text-[var(--wsd-accent)]'
                    }`}
                  >
                    <span className="whitespace-nowrap">{opt.label}</span>
                    {isSelected && (
                      <Check className="w-4 h-4 text-[var(--wsd-accent)] shrink-0 stroke-[2]" />
                    )}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
