/**
 * Pure PostCSS helpers to flatten Tailwind CSS v3.4 output for
 * Android 4.4.2 KitKat stock WebView (Chromium 30 / 33).
 *
 * Chromium 30 lacks:
 * - CSS Custom Properties (--tw-*, var(...)) [Chrome 49+]
 * - CSS Color Level 4 space-separated rgb(r g b / a) [Chrome 66+]
 * - inset shorthand [Chrome 87+]
 * - overflow: clip [Chrome 90+]
 * - dvh / svh / lvh [Chrome 108+]
 * - :is() / :where() [Chrome 88+]
 * - flexbox gap [Chrome 84+]
 * - min() / max() / clamp() [Chrome 79+]
 */

const KNOWN_VARS = {
  '--font-sans':
    '"IBM Plex Sans Arabic", "Plus Jakarta Sans", "Droid Sans Arabic", "Noto Sans Arabic", sans-serif',
  '--font-mono': '"IBM Plex Mono", monospace',
  '--tw-border-spacing-x': '0',
  '--tw-border-spacing-y': '0',
  '--tw-translate-x': '0',
  '--tw-translate-y': '0',
  '--tw-rotate': '0',
  '--tw-skew-x': '0',
  '--tw-skew-y': '0',
  '--tw-scale-x': '1',
  '--tw-scale-y': '1',
  '--tw-pan-x': '',
  '--tw-pan-y': '',
  '--tw-pinch-zoom': '',
  '--tw-ring-inset': '',
  '--tw-ring-offset-width': '0px',
  '--tw-ring-offset-color': '#fff',
  '--tw-ring-color': 'rgba(59, 130, 246, 0.5)',
  '--tw-ring-offset-shadow': '0 0 rgba(0, 0, 0, 0)',
  '--tw-ring-shadow': '0 0 rgba(0, 0, 0, 0)',
  '--tw-shadow': '0 0 rgba(0, 0, 0, 0)',
  '--tw-shadow-colored': '0 0 rgba(0, 0, 0, 0)',
  '--tw-bg-opacity': '1',
  '--tw-text-opacity': '1',
  '--tw-border-opacity': '1',
  '--tw-divide-opacity': '1',
  '--tw-placeholder-opacity': '1',
  '--tw-ring-opacity': '1',
  '--tw-blur': '',
  '--tw-brightness': '',
  '--tw-contrast': '',
  '--tw-grayscale': '',
  '--tw-hue-rotate': '',
  '--tw-invert': '',
  '--tw-saturate': '',
  '--tw-sepia': '',
  '--tw-drop-shadow': '',
  '--tw-backdrop-blur': '',
  '--tw-backdrop-brightness': '',
  '--tw-backdrop-contrast': '',
  '--tw-backdrop-grayscale': '',
  '--tw-backdrop-hue-rotate': '',
  '--tw-backdrop-invert': '',
  '--tw-backdrop-opacity': '',
  '--tw-backdrop-saturate': '',
  '--tw-backdrop-sepia': '',
  '--tw-empty': '',
  '--tw-space-x-reverse': '0',
  '--tw-space-y-reverse': '0',
  '--tw-divide-x-reverse': '0',
  '--tw-divide-y-reverse': '0',
};

/**
 * Resolves var(--name, fallback) expressions iteratively using localVars then KNOWN_VARS.
 */
export function resolveCssVars(value, localVars = {}) {
  if (!value || !value.includes('var(')) return value;
  let result = value;
  let guard = 0;
  while (result.includes('var(') && guard < 10) {
    guard++;
    const next = replaceOutermostVar(result, (name, fallback) => {
      if (Object.prototype.hasOwnProperty.call(localVars, name)) {
        return localVars[name];
      }
      if (fallback !== null && fallback !== undefined) {
        return fallback.trim();
      }
      if (Object.prototype.hasOwnProperty.call(KNOWN_VARS, name)) {
        return KNOWN_VARS[name];
      }
      return '';
    });
    if (next === result) break;
    result = next;
  }
  return result.replace(/\s{2,}/g, ' ').trim();
}

function replaceOutermostVar(str, replacer) {
  let out = '';
  let i = 0;
  while (i < str.length) {
    const idx = str.indexOf('var(', i);
    if (idx === -1) {
      out += str.slice(i);
      break;
    }
    out += str.slice(i, idx);
    let depth = 1;
    let j = idx + 4;
    let commaIdx = -1;
    while (j < str.length && depth > 0) {
      const ch = str[j];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 1 && commaIdx === -1) commaIdx = j;
      j++;
    }
    if (depth !== 0) {
      out += str.slice(idx);
      break;
    }
    const innerEnd = j - 1;
    const varName = (commaIdx !== -1 ? str.slice(idx + 4, commaIdx) : str.slice(idx + 4, innerEnd)).trim();
    const fallback = commaIdx !== -1 ? str.slice(commaIdx + 1, innerEnd) : null;
    out += replacer(varName, fallback);
    i = j;
  }
  return out;
}

/**
 * Converts CSS Color Level 4 rgb(r g b / a) and rgb(r g b) to Chrome 30 rgba(r, g, b, a) / rgb(r, g, b).
 * Also converts #rgba / #rrggbbaa 4/8-digit hex colors (Chrome 62+) into rgba(...).
 */
export function normalizeColorsForChrome30(value) {
  if (!value) return value;
  let out = value;

  // rgb(15 23 42 / 0.5) or rgb(15 23 42 / 50%) or rgb(15 23 42)
  out = out.replace(
    /rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/gi,
    (_m, r, g, b, a) => {
      if (a === undefined) {
        return `rgb(${r}, ${g}, ${b})`;
      }
      const alpha = a.endsWith('%') ? +(parseFloat(a) / 100).toFixed(4) : parseFloat(a);
      return `rgba(${r}, ${g}, ${b}, ${isNaN(alpha) ? 1 : alpha})`;
    }
  );

  // hsl(220 90% 56% / 0.5) -> hsla(220, 90%, 56%, 0.5)
  out = out.replace(
    /hsla?\(\s*([\d.]+(?:deg)?)\s+([\d.]+%)\s+([\d.]+%)(?:\s*\/\s*([\d.]+%?))?\s*\)/gi,
    (_m, h, s, l, a) => {
      const hue = h.replace(/deg$/i, '');
      if (a === undefined) {
        return `hsl(${hue}, ${s}, ${l})`;
      }
      const alpha = a.endsWith('%') ? +(parseFloat(a) / 100).toFixed(4) : parseFloat(a);
      return `hsla(${hue}, ${s}, ${l}, ${isNaN(alpha) ? 1 : alpha})`;
    }
  );

  // 8-digit hex #rrggbbaa -> rgba(r, g, b, a)
  out = out.replace(/#([0-9a-fA-F]{8})\b/g, (_m, hex) => {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = +(parseInt(hex.slice(6, 8), 16) / 255).toFixed(3);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  });

  // 4-digit hex #rgba -> rgba(r, g, b, a)
  out = out.replace(/#([0-9a-fA-F]{4})\b/g, (_m, hex) => {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    const a = +(parseInt(hex[3] + hex[3], 16) / 255).toFixed(3);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  });

  return out;
}

/**
 * Expands CSS `inset` shorthand to physical top/right/bottom/left properties.
 */
export function expandInsetShorthand(value) {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
  }
  if (parts.length === 2) {
    return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
  }
  if (parts.length === 3) {
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
  }
  if (parts.length >= 4) {
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
  }
  return null;
}

/**
 * Cleans Tailwind box-shadow values that contain empty commas or leading zeros after var removal.
 */
export function cleanBoxShadow(value) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      const seg = value.slice(start, i).trim();
      if (seg && seg !== '0 0 #0000' && seg !== '0 0 rgba(0, 0, 0, 0)') {
        parts.push(seg);
      }
      start = i + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (tail && tail !== '0 0 #0000' && tail !== '0 0 rgba(0, 0, 0, 0)') {
    parts.push(tail);
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

/**
 * Cleans empty transform fragments after --tw-* variable substitution.
 */
export function cleanTransform(value) {
  const cleaned = value
    .replace(/translate\(\s*,\s*\)/g, '')
    .replace(/skewX\(\s*\)/g, '')
    .replace(/skewY\(\s*\)/g, '')
    .replace(/rotate\(\s*\)/g, '')
    .replace(/scaleX\(\s*\)/g, '')
    .replace(/scaleY\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'none';
}

/**
 * PostCSS plugin that strips CSS custom properties, Level 4 colors, inset,
 * backdrop-filter var syntax, and modern pseudo-classes for Chrome 30.
 */
export const kitkatChrome30Plugin = () => ({
  postcssPlugin: 'kitkat-chrome30-flatten',
  Once(root, { Declaration, Rule }) {
    // 1. Strip @property and @layer wrappers if any appear
    root.walkAtRules((atRule) => {
      if (atRule.name === 'property') {
        atRule.remove();
      } else if (atRule.name === 'layer') {
        if (atRule.nodes && atRule.nodes.length > 0) {
          atRule.replaceWith(atRule.nodes);
        } else {
          atRule.remove();
        }
      }
    });

    // 2. Collect rule-local custom props, expand shorthands, flatten vars & colors
    root.walkRules((rule) => {
      // Skip Tailwind's global --tw-* reset block
      const localVars = {};
      rule.walkDecls((decl) => {
        if (decl.prop.startsWith('--')) {
          localVars[decl.prop] = normalizeColorsForChrome30(decl.value);
        }
      });

      // Handle `space-x-*` / `space-y-*` reverse vars
      rule.walkDecls((decl) => {
        if (decl.prop.startsWith('--')) {
          decl.remove();
          return;
        }

        // Convert dvh/svh/lvh directly to vh
        if (/\d(?:\.\d+)?(?:dvh|svh|lvh)\b/.test(decl.value)) {
          decl.value = decl.value.replace(/\b(\d+(?:\.\d+)?)(?:dvh|svh|lvh)\b/g, '$1vh');
        }

        // Convert overflow: clip directly to hidden
        if (decl.prop === 'overflow' && decl.value.trim() === 'clip') {
          decl.value = 'hidden';
        }

        // Flatten var(...) expressions
        if (decl.value.includes('var(')) {
          decl.value = resolveCssVars(decl.value, localVars);
        }

        // Normalize Level 4 rgb/hsl & 4/8-digit hex colors
        decl.value = normalizeColorsForChrome30(decl.value);

        // Clean Tailwind compound box-shadow
        if (decl.prop === 'box-shadow') {
          decl.value = cleanBoxShadow(decl.value);
        }

        // Clean Tailwind compound transform & drop empty functions
        if (decl.prop === 'transform') {
          decl.value = cleanTransform(decl.value);
        }

        // Clean empty filter / backdrop-filter rules
        if (
          (decl.prop === 'filter' || decl.prop === 'backdrop-filter' || decl.prop === '-webkit-backdrop-filter') &&
          (!decl.value.trim() || decl.value.includes('()'))
        ) {
          decl.remove();
          return;
        }

        // Expand `inset` shorthand
        if (decl.prop === 'inset') {
          const expanded = expandInsetShorthand(decl.value);
          if (expanded) {
            decl.cloneBefore({ prop: 'top', value: expanded.top });
            decl.cloneBefore({ prop: 'right', value: expanded.right });
            decl.cloneBefore({ prop: 'bottom', value: expanded.bottom });
            decl.cloneBefore({ prop: 'left', value: expanded.left });
            decl.remove();
            return;
          }
        }

        // Replace `calc(X * calc(1 - 0))` remnants from space-x / space-y utilities
        if (decl.value.includes('calc(') && decl.value.includes('1 - 0')) {
          decl.value = decl.value
            .replace(/calc\(\s*([^)]+?)\s*\*\s*calc\(\s*1\s*-\s*0\s*\)\s*\)/g, '$1')
            .replace(/calc\(\s*([^)]+?)\s*\*\s*0\s*\)/g, '0px');
        }
        if (decl.value.includes('calc(') && /calc\(\s*0\s*\*\s*/.test(decl.value)) {
          decl.value = decl.value.replace(/calc\(\s*0\s*\*\s*[^)]+\)/g, '0px');
        }

        // Convert logical properties directly to physical LTR/RTL rules (no @supports wrapper needed)
        if (decl.prop === 'inset-x') {
          decl.cloneBefore({ prop: 'left', value: decl.value });
          decl.cloneBefore({ prop: 'right', value: decl.value });
          decl.remove();
        } else if (decl.prop === 'pointer-events' || decl.prop === 'appearance') {
          // Keep as-is; autoprefixer handles -webkit-appearance
        }

        // Drop Tailwind focus-visible / color-mix / oklch declarations if any leak
        if (
          decl.value.includes('oklch(') ||
          decl.value.includes('color-mix(') ||
          decl.value.includes('env(')
        ) {
          if (decl.value.includes('env(')) {
            decl.value = decl.value.replace(/env\([^)]+,\s*([^)]+)\)/g, '$1').replace(/env\([^)]+\)/g, '0px');
          } else {
            decl.remove();
          }
        }
      });

      // Emit static transform when only --tw-translate-*/scale-*/rotate were defined on the rule
      const hasTransformProp = rule.nodes && rule.nodes.some((n) => n.type === 'decl' && n.prop === 'transform');
      if (!hasTransformProp) {
        const tx = localVars['--tw-translate-x'];
        const ty = localVars['--tw-translate-y'];
        const rot = localVars['--tw-rotate'];
        const sx = localVars['--tw-scale-x'];
        const sy = localVars['--tw-scale-y'];
        const parts = [];
        if (tx !== undefined || ty !== undefined) {
          parts.push(`translate(${tx || '0px'}, ${ty || '0px'})`);
        }
        if (rot !== undefined) {
          parts.push(`rotate(${rot})`);
        }
        if (sx !== undefined || sy !== undefined) {
          parts.push(`scale(${sx || '1'}, ${sy || '1'})`);
        }
        if (parts.length > 0) {
          const val = parts.join(' ');
          rule.append(new Declaration({ prop: '-webkit-transform', value: val }));
          rule.append(new Declaration({ prop: 'transform', value: val }));
        }
      }

      // Remove empty rules left after stripping --tw-* only rules (e.g. *, ::before, ::after)
      if (!rule.nodes || rule.nodes.length === 0) {
        rule.remove();
      }
    });

    // 3. Unwrap @supports not (row-gap: 1px) and @supports not (inset-inline-start: 0)
    // so Chrome 30 always applies physical RTL/LTR and flex-gap margin fallbacks unconditionally.
    root.walkAtRules('supports', (atRule) => {
      const p = String(atRule.params);
      if (p.includes('inset-inline-start') || p.includes('row-gap')) {
        if (atRule.nodes && atRule.nodes.length > 0) {
          atRule.replaceWith(atRule.nodes);
        } else {
          atRule.remove();
        }
      }
    });

    // 4. Clean logical properties left outside @supports (already duplicated inside LTR/RTL)
    const logicalProps = new Set([
      'inset-inline-start',
      'inset-inline-end',
      'margin-inline-start',
      'margin-inline-end',
      'padding-inline-start',
      'padding-inline-end',
      'border-inline-start-width',
      'border-inline-end-width',
      'border-inline-start-color',
      'border-inline-end-color',
      'border-inline-start-style',
      'border-inline-end-style',
      'border-start-start-radius',
      'border-start-end-radius',
      'border-end-start-radius',
      'border-end-end-radius',
    ]);
    root.walkDecls((decl) => {
      if (logicalProps.has(decl.prop)) {
        decl.remove();
      }
    });

    // 5. Remove empty @media blocks left after cleaning
    root.walkAtRules('media', (atRule) => {
      if (!atRule.nodes || atRule.nodes.length === 0) {
        atRule.remove();
      }
    });

    // 6. Replace `color: inherit` opacity edge cases and inject a safe baseline rule
    const baseRule = new Rule({ selector: 'html, body' });
    baseRule.append(new Declaration({ prop: 'font-family', value: KNOWN_VARS['--font-sans'] }));
    root.prepend(baseRule);
  },
});
kitkatChrome30Plugin.postcss = true;
