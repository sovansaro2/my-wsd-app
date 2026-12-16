import { offlineScope } from './offlineScope';

export const cambodiaTimestamp = (date: Date) =>
  date.toLocaleString('en-GB', { timeZone: 'Asia/Phnom_Penh', hour12: false });

// Print only the chosen template, outside fixed/scrolling modal ancestors.
export async function printDocument(node: HTMLElement | null, size: 'A4' | 'A5') {
  if (!node) return;
  const scope = offlineScope();
  await document.fonts.ready;
  if (!node.isConnected || scope !== offlineScope()) return;
  const sheet = node.cloneNode(true) as HTMLElement;
  sheet.removeAttribute('id');
  sheet.classList.add('print-section');
  const style = document.createElement('style');
  style.textContent = `
    @page { size: ${size} portrait; margin: 6mm; }
    @media screen { body > .wsd-print { display: none !important; } }
    @media print {
      body > :not(.wsd-print) { display: none !important; }
      body > .wsd-print { position: static !important; width: 100% !important; max-width: none !important;
        min-height: 0 !important; padding: 4mm !important; margin: 0 !important; box-shadow: none !important;
        transform: none !important; border: none !important; overflow: visible !important; }
      .wsd-print tr, .wsd-print [data-expense] { break-inside: avoid; }
    }`;
  sheet.classList.add('wsd-print');
  document.head.append(style);
  document.body.append(sheet);
  try {
    window.print();
  } finally {
    sheet.remove();
    style.remove();
  }
}
