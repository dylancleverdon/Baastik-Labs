package com.baastiklabs.concrete;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Concrete for Android: a full-screen WebView running the web game. The game is served from
 * https://appassets.androidplatform.net/game/ — from a verified downloaded update if there is a
 * newer one (see Updater), otherwise from the copy bundled in the APK.
 */
public class MainActivity extends Activity {
    static final String GAME_URL = "https://appassets.androidplatform.net/game/index.html";
    WebView web;
    Updater updater;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        updater = new Updater(this);
        web = new WebView(this);
        web.setBackgroundColor(0xff000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);

        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/game/", path -> serveGame(path))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }
        });
        setContentView(web);
        immersive();
        web.loadUrl(GAME_URL);
        updater.start();
    }

    /** Serve from the downloaded update if present and newer, else from the APK's assets. */
    private WebResourceResponse serveGame(String path) {
        if (path.isEmpty()) path = "index.html";
        if (path.contains("..")) return null;
        try {
            InputStream in;
            File dir = updater.activeDir();
            if (dir != null) {
                File f = new File(dir, path);
                if (!f.exists()) return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                in = new FileInputStream(f);
            } else {
                in = getAssets().open("game/" + path);
            }
            return new WebResourceResponse(mime(path), mime(path).startsWith("text/") ? "utf-8" : null, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".ogg")) return "audio/ogg";
        if (p.endsWith(".wav")) return "audio/wav";
        if (p.endsWith(".m4a")) return "audio/mp4";
        return "application/octet-stream";
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    /** Back button = the game's pause / back key. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape'}))", null);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape'}))", null);
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        updater.checkSoon();
    }

    /** Called by the updater when a new game is in place: reload, but only between runs. */
    void reloadWhenIdle() {
        runOnUiThread(() -> web.evaluateJavascript("window.concrete && window.concrete.app.screen", value -> {
            String v = value == null ? "" : value.replace("\"", "");
            if (v.equals("title") || v.equals("gameover") || v.equals("cleared")) web.reload();
            else web.postDelayed(this::reloadWhenIdle, 10000);
        }));
    }
}
