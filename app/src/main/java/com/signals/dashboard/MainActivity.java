package com.signals.dashboard;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Collections;

/**
 * Full-screen WebView that runs the dashboard from the app's own files.
 * The page is served from https://appassets.androidplatform.net so it behaves like a normal
 * web page (saved settings, live Binance data, TradingView widgets).
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/assets/index.html";
    private static final int START_LIMIT_MS = 10000;
    private static int restarts = 0;  // how often the page was restarted because it stayed blank
    private boolean shown = false;    // the page has drawn something
    private WebView web;
    private Object backCallback;      // OnBackInvokedCallback (Android 13+), only registered while the page can go back

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0e1117"));
        // Android 15+ draws apps behind the status bar, navigation bar and keyboard: keep the page between them
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0e1117"));
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 35) {
            getWindow().setNavigationBarContrastEnforced(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // keeps your symbols and layer choices
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (!request.isForMainFrame() || HOST.equals(u.getHost())) return false;
                // links that leave the app (e.g. tapping a TradingView logo) open in the browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                shown = true;
                restarts = 0;
            }

            // the phone stopped the web engine (low memory, engine update): start the page again instead of crashing
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == web) restartPage();
                return true;
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                updateBack();
            }
        });
        web.setWebChromeClient(new WebChromeClient());

        // 🔔 phone notifications: the page's settings card sends "notify:on", "notify:off" or "check".
        // Only the app's own page may send them (TradingView frames can't).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "AndroidApp", Collections.singleton("https://" + HOST),
                    (view, message, origin, isMainFrame, reply) -> {
                        if (isMainFrame) onPageMessage(message.getData());
                    });
        }

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(HOME);

        // Still blank after 10 seconds although the page is a local file: the web engine hangs. Stop it and start again.
        final WebView started = web;
        started.postDelayed(() -> {
            if (shown || web != started || isFinishing() || restarts >= 3) return;
            restarts++;
            android.util.Log.w("Addis4H", "page still blank, restart " + restarts);
            boolean stopped = Build.VERSION.SDK_INT >= 29 && started.getWebViewRenderProcess() != null
                    && started.getWebViewRenderProcess().terminate();       // leads to onRenderProcessGone
            if (!stopped) restartPage();
        }, START_LIMIT_MS);
    }

    private void restartPage() {
        if (web == null || isFinishing()) return;
        destroyWeb();
        recreate();
    }

    private void destroyWeb() {
        if (web == null) return;
        if (web.getParent() != null) ((android.view.ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        web = null;
    }

    @Override
    protected void onDestroy() {
        destroyWeb();
        super.onDestroy();
    }

    private void onPageMessage(String m) {
        if (m == null) return;
        runOnUiThread(() -> {
            if (m.equals("notify:on")) {
                Signals.ensureChannel(this);
                if (Build.VERSION.SDK_INT >= 33 && !Signals.allowed(this))
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7);
                Signals.enable(this);
                Signals.runOnce(this);
            } else if (m.equals("notify:off")) {
                Signals.disable(this);
            } else if (m.equals("check")) {
                Signals.ensureChannel(this);
                if (Build.VERSION.SDK_INT >= 33 && !Signals.allowed(this))
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7);
                Signals.runOnce(this);
            }
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) web.saveState(outState);
    }

    /**
     * Android 13+: any screen -> Signals -> leave the app. The callback is only registered while the page has
     * somewhere to go back to, so on the Signals screen the system shows its own "back to home" animation.
     */
    private void updateBack() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (web == null) return;
        boolean can = web.canGoBack();
        if (can && backCallback == null) {
            OnBackInvokedCallback cb = () -> {
                if (web != null && web.canGoBack()) web.goBack();
                else finish();
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            backCallback = cb;
        } else if (!can && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallback);
            backCallback = null;
        }
    }

    /** Android 12 and older. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
}
