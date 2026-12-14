"""Check the deployment directory in an isolated Chromium profile (Python Playwright)."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from xml.etree import ElementTree
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1] / 'dist'
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if '.php' in self.path:
            self.send_error(403)
        else:
            super().do_GET()


server = ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}/'
paths = [el.text.removeprefix('https://www.signalreach.ca/') for el in ElementTree.parse(ROOT/'sitemap.xml').iterfind('.//{*}loc')]
issues = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    for width in (1366, 360):
        page = browser.new_page(viewport={'width':width,'height':875}, reduced_motion='reduce', has_touch=width<760)
        page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
        page.on('pageerror',lambda e:issues.append((path,width,str(e)[:120])))
        page.on('response',lambda response:issues.append((path,width,response.status,response.url)) if response.status>=400 else None)
        for path in paths:
            response = page.goto(base+path)
            assert response.status == 200 and page.url == base+path, (path,page.url)
            assert page.locator('h1').count()==1 and page.locator('h1').is_visible(), path
            assert page.locator('link[rel=canonical]').get_attribute('href')=='https://www.signalreach.ca/'+path
            assert page.locator('meta[name=description]').count()==1
            if path=='':
                assert page.locator('meta[name=google-site-verification]').count()==1
            if page.evaluate('document.documentElement.scrollWidth > innerWidth + 1'):
                issues.append((path,width,'overflow',page.evaluate('document.documentElement.scrollWidth')))
            if page.evaluate('Array.from(document.images).some(i=>!i.naturalWidth && i.loading!=="lazy")'):
                issues.append((path,width,'missing image'))
            if os.getenv('REACH_SCREENSHOTS') and path in ('simplerag.html','signal-c.html','guides.html','shared-mcp-tools.html'):
                page.screenshot(path=Path(os.environ['REACH_SCREENSHOTS'])/f'{width}-{path}.png')
        for slug in ('reach-studio','signal-c','reach-docs','simplerag'):
            page.goto(base+'platform.html#'+slug)
            tile = page.locator('.ecosystem-product#'+slug)
            expect(tile).to_have_attribute('href',slug+'.html')
            expect(tile.locator('a')).to_have_count(0)
            if width<760:
                tile.locator('p').tap()
            else:
                tile.click(position={'x':12,'y':12})
            expect(page).to_have_url(base+slug+'.html')
            page.wait_for_load_state('load')
            if width>=760:
                page.go_back()
                tile.press('Enter')
                expect(page).to_have_url(base+slug+'.html')
                page.wait_for_load_state('load')
        page.goto(base+'simplerag.html')
        page.locator('.product-lead .btn').click()
        assert page.url.endswith('/chat-with-pdfs.html')
        page.locator('[data-copy="example-prompt"]').click()
        expect(page.locator('[data-copy="example-prompt"]')).to_contain_text('Copied')
        page.locator('.theme-toggle').click()
        if width<760:
            page.locator('.menu-toggle').click()
            assert page.locator('.nav-links').is_visible()
        page.close()
    browser.close()
server.shutdown()
print(len(paths),'URLs per viewport, desktop and mobile.',issues)
assert not issues
