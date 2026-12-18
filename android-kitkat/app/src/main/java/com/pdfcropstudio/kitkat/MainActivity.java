package com.pdfcropstudio.kitkat;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.DialogInterface;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.StrictMode;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Method;

/**
 * Pure Android Framework Activity hosting PDF Crop Studio on Android 4.4.2 KitKat (API 19+).
 * Contains ZERO Capacitor / ZERO AndroidX dependencies so it parses and installs cleanly on
 * MT6582 / ZL10V2 tablets that display spoofed Android 8.0 while running ALPS.KK1 (API 19).
 */
public class MainActivity extends Activity {

    private static final int REQUEST_PICK_PDF = 2001;
    private static final int REQUEST_PICK_PROJECT = 2002;
    private static final int REQUEST_WEB_FILE_CHOOSER = 2003;
    private static final int MAX_NATIVE_FILE_BYTES = 40 * 1024 * 1024;

    private WebView webView;
    private LocalAssetServer assetServer;
    private ValueCallback<Uri> legacyFileCallback;
    private ValueCallback<Uri[]> lollipopFileCallback;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Allow Uri.fromFile share fallback cleanly even if opened on Android 7.0+
        try {
            Method m = StrictMode.class.getMethod("disableDeathOnFileUriExposure");
            m.invoke(null);
        } catch (Exception ignored) {
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0F172A);
        webView = new WebView(this);
        webView.setBackgroundColor(0xFF0F172A);
        root.addView(
            webView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        setContentView(root);

        configureWebView(webView);
        startServerAndLoad();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @SuppressWarnings("deprecation")
    private void configureWebView(WebView wv) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.HONEYCOMB) {
            wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        }

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.KITKAT) {
            String dbPath = getDir("databases", MODE_PRIVATE).getPath();
            settings.setDatabasePath(dbPath);
        }
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN) {
            settings.setAllowFileAccessFromFileURLs(true);
            settings.setAllowUniversalAccessFromFileURLs(true);
        }
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(false);
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1) {
            settings.setMediaPlaybackRequiresUserGesture(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        wv.addJavascriptInterface(new AndroidNativeBridge(), "AndroidNativeBridge");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) return false;
                if (url.startsWith("http://127.0.0.1") || url.startsWith("blob:") || url.startsWith("data:")) {
                    return false;
                }
                // Open external links outside the embedded app
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(intent);
                } catch (Exception ignored) {
                }
                return true;
            }

            @SuppressWarnings("deprecation")
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
                // Prevent KitKat WebView from hanging on Google Fonts / TLS 1.2 failures
                if (url != null && (url.contains("fonts.googleapis.com") || url.contains("fonts.gstatic.com"))) {
                    return new WebResourceResponse("text/css", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, url);
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.confirm();
                        }
                    })
                    .setCancelable(false)
                    .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.confirm();
                        }
                    })
                    .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.cancel();
                        }
                    })
                    .setCancelable(false)
                    .show();
                return true;
            }

            // Legacy Android 4.1 - 4.4 file chooser hooks
            @SuppressWarnings("unused")
            public void openFileChooser(ValueCallback<Uri> uploadMsg) {
                openLegacyChooser(uploadMsg, "*/*");
            }

            @SuppressWarnings("unused")
            public void openFileChooser(ValueCallback<Uri> uploadMsg, String acceptType) {
                openLegacyChooser(uploadMsg, acceptType);
            }

            @SuppressWarnings("unused")
            public void openFileChooser(ValueCallback<Uri> uploadMsg, String acceptType, String capture) {
                openLegacyChooser(uploadMsg, acceptType);
            }

            // Android 5.0+ file chooser hook
            @Override
            public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (lollipopFileCallback != null) {
                    lollipopFileCallback.onReceiveValue(null);
                }
                lollipopFileCallback = filePathCallback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "اختر ملفاً"), REQUEST_WEB_FILE_CHOOSER);
                    return true;
                } catch (ActivityNotFoundException e) {
                    lollipopFileCallback = null;
                    return false;
                }
            }
        });
    }

    private void openLegacyChooser(ValueCallback<Uri> uploadMsg, String acceptType) {
        if (legacyFileCallback != null) {
            legacyFileCallback.onReceiveValue(null);
        }
        legacyFileCallback = uploadMsg;
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType((acceptType != null && !acceptType.trim().isEmpty()) ? acceptType : "*/*");
        try {
            startActivityForResult(Intent.createChooser(intent, "اختر ملفاً"), REQUEST_WEB_FILE_CHOOSER);
        } catch (ActivityNotFoundException e) {
            legacyFileCallback.onReceiveValue(null);
            legacyFileCallback = null;
        }
    }

    private void startServerAndLoad() {
        try {
            assetServer = new LocalAssetServer(getAssets(), "public");
            assetServer.start();
            webView.loadUrl(assetServer.getBaseUrl() + "index.html");
        } catch (IOException e) {
            // Fallback to file:// if local socket creation fails
            webView.loadUrl("file:///android_asset/public/index.html");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == REQUEST_WEB_FILE_CHOOSER) {
            Uri uri = (resultCode == RESULT_OK && data != null) ? data.getData() : null;
            if (lollipopFileCallback != null) {
                lollipopFileCallback.onReceiveValue(uri != null ? new Uri[]{uri} : null);
                lollipopFileCallback = null;
            }
            if (legacyFileCallback != null) {
                legacyFileCallback.onReceiveValue(uri);
                legacyFileCallback = null;
            }
            return;
        }

        if ((requestCode == REQUEST_PICK_PDF || requestCode == REQUEST_PICK_PROJECT)
            && resultCode == RESULT_OK
            && data != null
            && data.getData() != null) {
            final Uri pickedUri = data.getData();
            final String kind = (requestCode == REQUEST_PICK_PROJECT) ? "project" : "pdf";
            deliverPickedUriToJs(pickedUri, kind);
        }
    }

    private void deliverPickedUriToJs(final Uri uri, final String kind) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                InputStream in = null;
                try {
                    ContentResolver resolver = getContentResolver();
                    String fileName = resolveDisplayName(resolver, uri, kind);
                    in = resolver.openInputStream(uri);
                    if (in == null) {
                        showToast("تعذر فتح الملف المحدد");
                        return;
                    }
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int total = 0;
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        total += read;
                        if (total > MAX_NATIVE_FILE_BYTES) {
                            showToast("الملف كبير جداً لذاكرة التابلت (الحد الأقصى 40MB)");
                            return;
                        }
                        bos.write(buf, 0, read);
                    }
                    final String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    final String safeName = escapeJsString(fileName);
                    final String js = "if (window.__onNativeFilePicked) { window.__onNativeFilePicked('"
                        + safeName + "', '" + b64 + "', '" + kind + "'); }";

                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView == null) return;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                                webView.evaluateJavascript(js, null);
                            } else {
                                webView.loadUrl("javascript:" + js);
                            }
                        }
                    });
                } catch (Exception e) {
                    showToast("حدث خطأ أثناء قراءة الملف");
                } finally {
                    if (in != null) {
                        try {
                            in.close();
                        } catch (IOException ignored) {
                        }
                    }
                }
            }
        }, "NativeFilePickerReader").start();
    }

    private String resolveDisplayName(ContentResolver resolver, Uri uri, String kind) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.trim();
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
        String last = uri.getLastPathSegment();
        if (last != null && !last.trim().isEmpty()) {
            return last.trim();
        }
        return "project".equals(kind) ? "project.json" : "document.pdf";
    }

    private String escapeJsString(String input) {
        if (input == null) return "";
        return input
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r");
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (assetServer != null) {
            assetServer.stop();
            assetServer = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private void showToast(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
            }
        });
    }

    private class AndroidNativeBridge {

        @JavascriptInterface
        public int getAndroidSdkInt() {
            return Build.VERSION.SDK_INT;
        }

        @JavascriptInterface
        public boolean pickPdfFile() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/pdf");
                    try {
                        startActivityForResult(Intent.createChooser(intent, "اختر ملف PDF"), REQUEST_PICK_PDF);
                    } catch (ActivityNotFoundException e) {
                        // Fallback for bare file managers on KitKat
                        try {
                            Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                            fallback.addCategory(Intent.CATEGORY_OPENABLE);
                            fallback.setType("*/*");
                            startActivityForResult(Intent.createChooser(fallback, "اختر ملف PDF"), REQUEST_PICK_PDF);
                        } catch (Exception ex) {
                            showToast("لا يوجد تطبيق مدير ملفات على الجهاز");
                        }
                    }
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean pickProjectFile() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    try {
                        startActivityForResult(Intent.createChooser(intent, "اختر ملف المشروع JSON"), REQUEST_PICK_PROJECT);
                    } catch (Exception ex) {
                        showToast("لا يوجد تطبيق مدير ملفات على الجهاز");
                    }
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean saveBase64File(String base64Data, String fileName, String mimeType) {
            if (base64Data == null || base64Data.isEmpty()) {
                return false;
            }
            String safeName = sanitizeFileName(fileName);
            String resolvedMime = (mimeType == null || mimeType.isEmpty())
                ? "application/octet-stream"
                : mimeType;

            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);

                File downloadsRoot = Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS
                );
                File targetDir = new File(downloadsRoot, "PDF Crop Studio");
                if (targetDir.exists() || targetDir.mkdirs()) {
                    File targetFile = uniqueFile(targetDir, safeName);
                    FileOutputStream fos = new FileOutputStream(targetFile);
                    try {
                        fos.write(bytes);
                        fos.flush();
                    } finally {
                        fos.close();
                    }
                    MediaScannerConnection.scanFile(
                        MainActivity.this,
                        new String[]{targetFile.getAbsolutePath()},
                        new String[]{resolvedMime},
                        null
                    );
                    showToast("تم الحفظ في Downloads/PDF Crop Studio/" + targetFile.getName());
                    return true;
                }

                // Fallback: save to app external/cache dir and share via Uri.fromFile (API 19-safe)
                File cacheDir = new File(getExternalCacheDir() != null ? getExternalCacheDir() : getCacheDir(), "exports");
                if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                    return false;
                }
                File outFile = new File(cacheDir, safeName);
                FileOutputStream fos = new FileOutputStream(outFile);
                try {
                    fos.write(bytes);
                    fos.flush();
                } finally {
                    fos.close();
                }
                final Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(resolvedMime);
                shareIntent.putExtra(Intent.EXTRA_STREAM, Uri.fromFile(outFile));
                final String title = safeName;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        startActivity(Intent.createChooser(shareIntent, title));
                    }
                });
                return true;
            } catch (Exception e) {
                showToast("تعذر حفظ الملف");
                return false;
            }
        }

        private File uniqueFile(File dir, String rawName) {
            File candidate = new File(dir, rawName);
            if (!candidate.exists()) {
                return candidate;
            }
            int dot = rawName.lastIndexOf('.');
            String base = dot > 0 ? rawName.substring(0, dot) : rawName;
            String ext = dot > 0 ? rawName.substring(dot) : "";
            for (int i = 1; i < 1000; i++) {
                File next = new File(dir, base + " (" + i + ")" + ext);
                if (!next.exists()) {
                    return next;
                }
            }
            return new File(dir, base + "_" + System.currentTimeMillis() + ext);
        }

        private String sanitizeFileName(String rawName) {
            String fallback = "export_" + System.currentTimeMillis();
            if (rawName == null || rawName.trim().isEmpty()) {
                return fallback;
            }
            String clean = rawName.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
            return clean.isEmpty() ? fallback : clean;
        }
    }
}
