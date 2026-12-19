/**
 * Targeted runtime polyfills for Android 4.4.2 KitKat (Chromium 30/33)
 * and Android 8.0 stock WebView (Chrome ~58-61) without requiring any
 * Google Play Services or WebView updates.
 * Must be imported FIRST in src/main.tsx.
 */

const g: any =
  typeof globalThis !== 'undefined'
    ? globalThis
    : typeof window !== 'undefined'
      ? window
      : typeof self !== 'undefined'
        ? self
        : {};

if (typeof g.globalThis === 'undefined') {
  g.globalThis = g;
}

// Object.assign (Chrome 45+)
if (typeof Object.assign !== 'function') {
  Object.defineProperty(Object, 'assign', {
    value: function (target: any) {
      if (target == null) {
        throw new TypeError('Cannot convert undefined or null to object');
      }
      const to = Object(target);
      for (let i = 1; i < arguments.length; i++) {
        const nextSource = arguments[i];
        if (nextSource != null) {
          for (const nextKey in nextSource) {
            if (Object.prototype.hasOwnProperty.call(nextSource, nextKey)) {
              to[nextKey] = nextSource[nextKey];
            }
          }
        }
      }
      return to;
    },
    configurable: true,
    writable: true,
  });
}

// Object.hasOwn (Chrome 93+)
if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    value: function (obj: object, prop: PropertyKey) {
      return Object.prototype.hasOwnProperty.call(obj, prop);
    },
    configurable: true,
    writable: true,
  });
}

// Object.values (Chrome 54+)
if (typeof Object.values !== 'function') {
  Object.defineProperty(Object, 'values', {
    value: function (obj: Record<string, any>) {
      const keys = Object.keys(obj);
      const out: any[] = [];
      for (let i = 0; i < keys.length; i++) {
        out.push(obj[keys[i]]);
      }
      return out;
    },
    configurable: true,
    writable: true,
  });
}

// Object.entries (Chrome 54+)
if (typeof Object.entries !== 'function') {
  Object.defineProperty(Object, 'entries', {
    value: function (obj: Record<string, any>) {
      const keys = Object.keys(obj);
      const out: Array<[string, any]> = [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        out.push([k, obj[k]]);
      }
      return out;
    },
    configurable: true,
    writable: true,
  });
}

// Object.fromEntries (Chrome 73+)
if (typeof Object.fromEntries !== 'function') {
  Object.defineProperty(Object, 'fromEntries', {
    value: function (entries: Iterable<readonly [PropertyKey, any]>) {
      const obj: Record<PropertyKey, any> = {};
      const arr = Array.isArray(entries) ? entries : Array.from ? Array.from(entries) : [];
      for (let i = 0; i < arr.length; i++) {
        const pair = arr[i];
        if (pair != null) {
          obj[pair[0]] = pair[1];
        }
      }
      return obj;
    },
    configurable: true,
    writable: true,
  });
}

// Number.isNaN / isFinite / isInteger (Chrome 34+)
if (typeof Number.isNaN !== 'function') {
  Number.isNaN = function (value: any): boolean {
    return typeof value === 'number' && isNaN(value);
  };
}
if (typeof Number.isFinite !== 'function') {
  Number.isFinite = function (value: any): boolean {
    return typeof value === 'number' && isFinite(value);
  };
}
if (typeof Number.isInteger !== 'function') {
  Number.isInteger = function (value: any): boolean {
    return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
  };
}

// Math.trunc / Math.sign / Math.hypot (Chrome 38+)
if (typeof Math.trunc !== 'function') {
  Math.trunc = function (x: number): number {
    const n = Number(x);
    if (isNaN(n)) return NaN;
    return n < 0 ? Math.ceil(n) : Math.floor(n);
  };
}
if (typeof Math.sign !== 'function') {
  Math.sign = function (x: number): number {
    const n = Number(x);
    if (n === 0 || isNaN(n)) return n;
    return n > 0 ? 1 : -1;
  };
}
if (typeof Math.hypot !== 'function') {
  Math.hypot = function () {
    let y = 0;
    for (let i = 0; i < arguments.length; i++) {
      const v = Number(arguments[i]);
      y += v * v;
    }
    return Math.sqrt(y);
  };
}

// Array.from (Chrome 45+)
if (typeof Array.from !== 'function') {
  Object.defineProperty(Array, 'from', {
    value: function (arrayLike: any, mapFn?: (v: any, k: number) => any, thisArg?: any) {
      if (arrayLike == null) {
        throw new TypeError('Array.from requires an array-like object');
      }
      const out: any[] = [];
      if (typeof arrayLike.length === 'number') {
        const len = Math.max(0, Math.floor(arrayLike.length));
        for (let i = 0; i < len; i++) {
          const val = arrayLike[i];
          out.push(mapFn ? mapFn.call(thisArg, val, i) : val);
        }
      } else if (typeof Symbol !== 'undefined' && arrayLike[Symbol.iterator]) {
        const iter = arrayLike[Symbol.iterator]();
        let step = iter.next();
        let i = 0;
        while (!step.done) {
          out.push(mapFn ? mapFn.call(thisArg, step.value, i) : step.value);
          i++;
          step = iter.next();
        }
      }
      return out;
    },
    configurable: true,
    writable: true,
  });
}

// Array.prototype.includes (Chrome 47+)
if (typeof Array.prototype.includes !== 'function') {
  Object.defineProperty(Array.prototype, 'includes', {
    value: function (searchElement: any, fromIndex?: number) {
      const len = this.length >>> 0;
      if (len === 0) return false;
      const n = Math.trunc(Number(fromIndex) || 0);
      let k = n >= 0 ? n : Math.max(len + n, 0);
      while (k < len) {
        const cur = this[k];
        if (cur === searchElement || (cur !== cur && searchElement !== searchElement)) {
          return true;
        }
        k++;
      }
      return false;
    },
    configurable: true,
    writable: true,
  });
}

// Array.prototype.find / findIndex (Chrome 45+)
if (typeof Array.prototype.find !== 'function') {
  Object.defineProperty(Array.prototype, 'find', {
    value: function (predicate: (v: any, i: number, arr: any[]) => any, thisArg?: any) {
      for (let i = 0; i < this.length; i++) {
        if (predicate.call(thisArg, this[i], i, this)) {
          return this[i];
        }
      }
      return undefined;
    },
    configurable: true,
    writable: true,
  });
}
if (typeof Array.prototype.findIndex !== 'function') {
  Object.defineProperty(Array.prototype, 'findIndex', {
    value: function (predicate: (v: any, i: number, arr: any[]) => any, thisArg?: any) {
      for (let i = 0; i < this.length; i++) {
        if (predicate.call(thisArg, this[i], i, this)) {
          return i;
        }
      }
      return -1;
    },
    configurable: true,
    writable: true,
  });
}

// Array.prototype.at (Chrome 92+)
if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: function (n: number) {
      const len = this.length >>> 0;
      let idx = Math.trunc(n) || 0;
      if (idx < 0) idx += len;
      if (idx < 0 || idx >= len) return undefined;
      return this[idx];
    },
    configurable: true,
    writable: true,
  });
}

// Array.prototype.fill (Chrome 45+)
if (typeof Array.prototype.fill !== 'function') {
  Object.defineProperty(Array.prototype, 'fill', {
    value: function (value: any, start?: number, end?: number) {
      const len = this.length >>> 0;
      const s = (start as number) >> 0;
      const e = end === undefined ? len : end >> 0;
      let k = s < 0 ? Math.max(len + s, 0) : Math.min(s, len);
      const finalIdx = e < 0 ? Math.max(len + e, 0) : Math.min(e, len);
      while (k < finalIdx) {
        this[k] = value;
        k++;
      }
      return this;
    },
    configurable: true,
    writable: true,
  });
}

// TypedArray.prototype.fill / slice / at (Chrome 45-92 / missing on KitKat Chromium 30; used by PDF.js)
const typedArrayConstructors: Array<any> = [
  g.Int8Array,
  g.Uint8Array,
  g.Uint8ClampedArray,
  g.Int16Array,
  g.Uint16Array,
  g.Int32Array,
  g.Uint32Array,
  g.Float32Array,
  g.Float64Array,
];
for (let ti = 0; ti < typedArrayConstructors.length; ti++) {
  const TACtor = typedArrayConstructors[ti];
  if (typeof TACtor !== 'function' || !TACtor.prototype) continue;
  if (typeof TACtor.prototype.fill !== 'function') {
    Object.defineProperty(TACtor.prototype, 'fill', {
      value: function (value: number, start?: number, end?: number) {
        const len = this.length >>> 0;
        const s = (start as number) >> 0;
        const e = end === undefined ? len : end >> 0;
        let k = s < 0 ? Math.max(len + s, 0) : Math.min(s, len);
        const finalIdx = e < 0 ? Math.max(len + e, 0) : Math.min(e, len);
        while (k < finalIdx) {
          this[k] = value;
          k++;
        }
        return this;
      },
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  if (typeof TACtor.prototype.at !== 'function') {
    Object.defineProperty(TACtor.prototype, 'at', {
      value: function (n: number) {
        const len = this.length >>> 0;
        let idx = Math.trunc(n) || 0;
        if (idx < 0) idx += len;
        if (idx < 0 || idx >= len) return undefined;
        return this[idx];
      },
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  if (typeof TACtor.prototype.slice !== 'function') {
    Object.defineProperty(TACtor.prototype, 'slice', {
      value: function (start?: number, end?: number) {
        const len = this.length;
        const s =
          start === undefined ? 0 : start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
        const e = end === undefined ? len : end < 0 ? Math.max(len + end, 0) : Math.min(end, len);
        const outLen = Math.max(0, e - s);
        const out = new TACtor(outLen);
        for (let i = 0; i < outLen; i++) {
          out[i] = this[s + i];
        }
        return out;
      },
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
}

// String.prototype.includes / startsWith / endsWith / repeat / padStart / padEnd (Chrome 41-57+)
if (typeof String.prototype.includes !== 'function') {
  Object.defineProperty(String.prototype, 'includes', {
    value: function (search: string, start?: number) {
      return String(this).indexOf(String(search), Number(start) || 0) !== -1;
    },
    configurable: true,
    writable: true,
  });
}
if (typeof String.prototype.startsWith !== 'function') {
  Object.defineProperty(String.prototype, 'startsWith', {
    value: function (search: string, pos?: number) {
      const str = String(this);
      const start = Math.max(0, Math.floor(Number(pos) || 0));
      return str.substring(start, start + String(search).length) === String(search);
    },
    configurable: true,
    writable: true,
  });
}
if (typeof String.prototype.endsWith !== 'function') {
  Object.defineProperty(String.prototype, 'endsWith', {
    value: function (search: string, thisLen?: number) {
      const str = String(this);
      const s = String(search);
      const len = thisLen === undefined || thisLen > str.length ? str.length : Math.floor(thisLen);
      return str.substring(len - s.length, len) === s;
    },
    configurable: true,
    writable: true,
  });
}
if (typeof String.prototype.repeat !== 'function') {
  Object.defineProperty(String.prototype, 'repeat', {
    value: function (count: number) {
      const str = String(this);
      let n = Math.floor(Number(count) || 0);
      if (n <= 0 || str.length === 0) return '';
      let out = '';
      for (let i = 0; i < n; i++) out += str;
      return out;
    },
    configurable: true,
    writable: true,
  });
}
if (typeof String.prototype.padStart !== 'function') {
  Object.defineProperty(String.prototype, 'padStart', {
    value: function (targetLength: number, padString?: string) {
      const str = String(this);
      let len = Math.floor(Number(targetLength) || 0);
      if (str.length >= len) return str;
      len -= str.length;
      let pad = padString === undefined ? ' ' : String(padString);
      if (pad.length === 0) return str;
      while (pad.length < len) pad += pad;
      return pad.slice(0, len) + str;
    },
    configurable: true,
    writable: true,
  });
}
if (typeof String.prototype.padEnd !== 'function') {
  Object.defineProperty(String.prototype, 'padEnd', {
    value: function (targetLength: number, padString?: string) {
      const str = String(this);
      let len = Math.floor(Number(targetLength) || 0);
      if (str.length >= len) return str;
      len -= str.length;
      let pad = padString === undefined ? ' ' : String(padString);
      if (pad.length === 0) return str;
      while (pad.length < len) pad += pad;
      return str + pad.slice(0, len);
    },
    configurable: true,
    writable: true,
  });
}

// String.prototype.replaceAll (Chrome 85+)
if (typeof String.prototype.replaceAll !== 'function') {
  Object.defineProperty(String.prototype, 'replaceAll', {
    value: function (search: string | RegExp, replacement: string | ((...args: any[]) => string)) {
      const str = String(this);
      if (search instanceof RegExp) {
        if (!search.global) {
          throw new TypeError('replaceAll must be called with a global RegExp');
        }
        return str.replace(search, replacement as any);
      }
      return str.split(String(search)).join(String(replacement));
    },
    configurable: true,
    writable: true,
  });
}

// String.prototype.at (Chrome 92+)
if (typeof String.prototype.at !== 'function') {
  Object.defineProperty(String.prototype, 'at', {
    value: function (n: number) {
      const str = String(this);
      let idx = Math.trunc(n) || 0;
      if (idx < 0) idx += str.length;
      if (idx < 0 || idx >= str.length) return undefined;
      return str.charAt(idx);
    },
    configurable: true,
    writable: true,
  });
}

// Promise.prototype.finally (Chrome 63+)
if (typeof Promise !== 'undefined' && typeof Promise.prototype.finally !== 'function') {
  Object.defineProperty(Promise.prototype, 'finally', {
    value: function (callback: (() => any) | undefined) {
      const P = this.constructor;
      return this.then(
        (value: any) => P.resolve(callback ? callback() : undefined).then(() => value),
        (reason: any) =>
          P.resolve(callback ? callback() : undefined).then(() => {
            throw reason;
          })
      );
    },
    configurable: true,
    writable: true,
  });
}

// Promise.allSettled (Chrome 76+)
if (typeof Promise !== 'undefined' && typeof (Promise as any).allSettled !== 'function') {
  (Promise as any).allSettled = function (promises: Iterable<any>) {
    return Promise.all(
      Array.from(promises, (p) =>
        Promise.resolve(p).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        )
      )
    );
  };
}

// Promise.withResolvers (Chrome 119+)
if (typeof Promise !== 'undefined' && typeof (Promise as any).withResolvers !== 'function') {
  (Promise as any).withResolvers = function () {
    let resolve!: (value: any) => void;
    let reject!: (reason?: any) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

// queueMicrotask (Chrome 71+)
if (typeof g.queueMicrotask !== 'function') {
  g.queueMicrotask = function (cb: () => void) {
    Promise.resolve()
      .then(cb)
      .catch((err) => {
        setTimeout(() => {
          throw err;
        }, 0);
      });
  };
}

// structuredClone fallback (Chrome 98+)
if (typeof g.structuredClone !== 'function') {
  g.structuredClone = function (value: any) {
    if (value === undefined) return undefined;
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (value instanceof ArrayBuffer) return value.slice(0);
    return JSON.parse(JSON.stringify(value));
  };
}

// URLSearchParams polyfill (Chrome 49+ / missing on KitKat Chromium 30)
if (typeof g.URLSearchParams === 'undefined') {
  class PolyfillURLSearchParams {
    private pairs: Array<[string, string]> = [];

    constructor(init?: string | Record<string, string> | Array<[string, string]>) {
      if (!init) return;
      if (typeof init === 'string') {
        const clean = init.charAt(0) === '?' ? init.slice(1) : init;
        if (clean.length > 0) {
          const parts = clean.split('&');
          for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            if (!p) continue;
            const eqIdx = p.indexOf('=');
            const rawKey = eqIdx >= 0 ? p.slice(0, eqIdx) : p;
            const rawVal = eqIdx >= 0 ? p.slice(eqIdx + 1) : '';
            this.pairs.push([
              decodeURIComponent(rawKey.replace(/\+/g, ' ')),
              decodeURIComponent(rawVal.replace(/\+/g, ' ')),
            ]);
          }
        }
      } else if (Array.isArray(init)) {
        for (let i = 0; i < init.length; i++) {
          this.pairs.push([String(init[i][0]), String(init[i][1])]);
        }
      } else {
        const keys = Object.keys(init);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          this.pairs.push([k, String(init[k])]);
        }
      }
    }

    append(name: string, value: string) {
      this.pairs.push([String(name), String(value)]);
    }
    delete(name: string) {
      const target = String(name);
      this.pairs = this.pairs.filter((p) => p[0] !== target);
    }
    get(name: string): string | null {
      const target = String(name);
      for (let i = 0; i < this.pairs.length; i++) {
        if (this.pairs[i][0] === target) return this.pairs[i][1];
      }
      return null;
    }
    getAll(name: string): string[] {
      const target = String(name);
      const out: string[] = [];
      for (let i = 0; i < this.pairs.length; i++) {
        if (this.pairs[i][0] === target) out.push(this.pairs[i][1]);
      }
      return out;
    }
    has(name: string): boolean {
      return this.get(name) !== null;
    }
    set(name: string, value: string) {
      const target = String(name);
      let found = false;
      const next: Array<[string, string]> = [];
      for (let i = 0; i < this.pairs.length; i++) {
        if (this.pairs[i][0] === target) {
          if (!found) {
            next.push([target, String(value)]);
            found = true;
          }
        } else {
          next.push(this.pairs[i]);
        }
      }
      if (!found) next.push([target, String(value)]);
      this.pairs = next;
    }
    forEach(cb: (value: string, key: string) => void) {
      for (let i = 0; i < this.pairs.length; i++) {
        cb(this.pairs[i][1], this.pairs[i][0]);
      }
    }
    toString(): string {
      const out: string[] = [];
      for (let i = 0; i < this.pairs.length; i++) {
        out.push(
          encodeURIComponent(this.pairs[i][0]) + '=' + encodeURIComponent(this.pairs[i][1])
        );
      }
      return out.join('&');
    }
  }
  g.URLSearchParams = PolyfillURLSearchParams;
}

// TextDecoder / TextEncoder UTF-8 polyfill (Chrome 38+ / missing on KitKat Chromium 30)
if (typeof g.TextDecoder === 'undefined') {
  class PolyfillTextDecoder {
    decode(input?: ArrayBufferView | ArrayBuffer): string {
      if (!input) return '';
      const bytes =
        input instanceof Uint8Array
          ? input
          : ArrayBuffer.isView(input)
            ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
            : new Uint8Array(input);
      let out = '';
      let i = 0;
      while (i < bytes.length) {
        const b1 = bytes[i++];
        if (b1 < 0x80) {
          out += String.fromCharCode(b1);
        } else if (b1 >= 0xc0 && b1 < 0xe0) {
          const b2 = bytes[i++];
          out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
        } else if (b1 >= 0xe0 && b1 < 0xf0) {
          const b2 = bytes[i++];
          const b3 = bytes[i++];
          out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
        } else {
          const b2 = bytes[i++];
          const b3 = bytes[i++];
          const b4 = bytes[i++];
          const codePoint =
            (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) -
            0x10000;
          out += String.fromCharCode(0xd800 + (codePoint >> 10), 0xdc00 + (codePoint & 0x3ff));
        }
      }
      return out;
    }
  }
  g.TextDecoder = PolyfillTextDecoder;
}

if (typeof g.TextEncoder === 'undefined') {
  class PolyfillTextEncoder {
    encode(str = ''): Uint8Array {
      const out: number[] = [];
      for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i);
        if (code < 0x80) {
          out.push(code);
        } else if (code < 0x800) {
          out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
          const low = str.charCodeAt(++i);
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          out.push(
            0xf0 | (code >> 18),
            0x80 | ((code >> 12) & 0x3f),
            0x80 | ((code >> 6) & 0x3f),
            0x80 | (code & 0x3f)
          );
        } else {
          out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
      }
      return new Uint8Array(out);
    }
  }
  g.TextEncoder = PolyfillTextEncoder;
}

// HTMLCanvasElement.prototype.toBlob polyfill (Chrome 50+ / CRITICAL for KitKat Chromium 30!)
if (typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.toBlob !== 'function') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    value: function (callback: (blob: Blob | null) => void, type?: string, quality?: number) {
      const selfCanvas = this as HTMLCanvasElement;
      setTimeout(() => {
        try {
          const mime = type || 'image/png';
          const dataUrl =
            quality !== undefined ? selfCanvas.toDataURL(mime, quality) : selfCanvas.toDataURL(mime);
          const commaIdx = dataUrl.indexOf(',');
          const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
          const mimeMatch = header.match(/data:([^;]+)/);
          const actualMime = mimeMatch ? mimeMatch[1] : mime;
          const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          const bin = atob(b64);
          const len = bin.length;
          const bytes = new Uint8Array(len);
          for (let i = 0; i < len; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          callback(new Blob([bytes.buffer], { type: actualMime }));
        } catch {
          callback(null);
        }
      }, 0);
    },
    configurable: true,
    writable: true,
  });
}

// Blob.prototype.arrayBuffer & Blob.prototype.text (Chrome 76+)
if (typeof Blob !== 'undefined') {
  if (typeof (Blob.prototype as any).arrayBuffer !== 'function') {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: function () {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error || new Error('Failed to read Blob as ArrayBuffer'));
          reader.readAsArrayBuffer(this);
        });
      },
      configurable: true,
      writable: true,
    });
  }
  if (typeof (Blob.prototype as any).text !== 'function') {
    Object.defineProperty(Blob.prototype, 'text', {
      value: function () {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error('Failed to read Blob as text'));
          reader.readAsText(this);
        });
      },
      configurable: true,
      writable: true,
    });
  }
}

// AbortController / AbortSignal minimal polyfill (Chrome 66+)
if (typeof g.AbortController === 'undefined') {
  class PolyfillAbortSignal {
    aborted = false;
    reason: any = undefined;
    onabort: ((ev: any) => void) | null = null;
    private listeners: Array<{
      type: string;
      listener: (ev: any) => void;
      once?: boolean;
    }> = [];

    addEventListener(type: string, listener: (ev: any) => void, options?: { once?: boolean } | boolean) {
      if (type !== 'abort' || typeof listener !== 'function') return;
      const once = typeof options === 'object' && Boolean(options?.once);
      this.listeners.push({ type, listener, once });
    }

    removeEventListener(type: string, listener: (ev: any) => void) {
      this.listeners = this.listeners.filter((l) => !(l.type === type && l.listener === listener));
    }

    dispatchEvent(event: any) {
      if (typeof this.onabort === 'function') {
        this.onabort(event);
      }
      const copy = this.listeners.slice();
      for (let i = 0; i < copy.length; i++) {
        const entry = copy[i];
        if (entry.type === 'abort') {
          entry.listener(event);
          if (entry.once) {
            this.removeEventListener(entry.type, entry.listener);
          }
        }
      }
      return true;
    }
  }

  class PolyfillAbortController {
    signal: PolyfillAbortSignal;
    constructor() {
      this.signal = new PolyfillAbortSignal();
    }
    abort(reason?: any) {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      this.signal.reason = reason;
      this.signal.dispatchEvent({ type: 'abort' });
    }
  }

  g.AbortSignal = PolyfillAbortSignal;
  g.AbortController = PolyfillAbortController;
}

// ResizeObserver minimal fallback (Chrome 64+ / missing on KitKat Chromium 30)
if (typeof g.ResizeObserver === 'undefined') {
  class PolyfillResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  g.ResizeObserver = PolyfillResizeObserver;
}

// DOM helpers (Chrome 23-51+)
if (typeof NodeList !== 'undefined' && typeof (NodeList.prototype as any).forEach !== 'function') {
  (NodeList.prototype as any).forEach = Array.prototype.forEach;
}

if (typeof Element !== 'undefined') {
  if (typeof (Element.prototype as any).matches !== 'function') {
    (Element.prototype as any).matches =
      (Element.prototype as any).webkitMatchesSelector ||
      (Element.prototype as any).msMatchesSelector ||
      function () {
        return false;
      };
  }
  if (typeof (Element.prototype as any).closest !== 'function') {
    (Element.prototype as any).closest = function (selector: string) {
      let el: Element | null = this;
      while (el && el.nodeType === 1) {
        if ((el as any).matches(selector)) return el;
        el = el.parentElement || (el.parentNode as Element | null);
      }
      return null;
    };
  }
  if (typeof (Element.prototype as any).remove !== 'function') {
    (Element.prototype as any).remove = function () {
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    };
  }
  if (typeof (Element.prototype as any).replaceChildren !== 'function') {
    Object.defineProperty(Element.prototype, 'replaceChildren', {
      value: function (...nodes: Array<Node | string>) {
        while (this.firstChild) {
          this.removeChild(this.firstChild);
        }
        for (let i = 0; i < nodes.length; i++) {
          const node = nodes[i];
          this.appendChild(typeof node === 'string' ? document.createTextNode(node) : node);
        }
      },
      configurable: true,
      writable: true,
    });
  }
  if (typeof (Element.prototype as any).setPointerCapture !== 'function') {
    (Element.prototype as any).setPointerCapture = function () {};
  }
  if (typeof (Element.prototype as any).releasePointerCapture !== 'function') {
    (Element.prototype as any).releasePointerCapture = function () {};
  }
  if (typeof (Element.prototype as any).hasPointerCapture !== 'function') {
    (Element.prototype as any).hasPointerCapture = function () {
      return false;
    };
  }
}

// requestAnimationFrame fallback for older Android WebViews
if (typeof window !== 'undefined' && typeof window.requestAnimationFrame !== 'function') {
  const w = window as any;
  window.requestAnimationFrame =
    w.webkitRequestAnimationFrame ||
    function (cb: FrameRequestCallback) {
      return window.setTimeout(() => cb(Date.now()), 16);
    };
  window.cancelAnimationFrame =
    w.webkitCancelAnimationFrame ||
    function (id: number) {
      window.clearTimeout(id);
    };
}

// Safe DOMException constructor fallback for older WebViews
try {
  new DOMException('test', 'AbortError');
} catch {
  const OriginalDOMException = g.DOMException;
  g.DOMException = function (message?: string, name?: string) {
    const err = new Error(message || '') as any;
    err.name = name || 'Error';
    if (OriginalDOMException && OriginalDOMException.prototype) {
      Object.setPrototypeOf(err, OriginalDOMException.prototype);
    }
    return err;
  };
}

// PointerEvent + Touch/Mouse -> Pointer bridge for Android 4.4.2 KitKat (Chromium 30/33)
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof (window as any).PointerEvent === 'undefined') {
  const createSyntheticPointerEvent = (
    type: string,
    src: {
      clientX: number;
      clientY: number;
      screenX: number;
      screenY: number;
      pageX?: number;
      pageY?: number;
      pointerId: number;
      pointerType: string;
      button: number;
      buttons: number;
      ctrlKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
      metaKey?: boolean;
      isPrimary?: boolean;
    }
  ): Event => {
    const evt = document.createEvent('Event') as any;
    evt.initEvent(type, true, true);
    evt.pointerId = src.pointerId;
    evt.pointerType = src.pointerType;
    evt.isPrimary = src.isPrimary !== false;
    evt.width = src.pointerType === 'touch' ? 20 : 1;
    evt.height = src.pointerType === 'touch' ? 20 : 1;
    evt.pressure = src.buttons > 0 ? 0.5 : 0;
    evt.clientX = src.clientX;
    evt.clientY = src.clientY;
    evt.screenX = src.screenX;
    evt.screenY = src.screenY;
    evt.pageX = src.pageX !== undefined ? src.pageX : src.clientX + window.pageXOffset;
    evt.pageY = src.pageY !== undefined ? src.pageY : src.clientY + window.pageYOffset;
    evt.button = src.button;
    evt.buttons = src.buttons;
    evt.ctrlKey = Boolean(src.ctrlKey);
    evt.shiftKey = Boolean(src.shiftKey);
    evt.altKey = Boolean(src.altKey);
    evt.metaKey = Boolean(src.metaKey);
    return evt;
  };

  (window as any).PointerEvent = function (type: string, init?: any) {
    return createSyntheticPointerEvent(type, {
      clientX: init?.clientX || 0,
      clientY: init?.clientY || 0,
      screenX: init?.screenX || 0,
      screenY: init?.screenY || 0,
      pointerId: init?.pointerId || 1,
      pointerType: init?.pointerType || 'mouse',
      button: init?.button || 0,
      buttons: init?.buttons || 0,
      ctrlKey: init?.ctrlKey,
      shiftKey: init?.shiftKey,
      altKey: init?.altKey,
      metaKey: init?.metaKey,
      isPrimary: init?.isPrimary,
    });
  };

  let lastTouchTs = 0;
  let activeMouseDown = false;

  const dispatchFromTouch = (pointerTypeName: string, ev: TouchEvent, buttons: number) => {
    lastTouchTs = Date.now();
    const list = ev.changedTouches;
    if (!list || list.length === 0) return;
    let shouldPrevent = false;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const target = t.target || ev.target;
      if (!target || typeof (target as EventTarget).dispatchEvent !== 'function') continue;
      const pe = createSyntheticPointerEvent(pointerTypeName, {
        clientX: t.clientX,
        clientY: t.clientY,
        screenX: t.screenX,
        screenY: t.screenY,
        pageX: t.pageX,
        pageY: t.pageY,
        pointerId: (t.identifier || 0) + 10,
        pointerType: 'touch',
        button: 0,
        buttons,
        ctrlKey: ev.ctrlKey,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        metaKey: ev.metaKey,
        isPrimary: i === 0,
      });
      target.dispatchEvent(pe);
      if ((pe as any).defaultPrevented) {
        shouldPrevent = true;
      }
    }
    if (shouldPrevent && ev.cancelable) {
      ev.preventDefault();
    }
  };

  document.addEventListener('touchstart', (e) => dispatchFromTouch('pointerdown', e, 1), true);
  document.addEventListener('touchmove', (e) => dispatchFromTouch('pointermove', e, 1), {
    capture: true,
    passive: false,
  } as any);
  document.addEventListener('touchend', (e) => dispatchFromTouch('pointerup', e, 0), true);
  document.addEventListener('touchcancel', (e) => dispatchFromTouch('pointercancel', e, 0), true);

  const dispatchFromMouse = (pointerTypeName: string, ev: MouseEvent, buttons: number) => {
    if (Date.now() - lastTouchTs < 650) return;
    const target = ev.target;
    if (!target || typeof (target as EventTarget).dispatchEvent !== 'function') return;
    const pe = createSyntheticPointerEvent(pointerTypeName, {
      clientX: ev.clientX,
      clientY: ev.clientY,
      screenX: ev.screenX,
      screenY: ev.screenY,
      pageX: ev.pageX,
      pageY: ev.pageY,
      pointerId: 1,
      pointerType: 'mouse',
      button: ev.button,
      buttons,
      ctrlKey: ev.ctrlKey,
      shiftKey: ev.shiftKey,
      altKey: ev.altKey,
      metaKey: ev.metaKey,
      isPrimary: true,
    });
    target.dispatchEvent(pe);
    if ((pe as any).defaultPrevented && ev.cancelable) {
      ev.preventDefault();
    }
  };

  document.addEventListener(
    'mousedown',
    (e) => {
      activeMouseDown = true;
      dispatchFromMouse('pointerdown', e, 1);
    },
    true
  );
  document.addEventListener(
    'mousemove',
    (e) => dispatchFromMouse('pointermove', e, activeMouseDown ? 1 : 0),
    true
  );
  document.addEventListener(
    'mouseup',
    (e) => {
      activeMouseDown = false;
      dispatchFromMouse('pointerup', e, 0);
    },
    true
  );
}
