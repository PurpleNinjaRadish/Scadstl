package io.github.scad2stl;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Browses the big model sites inside the app with a free / paid filter. A model downloaded
 * here (direct STL / 3MF / ZIP links, Thingiverse "download all", or the sites' "Open in
 * PrusaSlicer / OrcaSlicer / Cura" buttons) is saved to the cache and handed back to
 * MainActivity, which opens it on the model screen.
 */
public class BrowserActivity extends Activity {

    static final String EXTRA_NAME = "name";
    private static final long MAX_BYTES = 300L * 1024 * 1024;

    // name, home page, search URL ("%s" = query), extra free-only search parameter, model-link regex
    private static final String[][] SITES = {
        {"Printables", "https://www.printables.com/model", "https://www.printables.com/search/models?q=%s", "", "/model/\\d+"},
        {"MakerWorld", "https://makerworld.com/en", "https://makerworld.com/en/search/models?keyword=%s", "", "/models/\\d+"},
        {"Thingiverse", "https://www.thingiverse.com", "https://www.thingiverse.com/search?q=%s&type=things", "", "/thing:\\d+"},
        {"Cults3D", "https://cults3d.com/en", "https://cults3d.com/en/search?q=%s", "&only_free=true", "/3d-model/[^/?#]+/[^/?#]+"},
        {"Thangs", "https://thangs.com", "https://thangs.com/search/%s?scope=all", "", "/3d-model/[^/?#]+"},
        {"MyMiniFactory", "https://www.myminifactory.com", "https://www.myminifactory.com/search/?query=%s", "", "/object/[^/?#]+"},
    };
    private static final String[] FILTERS = {"free", "all", "paid"};
    private static final Pattern MODEL_PATH = Pattern.compile("(?i).*\\.(stl|3mf|zip|step|stp|iges|igs)$");
    private static final Pattern THINGIVERSE_ZIP = Pattern.compile("(?i).*thingiverse\\.com/thing:\\d+/zip$");
    private static final Pattern SLICER_LINK = Pattern.compile("(?i)^(orcaslicer|prusaslicer|bambustudio|cura)://open/?\\?file=(.+)$");

    private WebView web;
    private TextView status;
    private EditText search;
    private SharedPreferences prefs;
    private int site;
    private int filter;
    private String filterScript = "";
    private volatile boolean downloading;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("browser", MODE_PRIVATE);
        site = Math.min(prefs.getInt("site", 0), SITES.length - 1);
        filter = Math.min(prefs.getInt("filter", 0), FILTERS.length - 1);
        try (InputStream in = getAssets().open("www/model-filter.js")) {
            filterScript = new String(readAll(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            filterScript = "";
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(0x16, 0x18, 0x1d));

        LinearLayout row1 = new LinearLayout(this);
        Button close = new Button(this);
        close.setText("Done");
        close.setOnClickListener(v -> finish());
        Spinner siteSpin = spinner(names(), site, i -> { if (i == site) return; site = i; save(); go(); });
        Spinner filterSpin = spinner(new String[]{"Free only", "All", "Paid only"}, filter, i -> { if (i == filter) return; filter = i; save(); applyFilter(); });
        row1.addView(close);
        row1.addView(siteSpin, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        row1.addView(filterSpin, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        LinearLayout row2 = new LinearLayout(this);
        search = new EditText(this);
        search.setHint("Search models");
        search.setSingleLine(true);
        search.setTextColor(Color.WHITE);
        search.setHintTextColor(Color.GRAY);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setOnEditorActionListener((v, id, ev) -> { go(); return true; });
        Button go = new Button(this);
        go.setText("Search");
        go.setOnClickListener(v -> go());
        row2.addView(search, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        row2.addView(go);

        status = new TextView(this);
        status.setTextColor(Color.rgb(0xf5, 0xb3, 0x01));
        status.setPadding(16, 4, 16, 4);
        status.setVisibility(View.GONE);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new Client());
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> download(url, disposition, mime));

        root.addView(row1);
        root.addView(row2);
        root.addView(status);
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
        web.loadUrl(SITES[site][1]);
    }

    private interface IntConsumer { void accept(int i); }

    private Spinner spinner(String[] items, int selected, IntConsumer onPick) {
        Spinner sp = new Spinner(this);
        ArrayAdapter<String> a = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items);
        sp.setAdapter(a);
        sp.setSelection(selected, false);
        sp.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> p, View v, int pos, long id) { onPick.accept(pos); }
            @Override public void onNothingSelected(AdapterView<?> p) { }
        });
        return sp;
    }

    private static String[] names() {
        String[] n = new String[SITES.length];
        for (int i = 0; i < SITES.length; i++) n[i] = SITES[i][0];
        return n;
    }

    private void save() {
        prefs.edit().putInt("site", site).putInt("filter", filter).apply();
    }

    private void go() {
        String q = search.getText().toString().trim();
        if (q.isEmpty()) {
            web.loadUrl(SITES[site][1]);
            return;
        }
        try {
            String url = String.format(Locale.ROOT, SITES[site][2], URLEncoder.encode(q, "UTF-8").replace("+", "%20"));
            if (FILTERS[filter].equals("free")) url += SITES[site][3];
            web.loadUrl(url);
        } catch (IOException e) {
            showStatus("Search failed: " + e.getMessage());
        }
    }

    private void applyFilter() {
        if (filterScript.isEmpty()) return;
        String js = filterScript + ";window.__modelFilter(" + JSONObject.quote(FILTERS[filter]) + ","
                + JSONObject.quote(SITES[site][4]) + ");";
        web.evaluateJavascript(js, null);
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            java.util.regex.Matcher m = SLICER_LINK.matcher(url);
            if (m.matches()) {
                download(Uri.decode(m.group(2)), null, null);
                return true;
            }
            if (url.toLowerCase(Locale.ROOT).startsWith("bambustudioopen:")) {
                showStatus("This model only opens in Bambu Studio. Use its Download button instead.");
                return true;
            }
            String scheme = request.getUrl().getScheme();
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                return true; // app links, intent: and market: stay out of this browser
            }
            if (isModelLink(url)) {
                download(url, null, null);
                return true;
            }
            return false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            applyFilter();
        }
    }

    private static boolean isModelLink(String url) {
        String path = url.split("[?#]", 2)[0];
        return MODEL_PATH.matcher(path).matches() || THINGIVERSE_ZIP.matcher(path).matches();
    }

    private void showStatus(String text) {
        runOnUiThread(() -> {
            status.setText(text);
            status.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
        });
    }

    /** Downloads a model with the page's cookies, then returns it to MainActivity. */
    private void download(String url, String disposition, String mime) {
        if (url == null || url.startsWith("blob:") || url.startsWith("data:")) {
            showStatus("This site builds the file inside the page, which the app cannot save. Try its other download link.");
            return;
        }
        if (downloading) return;
        downloading = true;
        final String ua = web.getSettings().getUserAgentString();
        new Thread(() -> {
            try {
                showStatus("Downloading…");
                String name = fetch(url, ua, disposition, mime);
                Intent result = new Intent();
                result.putExtra(EXTRA_NAME, name);
                setResult(RESULT_OK, result);
                runOnUiThread(this::finish);
            } catch (IOException | RuntimeException e) {
                showStatus("Download failed: " + e.getMessage());
            } finally {
                downloading = false;
            }
        }).start();
    }

    private String fetch(String url, String ua, String disposition, String mime) throws IOException {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", ua);
            String cookies = CookieManager.getInstance().getCookie(current);
            if (cookies != null) c.setRequestProperty("Cookie", cookies);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null) throw new IOException("redirect without a target");
                current = new URL(new URL(current), next).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("the site answered " + code + (code == 401 || code == 403 ? " (sign in on the site first)" : ""));
            }
            String cd = c.getHeaderField("Content-Disposition");
            String name = URLUtil.guessFileName(current, cd != null ? cd : disposition, c.getContentType() != null ? c.getContentType() : mime);
            File out = new File(getCacheDir(), MainActivity.OPENED_FILE);
            long total = 0, length = c.getContentLengthLong();
            try (InputStream in = c.getInputStream(); OutputStream o = new BufferedOutputStream(new FileOutputStream(out))) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) {
                    o.write(buf, 0, n);
                    total += n;
                    if (total > MAX_BYTES) throw new IOException("file is larger than 300 MB");
                    if (length > 0) showStatus("Downloading… " + (total * 100 / length) + "%");
                }
            } finally {
                c.disconnect();
            }
            if (!MODEL_PATH.matcher(name).matches()) {
                // guessFileName falls back to ".bin"; keep it opening as a model either way.
                name = name.replaceAll("\\.[^.]*$", "") + ".stl";
            }
            return name;
        }
        throw new IOException("too many redirects");
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return b.toByteArray();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
