"""CPU/GPU lockstep check for the desert ground (dunes + inselbergs). usage: python3 tests/desert/lockstep.py"""
import os, subprocess, sys
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('NS_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
js = subprocess.run(['npx', 'esbuild', os.path.join(ROOT, 'tests/desert/lockstep.ts'), '--bundle', '--format=iife'],
                    cwd=ROOT, capture_output=True, text=True, check=True).stdout
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'),
                           args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(); pg.set_content('<html><body></body></html>'); pg.add_script_tag(content=js)
    r = pg.evaluate('() => window.lockstep(4000)'); print(r); b.close()
sys.exit(0 if r['maxErr'] < 0.05 and r['rockPts'] > 0 else 1)
