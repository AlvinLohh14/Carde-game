package com.arenakartu.app;

import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.InetSocketAddress;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;

/**
 * Server dokumen kecil lewat WebSocket. Dipakai HP host supaya dua HP bisa berbagi
 * satu "dokumen room" lewat WiFi/hotspot tanpa internet.
 *
 * Pesan masuk (JSON, satu per frame teks):
 *   {op:"get"|"set"|"update"|"delete"|"sub"|"unsub"|"acquire"|"ping", id, path, data, holder, ttl}
 * Pesan keluar:
 *   {id, ok:true, ...} atau {id, ok:false, code, message}   (balasan permintaan)
 *   {type:"snap", path, exists, data}                       (isi dokumen berubah, untuk pelanggan)
 */
class DocServer extends WebSocketServer {

    private static final int MAX_DOCS = 100;

    final CountDownLatch started = new CountDownLatch(1);
    volatile Exception startError = null;

    private final Object lock = new Object();
    private final Map<String, JSONObject> docs = new HashMap<String, JSONObject>();
    private final Map<String, Hold> holds = new HashMap<String, Hold>();
    private final Map<WebSocket, Set<String>> subs = new HashMap<WebSocket, Set<String>>();

    private static class Hold {
        final String holder;
        final long until;
        Hold(String holder, long until) {
            this.holder = holder;
            this.until = until;
        }
    }

    DocServer(int port) {
        super(new InetSocketAddress(port));
    }

    @Override
    public void onStart() {
        started.countDown();
    }

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        // tidak perlu apa-apa
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        synchronized (lock) {
            subs.remove(conn);
        }
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        if (conn == null) {
            // gagal membuka port (misalnya sudah dipakai aplikasi lain)
            startError = ex;
            started.countDown();
        }
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        JSONObject m;
        try {
            m = new JSONObject(message);
        } catch (JSONException e) {
            return;
        }
        String op = m.optString("op", "");
        int id = m.optInt("id", 0);
        String path = m.optString("path", "");

        synchronized (lock) {
            try {
                if (op.equals("ping")) {
                    sendRaw(conn, "{\"type\":\"pong\"}");
                    return;
                }
                if (path.length() == 0 || path.length() > 200) {
                    fail(conn, id, "invalid_argument", "Path tidak valid.");
                    return;
                }

                if (op.equals("get")) {
                    JSONObject r = ok(id);
                    JSONObject d = docs.get(path);
                    r.put("exists", d != null);
                    if (d != null) r.put("data", d);
                    sendRaw(conn, r.toString());

                } else if (op.equals("set")) {
                    JSONObject data = m.optJSONObject("data");
                    if (data == null) {
                        fail(conn, id, "invalid_argument", "Data tidak valid.");
                        return;
                    }
                    if (!docs.containsKey(path) && docs.size() >= MAX_DOCS) {
                        fail(conn, id, "quota_exceeded", "Server penuh.");
                        return;
                    }
                    docs.put(path, data);
                    sendRaw(conn, ok(id).toString());
                    notifyPath(path);

                } else if (op.equals("update")) {
                    JSONObject data = m.optJSONObject("data");
                    JSONObject cur = docs.get(path);
                    if (data == null) {
                        fail(conn, id, "invalid_argument", "Data tidak valid.");
                        return;
                    }
                    if (cur == null) {
                        fail(conn, id, "not_found", "Room tidak ditemukan.");
                        return;
                    }
                    Iterator<String> it = data.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        cur.put(k, data.get(k));
                    }
                    sendRaw(conn, ok(id).toString());
                    notifyPath(path);

                } else if (op.equals("delete")) {
                    docs.remove(path);
                    sendRaw(conn, ok(id).toString());
                    notifyPath(path);

                } else if (op.equals("sub")) {
                    Set<String> set = subs.get(conn);
                    if (set == null) {
                        set = new HashSet<String>();
                        subs.put(conn, set);
                    }
                    set.add(path);
                    sendRaw(conn, snapMsg(path));

                } else if (op.equals("unsub")) {
                    Set<String> set = subs.get(conn);
                    if (set != null) set.remove(path);

                } else if (op.equals("acquire")) {
                    String holder = m.optString("holder", "");
                    long ttl = m.optLong("ttl", 8000L);
                    long now = System.currentTimeMillis();
                    Hold h = holds.get(path);
                    boolean got = h == null || h.until <= now || h.holder.equals(holder);
                    if (got) holds.put(path, new Hold(holder, now + ttl));
                    JSONObject r = ok(id);
                    r.put("acquired", got);
                    sendRaw(conn, r.toString());

                } else {
                    fail(conn, id, "invalid_argument", "Perintah tidak dikenal.");
                }
            } catch (Exception e) {
                fail(conn, id, "internal", String.valueOf(e.getMessage()));
            }
        }
    }

    /* ---- pembantu (selalu dipanggil di dalam synchronized(lock)) ---- */

    private JSONObject ok(int id) throws JSONException {
        JSONObject r = new JSONObject();
        r.put("id", id);
        r.put("ok", true);
        return r;
    }

    private void fail(WebSocket c, int id, String code, String msg) {
        try {
            JSONObject r = new JSONObject();
            r.put("id", id);
            r.put("ok", false);
            r.put("code", code);
            r.put("message", msg);
            sendRaw(c, r.toString());
        } catch (JSONException e) {
            // diabaikan
        }
    }

    private String snapMsg(String path) throws JSONException {
        JSONObject r = new JSONObject();
        r.put("type", "snap");
        r.put("path", path);
        JSONObject d = docs.get(path);
        r.put("exists", d != null);
        if (d != null) r.put("data", d);
        return r.toString();
    }

    private void notifyPath(String path) throws JSONException {
        String msg = snapMsg(path);
        for (Map.Entry<WebSocket, Set<String>> e : subs.entrySet()) {
            if (e.getValue().contains(path)) sendRaw(e.getKey(), msg);
        }
    }

    private void sendRaw(WebSocket c, String s) {
        try {
            c.send(s);
        } catch (Exception e) {
            // koneksi sudah putus
        }
    }
}
