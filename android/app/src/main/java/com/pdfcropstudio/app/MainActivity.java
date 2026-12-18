package com.pdfcropstudio.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {

    private static final int REQUEST_WRITE_STORAGE = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWebViewForLegacyAndroid();
    }

    private void configureWebViewForLegacyAndroid() {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        WebView webView = this.bridge.getWebView();
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(false);
        // Keep UI proportions predictable on tablets with custom system font scaling
        settings.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(false);
        }
        webView.addJavascriptInterface(new AndroidNativeBridge(), "AndroidNativeBridge");
    }

    private boolean hasLegacyWritePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestLegacyWritePermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && !hasLegacyWritePermission()) {
            runOnUiThread(() -> ActivityCompat.requestPermissions(
                MainActivity.this,
                new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                REQUEST_WRITE_STORAGE
            ));
        }
    }

    private class AndroidNativeBridge {

        @JavascriptInterface
        public int getAndroidSdkInt() {
            return Build.VERSION.SDK_INT;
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

                // Android 10+ (API 29+): Scoped Storage MediaStore Downloads
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
                    values.put(
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/PDF Crop Studio"
                    );
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        return false;
                    }

                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) {
                            return false;
                        }
                        out.write(bytes);
                        out.flush();
                    }

                    ContentValues doneValues = new ContentValues();
                    doneValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(uri, doneValues, null, null);

                    showToast("Saved to Downloads/PDF Crop Studio/" + safeName);
                    return true;
                }

                // Android 7.0 - 9.0 (including Android 8.0 / API 26):
                // Try direct save into public Downloads/PDF Crop Studio if permission granted
                if (hasLegacyWritePermission()) {
                    File downloadsRoot = Environment.getExternalStoragePublicDirectory(
                        Environment.DIRECTORY_DOWNLOADS
                    );
                    File targetDir = new File(downloadsRoot, "PDF Crop Studio");
                    if (targetDir.exists() || targetDir.mkdirs()) {
                        File targetFile = uniqueFile(targetDir, safeName);
                        try (FileOutputStream fos = new FileOutputStream(targetFile)) {
                            fos.write(bytes);
                            fos.flush();
                        }
                        MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{targetFile.getAbsolutePath()},
                            new String[]{resolvedMime},
                            null
                        );
                        showToast("Saved to Downloads/PDF Crop Studio/" + targetFile.getName());
                        return true;
                    }
                } else {
                    // Request permission for subsequent saves, while still delivering this file immediately
                    requestLegacyWritePermissionIfNeeded();
                }

                // Reliable fallback on Android 8.0 without storage permission: FileProvider share chooser
                File exportDir = new File(getCacheDir(), "exports");
                if (!exportDir.exists() && !exportDir.mkdirs()) {
                    return false;
                }
                File outFile = new File(exportDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }

                Uri shareUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    outFile
                );

                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(resolvedMime);
                shareIntent.putExtra(Intent.EXTRA_STREAM, shareUri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                runOnUiThread(() -> {
                    Intent chooser = Intent.createChooser(shareIntent, safeName);
                    startActivity(chooser);
                });
                return true;
            } catch (Exception e) {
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

        private void showToast(String message) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
        }
    }
}
