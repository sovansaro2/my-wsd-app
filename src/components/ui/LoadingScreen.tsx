import React from 'react';
import { Dots } from './Dots';
import { cn } from '../../lib/utils';

interface LoadingScreenProps {
  message?: string;
  className?: string;
}

export function LoadingScreen({ message = 'កំពុងដំណើរការ...', className }: LoadingScreenProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center bg-[#F8F6F0] dark:bg-[#0B171B] text-[#12323A] dark:text-white space-y-4", className || "h-screen")}>
      <div className="text-3xl">
        <Dots className="w-12 h-4 text-[#163F48] dark:text-[#E2BD42]" />
      </div>
      <p className="text-sm font-medium font-battambang text-[#6B7477] dark:text-slate-400 uppercase animate-pulse">
        {message}
      </p>
    </div>
  );
}
