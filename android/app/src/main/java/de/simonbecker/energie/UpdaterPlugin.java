package de.simonbecker.energie;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

/** Lädt neue Versionen von GitHub und übergibt sie dem Installer von Android. */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String SOURCE = "https://github.com/SimonBecker1997/fenecon-app/releases/download/";

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Version nicht lesbar", e);
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith(SOURCE)) {
            call.reject("Unbekannte Quelle");
            return;
        }
        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            Uri self = Uri.parse("package:" + getContext().getPackageName());
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, self));
            call.reject("Installieren ist noch nicht erlaubt", "PERMISSION");
            return;
        }
        getBridge().execute(() -> {
            try {
                File apk = download(url);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                // Ob die Signatur zur installierten App passt, prüft Android selbst.
                Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                call.reject("Herunterladen fehlgeschlagen", "DOWNLOAD", e);
            }
        });
    }

    private File download(String url) throws IOException {
        File apk = new File(getContext().getCacheDir(), "update.apk");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("HTTP " + connection.getResponseCode());
            long expected = connection.getContentLengthLong();
            try (var in = connection.getInputStream(); var out = new FileOutputStream(apk)) {
                byte[] buffer = new byte[65536];
                for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            }
            if (expected >= 0 && apk.length() != expected) throw new IOException("Unvollständig");
        } finally {
            connection.disconnect();
        }
        return apk;
    }
}
