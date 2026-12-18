import './polyfills/legacyPolyfills';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Inside Capacitor native Android, assets are already bundled offline in the APK.
// Skip Service Worker registration there to avoid WebView 60/offline SW issues.
const isCapacitorNative =
  typeof window !== 'undefined' &&
  Boolean((window as any).Capacitor && typeof (window as any).Capacitor.isNativePlatform === 'function'
    ? (window as any).Capacitor.isNativePlatform()
    : (window as any).AndroidNativeBridge);

if (!isCapacitorNative && 'serviceWorker' in navigator) {
  try {
    registerSW({ immediate: true });
  } catch {
    // Ignore SW registration failures on older WebViews
  }
}

createRoot(document.getElementById('root')!).render(<App />);
