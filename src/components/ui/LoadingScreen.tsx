import { Dots } from './Dots';
import { cn } from '../../lib/utils';

interface LoadingScreenProps {
  message?: string;
  className?: string;
}

export function LoadingScreen({ message = 'កំពុងដំណើរការ...', className }: LoadingScreenProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center bg-[var(--wsd-bg)] text-[var(--wsd-text)] space-y-3.5',
        className || 'min-h-[60dvh]'
      )}
    >
      <Dots className="w-11 h-3.5 text-[var(--wsd-accent)]" />
      <p className="text-[13.5px] text-[var(--wsd-text-secondary)] leading-[1.6]">
        {message}
      </p>
    </div>
  );
}
