import type { jsPDF } from 'jspdf';
import { toCanvas } from 'html-to-image';
import { FONT_EMBED_CSS } from './fontEmbed';

// Lay out at the paper width before measuring, independent of the phone viewport.
export async function expenseCanvas(node: HTMLElement, pixelRatio = 2) {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  Object.assign(copy.style, {
    position: 'absolute',
    left: '-10000px',
    top: '0',
    width: '560px',
    maxWidth: 'none',
    margin: '0',
  });
  document.body.append(copy);
  try {
    await document.fonts.ready;
    return await toCanvas(copy, {
      backgroundColor: '#fff',
      width: 560,
      height: copy.offsetHeight,
      pixelRatio,
      fontEmbedCSS: FONT_EMBED_CSS,
      style: { position: 'static', left: 'auto' },
    });
  } finally {
    copy.remove();
  }
}

export function addExpensePages(pdf: jsPDF, canvas: HTMLCanvasElement) {
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  const scale = width / canvas.width;
  const limit = Math.floor(height / scale);
  const context = canvas.getContext('2d')!;
  for (let top = 0; top < canvas.height; ) {
    let end = Math.min(canvas.height, top + limit);
    // Find whitespace across both columns above the page edge.
    if (end < canvas.height) {
      const band = Math.floor(limit / 5);
      const pixels = context.getImageData(0, end - band, canvas.width, band).data;
      for (let row = band - 1; row >= 0; row--) {
        const start = row * canvas.width * 4;
        if (!pixels.subarray(start, start + canvas.width * 4).some((channel) => channel < 220)) {
          end -= band - row;
          break;
        }
      }
    }
    const page = document.createElement('canvas');
    page.width = canvas.width;
    page.height = end - top;
    page.getContext('2d')!.drawImage(canvas, 0, -top);
    if (top) pdf.addPage();
    pdf.addImage(page, 'PNG', 0, 0, width, page.height * scale, undefined, 'FAST');
    top = end;
  }
}
