import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const require = createRequire(import.meta.url);

const pdfLegacyWorkerSrc = path.resolve(
  import.meta.dirname,
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js'
);

const isKitKatBuild = process.env.VITE_KITKAT_BUILD === 'true';

export default defineConfig(() => {
  const outDirName = isKitKatBuild ? 'dist-kitkat' : 'dist';
  return {
    plugins: [
      react(),
      legacy({
        targets: isKitKatBuild
          ? ['Android >= 4.4', 'Chrome >= 30']
          : ['Android >= 6', 'Chrome >= 60'],
        modernTargets: isKitKatBuild
          ? 'chrome >= 30, chromeAndroid >= 30'
          : 'chrome >= 60, chromeAndroid >= 60',
        modernPolyfills: !isKitKatBuild,
        renderLegacyChunks: true,
        additionalLegacyPolyfills: isKitKatBuild ? ['regenerator-runtime/runtime'] : [],
      }),
      // Serve & bundle PDF.js classic legacy worker at /pdf.worker.min.js
      {
        name: 'copy-pdfjs-legacy-worker',
        configureServer(server) {
          server.middlewares.use('/pdf.worker.min.js', (_req, res) => {
            if (fs.existsSync(pdfLegacyWorkerSrc)) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.end(fs.readFileSync(pdfLegacyWorkerSrc));
            } else {
              res.statusCode = 404;
              res.end('PDF worker not found');
            }
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, outDirName);
          if (fs.existsSync(distDir) && fs.existsSync(pdfLegacyWorkerSrc)) {
            fs.copyFileSync(pdfLegacyWorkerSrc, path.resolve(distDir, 'pdf.worker.min.js'));
          }
        },
      },
      // For KitKat APK: rewrite index.html to load pure ES5 legacy scripts directly without
      // module tags, service workers, or external Google Fonts links that stall TLS 1.0 devices.
      ...(isKitKatBuild
        ? [
            {
              name: 'kitkat-pure-es5-html',
              resolveId(id: string) {
                if (id === 'virtual:pwa-register') return '\0virtual:pwa-register-kitkat';
                return null;
              },
              load(id: string) {
                if (id === '\0virtual:pwa-register-kitkat') {
                  return 'export function registerSW() { return function () {}; }';
                }
                return null;
              },
              apply: 'build' as const,
              closeBundle(error?: Error): void {
                if (error) return;
                const distDir = path.resolve(import.meta.dirname, outDirName);
                const htmlPath = path.resolve(distDir, 'index.html');
                if (!fs.existsSync(htmlPath)) return;
                let html = fs.readFileSync(htmlPath, 'utf8');

                const polyfillMatch = html.match(
                  /id="vite-legacy-polyfill"\s+src="([^"]+)"/
                );
                const entryMatch = html.match(
                  /id="vite-legacy-entry"\s+data-src="([^"]+)"/
                );
                const cssMatch = html.match(
                  /<link\s+rel="stylesheet"\s+crossorigin\s+href="([^"]+)">/
                );

                // Remove external Google Fonts links (TLS 1.2 handshake fails on Android 4.4.2)
                html = html.replace(
                  /<link[^>]+fonts\.g(?:oogleapis|static)\.com[^>]*>\s*/gi,
                  ''
                );
                // Remove module scripts & nomodule guards
                html = html.replace(/<script\s+type="module"[\s\S]*?<\/script>\s*/gi, '');
                html = html.replace(/<script\s+nomodule[\s\S]*?<\/script>\s*/gi, '');
                // Remove PWA manifest link
                html = html.replace(/<link\s+rel="manifest"[^>]*>\s*/gi, '');
                // Normalize CSS link (relative path works on both http://127.0.0.1 and file:// fallback)
                if (cssMatch) {
                  const relCss = cssMatch[1].replace(/^\//, './');
                  html = html.replace(
                    cssMatch[0],
                    `<link rel="stylesheet" href="${relCss}">`
                  );
                }

                // Inject pure ES5 script loaders + visible loading state + non-overwriting error reporter
                // (never hides the real error message from Android 4.4.2 KitKat WebView)
                const polyfillSrc = polyfillMatch ? polyfillMatch[1].replace(/^\//, './') : '';
                const entrySrc = entryMatch ? entryMatch[1].replace(/^\//, './') : '';
                const errorHandlerScript = `<script>
      (function () {
        if (typeof globalThis === 'undefined') {
          window.globalThis = window;
        }
        window.__kitkatErrors = [];
        window.__kitkatPolyfillStatus = 'pending';

        function escapeHtml(s) {
          return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }

        function renderKitKatErrors(title) {
          var root = document.getElementById('root');
          if (!root) return;
          var envInfo =
            'URL: ' + (window.location ? window.location.href : 'n/a') + '\\n' +
            'Polyfill: ' + window.__kitkatPolyfillStatus + '\\n' +
            'UA: ' + (navigator && navigator.userAgent ? navigator.userAgent : 'n/a') + '\\n' +
            'System: ' + (typeof System) + ' / import: ' + (typeof System !== 'undefined' && System ? typeof System.import : 'n/a');
          var body = window.__kitkatErrors.length > 0
            ? window.__kitkatErrors.join('\\n---\\n') + '\\n\\n' + envInfo
            : envInfo;
          root.innerHTML =
            '<div style="padding:18px;font-family:sans-serif;direction:rtl;text-align:right;background:#0f172a;color:#f8fafc;min-height:100vh;box-sizing:border-box;">' +
            '<h2 style="color:#f87171;font-size:18px;margin:0 0 8px 0;">' + escapeHtml(title) + '</h2>' +
            '<p style="font-size:13px;color:#cbd5e1;margin:0 0 10px 0;">التقط صورة لهذه الشاشة وأرسلها لإصلاح المشكلة فوراً:</p>' +
            '<pre style="white-space:pre-wrap;word-break:break-word;background:#1e293b;color:#fde68a;padding:12px;border-radius:8px;font-size:11px;line-height:1.45;direction:ltr;text-align:left;">' +
            escapeHtml(body) +
            '</pre></div>';
        }

        window.__showKitKatError = function (title, detail) {
          if (detail) {
            window.__kitkatErrors.push(String(detail));
          }
          renderKitKatErrors(title || 'حدث خطأ أثناء تشغيل التطبيق');
        };

        window.onerror = function (msg, url, line, col, err) {
          var info = (msg || 'Unknown error') + '\\n@ ' + (url || '') + ':' + (line || 0) + ':' + (col || 0);
          if (err && err.stack) info += '\\n' + err.stack;
          window.__kitkatErrors.push(info);
          renderKitKatErrors('حدث خطأ أثناء تشغيل التطبيق');
          return false;
        };
      })();
    </script>`;

                const loaderTags = [
                  errorHandlerScript,
                  polyfillSrc
                    ? `<script src="${polyfillSrc}" onload="window.__kitkatPolyfillStatus='loaded'" onerror="window.__kitkatPolyfillStatus='load-error';window.__showKitKatError('تعذر تحميل ملف التشغيل','Failed to load ${polyfillSrc}')"></script>`
                    : '',
                  '<script src="./web-streams-polyfill.js"></script>',
                  entrySrc
                    ? `<script>
      (function () {
        if (typeof System === 'undefined' || typeof System.import !== 'function') {
          var extra = 'System.import غير متوفر';
          try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', ${JSON.stringify(polyfillSrc)}, false);
            xhr.send(null);
            extra += ' | XHR status=' + xhr.status + ' len=' + (xhr.responseText ? xhr.responseText.length : 0);
          } catch (xe) {
            extra += ' | XHR err=' + (xe && xe.message ? xe.message : String(xe));
          }
          window.__showKitKatError('تعذر تحميل محرك التشغيل', window.__kitkatErrors.length === 0 ? extra : '');
          return;
        }
        try {
          var p = System.import(${JSON.stringify(entrySrc)});
          if (p && typeof p.then === 'function') {
            p.then(null, function (err) {
              window.__showKitKatError('تعذر تشغيل التطبيق', (err && (err.stack || err.message)) || String(err));
            });
          }
        } catch (err) {
          window.__showKitKatError('خطأ عند بدء التشغيل', (err && (err.stack || err.message)) || String(err));
        }
      })();
    </script>`
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n    ');

                html = html.replace(
                  '<div id="root"></div>',
                  '<div id="root"><div style="padding:40px 20px;text-align:center;font-family:sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh;box-sizing:border-box;"><div style="font-size:20px;font-weight:bold;margin-bottom:8px;">قَصّ ستوديو PDF</div><div style="font-size:14px;color:#94a3b8;">جاري التشغيل...</div></div></div>'
                );
                html = html.replace('</body>', `    ${loaderTags}\n  </body>`);
                fs.writeFileSync(htmlPath, html, 'utf8');

                // Drop unused modern module JS chunks so the KitKat APK stays ~2MB smaller
                const assetsDir = path.resolve(distDir, 'assets');
                if (fs.existsSync(assetsDir)) {
                  const files = fs.readdirSync(assetsDir);
                  for (const file of files) {
                    if (file.endsWith('.js') && !file.includes('-legacy-')) {
                      fs.unlinkSync(path.resolve(assetsDir, file));
                    }
                  }
                }

                // Ensure EVERY JS file shipped in dist-kitkat (including Rolldown's
                // polyfills-legacy runtime wrapper and pdf.worker.min.js) is strictly ES5.
                const acorn = require('acorn');
                const babel = require('@babel/core');
                const babelPresetEnv = require('@babel/preset-env');

                const jsTargets: string[] = [];
                if (fs.existsSync(assetsDir)) {
                  for (const file of fs.readdirSync(assetsDir)) {
                    if (file.endsWith('.js')) {
                      jsTargets.push(path.resolve(assetsDir, file));
                    }
                  }
                }
                const workerPath = path.resolve(distDir, 'pdf.worker.min.js');
                if (fs.existsSync(workerPath)) {
                  jsTargets.push(workerPath);
                }

                // Copy ES5 web-streams-polyfill next to pdf.worker.min.js for Chrome 30 ReadableStream support
                const webStreamsSrc = path.resolve(
                  import.meta.dirname,
                  'node_modules/web-streams-polyfill/dist/polyfill.min.js'
                );
                const webStreamsOut = path.resolve(distDir, 'web-streams-polyfill.js');
                if (!fs.existsSync(webStreamsSrc)) {
                  throw new Error(
                    'Missing node_modules/web-streams-polyfill/dist/polyfill.min.js required for KitKat Chrome 30 PDF.js'
                  );
                }
                fs.copyFileSync(webStreamsSrc, webStreamsOut);
                acorn.parse(fs.readFileSync(webStreamsOut, 'utf8'), {
                  ecmaVersion: 5,
                  sourceType: 'script',
                });

                const workerPolyfillRef = polyfillSrc ? JSON.stringify(polyfillSrc) : '';
                const workerShim =
                  '(function(g){' +
                  'if(typeof g.globalThis==="undefined"){g.globalThis=g;}' +
                  'function def(o,k,v){if(o&&typeof o[k]!=="function"){try{Object.defineProperty(o,k,{value:v,configurable:true,writable:true,enumerable:false});}catch(e){o[k]=v;}}}' +
                  (workerPolyfillRef
                    ? 'if(typeof g.document==="undefined"&&typeof g.importScripts==="function"&&(typeof g.Promise==="undefined"||typeof g.Map==="undefined"||typeof g.Set==="undefined"||typeof g.Symbol==="undefined"||typeof Array.prototype.keys!=="function")){try{g.importScripts(' +
                      workerPolyfillRef +
                      ');}catch(e){}}'
                    : '') +
                  'if(typeof g.document==="undefined"&&typeof g.importScripts==="function"&&typeof g.ReadableStream==="undefined"){try{g.importScripts("./web-streams-polyfill.js");}catch(e){}}' +
                  'if(typeof g.queueMicrotask!=="function"){g.queueMicrotask=function(cb){if(typeof g.Promise==="function"){g.Promise.resolve().then(cb);}else{setTimeout(cb,0);}};}' +
                  'if(typeof g.Promise==="function"){def(g.Promise,"allSettled",function(ps){var arr=Array.isArray(ps)?ps:Array.from(ps);return g.Promise.all(arr.map(function(p){return g.Promise.resolve(p).then(function(v){return{status:"fulfilled",value:v};},function(r){return{status:"rejected",reason:r};});}));});}' +
                  'def(Object,"assign",function(t){t=Object(t);for(var i=1;i<arguments.length;i++){var s=arguments[i];if(s!=null){for(var k in s){if(Object.prototype.hasOwnProperty.call(s,k)){t[k]=s[k];}}}}return t;});' +
                  'def(Object,"hasOwn",function(o,p){return Object.prototype.hasOwnProperty.call(o,p);});' +
                  'def(Object,"values",function(o){var ks=Object.keys(o),r=[];for(var i=0;i<ks.length;i++){r.push(o[ks[i]]);}return r;});' +
                  'def(Object,"entries",function(o){var ks=Object.keys(o),r=[];for(var i=0;i<ks.length;i++){r.push([ks[i],o[ks[i]]]);}return r;});' +
                  'def(Number,"isNaN",function(v){return typeof v==="number"&&isNaN(v);});' +
                  'def(Number,"isFinite",function(v){return typeof v==="number"&&isFinite(v);});' +
                  'def(Number,"isInteger",function(v){return typeof v==="number"&&isFinite(v)&&Math.floor(v)===v;});' +
                  'def(Math,"trunc",function(x){var n=Number(x);return isNaN(n)?NaN:(n<0?Math.ceil(n):Math.floor(n));});' +
                  'def(Math,"sign",function(x){var n=Number(x);return(n===0||isNaN(n))?n:(n>0?1:-1);});' +
                  'def(Math,"log2",function(x){return Math.log(x)*Math.LOG2E;});' +
                  'def(Math,"hypot",function(){var y=0;for(var i=0;i<arguments.length;i++){var v=Number(arguments[i]);y+=v*v;}return Math.sqrt(y);});' +
                  'def(Array,"from",function(a,fn,ta){var o=[];if(a==null)return o;if(typeof a.length==="number"){for(var i=0;i<a.length;i++){o.push(fn?fn.call(ta,a[i],i):a[i]);}return o;}if(typeof a.next==="function"){var s,j=0;while(!(s=a.next()).done){o.push(fn?fn.call(ta,s.value,j):s.value);j++;}return o;}if(typeof a.forEach==="function"){var k=0;a.forEach(function(v){o.push(fn?fn.call(ta,v,k):v);k++;});return o;}return o;});' +
                  'function _fill(v,s,e){var l=this.length>>>0,st=s>>0,en=e===undefined?l:e>>0;st=st<0?Math.max(l+st,0):Math.min(st,l);en=en<0?Math.max(l+en,0):Math.min(en,l);for(;st<en;st++)this[st]=v;return this;}' +
                  'function _at(n){var l=this.length>>>0,i=Math.trunc(n)||0;if(i<0)i+=l;return(i<0||i>=l)?undefined:this[i];}' +
                  'def(Array.prototype,"includes",function(v,s){var i=s||0;if(i<0)i=Math.max(this.length+i,0);for(;i<this.length;i++){if(this[i]===v||(this[i]!==this[i]&&v!==v))return true;}return false;});' +
                  'def(Array.prototype,"find",function(fn,ta){for(var i=0;i<this.length;i++){if(fn.call(ta,this[i],i,this))return this[i];}return undefined;});' +
                  'def(Array.prototype,"fill",_fill);' +
                  'def(Array.prototype,"at",_at);' +
                  'def(Array.prototype,"flat",function(d){var dep=d===undefined?1:d,o=[];(function fl(a,lv){for(var i=0;i<a.length;i++){if(Array.isArray(a[i])&&lv>0)fl(a[i],lv-1);else o.push(a[i]);}})(this,dep);return o;});' +
                  'def(Array.prototype,"keys",function(){var a=this,i=0;return{next:function(){return i<a.length?{value:i++,done:false}:{value:undefined,done:true};}};});' +
                  'def(Array.prototype,"values",function(){var a=this,i=0;return{next:function(){return i<a.length?{value:a[i++],done:false}:{value:undefined,done:true};}};});' +
                  'def(Array.prototype,"entries",function(){var a=this,i=0;return{next:function(){return i<a.length?{value:[i,a[i++]],done:false}:{value:undefined,done:true};}};});' +
                  'def(String.prototype,"startsWith",function(s,p){var st=String(this),se=String(s),pos=Math.max(0,p|0);return st.substring(pos,pos+se.length)===se;});' +
                  'def(String.prototype,"endsWith",function(s,l){var st=String(this),se=String(s),ln=l===undefined||l>st.length?st.length:l|0;return st.substring(ln-se.length,ln)===se;});' +
                  'def(String.prototype,"includes",function(s,p){return String(this).indexOf(String(s),p|0)!==-1;});' +
                  'def(String.prototype,"repeat",function(c){var st=String(this),n=c|0,o="";for(var i=0;i<n;i++)o+=st;return o;});' +
                  'def(String.prototype,"padStart",function(l,p){var st=String(this),n=l|0;if(st.length>=n)return st;n-=st.length;var pd=p===undefined?" ":String(p);if(!pd.length)return st;while(pd.length<n)pd+=pd;return pd.slice(0,n)+st;});' +
                  'def(String.prototype,"padEnd",function(l,p){var st=String(this),n=l|0;if(st.length>=n)return st;n-=st.length;var pd=p===undefined?" ":String(p);if(!pd.length)return st;while(pd.length<n)pd+=pd;return st+pd.slice(0,n);});' +
                  'def(String.prototype,"at",_at);' +
                  'def(String,"fromCodePoint",function(){var o="";for(var i=0;i<arguments.length;i++){var cp=Number(arguments[i]);if(cp<=0xFFFF){o+=String.fromCharCode(cp);}else{cp-=0x10000;o+=String.fromCharCode((cp>>10)+0xD800,(cp%0x400)+0xDC00);}}return o;});' +
                  'var _tas=["Int8Array","Uint8Array","Uint8ClampedArray","Int16Array","Uint16Array","Int32Array","Uint32Array","Float32Array","Float64Array"];' +
                  'for(var _ti=0;_ti<_tas.length;_ti++){(function(C){if(typeof C!=="function"||!C.prototype)return;def(C.prototype,"fill",_fill);def(C.prototype,"at",_at);def(C.prototype,"slice",function(s,e){var l=this.length,st=s===undefined?0:(s<0?Math.max(l+s,0):Math.min(s,l)),en=e===undefined?l:(e<0?Math.max(l+e,0):Math.min(e,l)),len=Math.max(0,en-st),r=new C(len);for(var i=0;i<len;i++)r[i]=this[st+i];return r;});})(g[_tas[_ti]]);}' +
                  '})(typeof self!=="undefined"?self:this);\n';

                for (const targetFile of jsTargets) {
                  let code = fs.readFileSync(targetFile, 'utf8');
                  let isValidEs5 = true;
                  try {
                    acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' });
                  } catch {
                    isValidEs5 = false;
                  }

                  if (!isValidEs5) {
                    const transformed = babel.transformSync(code, {
                      filename: path.basename(targetFile),
                      babelrc: false,
                      configFile: false,
                      compact: true,
                      comments: false,
                      presets: [
                        [
                          babelPresetEnv,
                          {
                            targets: { chrome: '30', android: '4.4' },
                            modules: false,
                            bugfixes: false,
                            loose: false,
                            // CRITICAL: Never rewrite `typeof` inside core-js polyfills!
                            // Babel's `_typeof` helper returns "symbol" for core-js's own Symbol
                            // wrapper objects, making core-js's `isObject(symbol)` return false and
                            // crashing Android 4.4.2 KitKat (Chrome 30) with:
                            // "TypeError: Incompatible receiver, Symbol required"
                            exclude: ['@babel/plugin-transform-typeof-symbol'],
                          },
                        ],
                      ],
                    });
                    if (!transformed || !transformed.code) {
                      throw new Error(`Babel ES5 transform failed for ${targetFile}`);
                    }
                    code = transformed.code;
                  }

                  if (targetFile === workerPath) {
                    // CRITICAL for Chrome 30 / Android 4.4.2 KitKat (V8 3.20):
                    // Chrome 30 throws `SyntaxError: Invalid flags supplied to RegExp constructor 'u'`
                    // on `new RegExp(..., "u")` and does not support `\p{...}` Unicode property escapes.
                    // Expand the 2 PDF.js Unicode property regexes into exact ES5 BMP character classes.
                    const buildBmpClass = (re: RegExp): string => {
                      const ranges: Array<[number, number]> = [];
                      let start = -1;
                      let prev = -1;
                      for (let cp = 0; cp <= 0xffff; cp++) {
                        if (cp >= 0xd800 && cp <= 0xdfff) continue;
                        if (re.test(String.fromCharCode(cp))) {
                          if (start === -1) start = cp;
                          else if (cp !== prev + 1) {
                            ranges.push([start, prev]);
                            start = cp;
                          }
                          prev = cp;
                        }
                      }
                      if (start !== -1) ranges.push([start, prev]);
                      return ranges
                        .map(([a, b]) => {
                          const ha = `\\\\u${a.toString(16).padStart(4, '0')}`;
                          if (a === b) return ha;
                          return `${ha}-\\\\u${b.toString(16).padStart(4, '0')}`;
                        })
                        .join('');
                    };

                    const unicodeCatOrig = 'new RegExp("^(\\\\s)|(\\\\p{Mn})|(\\\\p{Cf})$","u")';
                    if (code.includes(unicodeCatOrig)) {
                      const bmpMn = buildBmpClass(/^\p{Mn}$/u);
                      const bmpCf = buildBmpClass(/^\p{Cf}$/u);
                      code = code.replace(
                        unicodeCatOrig,
                        `new RegExp("^(\\\\s)|([${bmpMn}])|([${bmpCf}])$")`
                      );
                    }
                    const xfaRenameOrig =
                      'new RegExp("[\\\\p{L}_][\\\\p{L}\\\\d._\\\\p{M}-]*","u")';
                    if (code.includes(xfaRenameOrig)) {
                      const bmpL = buildBmpClass(/^\p{L}$/u);
                      const bmpM = buildBmpClass(/^\p{M}$/u);
                      code = code.replace(
                        xfaRenameOrig,
                        `new RegExp("[${bmpL}_][${bmpL}\\\\d._${bmpM}-]*")`
                      );
                    }
                    if (/\\[pP]\{/.test(code)) {
                      throw new Error(
                        'pdf.worker.min.js still contains unsupported \\p{...}/\\P{...} Unicode property escapes for Chrome 30'
                      );
                    }

                    // CRITICAL for Chrome 30 / dual-Symbol realms (e.g. Array(256).keys(), Map.values()):
                    // Babel's `_iterableToArray` and `_createForOfIteratorHelper` throw
                    // "Invalid attempt to spread non-iterable instance" when an iterator object has
                    // `.next()` but its `[Symbol.iterator]` does not match the current realm's Symbol.
                    code = code.replace(
                      /function _iterableToArray\((\w+)\)\{var (\w+)="undefined"!=typeof Symbol&&\1\[Symbol\.iterator\]\|\|\1\["@@iterator"\];if\(Array\.isArray\(\1\)&&\(null==\2\|\|\2===\("undefined"!=typeof Symbol&&\[\]\[Symbol\.iterator\]\)\|\|\2===\[\]\["@@iterator"\]\)\)return \1;if\(null!=\2\)\{for\(var (\w+),(\w+)=\[\],(\w+)=\2\.call\(\1\);!\(\3=\5\.next\(\)\)\.done;\)\4\.push\(\3\.value\);return \4;\}\}/,
                      'function _iterableToArray($1){if($1==null)return void 0;var $2="undefined"!=typeof Symbol&&$1[Symbol.iterator]||$1["@@iterator"];if(Array.isArray($1)&&(null==$2||$2===("undefined"!=typeof Symbol&&[][Symbol.iterator])||$2===[]["@@iterator"]))return $1;if(null!=$2){for(var $3,$4=[],$5=$2.call($1);!($3=$5.next()).done;)$4.push($3.value);return $4;}if("function"==typeof $1.next){for(var _s,_o=[];!(_s=$1.next()).done;)_o.push(_s.value);return _o;}}'
                    );
                    code = code.replace(
                      /function _createForOfIteratorHelper\((\w+),(\w+)\)\{var (\w+)="undefined"!=typeof Symbol&&\1\[Symbol\.iterator\]\|\|\1\["@@iterator"\];if\(!\3\)\{/,
                      'function _createForOfIteratorHelper($1,$2){var $3=$1!=null&&("undefined"!=typeof Symbol&&$1[Symbol.iterator]||$1["@@iterator"]);if(!$3&&$1!=null&&"function"==typeof $1.next){$3=function(){return $1;};}if(!$3){'
                    );
                    // CRITICAL for Chrome 30: core-js Symbol polyfill returns objects (typeof === "object").
                    // Return their unique string tag when `_toPrimitive` encounters a Symbol wrapper object
                    // instead of throwing "@@toPrimitive must return a primitive value."
                    code = code.replace(
                      /return (\w+);throw new TypeError\((\w+)\?"@@toPrimitive must return a primitive value\.":"Cannot convert object to primitive value"\);/,
                      'return $1;if($2&&$1&&"function"==typeof Symbol&&($1.constructor===Symbol||Object.prototype.isPrototypeOf.call(Symbol.prototype,$1)))return String($1);throw new TypeError($2?"@@toPrimitive must return a primitive value.":"Cannot convert object to primitive value");'
                    );
                    code = workerShim + code;
                  }

                  // Restore native `typeof` inside embedded core-js (pdfjs-dist) in index-legacy
                  // without affecting React's `_typeof` checks for Symbol elements.
                  if (path.basename(targetFile).startsWith('index-legacy-')) {
                    code = code.replace(
                      /"object"==_typeof\d*\((\w+)\)\?null!==\1:/g,
                      '"object"==typeof $1?null!==$1:'
                    );
                    code = code.replace(
                      /!Symbol\.sham&&"symbol"==_typeof\d*\(Symbol\.iterator\)/g,
                      '!Symbol.sham&&"symbol"==typeof Symbol.iterator'
                    );
                  }

                  // Hard verification gate: throw if ANY non-ES5 syntax or Chrome 30-incompatible regex remains
                  acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' });
                  const tokens = acorn.tokenizer(code, { ecmaVersion: 5, sourceType: 'script' });
                  for (
                    let tok = tokens.getToken();
                    tok.type.label !== 'eof';
                    tok = tokens.getToken()
                  ) {
                    if (tok.type.label === 'regexp') {
                      const fl = tok.value.flags || '';
                      if (/[uysdv]/.test(fl) || /\\[pP]\{/.test(tok.value.pattern)) {
                        throw new Error(
                          `Chrome 30-incompatible RegExp literal in ${path.basename(targetFile)}: /${tok.value.pattern}/${fl}`
                        );
                      }
                    }
                  }
                  if (
                    targetFile === workerPath ||
                    path.basename(targetFile).startsWith('index-legacy-')
                  ) {
                    if (/new\s+RegExp\([^;]*,\s*["'][gim]*[uysdv][gimsuydv]*["']\)/.test(code)) {
                      throw new Error(
                        `Chrome 30-incompatible new RegExp(..., flags) found in ${path.basename(targetFile)}`
                      );
                    }
                  }
                  fs.writeFileSync(targetFile, code, 'utf8');
                }
              },
            },
          ]
        : [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: [
                'icon.svg',
                'apple-touch-icon.png',
                'pwa-192x192.png',
                'pwa-512x512.png',
                'pwa-maskable-512x512.png',
                'pdf.worker.min.js',
              ],
              manifest: {
                id: '/',
                name: 'قَصّ ستوديو PDF | PDF Crop Studio',
                short_name: 'PDF Crop',
                description:
                  'عارض ملفات PDF احترافي ونظام قص دقيق متعدد الأدوات مع إدارة النتائج والتكامل مع Google Drive.',
                theme_color: '#2563eb',
                background_color: '#0f172a',
                display: 'standalone',
                orientation: 'any',
                start_url: '/',
                scope: '/',
                dir: 'rtl',
                lang: 'ar',
                categories: ['productivity', 'utilities'],
                icons: [
                  {
                    src: '/pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
                file_handlers: [
                  {
                    action: '/',
                    accept: {
                      'application/pdf': ['.pdf'],
                    },
                  },
                ],
              },
              workbox: {
                mode: 'development',
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
                maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'google-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'gstatic-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
              },
            }),
          ]),
      // Copies src/assets into dist/ so root-relative URLs still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, outDirName);
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      outDir: outDirName,
      emptyOutDir: true,
      // CRITICAL for Android 4.4.2 KitKat (Chromium 30):
      // Vite 8 defaults to oxc minifier which rewrites @vitejs/plugin-legacy chunks back to ES2015
      // (arrow functions, backticks, ??) causing immediate SyntaxError + white screen!
      // Using terser with ecma: 5 guarantees 100% pure ES5 output.
      minify: isKitKatBuild ? 'terser' : undefined,
      terserOptions: isKitKatBuild
        ? {
            ecma: 5,
            compress: {
              ecma: 5,
              arrows: false,
            },
            format: {
              ecma: 5,
            },
          }
        : undefined,
      // Prevent Vite 8's LightningCSS minifier from rewriting html[dir="rtl"] to :is(:lang(...))
      // or stripping vh/overflow/grid-gap fallbacks needed by Android 4.4.2 & 8.0 WebViews.
      cssMinify: false,
      chunkSizeWarningLimit: 1200,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
