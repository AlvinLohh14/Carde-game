import subprocess, time, sys, os, atexit
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen(['node', '-e', "require('./test/mock-server.js').start(8765); console.log('up')"], cwd=ROOT, stdout=subprocess.PIPE)
srv.stdout.readline()
atexit.register(srv.kill)

STUB = """
window.__calls = [];
window.Capacitor = { isNativePlatform: () => true, nativePromise: (pl, m, o) => {
  window.__calls.push(m);
  if (m === 'getIps') return Promise.resolve({ips:[{name:'ap0', ip:'192.168.43.1'},{name:'wlan0', ip:'10.0.0.5'}]});
  if (m === 'getGateway') return Promise.resolve({ip:'127.0.0.1'});
  if (m === 'status') return Promise.resolve({running:true});
  return Promise.resolve({});
}};
"""
errors = []
def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: errors.append(msg)

URL = 'file://' + ROOT + '/www/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    def newpage(name):
        ctx = b.new_context(viewport={'width': 390, 'height': 780})
        ctx.add_init_script(STUB)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(name + ' pageerror: ' + str(e)))
        pg.on('console', lambda m: m.type == 'error' and print('console.error', name, m.text))
        pg.goto(URL)
        return pg
    host = newpage('host'); guest = newpage('guest')

    # --- host membuat room
    host.click('[data-a="mode-online"]'); host.wait_for_selector('#nick')
    host.fill('#nick', 'Andi')
    host.click('[data-a="online-create"]')
    host.wait_for_selector('.codebig', timeout=8000)
    code = host.inner_text('.codebig').strip()
    ipshown = host.inner_text('.ipbig').strip()
    check(len(code) == 4, 'host: kode room 4 huruf (%s)' % code)
    check(ipshown == '192.168.43.1', 'host: IP hotspot tampil di lobby (%s)' % ipshown)
    check('10.0.0.5' in host.inner_text('.panel'), 'host: alamat alternatif tampil')

    # --- tamu: IP terisi otomatis dari gateway, lalu gabung
    guest.click('[data-a="mode-online"]'); guest.wait_for_selector('#ip')
    guest.wait_for_function("document.querySelector('#ip').value === '127.0.0.1'", timeout=4000)
    check(True, 'tamu: kolom IP terisi otomatis dari gateway WiFi')
    guest.fill('#nick', 'Budi'); guest.fill('#code', code)
    guest.click('[data-a="online-join"]')
    host.wait_for_function('ui.started === true', timeout=10000)
    guest.wait_for_function('ui.started === true', timeout=10000)
    check(True, 'host dan tamu sama-sama masuk permainan')

    hs = host.evaluate('({cur:S.cur, role:MP.role, turn:S.turnNo, lp:S.p.lp, hand:S.p.hand.length})')
    gs = guest.evaluate('({cur:S.cur, role:MP.role, turn:S.turnNo, lp:S.p.lp, hand:S.p.hand.length})')
    print(hs, gs)
    check(hs['role'] == 'h' and gs['role'] == 'g', 'peran host/tamu benar')
    check({hs['cur'], gs['cur']} == {'p', 'b'}, 'tepat satu pemain yang jalan duluan')

    # --- yang sedang giliran mengakhiri giliran, lawan harus melihatnya
    mover, other = (host, guest) if hs['cur'] == 'p' else (guest, host)
    before = other.evaluate('S.turnNo')
    mover.evaluate("document.querySelector('[data-a=\"end\"]').click()")
    other.wait_for_function('S.cur === "p"', timeout=8000)
    after = other.evaluate('S.turnNo')
    check(after > before, 'giliran berpindah ke lawan lewat jaringan (turn %s -> %s)' % (before, after))
    check(mover.evaluate('S.cur') == 'b', 'pengirim melihat giliran sudah berpindah')

    # --- tamu salah IP -> pesan error yang jelas
    g2 = newpage('guest2')
    g2.click('[data-a="mode-online"]'); g2.wait_for_selector('#ip')
    g2.fill('#ip', '127.0.0.2'); g2.fill('#code', 'ABCD')
    g2.click('[data-a="online-join"]')
    g2.wait_for_selector('.err', timeout=12000)
    check('host' in g2.inner_text('.err').lower(), 'IP salah: pesan error jelas -> ' + g2.inner_text('.err')[:60])
    g2.fill('#ip', 'abc'); g2.click('[data-a="online-join"]')
    g2.wait_for_function("document.querySelector('.err') && document.querySelector('.err').innerText.includes('Isi alamat IP')", timeout=4000)
    check(True, 'IP tidak valid ditolak sebelum menyambung')

    # --- kode room salah
    g3 = newpage('guest3')
    g3.click('[data-a="mode-online"]'); g3.wait_for_selector('#ip')
    g3.wait_for_function("document.querySelector('#ip').value === '127.0.0.1'")
    g3.fill('#code', 'ZZZZ'); g3.click('[data-a="online-join"]')
    g3.wait_for_selector('.err', timeout=8000)
    check('tidak ditemukan' in g3.inner_text('.err'), 'kode salah: ' + g3.inner_text('.err')[:50])

    # --- host keluar -> tamu diberi tahu, server host dimatikan
    host.evaluate('leaveAll()')
    guest.wait_for_function('ui.net && ui.net.includes("meninggalkan")', timeout=6000)
    check(True, 'tamu diberi tahu saat host keluar')
    time.sleep(2.3)
    check('stop' in host.evaluate('window.__calls'), 'server host dimatikan setelah host keluar')

    b.close()
srv.terminate()
print('\nHASIL:', 'SEMUA LULUS' if not errors else errors)
sys.exit(1 if errors else 0)
