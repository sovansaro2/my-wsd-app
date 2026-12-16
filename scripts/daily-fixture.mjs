import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { LanguageProvider } from '../src/contexts/LanguageContext.tsx';
import '../src/index.css';
import { FONT_EMBED_CSS } from '../src/lib/fontEmbed.ts';
const style = document.createElement('style');
style.textContent = FONT_EMBED_CSS;
document.head.append(style);
const root = createRoot(document.querySelector('main'));
let key = 0;
export async function mount(name, props) {
  const Component = (await import(`../src/components/${name}.tsx`)).default;
  root.render(
    h(
      LanguageProvider,
      null,
      h(Component, {
        key: ++key,
        onBack() {},
        onClose() {},
        onNavigateTab: (tab) => (window.navigationTarget = tab),
        ...props,
      }),
    ),
  );
}
