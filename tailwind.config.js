/** @type {import('tailwindcss').Config} */
import plugin from 'tailwindcss/plugin';

export default {
  darkMode: ['variant', '.dark &'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', '"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [
    // Custom device-preview & direction variants WITHOUT :where() so Android 8.0 WebView 60 parses them cleanly
    plugin(function ({ addVariant }) {
      addVariant('ltr', ['[dir="ltr"] &', '&[dir="ltr"]']);
      addVariant('rtl', ['[dir="rtl"] &', '&[dir="rtl"]']);
      addVariant('mode-sm', [
        '[data-device-preview="tablet"] &',
        '[data-device-preview="pc"] &',
      ]);
      addVariant('mode-md', [
        '[data-device-preview="tablet"] &',
        '[data-device-preview="pc"] &',
      ]);
      addVariant('mode-lg', '[data-device-preview="pc"] &');
      addVariant('mode-xl', '[data-device-preview="pc"] &');
    }),
  ],
};
