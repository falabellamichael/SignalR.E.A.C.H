"""Package the SEO update for an existing site. Account files stay on the host."""
import argparse
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo
from xml.etree import ElementTree
import re

DIST = Path(__file__).resolve().parents[1] / 'dist'
ORIGIN = 'https://www.signalreach.ca/'


def package(target):
    pages = []
    for loc in ElementTree.parse(DIST/'sitemap.xml').iterfind('.//{*}loc'):
        if not loc.text.startswith(ORIGIN):
            raise ValueError('Unexpected sitemap host')
        name = loc.text[len(ORIGIN):] or 'index.html'
        if not re.fullmatch(r'[a-z0-9-]+\.html',name) or name in ('login.html','profile.html','demo.html','welcome.html'):
            raise ValueError('Unexpected sitemap path')
        if name != 'privacy.html':
            pages.append(name)
    files = pages + ['.htaccess','robots.txt','sitemap.xml','facts.json','llms.txt','agents.md',
                     'assets/app.js','assets/theme.js','assets/ecosystem.css',
                     'assets/studio-theme-dark.png','assets/simplerag-pdf-search.webp']
    if len(files)!=len(set(files)) or 'index.html' not in pages:
        raise ValueError('Invalid sitemap')
    data = {name:(DIST/name).read_bytes() for name in files}
    if data['index.html'].count(b'name="google-site-verification"') != 1:
        raise ValueError('Google verification tag missing or duplicated')
    with ZipFile(target,'x',compression=ZIP_DEFLATED) as archive:
        for name, content in data.items():
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_DEFLATED
            info.date_time = ZipInfo.from_file(DIST/name).date_time
            archive.writestr(info,content)
    with ZipFile(target) as archive:
        assert archive.testzip() is None and archive.namelist()==files
        for name in files:
            assert archive.read(name)==data[name]
    print(f'Verified {len(files)} files including {len(pages)} HTML pages in {target}')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target',type=Path)
    package(parser.parse_args().target)
