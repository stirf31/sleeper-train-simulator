"""Granite tunnel preview shots (agent-gr). usage: NS_OUT=dist-gr python3 verify/agent-gr/shots.py OUT 'JSON shots'
shot = {name, jump:[kind,off], steps, mode, look:[px,py,pz,tx,ty,tz]?, exposure?, query?}"""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from verify import serve, CHROME, ARGS  # noqa
from playwright.sync_api import sync_playwright
import socket

out = sys.argv[1]; shots = json.loads(sys.argv[2]); query = sys.argv[3] if len(sys.argv) > 3 else 'quality=high'
os.makedirs(out, exist_ok=True)
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
httpd = serve(port)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=ARGS)
    ctx = b.new_context(viewport={'width': 1280, 'height': 720})
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(m.type + ' ' + m.text[:300]) if m.type in ('error', 'warning') else None)
    page.goto(f'http://127.0.0.1:{port}/?test&{query}')
    page.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    page.evaluate('() => __NS.step(30, 1/60)')
    for sh in shots:
        if sh.get('jump'):
            page.evaluate(f'() => __NS.jumpTo("{sh["jump"][0]}", {sh["jump"][1]})')
        page.evaluate(f'() => __NS.setMode("{sh.get("mode", "tracking")}")')
        page.evaluate(f'() => __NS.step({sh.get("steps", 30)}, 1/60)')
        if sh.get('look'):
            page.evaluate(f'() => __NS.lookAt(...{json.dumps(sh["look"])})')
            page.evaluate('() => __NS.step(1, 1/60)')
        exp0 = page.evaluate('() => __NS.renderer.toneMappingExposure')
        if sh.get('exposure'):
            page.evaluate(f'() => {{ __NS.renderer.toneMappingExposure = {sh["exposure"]}; }}')
        r = page.evaluate('() => __NS.render()')
        page.screenshot(path=os.path.join(out, sh['name'] + '.png'))
        page.evaluate(f'() => {{ __NS.renderer.toneMappingExposure = {exp0}; }}')
        print(sh['name'], r, 'exp', exp0, flush=True)
    diag = page.evaluate('''() => (__NS.renderer.info.programs || []).filter(p => p.diagnostics && !p.diagnostics.runnable).length''')
    print('diag', diag, 'logs', logs[:5])
    b.close()
httpd.shutdown()
