package com.pdfcropstudio.kitkat;

import android.content.res.AssetManager;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight zero-dependency HTTP/1.1 asset server bound to 127.0.0.1.
 * Allows Android 4.4.2 KitKat WebView (Chromium 30) to run IndexedDB, localStorage,
 * PDF.js classic workers, and root-relative URLs without file:// origin restrictions.
 */
public class LocalAssetServer {

    private final AssetManager assetManager;
    private final String rootDir;
    private ServerSocket serverSocket;
    private ExecutorService executor;
    private volatile boolean running = false;
    private int port = 0;

    public LocalAssetServer(AssetManager assetManager, String rootDir) {
        this.assetManager = assetManager;
        this.rootDir = rootDir;
    }

    public int start() throws IOException {
        if (running && serverSocket != null && !serverSocket.isClosed()) {
            return port;
        }
        serverSocket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        executor = Executors.newCachedThreadPool();

        Thread acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                while (running && serverSocket != null && !serverSocket.isClosed()) {
                    try {
                        final Socket client = serverSocket.accept();
                        if (executor != null && !executor.isShutdown()) {
                            executor.execute(new Runnable() {
                                @Override
                                public void run() {
                                    handleClient(client);
                                }
                            });
                        } else {
                            client.close();
                        }
                    } catch (IOException ignored) {
                        if (!running) {
                            break;
                        }
                    }
                }
            }
        }, "LocalAssetServer-Accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
        return port;
    }

    public String getBaseUrl() {
        return "http://127.0.0.1:" + port + "/";
    }

    public void stop() {
        running = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
    }

    private void handleClient(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(socket.getInputStream(), "US-ASCII")
            );
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.US) : "GET";
            String rawTarget = parts.length > 1 ? parts[1] : "/";

            // Drain remaining request headers
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                // ignore
            }

            String pathOnly = rawTarget;
            int qIdx = pathOnly.indexOf('?');
            if (qIdx >= 0) {
                pathOnly = pathOnly.substring(0, qIdx);
            }
            int hIdx = pathOnly.indexOf('#');
            if (hIdx >= 0) {
                pathOnly = pathOnly.substring(0, hIdx);
            }
            try {
                pathOnly = URLDecoder.decode(pathOnly, "UTF-8");
            } catch (Exception ignored) {
            }

            if (pathOnly.contains("..")) {
                sendSimpleResponse(socket.getOutputStream(), "403 Forbidden", "text/plain", "Forbidden");
                return;
            }

            if (pathOnly.isEmpty() || "/".equals(pathOnly)) {
                pathOnly = "/index.html";
            }
            if (pathOnly.startsWith("/")) {
                pathOnly = pathOnly.substring(1);
            }

            String assetPath = rootDir + "/" + pathOnly;
            InputStream assetStream = openAssetOrFallback(assetPath, pathOnly);
            if (assetStream == null) {
                sendSimpleResponse(socket.getOutputStream(), "404 Not Found", "text/plain", "Not Found");
                return;
            }

            try {
                byte[] body = readAllBytes(assetStream);
                String mime = guessMimeType(pathOnly);
                OutputStream out = socket.getOutputStream();
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: " + mime + "\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Cache-Control: no-cache\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headers.getBytes("US-ASCII"));
                if (!"HEAD".equals(method)) {
                    int offset = 0;
                    int chunkSize = 32768;
                    while (offset < body.length) {
                        int len = Math.min(chunkSize, body.length - offset);
                        out.write(body, offset, len);
                        offset += len;
                    }
                }
                out.flush();
            } finally {
                try {
                    assetStream.close();
                } catch (IOException ignored) {
                }
            }
        } catch (IOException ignored) {
            // client closed connection
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    private InputStream openAssetOrFallback(String assetPath, String relPath) {
        try {
            return assetManager.open(assetPath);
        } catch (IOException ignored) {
            // For extensionless SPA routes, serve index.html
            if (!relPath.contains(".")) {
                try {
                    return assetManager.open(rootDir + "/index.html");
                } catch (IOException ignored2) {
                    return null;
                }
            }
            return null;
        }
    }

    private void sendSimpleResponse(OutputStream out, String status, String mime, String text) throws IOException {
        byte[] body = text.getBytes("UTF-8");
        String headers = "HTTP/1.1 " + status + "\r\n"
            + "Content-Type: " + mime + "; charset=utf-8\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headers.getBytes("US-ASCII"));
        out.write(body);
        out.flush();
    }

    private byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[16384];
        int n;
        while ((n = in.read(chunk)) != -1) {
            buffer.write(chunk, 0, n);
        }
        return buffer.toByteArray();
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }
}
