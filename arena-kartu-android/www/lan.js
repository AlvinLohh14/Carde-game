/* =====================================================================
   Arena Kartu - lapisan jaringan LAN (hanya aktif di aplikasi Android).

   Cara kerja:
   - HP host menjalankan server WebSocket kecil (plugin native LanServer) di port 8765.
     Server itu hanya "penyimpan dokumen bersama": get / set / update / delete / pantau.
   - Kedua HP (host dan tamu) memakai kode di bawah untuk bicara ke server itu.
     Host menyambung ke 127.0.0.1 (HP-nya sendiri), tamu menyambung ke IP host.
   - Kode game memakai API "db" ala claude.ai (db.doc(path).get/set/update/onSnapshot).
     File ini menyediakan API yang sama lewat window.claude.use('db'), jadi logika
     permainan online tidak perlu diubah.
   ===================================================================== */
(function () {
  'use strict';

  var PORT = 8765;
  var cap = window.Capacitor;
  var native = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && typeof cap.nativePromise === 'function');

  var ws = null, target = '', seq = 0, pending = {}, subs = {}, pingTimer = null, hosting = false;

  function plug(method, opts) { return cap.nativePromise('LanServer', method, opts || {}); }
  function netErr() { return new Error('timeout'); }

  /* ---------- soket ---------- */
  function dropAll() {
    var e = netErr();
    Object.keys(pending).forEach(function (k) { var p = pending[k]; delete pending[k]; p.rej(e); });
    var all = subs; subs = {};
    Object.keys(all).forEach(function (path) {
      all[path].forEach(function (l) { try { if (l.err) l.err(e); } catch (x) { } });
    });
  }
  function stopPing() { if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } }
  function startPing() {
    stopPing();
    pingTimer = setInterval(function () {
      try { if (ws && ws.readyState === 1) ws.send('{"op":"ping"}'); } catch (e) { }
    }, 10000);
  }
  function closeSocket() {
    var old = ws; ws = null; stopPing();
    if (old) { try { old.onopen = old.onclose = old.onerror = old.onmessage = null; old.close(); } catch (e) { } }
    dropAll();
  }

  function mkSnap(exists, data) {
    return {
      exists: !!exists,
      data: function () { return exists ? JSON.parse(JSON.stringify(data)) : undefined; }
    };
  }

  function onMsg(ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.type === 'snap') {
      var ls = subs[m.path];
      if (ls) ls.slice().forEach(function (l) { try { l.cb(mkSnap(m.exists, m.data)); } catch (e) { console.error(e); } });
      return;
    }
    if (m.id && pending[m.id]) {
      var p = pending[m.id]; delete pending[m.id];
      if (m.ok) p.res(m);
      else { var er = new Error(m.message || 'Terjadi kesalahan.'); er.code = m.code; p.rej(er); }
    }
  }

  function connect(host) {
    closeSocket();
    return new Promise(function (resolve, reject) {
      var sock, settled = false, timer;
      function fail() {
        if (settled) return;
        settled = true; clearTimeout(timer);
        try { sock.close(); } catch (e) { }
        reject(netErr());
      }
      try { sock = new WebSocket('ws://' + host + ':' + PORT); } catch (e) { reject(netErr()); return; }
      timer = setTimeout(fail, 6000);
      sock.onopen = function () {
        if (settled) { try { sock.close(); } catch (e) { } return; }
        settled = true; clearTimeout(timer);
        ws = sock; target = host; startPing(); resolve();
      };
      sock.onerror = function () { fail(); };
      sock.onclose = function () {
        if (!settled) { fail(); return; }
        if (ws === sock) { ws = null; stopPing(); dropAll(); }
      };
      sock.onmessage = onMsg;
    });
  }

  function send(obj) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(obj)); return true;
  }
  function req(msg) {
    return new Promise(function (res, rej) {
      var id = ++seq; msg.id = id;
      pending[id] = { res: res, rej: rej };
      if (!send(msg)) { delete pending[id]; rej(netErr()); }
    });
  }

  /* ---------- API "db" ala claude.ai ---------- */
  var DB = {
    doc: function (path) {
      return {
        get: function () { return req({ op: 'get', path: path }).then(function (r) { return mkSnap(r.exists, r.data); }); },
        set: function (data) { return req({ op: 'set', path: path, data: data }).then(function () { return null; }); },
        update: function (data) { return req({ op: 'update', path: path, data: data }).then(function () { return null; }); },
        delete: function () { return req({ op: 'delete', path: path }).then(function () { return null; }); },
        acquire: function (o) {
          o = o || {};
          return req({ op: 'acquire', path: path, holder: String(o.holder || ''), ttl: o.ttlMs || 8000 })
            .then(function (r) { return { acquired: !!r.acquired }; });
        },
        onSnapshot: function (cb, err) {
          var l = { cb: cb, err: err };
          if (!subs[path]) subs[path] = [];
          subs[path].push(l);
          if (!send({ op: 'sub', path: path })) { setTimeout(function () { try { if (err) err(netErr()); } catch (e) { } }, 0); }
          return function () {
            var a = subs[path]; if (!a) return;
            var i = a.indexOf(l); if (i >= 0) a.splice(i, 1);
            if (!a.length) { delete subs[path]; send({ op: 'unsub', path: path }); }
          };
        }
      };
    }
  };
  var USER = { can: function () { return Promise.resolve(true); } };

  if (native) {
    window.claude = {
      use: function (name) {
        if (name === 'db') return Promise.resolve(DB);
        if (name === 'user') return Promise.resolve(USER);
        return Promise.resolve(null);
      }
    };
  }

  /* ---------- fungsi untuk layar online di game ---------- */
  function readSaved() { try { return JSON.parse(localStorage.getItem('arena-lan') || 'null') || {}; } catch (e) { return {}; } }

  window.LAN = {
    native: native,
    port: PORT,

    /* HP host: nyalakan server (reset=true: server baru dan kosong), lalu sambung ke diri sendiri. */
    prepareHost: function (resume) {
      if (!native) return Promise.reject(new Error('nodb'));
      return plug('start', { port: PORT, reset: !resume }).then(function () {
        return connect('127.0.0.1');
      }, function (e) {
        throw new Error('Gagal menyalakan server di HP ini. ' + ((e && e.message) || ''));
      }).then(function () { hosting = true; });
    },

    /* HP tamu: sambung ke IP host. */
    prepareJoin: function (ip) {
      if (!native) return Promise.reject(new Error('nodb'));
      ip = String(ip || '').trim();
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
        return Promise.reject(new Error('Isi alamat IP host dulu. Contoh: 192.168.43.1 (tampil di layar HP host).'));
      }
      return connect(ip).then(function () {
        hosting = false;
        try { localStorage.setItem('arena-ip', ip); } catch (e) { }
      });
    },

    /* Alamat IP HP ini yang bisa dipakai teman (urut: yang mirip hotspot dulu). */
    ips: function () {
      if (!native) return Promise.resolve([]);
      return plug('getIps').then(function (r) { return (r && r.ips) || []; }, function () { return []; });
    },
    /* Gateway WiFi: kalau HP ini tersambung ke hotspot teman, ini adalah IP HP host. */
    gateway: function () {
      if (!native) return Promise.resolve('');
      return plug('getGateway').then(function (r) { return (r && r.ip) || ''; }, function () { return ''; });
    },
    hostRunning: function () {
      if (!native) return Promise.resolve(false);
      return plug('status').then(function (r) { return !!(r && r.running); }, function () { return false; });
    },
    /* Matikan server setelah jeda singkat (memberi waktu pesan "keluar" terkirim ke lawan). */
    stopHostSoon: function (isBusy) {
      if (!native || !hosting) return;
      setTimeout(function () {
        if (isBusy && isBusy()) return;
        hosting = false;
        plug('stop').then(function () { }, function () { });
      }, 1800);
    },

    remember: function (role) {
      try { localStorage.setItem('arena-lan', JSON.stringify({ role: role, ip: role === 'h' ? '' : target })); } catch (e) { }
    },
    savedRole: function () { return readSaved().role || ''; },
    savedIp: function () {
      var s = readSaved();
      if (s.ip) return s.ip;
      try { return localStorage.getItem('arena-ip') || ''; } catch (e) { return ''; }
    }
  };
})();
