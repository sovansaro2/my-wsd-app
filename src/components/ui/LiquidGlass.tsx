import React from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';

/* -------------------------------------------------------------------------- */
/* GlassSurface & GlassCard                                                   */
/* -------------------------------------------------------------------------- */

export type GlassVariant =
  | 'surface'
  | 'card'
  | 'toolbar'
  | 'nav'
  | 'sheet'
  | 'control'
  | 'solid';

const GLASS_VARIANT_CLASSES: Record<GlassVariant, string> = {
  surface: 'wsd-glass-surface rounded-[20px]',
  card: 'wsd-glass-card rounded-[20px]',
  toolbar: 'wsd-glass-toolbar rounded-[16px]',
  nav: 'wsd-glass-nav rounded-[26px]',
  sheet: 'wsd-glass-sheet rounded-t-[28px] sm:rounded-[24px]',
  control: 'wsd-glass-control rounded-[14px]',
  solid: 'wsd-surface-solid rounded-[20px]',
};

export interface GlassSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: GlassVariant;
  as?: 'div' | 'section' | 'aside' | 'nav' | 'header' | 'article';
}

export const GlassSurface = React.forwardRef<HTMLDivElement, GlassSurfaceProps>(
  ({ variant = 'surface', as: Component = 'div', className, children, ...props }, ref) => {
    return (
      <Component
        ref={ref as any}
        className={cn(GLASS_VARIANT_CLASSES[variant], className)}
        {...props}
      >
        {children}
      </Component>
    );
  }
);
GlassSurface.displayName = 'GlassSurface';

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const CARD_PADDING = {
  none: '',
  sm: 'p-3.5',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export const GlassCard = React.forwardRef<HTMLDivElement, GlassCardProps>(
  ({ interactive = false, padding = 'md', className, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'wsd-glass-card rounded-[20px] overflow-hidden',
          CARD_PADDING[padding],
          interactive && 'wsd-pressable cursor-pointer hover:brightness-[1.015]',
          className
        )}
        {...props}
      >
        {children}
      </div>
    );
  }
);
GlassCard.displayName = 'GlassCard';

/* -------------------------------------------------------------------------- */
/* PrimaryButton, SecondaryButton, IconButton                                 */
/* -------------------------------------------------------------------------- */

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'md' | 'lg';
  fullWidth?: boolean;
}

export const PrimaryButton = React.forwardRef<HTMLButtonElement, ActionButtonProps>(
  ({ size = 'md', fullWidth = false, className, type = 'button', children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-[14px] font-medium whitespace-nowrap shrink-0 cursor-pointer wsd-pressable disabled:opacity-55 disabled:cursor-not-allowed',
          'bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)]',
          'shadow-[0_4px_14px_-4px_rgba(73,104,93,0.42),inset_0_1px_0_rgba(255,255,255,0.22)]',
          size === 'lg' ? 'min-h-[48px] px-5 text-[15px]' : 'min-h-[44px] px-4 text-[14px]',
          fullWidth && 'w-full',
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
PrimaryButton.displayName = 'PrimaryButton';

export const SecondaryButton = React.forwardRef<HTMLButtonElement, ActionButtonProps>(
  ({ size = 'md', fullWidth = false, className, type = 'button', children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-[14px] font-medium whitespace-nowrap shrink-0 cursor-pointer wsd-pressable disabled:opacity-55 disabled:cursor-not-allowed',
          'wsd-glass-control text-[var(--wsd-text)] hover:bg-[var(--wsd-surface)]',
          size === 'lg' ? 'min-h-[48px] px-5 text-[15px]' : 'min-h-[44px] px-4 text-[14px]',
          fullWidth && 'w-full',
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
SecondaryButton.displayName = 'SecondaryButton';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'ghost' | 'glass';
  label: string;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ variant = 'ghost', label, className, type = 'button', children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={cn(
          'relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] w-11 h-11 rounded-full shrink-0 cursor-pointer wsd-pressable disabled:opacity-50 disabled:cursor-not-allowed',
          variant === 'glass'
            ? 'wsd-glass-control text-[var(--wsd-text)] hover:text-[var(--wsd-accent)]'
            : 'text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)]',
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
IconButton.displayName = 'IconButton';

/* -------------------------------------------------------------------------- */
/* TextInput & SearchInput                                                    */
/* -------------------------------------------------------------------------- */

export interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  leadingIcon?: React.ReactNode;
}

export const TextInput = React.forwardRef<HTMLInputElement, TextInputProps>(
  ({ label, error, leadingIcon, className, id, ...props }, ref) => {
    const inputId = id || (label ? `wsd-input-${label.replace(/\s+/g, '-').toLowerCase()}` : undefined);
    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-[13px] text-[var(--wsd-text-secondary)] leading-[1.6]"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center">
          {leadingIcon && (
            <span className="pointer-events-none absolute left-3.5 text-[var(--wsd-text-muted)] flex items-center">
              {leadingIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            className={cn(
              'w-full min-h-[46px] rounded-[14px] bg-[var(--wsd-surface)] border text-[15px] text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] transition-colors',
              error
                ? 'border-[var(--wsd-danger)] focus:border-[var(--wsd-danger)]'
                : 'border-[var(--wsd-border)] focus:border-[var(--wsd-accent)]',
              leadingIcon ? 'pl-10 pr-4' : 'px-4',
              'focus:outline-none',
              className
            )}
            {...props}
          />
        </div>
        {error && (
          <p className="text-xs text-[var(--wsd-danger)] leading-[1.5]">{error}</p>
        )}
      </div>
    );
  }
);
TextInput.displayName = 'TextInput';

export interface SearchInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  clearLabel?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  clearLabel = 'Clear',
  placeholder = 'ស្វែងរក...',
  className,
  ...props
}) => {
  return (
    <div className={cn('relative flex items-center w-full', className)}>
      <Search className="pointer-events-none absolute left-3.5 w-[18px] h-[18px] text-[var(--wsd-text-muted)] stroke-[1.75]" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-[44px] pl-10 pr-10 rounded-[14px] bg-transparent wsd-matte-card text-[14.5px] text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] focus:outline-none focus:border-[var(--wsd-accent)] transition-colors"
        {...props}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={clearLabel}
          className="absolute right-1 w-9 h-9 rounded-full flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)] cursor-pointer"
        >
          <X className="w-4 h-4 stroke-[1.9]" />
        </button>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* StatusBadge (Unboxed Clean Typographic Metadata — Zero-Pill Discipline)    */
/* -------------------------------------------------------------------------- */

export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'text-[var(--wsd-text-secondary)]',
  accent: 'text-[var(--wsd-accent)]',
  success: 'text-[var(--wsd-success)]',
  warning: 'text-[var(--wsd-warning)]',
  danger: 'text-[var(--wsd-danger)]',
};

export interface StatusBadgeProps {
  tone?: StatusTone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'neutral',
  icon,
  children,
  className,
}) => {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs font-medium leading-[1.55] whitespace-nowrap',
        STATUS_TONE_CLASSES[tone],
        className
      )}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      <span>{children}</span>
    </span>
  );
};

/* -------------------------------------------------------------------------- */
/* SectionHeader, Divider, ListItem, Skeleton                                 */
/* -------------------------------------------------------------------------- */

export interface SectionHeaderProps {
  title: string;
  action?: React.ReactNode;
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({ title, action, className }) => {
  return (
    <div className={cn('flex items-center justify-between gap-3 px-0.5', className)}>
      <h2 className="text-[13.5px] sm:text-[14.5px] font-semibold text-[var(--wsd-text-secondary)] leading-[1.55] truncate">
        {title}
      </h2>
      {action && <div className="shrink-0 flex items-center">{action}</div>}
    </div>
  );
};

export const Divider: React.FC<{ className?: string; inset?: boolean }> = ({
  className,
  inset = false,
}) => {
  return (
    <div
      role="separator"
      className={cn(
        'h-px bg-[var(--wsd-hairline)]',
        inset && 'ml-12',
        className
      )}
    />
  );
};

export interface ListItemProps {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  showChevron?: boolean;
  onClick?: () => void;
  className?: string;
}

export const ListItem: React.FC<ListItemProps> = ({
  icon,
  title,
  subtitle,
  trailing,
  showChevron = false,
  onClick,
  className,
}) => {
  const content = (
    <>
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {icon && (
          <span className="shrink-0 text-[var(--wsd-accent)] flex items-center justify-center">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] sm:text-[14.5px] text-[var(--wsd-text)] leading-[1.55] truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-[11.5px] text-[var(--wsd-text-secondary)] leading-[1.5] truncate">
              {subtitle}
            </div>
          )}
        </div>
      </div>

      {(trailing || showChevron) && (
        <div className="flex items-center gap-1.5 shrink-0 ml-2">
          {trailing}
          {showChevron && (
            <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:text-[var(--wsd-accent)] group-hover:translate-x-0.5 transition-all shrink-0" />
          )}
        </div>
      )}
    </>
  );

  const sharedClasses = cn(
    'group w-full min-h-[54px] px-4 py-2.5 flex items-center justify-between text-left transition-colors',
    onClick && 'cursor-pointer hover:bg-[var(--wsd-accent-soft)]/50 active:bg-[var(--wsd-accent-soft)]',
    className
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={sharedClasses}>
        {content}
      </button>
    );
  }

  return <div className={sharedClasses}>{content}</div>;
};

export const Skeleton: React.FC<{ className?: string }> = ({ className }) => {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'animate-pulse rounded-[12px] bg-[var(--wsd-surface-secondary)]',
        className
      )}
    />
  );
};
