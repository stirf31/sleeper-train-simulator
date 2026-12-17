import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
port = shoot.serve()
RUN = '''(pattern) => { const out = [], c = __NS.camera, e = new c.rotation.constructor(), st = __NS.state; let t = 0, i = 0;
  while (t < 60) { const dt = pattern[i++ % pattern.length] / 60; __NS.step(1, dt); t += dt;
    e.setFromQuaternion(c.quaternion, 'YXZ'); out.push([st.train.trackDistance, c.position.y, e.x, e.z]); } return out; }'''
STOP = '''() => { __NS.setStops(true); const st = __NS.state, out = []; __NS.jumpTo('station', -700); __NS.step(1, 1/60);
  const s0 = __NS.stopInfo();
  for (let i = 0; i < 60 * 70; i++) { __NS.step(1, 1/60); out.push([st.train.trackDistance, st.train.velocity, st.train.stop]); }
  return { mark: __NS.stopInfo().stopAt, s0, out }; }'''
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    for name, pat in [('regular', [1]), ('stutter', [3, 4, 2, 4, 3, 8, 1, 4, 3, 2, 5, 4])]:
        pg = b.new_context(viewport={'width': 320, 'height': 180}).new_page()
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0&nostop&biome=desert', wait_until='load')
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
        pg.evaluate('() => { __NS.setMode("seated"); }')
        res[name] = pg.evaluate(RUN, pat); pg.close()
    pg = b.new_context(viewport={'width': 320, 'height': 180}).new_page()
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
    res['stop'] = pg.evaluate(STOP)
    b.close()
json.dump(res, open(f'{NS_ROOT}/verify/out/qa/stutter.json', 'w'))
