package com.arenakartu.app;

import android.content.Context;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * Plugin Capacitor: menjalankan server dokumen WebSocket di HP host, dan membantu
 * menemukan alamat IP (HP host: alamat hotspot-nya; HP tamu: gateway WiFi = IP host).
 */
@CapacitorPlugin(name = "LanServer")
public class LanServerPlugin extends Plugin {

    private DocServer server = null;

    @PluginMethod
    public void start(PluginCall call) {
        int port = call.getInt("port", 8765);
        boolean reset = call.getBoolean("reset", false);
        synchronized (this) {
            try {
                if (server != null && !reset) {
                    JSObject r = new JSObject();
                    r.put("port", port);
                    call.resolve(r);
                    return;
                }
                stopQuietly();

                DocServer s = new DocServer(port);
                s.setReuseAddr(true);
                s.setConnectionLostTimeout(20);
                s.start();
                boolean up = s.started.await(4, TimeUnit.SECONDS);
                if (!up || s.startError != null) {
                    String why = s.startError != null ? String.valueOf(s.startError.getMessage()) : "waktu habis";
                    try {
                        s.stop(100);
                    } catch (Exception ignore) {
                        // diabaikan
                    }
                    call.reject("Port " + port + " tidak bisa dibuka (" + why + ").");
                    return;
                }
                server = s;
                JSObject r = new JSObject();
                r.put("port", port);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Gagal menjalankan server: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized (this) {
            stopQuietly();
        }
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        synchronized (this) {
            r.put("running", server != null);
        }
        call.resolve(r);
    }

    /** Alamat IPv4 lokal HP ini. Antarmuka yang mirip hotspot (ap0, swlan0, wlan1, ...) diurutkan lebih dulu. */
    @PluginMethod
    public void getIps(PluginCall call) {
        List<String[]> found = new ArrayList<String[]>();
        try {
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            while (en != null && en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName();
                if (name == null) continue;
                String low = name.toLowerCase(Locale.ROOT);
                if (low.startsWith("rmnet") || low.startsWith("ccmni") || low.startsWith("v4-")
                        || low.startsWith("dummy") || low.startsWith("tun") || low.startsWith("lo")) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                        found.add(new String[]{name, a.getHostAddress()});
                    }
                }
            }
        } catch (Exception e) {
            // kalau gagal, kembalikan daftar yang sudah terkumpul
        }
        Collections.sort(found, new Comparator<String[]>() {
            @Override
            public int compare(String[] x, String[] y) {
                return rank(x[0]) - rank(y[0]);
            }
        });
        JSArray arr = new JSArray();
        for (String[] f : found) {
            JSObject o = new JSObject();
            o.put("name", f[0]);
            o.put("ip", f[1]);
            arr.put(o);
        }
        JSObject r = new JSObject();
        r.put("ips", arr);
        call.resolve(r);
    }

    private static int rank(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.startsWith("ap") || n.startsWith("swlan") || n.startsWith("softap") || n.equals("wlan1")) return 0;
        return 1;
    }

    /** Gateway WiFi. Kalau HP ini tersambung ke hotspot teman, gateway-nya adalah IP HP host. */
    @SuppressWarnings("deprecation")
    @PluginMethod
    public void getGateway(PluginCall call) {
        String ip = "";
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo d = wm.getDhcpInfo();
                if (d != null && d.gateway != 0) {
                    int g = d.gateway;
                    ip = (g & 0xff) + "." + ((g >> 8) & 0xff) + "." + ((g >> 16) & 0xff) + "." + ((g >> 24) & 0xff);
                }
            }
        } catch (Exception e) {
            // biarkan kosong
        }
        JSObject r = new JSObject();
        r.put("ip", ip);
        call.resolve(r);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            stopQuietly();
        }
    }

    private void stopQuietly() {
        if (server != null) {
            try {
                server.stop(200);
            } catch (Exception e) {
                // diabaikan
            }
            server = null;
        }
    }
}
