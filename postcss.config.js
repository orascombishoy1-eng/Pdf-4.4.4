import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { kitkatChrome30Plugin } from './scripts/kitkatCssFlatten.js';

const isKitKatBuild = process.env.VITE_KITKAT_BUILD === 'true';

/**
 * Lightweight PostCSS plugin adding safe fallbacks for Android 8.0 WebView (Chrome ~60):
 * - vh fallbacks before dvh / svh / lvh units
 * - overflow: hidden fallback before overflow: clip
 * - grid-gap fallback before gap / row-gap / column-gap (Chrome 57+ grid support)
 * - physical LTR/RTL fallback rules for CSS logical properties inside @supports not (inset-inline-start: 0)
 */
const android8WebViewCompat = () => {
  const logicalMap = {
    'inset-inline-start': { ltr: 'left', rtl: 'right' },
    'inset-inline-end': { ltr: 'right', rtl: 'left' },
    'margin-inline-start': { ltr: 'margin-left', rtl: 'margin-right' },
    'margin-inline-end': { ltr: 'margin-right', rtl: 'margin-left' },
    'padding-inline-start': { ltr: 'padding-left', rtl: 'padding-right' },
    'padding-inline-end': { ltr: 'padding-right', rtl: 'padding-left' },
    'border-inline-start-width': { ltr: 'border-left-width', rtl: 'border-right-width' },
    'border-inline-end-width': { ltr: 'border-right-width', rtl: 'border-left-width' },
    'border-inline-start-color': { ltr: 'border-left-color', rtl: 'border-right-color' },
    'border-inline-end-color': { ltr: 'border-right-color', rtl: 'border-left-color' },
    'border-inline-start-style': { ltr: 'border-left-style', rtl: 'border-right-style' },
    'border-inline-end-style': { ltr: 'border-right-style', rtl: 'border-left-style' },
    'border-start-start-radius': { ltr: 'border-top-left-radius', rtl: 'border-top-right-radius' },
    'border-start-end-radius': { ltr: 'border-top-right-radius', rtl: 'border-top-left-radius' },
    'border-end-start-radius': { ltr: 'border-bottom-left-radius', rtl: 'border-bottom-right-radius' },
    'border-end-end-radius': { ltr: 'border-bottom-right-radius', rtl: 'border-bottom-left-radius' },
  };

  return {
    postcssPlugin: 'android8-webview-compat',
    Once(root, { AtRule, Rule, Declaration }) {
      const logicalFallbacks = [];

      const flexGapFallbacks = [];
      const seenFlexGaps = new Set();

      root.walkRules((rule) => {
        // Rewrite Tailwind v3.4 :where(...) selectors into Chrome 60-compatible selectors
        if (rule.selector && rule.selector.includes(':where(')) {
          const nextSelectors = [];
          for (const sel of rule.selectors) {
            if (sel === '[hidden]:where(:not([hidden="until-found"]))') {
              nextSelectors.push('[hidden]');
            } else if (/^(.+):where\(\[dir="(rtl|ltr)"\],\s*\[dir="(?:rtl|ltr)"\]\s*\*\)(.*)$/.test(sel)) {
              const m = sel.match(/^(.+):where\(\[dir="(rtl|ltr)"\],\s*\[dir="(?:rtl|ltr)"\]\s*\*\)(.*)$/);
              const prefix = m[1];
              const dir = m[2];
              const suffix = m[3];
              nextSelectors.push(`${prefix}[dir="${dir}"]${suffix}`);
              nextSelectors.push(`[dir="${dir}"] ${prefix}${suffix}`);
            } else if (/:where\([^(),]+\)/.test(sel)) {
              nextSelectors.push(sel.replace(/:where\(([^(),]+)\)/g, '$1'));
            } else {
              nextSelectors.push(sel);
            }
          }
          rule.selectors = nextSelectors;
        }

        // Skip rules already inside our generated fallback blocks
        if (
          rule.parent &&
          rule.parent.type === 'atrule' &&
          rule.parent.name === 'supports' &&
          (String(rule.parent.params).includes('inset-inline-start') ||
            String(rule.parent.params).includes('row-gap'))
        ) {
          return;
        }

        const ltrDecls = [];
        const rtlDecls = [];

        rule.walkDecls((decl) => {
          // 1. Dynamic viewport units -> add static vh fallback immediately before
          if (/\d(?:\.\d+)?(?:dvh|svh|lvh)\b/.test(decl.value)) {
            const fallbackVal = decl.value.replace(/\b(\d+(?:\.\d+)?)(?:dvh|svh|lvh)\b/g, '$1vh');
            if (!decl.prev() || decl.prev().prop !== decl.prop || decl.prev().value !== fallbackVal) {
              decl.cloneBefore({ value: fallbackVal });
            }
          }

          // 2. overflow: clip -> add overflow: hidden fallback
          if (decl.prop === 'overflow' && decl.value.trim() === 'clip') {
            if (!decl.prev() || decl.prev().prop !== 'overflow' || decl.prev().value !== 'hidden') {
              decl.cloneBefore({ value: 'hidden' });
            }
          }

          // 3. grid-gap fallback before gap / row-gap / column-gap (Chrome 57-65 Grid)
          if (decl.prop === 'gap' && (!decl.prev() || decl.prev().prop !== 'grid-gap')) {
            decl.cloneBefore({ prop: 'grid-gap', value: decl.value });
            // Collect safe flex-gap fallback for top-level .gap-* utilities (Chrome 60-65 only)
            if (
              rule.parent === root &&
              rule.selectors.length === 1 &&
              /^\.gap-[a-zA-Z0-9.\\/_-]+$/.test(rule.selectors[0]) &&
              !seenFlexGaps.has(rule.selectors[0])
            ) {
              seenFlexGaps.add(rule.selectors[0]);
              flexGapFallbacks.push({ cls: rule.selectors[0], value: decl.value });
            }
          } else if (decl.prop === 'row-gap' && (!decl.prev() || decl.prev().prop !== 'grid-row-gap')) {
            decl.cloneBefore({ prop: 'grid-row-gap', value: decl.value });
          } else if (decl.prop === 'column-gap' && (!decl.prev() || decl.prev().prop !== 'grid-column-gap')) {
            decl.cloneBefore({ prop: 'grid-column-gap', value: decl.value });
          }

          // 4. CSS logical properties -> collect LTR/RTL physical fallbacks for WebView 60
          const mapped = logicalMap[decl.prop];
          if (mapped) {
            ltrDecls.push({ prop: mapped.ltr, value: decl.value, important: decl.important });
            rtlDecls.push({ prop: mapped.rtl, value: decl.value, important: decl.important });
          }
        });

        if (ltrDecls.length > 0 && rule.selectors && rule.selectors.length > 0) {
          const mediaParent =
            rule.parent && rule.parent.type === 'atrule' && rule.parent.name === 'media'
              ? rule.parent.params
              : null;

          const makeDirSelectors = (dir) =>
            rule.selectors.map((sel) => {
              if (sel.startsWith(`html[dir="${dir}"]`) || sel.startsWith(`[dir="${dir}"]`)) {
                return sel;
              }
              return `html[dir="${dir}"] ${sel}`;
            });

          logicalFallbacks.push({
            mediaParent,
            ltrSelectors: makeDirSelectors('ltr'),
            rtlSelectors: makeDirSelectors('rtl'),
            ltrDecls,
            rtlDecls,
          });
        }
      });

      if (logicalFallbacks.length > 0) {
        const supportsRule = new AtRule({
          name: 'supports',
          params: 'not (inset-inline-start: 0)',
        });

        for (const entry of logicalFallbacks) {
          const ltrRule = new Rule({ selectors: entry.ltrSelectors });
          for (const d of entry.ltrDecls) {
            ltrRule.append(new Declaration(d));
          }
          const rtlRule = new Rule({ selectors: entry.rtlSelectors });
          for (const d of entry.rtlDecls) {
            rtlRule.append(new Declaration(d));
          }

          if (entry.mediaParent) {
            const mediaRule = new AtRule({ name: 'media', params: entry.mediaParent });
            mediaRule.append(ltrRule);
            mediaRule.append(rtlRule);
            supportsRule.append(mediaRule);
          } else {
            supportsRule.append(ltrRule);
            supportsRule.append(rtlRule);
          }
        }

        root.append(supportsRule);
      }

      // Safe flex-gap spacing for Chrome 60-65 (Android 8.0 WebView) and Chrome 30 (KitKat)
      if (flexGapFallbacks.length > 0) {
        const gapSupports = new AtRule({
          name: 'supports',
          params: 'not (row-gap: 1px)',
        });

        for (const { cls, value } of flexGapFallbacks) {
          const rowLtr = new Rule({
            selectors: [`.flex${cls} > * + *`, `.inline-flex${cls} > * + *`],
          });
          rowLtr.append(new Declaration({ prop: 'margin-left', value }));
          gapSupports.append(rowLtr);

          const rowRtl = new Rule({
            selectors: [
              `html[dir="rtl"] .flex${cls} > * + *`,
              `html[dir="rtl"] .inline-flex${cls} > * + *`,
            ],
          });
          rowRtl.append(new Declaration({ prop: 'margin-left', value: '0' }));
          rowRtl.append(new Declaration({ prop: 'margin-right', value }));
          gapSupports.append(rowRtl);

          const col = new Rule({
            selectors: [
              `.flex.flex-col${cls} > * + *`,
              `.inline-flex.flex-col${cls} > * + *`,
              `html[dir="rtl"] .flex.flex-col${cls} > * + *`,
              `html[dir="rtl"] .inline-flex.flex-col${cls} > * + *`,
            ],
          });
          col.append(new Declaration({ prop: 'margin-left', value: '0' }));
          col.append(new Declaration({ prop: 'margin-right', value: '0' }));
          col.append(new Declaration({ prop: 'margin-top', value }));
          gapSupports.append(col);
        }

        root.append(gapSupports);
      }
    },
  };
};
android8WebViewCompat.postcss = true;

export default {
  plugins: [
    tailwindcss(),
    android8WebViewCompat(),
    ...(isKitKatBuild ? [kitkatChrome30Plugin()] : []),
    autoprefixer({
      overrideBrowserslist: isKitKatBuild
        ? ['Android >= 4.4', 'Chrome >= 30']
        : ['Android >= 6', 'Chrome >= 60'],
    }),
  ],
};
