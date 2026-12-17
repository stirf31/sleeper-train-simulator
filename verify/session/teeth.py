import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
shoot.DIST=f'{NS_ROOT}/dist'
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&light=off', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate('() => { __NS.setStops(false); __NS.setWeather("clear"); __NS.setClock("dawn"); }')
    pg.evaluate('() => __NS.jumpTo("gorge", 330)')
    pg.evaluate('() => { __NS.setMode("window"); __NS.step(300, 1/60); }')
    pg.evaluate('() => __NS.render()'); pg.screenshot(path='mtn/teeth-a.png')
    print(pg.evaluate('''() => { const out=[]; __NS.scene.traverse(o => { if (o.isMesh && o.material && o.material.customProgramCacheKey && String(o.material.customProgramCacheKey()).includes('ns-ground')) { out.push(o.material.customProgramCacheKey()); if (String(o.material.customProgramCacheKey()).includes('far')) o.visible=false; } }); return out; }'''))
    pg.evaluate('() => __NS.render()'); pg.screenshot(path='mtn/teeth-b.png')
    b.close()
