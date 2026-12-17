import sys, json, subprocess, socket, time, os
from playwright.sync_api import sync_playwright
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
out = os.path.join(root, 'verify', 'bridge-preview')
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=os.path.join(root, 'dist-bridge'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
views = sys.argv[1:] or ['side', 'below', 'window', 'rim']
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'])
        for v in views:
            name, _, q = v.partition('&')
            pg = b.new_page(viewport={'width': 1280, 'height': 720})
            errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'http://127.0.0.1:{port}/index.html?view={v}', timeout=120000)
            pg.wait_for_function('document.title === "ready"', timeout=180000)
            info = pg.evaluate('window.__bridge')
            pg.screenshot(path=os.path.join(out, f'{name}.png'))
            print(v, json.dumps(info), errs[:5])
            pg.close()
        b.close()
finally:
    srv.terminate()
