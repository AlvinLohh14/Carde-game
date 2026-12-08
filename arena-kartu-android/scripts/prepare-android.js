#!/usr/bin/env node
/*
 * Menyiapkan proyek Android hasil `npx cap add android` agar mendukung mode beda HP:
 *  - menyalin plugin server WebSocket (Java) + MainActivity baru
 *  - menambah dependensi Java-WebSocket di app/build.gradle
 *  - izinkan lalu lintas http/ws lokal + izin baca status WiFi + kunci layar portrait
 *  - menyalin ikon dan tema warna
 * Aman dijalankan berulang kali (tidak menggandakan perubahan).
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const android = path.join(root, 'android');
const nativeDir = path.join(root, 'native');
const pkgDir = path.join(android, 'app/src/main/java/com/arenakartu/app');
const mainDir = path.join(android, 'app/src/main');

function fail(msg) { console.error('GAGAL: ' + msg); process.exit(1); }
function read(p) { return fs.readFileSync(p, 'utf8'); }
function write(p, s) { fs.writeFileSync(p, s); }
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

if (!fs.existsSync(android)) fail('folder android/ belum ada. Jalankan "npx cap add android" dulu.');

// 1) Java
fs.mkdirSync(pkgDir, { recursive: true });
for (const f of ['MainActivity.java', 'LanServerPlugin.java', 'DocServer.java']) {
  fs.copyFileSync(path.join(nativeDir, 'java', f), path.join(pkgDir, f));
}

// 2) Dependensi
const gradlePath = path.join(android, 'app/build.gradle');
let gradle = read(gradlePath);
const dep = "    implementation 'org.java-websocket:Java-WebSocket:1.5.7'\n";
if (!gradle.includes('org.java-websocket')) {
  const anchor = "    implementation project(':capacitor-android')\n";
  if (!gradle.includes(anchor)) fail('baris capacitor-android tidak ditemukan di app/build.gradle');
  gradle = gradle.replace(anchor, anchor + dep);
  write(gradlePath, gradle);
}

// 3) Manifest
const manPath = path.join(mainDir, 'AndroidManifest.xml');
let man = read(manPath);
if (!man.includes('usesCleartextTraffic')) {
  if (!man.includes('<application')) fail('tag <application> tidak ditemukan');
  man = man.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}
if (!man.includes('screenOrientation')) {
  if (!man.includes('android:launchMode="singleTask"')) fail('atribut launchMode tidak ditemukan di manifest');
  man = man.replace('android:launchMode="singleTask"', 'android:launchMode="singleTask"\n            android:screenOrientation="portrait"');
}
for (const perm of ['ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE']) {
  if (!man.includes('android.permission.' + perm)) {
    man = man.replace('</manifest>', '    <uses-permission android:name="android.permission.' + perm + '" />\n</manifest>');
  }
}
write(manPath, man);

// 4) Ikon dan tema
copyDir(path.join(nativeDir, 'res'), path.join(mainDir, 'res'));

console.log('Proyek Android siap: plugin LAN, izin jaringan, ikon, dan tema sudah dipasang.');
