import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pdfcropstudio.app',
  appName: 'PDF Crop Studio',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    // Allow stock Android 8.0 WebView (Chrome ~55-61) without requiring any Google WebView update
    minWebViewVersion: 55,
    allowMixedContent: false,
    backgroundColor: '#0f172a',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
