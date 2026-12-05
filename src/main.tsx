import { createRoot } from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import './styles.css';
import { App } from './ui/App';
import { App as CapApp } from '@capacitor/app';
import { applyTheme, isNative } from './ui/platform';

applyTheme();
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());

if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);

if (isNative()) {
  CapApp.addListener('backButton', () => {
    const open = document.querySelector('.modal-back');
    if (open) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return;
    }
    if (window.location.hash && window.location.hash !== '#/' && window.history.length > 1) window.history.back();
    else CapApp.exitApp();
  });
}

createRoot(document.getElementById('root')!).render(<App />);
