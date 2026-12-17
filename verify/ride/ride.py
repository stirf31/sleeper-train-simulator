import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Log the seated camera's motion frame by frame (60 Hz) over a long run; report discontinuities.
usage: ride.py BIOME SECONDS OUT.json"""
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
bio, secs, outp = sys.argv[1], float(sys.argv[2]), sys.argv[3]
port = shoot.serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    pg = b.new_context(viewport={'width': 320, 'height': 180}).new_page()
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0&nostop&biome={bio}', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
    pg.evaluate('() => { __NS.setMode("seated"); __NS.step(120, 1/60); }')
    log = pg.evaluate(f'''() => {{
      const out = [], c = __NS.camera, e = new c.rotation.constructor(), st = __NS.state;
      for (let i = 0; i < {int(secs * 60)}; i++) {{
        __NS.step(1, 1/60);
        e.setFromQuaternion(c.quaternion, 'YXZ');
        out.push([st.train.trackDistance, c.position.y, e.x, e.z, st.train.curvature, st.train.velocity]);
      }}
      return out; }}''')
    json.dump(log, open(outp, 'w'))
    b.close()
