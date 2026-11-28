package com.signals.dashboard;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The hourly check. Loads assets/bg.html (the same signal engines as the app, no charts) in a hidden WebView,
 * which checks the symbols chosen in the app and answers with the new signals; each one becomes a notification.
 */
public class SignalWorker extends Worker {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String BG = "https://" + HOST + "/assets/bg.html";

    public SignalWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** Receives the result from the page (fallback when WebMessageListener is not available). */
    static final class Bridge {
        private final AtomicReference<String> out;
        private final CountDownLatch done;
        Bridge(AtomicReference<String> out, CountDownLatch done) { this.out = out; this.done = done; }
        @JavascriptInterface public void postMessage(String json) { out.set(json); done.countDown(); }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @NonNull
    @Override
    public Result doWork() {
        final Context ctx = getApplicationContext();
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicReference<String> out = new AtomicReference<>(null);
        final WebView[] holder = new WebView[1];
        final Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            try {
                WebView w = new WebView(ctx);
                holder[0] = w;
                final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                        .setDomain(HOST)
                        .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(ctx))
                        .build();
                WebSettings s = w.getSettings();
                s.setJavaScriptEnabled(true);
                s.setDomStorageEnabled(true);          // same saved settings as the app (same origin)
                s.setAllowFileAccess(false);
                s.setAllowContentAccess(false);
                if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                    WebViewCompat.addWebMessageListener(w, "AndroidBg", Collections.singleton("https://" + HOST),
                            (view, message, origin, isMainFrame, reply) -> {
                                if (isMainFrame) { out.set(message.getData()); done.countDown(); }
                            });
                } else {
                    w.addJavascriptInterface(new Bridge(out, done), "AndroidBg");
                }
                w.setWebViewClient(new WebViewClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        return loader.shouldInterceptRequest(request.getUrl());
                    }
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        Uri u = request.getUrl();
                        return !HOST.equals(u.getHost());
                    }
                });
                w.loadUrl(BG);
            } catch (Throwable t) {
                done.countDown();
            }
        });
        try {
            done.await(4, TimeUnit.MINUTES);
        } catch (InterruptedException ignored) {
        }
        main.post(() -> { if (holder[0] != null) holder[0].destroy(); });

        String json = out.get();
        if (json == null) return Result.success();       // try again at the next hour
        try {
            JSONArray notes = new JSONObject(json).optJSONArray("notes");
            if (notes != null) for (int i = 0; i < notes.length(); i++) {
                JSONObject n = notes.getJSONObject(i);
                Signals.show(ctx, n.optString("id"), n.optString("title"), n.optString("body"));
            }
        } catch (Exception ignored) {
        }
        return Result.success();
    }
}
