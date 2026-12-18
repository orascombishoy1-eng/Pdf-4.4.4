# PDF Crop Studio — قَصّ ستوديو PDF

عارض ملفات PDF احترافي ونظام قص دقيق متعدد الأدوات، مُجهّز بالكامل للرفع على **GitHub** والبناء التلقائي لتطبيق **Android APK** يعمل على **أجهزة التابلت بنظام Android 8.0 (API 26) بدون الحاجة لأي تحديثات من Google أو متجر Google Play**.

## أهم التعديلات لدعم Android 8.0 بدون تحديثات Google
- **توافق كامل مع WebView 60/61**:
  - بناء JavaScript بنسختين عبر `@vitejs/plugin-legacy` (`targets: Android >= 6, Chrome >= 60`) بالإضافة إلى `build.target: chrome60` لضمان عمل التطبيق على أي إصدار WebView مدمج من Android 8.0.
  - استبدال `pdfjs-dist` v6 بإصدار **PDF.js Legacy 2.16.105** مع Worker كلاسيكي غير-module (`/pdf.worker.min.js`).
  - استخدام **Tailwind CSS 3.4** مع Autoprefixer وإضافات PostCSS تلقائية لإضافة بدائل `vh` قبل `dvh` و`overflow: hidden` قبل `overflow: clip` و`grid-gap` قبل `gap` وخصائص RTL/LTR التقليدية لمتصفح Chrome 60.
  - Polyfills مدمجة في `src/polyfills/legacyPolyfills.ts` لـ `AbortController` و`Blob.arrayBuffer`/`Blob.text` و`Promise.finally`/`allSettled`/`withResolvers` و`Object.hasOwn` و`replaceAll` و`globalThis`.
- **العمل بالكامل بدون خدمات Google**:
  - جميع ملفات التطبيق وPDF.js مدمجة داخل ملف الـ APK للعمل **Offline** بدون إنترنت.
  - تهيئة Google Drive / Firebase محمية بـ `try/catch` بحيث لا تتعطل الشاشة أو تتوقف عند عدم وجود خدمات Google.
  - تعطيل Service Worker داخل تطبيق الأندرويد لأن الملفات محلية بالفعل داخل الـ APK.
- **تهيئة Android 8.0 (API 26) الأصلية**:
  - `minSdkVersion = 24` و `minWebViewVersion = 55` في `capacitor.config.ts` حتى لا يرفض التطبيق الفتح على WebView قديم.
  - تفعيل `android:largeHeap="true"` و`android:hardwareAccelerated="true"` لتفادي نفاد الذاكرة عند قص الصفحات بدقة عالية.
  - حفظ الملفات المصدّرة مباشرة داخل `Downloads/PDF Crop Studio` على Android 8.0 (مع إذن التخزين `WRITE_EXTERNAL_STORAGE` حتى API 28)، مع بديل تلقائي عبر `FileProvider` ومشاركة النظام في حال عدم منح الإذن.
  - تعطيل `SafeBrowsing` داخل WebView على Android 8.0 لمنع محاولات الاتصال الإجبارية بخدمات Google.

## إصدار Android 4.4.2 KitKat (API 19) لأجهزة التابلت ذات الإصدار الظاهري `8.0` (`ALPS.KK1`)
إذا كان جهازك يعرض `Android 8.0` في الإعدادات بينما رقم الإصدار يحتوي على `ALPS.KK1` (نواة `3.4.67` مثل لوحات `ZL10V2` / `MT6582`)، فنظامه الحقيقي هو **Android 4.4.2 KitKat (API 19)**. تم تجهيز مشروع أندرويد مستقل بالكامل لهذا الجهاز داخل مجلد `android-kitkat/`:
- **`minSdk = 19`** وتوقيع **JAR v1 + v2** الإلزامي لنظام KitKat حتى لا تظهر رسالة **«خطأ في تحليل الحزمة»**.
- بدون Capacitor أو AndroidX (مبني بـ `Activity` + `WebView` خام).
- خادم محلي مدمج (`LocalAssetServer` على `127.0.0.1`) لتشغيل `IndexedDB` و`PDF.js` دون قيود `file://`.
- منتقي ملفات أصلي عبر `AndroidNativeBridge.pickPdfFile()` يتجاوز عطل `<input type="file">` المعروف في Android 4.4.2.
- بناء ويب مستقل (`npm run build:kitkat`) بصيغة **ES5** مع تسطيح كامل لمتغيرات CSS وألوان CSS Level 4 ليعمل على **Chromium 30/33**، وحد أقصى آمن لذاكرة الرسم لتفادي إغلاق التطبيق على الأجهزة ذات الذاكرة المحدودة.

عند رفع المشروع إلى GitHub، سينتج **Actions** ملفَّي APK جاهزين:
- **`PDF-Crop-Studio-Android-4.4-KitKat-APK`** ← **لتابلت `ALPS.KK1` / Android 4.4.2** (هو الملف المطلوب تثبيته).
- **`PDF-Crop-Studio-Android-8-APK`** ← لأجهزة Android 7.0 – 16 الحقيقية.

## طريقة الرفع على GitHub وبناء الـ APK تلقائياً

1. **رفع المشروع على GitHub** (أو استخدام زر GitHub المباشر في AI Studio):
   ```bash
   git init
   git add .
   git commit -m "Add standalone Android 4.4.2 KitKat APK build and Chrome 30 compatibility"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
   git push -u origin main
   ```
2. **تحميل ملف APK**:
   - افتح مستودعك على GitHub ثم اذهب إلى تبويب **Actions**.
   - ستجد سير العمل **Build Android APKs (Android 4.4.2 KitKat & Android 8.0+)** يعمل تلقائياً.
   - نزّل الملف **`PDF-Crop-Studio-Android-4.4-KitKat-APK`** وفك الضغط لتحصل على `app-debug.apk`.
3. **التثبيت على التابلت**:
   - انقل ملف `app-debug.apk` للتابلت (USB أو ذاكرة خارجية).
   - فعّل **مصادر غير معروفة (Unknown sources)** من إعدادات الأمان.
   - اضغط **تثبيت**. لا يحتاج التطبيق إلى Google Play أو أي تحديثات.

## الأوامر المحلية
```bash
npm install --legacy-peer-deps   # تثبيت الحزم
npm run dev                      # تشغيل بيئة التطوير
npm test                         # تشغيل اختبارات الوحدة
npm run lint                     # فحص TypeScript
npm run build:kitkat             # بناء نسخة الويب ES5 / Chrome 30
npm run android:kitkat:sync      # بناء ومزامنة مشروع Android 4.4.2 KitKat
npm run android:sync             # بناء الويب ومزامنة مشروع Android 7.0+
```

للبناء المحلي عبر Android Studio أو الطرفية (JDK 21 + Android SDK):
```bash
cd android
./gradlew assembleDebug
```
سيظهر الملف في: `android/app/build/outputs/apk/debug/app-debug.apk`.
