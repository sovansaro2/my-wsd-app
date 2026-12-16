import { useEffect, useState } from 'react';
import { getCambodiaDateOffset } from '../../shared/calendarReminders';

export function useCambodiaToday() {
  const [today, setToday] = useState(() => getCambodiaDateOffset(0));
  useEffect(() => {
    const refresh = () => {
      const next = getCambodiaDateOffset(0);
      setToday((old) => (next.dateKey === old.dateKey ? old : next));
    };
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return today;
}
