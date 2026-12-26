package de.simonbecker.energie;

import java.io.IOException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Kurze, rein lesende Verbindung zum FEMS für den Hintergrunddienst (Gegenstück zu www/js/client.js). */
final class FemsSession implements AutoCloseable {

    static final class AuthException extends IOException {
        AuthException() {
            super("Passwort wurde nicht akzeptiert");
        }
    }

    private static final String OPEN = "open", CLOSED = "closed";

    private final OkHttpClient http = new OkHttpClient.Builder().connectTimeout(4, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build();
    private final BlockingQueue<String> inbox = new LinkedBlockingQueue<>();
    private final WebSocket socket;
    private JSONObject live = new JSONObject();
    private int count;

    static FemsSession open(String host, String password) throws IOException, JSONException, InterruptedException {
        String h = host.trim().replaceFirst("(?i)^[a-z]+://", "").replaceFirst("/+$", "");
        List<String> urls = h.contains(":") || h.contains("/") ? List.of(h) : List.of(h + ":8085", h + "/websocket", h + ":8075");
        IOException last = null;
        for (String url : urls) {
            FemsSession session = null;
            try {
                session = new FemsSession("http://" + url);
                session.login(password);
                return session;
            } catch (IOException | JSONException | IllegalArgumentException e) {
                if (session != null) session.close();
                if (e instanceof AuthException auth) throw auth;
                last = new IOException("Kein FEMS unter " + url, e);
            }
        }
        throw last;
    }

    private FemsSession(String url) throws IOException, InterruptedException {
        socket = http.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override
            public void onOpen(WebSocket ws, Response response) {
                inbox.add(OPEN);
            }

            @Override
            public void onMessage(WebSocket ws, String text) {
                inbox.add(text);
            }

            @Override
            public void onClosing(WebSocket ws, int code, String reason) {
                inbox.add(CLOSED);
            }

            @Override
            public void onFailure(WebSocket ws, Throwable t, Response response) {
                inbox.add(CLOSED);
            }
        });
        if (!OPEN.equals(inbox.poll(10, TimeUnit.SECONDS))) {
            close();
            throw new IOException("Nicht erreichbar");
        }
    }

    private void login(String password) throws IOException, JSONException, InterruptedException {
        // In einem fremden WLAN kann unter derselben Adresse ein anderes Gerät antworten. Das Passwort
        // geht deshalb erst raus, wenn die Gegenstelle ein ungültiges Token wie ein FEMS ablehnt.
        if (!request("authenticateWithToken", new JSONObject().put("token", "suche")).has("error")) throw new IOException("Kein FEMS");
        if (request("authenticateWithPassword", new JSONObject().put("password", password)).has("error")) throw new AuthException();
    }

    private JSONObject request(String method, JSONObject params) throws IOException, JSONException, InterruptedException {
        String id = UUID.randomUUID().toString();
        socket.send(new JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", method).put("params", params).toString());
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (true) {
            JSONObject message = next(end);
            if (id.equals(message.optString("id")) && (message.has("result") || message.has("error"))) return message;
        }
    }

    private JSONObject next(long end) throws IOException, JSONException, InterruptedException {
        String raw = inbox.poll(Math.max(0, end - System.nanoTime()), TimeUnit.NANOSECONDS);
        if (raw == null || raw.equals(CLOSED)) throw new IOException("FEMS antwortet nicht");
        JSONObject message = new JSONObject(raw);
        if ("edgeRpc".equals(message.optString("method"))) {
            JSONObject payload = message.getJSONObject("params").getJSONObject("payload");
            if ("currentData".equals(payload.optString("method"))) live = payload.getJSONObject("params");
        }
        return message;
    }

    /** Aufruf an das Gerät; lokal heißt es immer "0". */
    JSONObject rpc(String method, JSONObject params) throws IOException, JSONException, InterruptedException {
        JSONObject payload = new JSONObject().put("jsonrpc", "2.0").put("id", UUID.randomUUID().toString()).put("method", method).put("params", params);
        JSONObject answer = request("edgeRpc", new JSONObject().put("edgeId", "0").put("payload", payload));
        JSONObject result = answer.has("result") ? answer.getJSONObject("result").optJSONObject("payload") : null;
        if (result == null || result.has("error")) throw new IOException("FEMS lehnt " + method + " ab");
        JSONObject data = result.optJSONObject("result");
        return data == null ? new JSONObject() : data;
    }

    /** Aktuelle Werte der Kanäle. */
    JSONObject values(List<String> channels) throws IOException, JSONException, InterruptedException {
        live = new JSONObject();
        rpc("subscribeChannels", new JSONObject().put("count", ++count).put("channels", new JSONArray(channels)));
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
        while (!channels.stream().allMatch(live::has)) next(end);
        return live;
    }

    @Override
    public void close() {
        socket.cancel();
        http.dispatcher().executorService().shutdown();
        http.connectionPool().evictAll();
    }
}
