package com.baastiklabs.concrete;

import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps Concrete up to date with no effort from the player.
 *  - Game updates (most releases): every hour and on resume, read this repo's
 *    concrete-channel/manifest.json; if the game build is newer, download it over HTTPS, check its
 *    SHA-256, and swap it in. The game reloads itself between runs.
 *  - Shell updates (rare, when shell-version changes): offer the new APK, verified the same way.
 */
class Updater {
    private static final long HOUR = 60L * 60 * 1000;
    private final MainActivity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SharedPreferences prefs;
    private boolean checking = false;
    private boolean shellOffered = false;

    Updater(MainActivity a) {
        activity = a;
        prefs = a.getSharedPreferences("updater", 0);
    }

    private File root() { return new File(activity.getFilesDir(), "game"); }

    private int bundledBuild() {
        try (InputStream in = activity.getAssets().open("game/version.json")) {
            return new JSONObject(new String(readAll(in), "UTF-8")).optInt("build", 0);
        } catch (Exception e) {
            return 0;
        }
    }

    /** The downloaded game directory if it's newer than the bundled one, else null. */
    File activeDir() {
        File cur = new File(root(), "current");
        int downloaded = prefs.getInt("build", 0);
        if (downloaded > bundledBuild() && new File(cur, "index.html").exists()) return cur;
        return null;
    }

    void start() {
        main.postDelayed(this::check, 4000);
        main.postDelayed(new Runnable() {
            @Override public void run() { check(); main.postDelayed(this, HOUR); }
        }, HOUR);
    }

    void checkSoon() { main.postDelayed(this::check, 2000); }

    private void check() {
        if (checking) return;
        checking = true;
        io.execute(() -> {
            try {
                JSONObject m = new JSONObject(new String(fetch(BuildConfig.MANIFEST_URL), "UTF-8"));
                if (!"concrete".equals(m.optString("app"))) return;
                int build = m.optInt("build", 0);
                int current = Math.max(bundledBuild(), prefs.getInt("build", 0));
                JSONObject game = m.optJSONObject("game");
                if (game != null && build > current) installGame(m, game, build);
                JSONObject android = m.optJSONObject("android");
                if (android != null && android.optInt("shell", 0) > BuildConfig.SHELL_VERSION && !shellOffered) {
                    shellOffered = true;
                    JSONObject apk = android.getJSONObject("apk");
                    main.post(() -> offerShell(m.optString("version"), apk.optString("url"), apk.optString("sha256")));
                }
            } catch (Exception e) {
                // Offline or no release yet: try again later.
            } finally {
                checking = false;
            }
        });
    }

    private void installGame(JSONObject m, JSONObject game, int build) throws Exception {
        File staging = new File(root(), "staging");
        deleteTree(staging);
        File music = new File(staging, "music");
        if (!music.mkdirs()) throw new Exception("mkdir");
        try {
            write(new File(staging, "index.html"), download(game.getString("url"), game.getString("sha256")));
            JSONArray tracks = m.optJSONArray("music");
            if (tracks != null) for (int i = 0; i < tracks.length(); i++) {
                JSONObject f = tracks.getJSONObject(i);
                String name = f.getString("name");
                if (!name.matches("[\\w.-]+")) continue;
                write(new File(music, name), download(f.getString("url"), f.getString("sha256")));
            }
            write(new File(staging, "version.json"), ("{\"build\":" + build + "}").getBytes("UTF-8"));
        } catch (Exception e) {
            deleteTree(staging);
            throw e;
        }
        File cur = new File(root(), "current");
        deleteTree(cur);
        if (!staging.renameTo(cur)) throw new Exception("swap failed");
        prefs.edit().putInt("build", build).apply();
        activity.reloadWhenIdle();
    }

    private void offerShell(String version, String url, String sha) {
        new AlertDialog.Builder(activity)
                .setTitle("Update Concrete")
                .setMessage("A new version of the Concrete app (" + version + ") is ready to install.")
                .setPositiveButton("Install", (d, w) -> io.execute(() -> {
                    try {
                        File dir = new File(activity.getCacheDir(), "updates");
                        dir.mkdirs();
                        File apk = new File(dir, "Concrete.apk");
                        write(apk, download(url, sha));
                        main.post(() -> installApk(apk));
                    } catch (Exception e) {
                        shellOffered = false;
                    }
                }))
                .setNegativeButton("Later", null)
                .show();
    }

    private void installApk(File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
            shellOffered = false; // offer again once allowed
            return;
        }
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".files", apk);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(i);
    }

    // ---- helpers

    private static byte[] download(String url, String sha256) throws Exception {
        if (!url.startsWith("https://")) throw new Exception("refusing non-HTTPS download");
        byte[] data = fetch(url);
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest(data)) hex.append(String.format("%02x", b));
        if (!hex.toString().equalsIgnoreCase(sha256)) throw new Exception("SHA-256 mismatch");
        return data;
    }

    private static byte[] fetch(String url) throws Exception {
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(60000);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null || !next.startsWith("https://")) throw new Exception("bad redirect");
                url = next;
                continue;
            }
            if (code != 200) throw new Exception("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                return readAll(in);
            } finally {
                c.disconnect();
            }
        }
        throw new Exception("too many redirects");
    }

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    private static void write(File f, byte[] data) throws java.io.IOException {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }
}
