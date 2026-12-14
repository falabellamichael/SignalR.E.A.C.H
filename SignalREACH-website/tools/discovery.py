"""Build public search pages while retaining the site's hand-edited core page bodies."""
import json
import re
from html import escape as esc
from pathlib import Path
from build import CSP, header, footer, dialogs, icon, code_box
from ecosystem_content import PRODUCTS, SERVERS, product_cards
from search_content import CORE, APPS, GUIDES

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://www.signalreach.ca/'
INFO = {
    'guides': ('Practical AI guides', 'Choose a walkthrough for a project, a coding task, an office document or a PDF. Each includes a prompt you can try.'),
    'answers': ('SignalREACH questions and answers', 'Find the right app, compare local and hosted models and learn what happens when you switch between REACH apps.'),
    'facts': ('SignalREACH product facts', 'Find the names, roles and official links for the four SignalREACH apps, REACH Plus and the MCP server catalog.'),
    'ai-disclosure': ('How SignalREACH uses AI', 'Learn which examples are scripted, when a request goes to a model and what to review before you connect files or other tools.'),
    'changelog': ('SignalREACH website updates', 'See what changed in the app directory, guides and MCP catalog. Follow the release links for desktop software updates.'),
}
PRODUCT_INFO = {k:(name,desc) for k,_,name,desc in PRODUCTS}
PAGES = {**CORE, **PRODUCT_INFO, **{k:v[:2] for k,v in GUIDES.items()}, **INFO}
IMAGES = {
    'reach-studio': ('studio-theme-dark.png', 1024, 561, 'REACH Studio with the project runner, endpoint chat and agent list'),
    'simplerag': ('simplerag-pdf-search.webp', 1672, 941, 'Illustration of a magnifying glass linking highlighted passages across PDF reports'),
}
TAG = r'<meta name="google-site-verification" content="[\w-]{20,90}"\s*/?>'


def url(key):
    return BASE if key == 'index' else BASE + key + '.html'


def link(key, label=None):
    if key == 'privacy':
        label = 'Privacy policy'
    return f'<a class="text-link" href="{key}.html">{esc(label or PAGES[key][0])} {icon("arrow")}</a>'


def more(keys):
    return '<nav class="reading-links" aria-label="Related pages">' + ''.join(link(k) for k in keys) + '</nav>'


def metadata(key, title, desc):
    full = title + ' | SignalREACH'
    name, w, h, alt = IMAGES.get(key, ('og-image.png',1200,630,'SignalREACH AI workspace'))
    image = BASE + 'assets/' + name
    og = {'type':'article' if key in GUIDES else 'website', 'title':full, 'description':desc,
          'url':url(key), 'site_name':'SignalREACH', 'locale':'en_CA', 'image':image,
          'image:width':w, 'image:height':h, 'image:alt':alt,
          'image:type':'image/webp' if name.endswith('.webp') else 'image/png'}
    twitter = {'card':'summary_large_image','title':full,'description':desc,'image':image,'image:alt':alt}
    return (f'<title>{esc(full)}</title><meta name="description" content="{esc(desc)}">'
            f'<link rel="canonical" href="{url(key)}">'
            + ''.join(f'<meta property="og:{k}" content="{esc(str(v))}">' for k,v in og.items())
            + ''.join(f'<meta name="twitter:{k}" content="{esc(v)}">' for k,v in twitter.items()))


def structured(key, title, desc):
    org = {'@id':BASE+'#org'}
    kind = 'Article' if key in GUIDES else 'SoftwareApplication' if key in APPS else 'WebPage'
    data = {'@type':kind, 'name':PAGES[key][0], 'url':url(key), 'description':desc, 'publisher':org}
    if key in APPS:
        data['applicationCategory'] = 'DeveloperApplication' if key=='signal-c' else 'BusinessApplication'
    if key in GUIDES:
        data.update(headline=title, author={'@type':'Organization','name':'SignalREACH','url':BASE})
    if key in IMAGES:
        data['image'] = BASE+'assets/'+IMAGES[key][0]
    graph = [data]
    if key == 'index':
        graph = [{'@id':org['@id'],'@type':'Organization','name':'SignalREACH','url':BASE,
                  'logo':BASE+'assets/logo.png','sameAs':['https://github.com/falabellamichael/SignalR.E.A.C.H']},
                 {'@type':'WebSite','@id':BASE+'#site','name':'SignalREACH','url':BASE,'publisher':org}]
    else:
        trail = ['index'] + (['guides'] if key in GUIDES else ['platform'] if key in APPS else []) + [key]
        graph.append({'@type':'BreadcrumbList','itemListElement':[
            {'@type':'ListItem','position':i,'name':'SignalREACH' if k=='index' else PAGES[k][0],'item':url(k)}
            for i,k in enumerate(trail,1)]})
    return '<script type="application/ld+json">' + json.dumps(
        {'@context':'https://schema.org','@graph':graph}, ensure_ascii=False).replace('<','\\u003c') + '</script>'


def discovery_links(doc):
    if 'href="guides.html">Task guides' not in doc:
        doc = doc.replace('<h3>Resources</h3>', '<h3>Resources</h3><a href="guides.html">Task guides</a><a href="answers.html">Answers</a>')
        doc = doc.replace('<h3>SignalREACH</h3>', '<h3>SignalREACH</h3><a href="facts.html">Product facts</a><a href="changelog.html">Website updates</a>')
    return doc


def update_core(key, verification):
    path = ROOT / (key+'.html')
    head, body = path.read_text(encoding='utf-8').split('</head>',1)
    head = re.sub(r'<title>.*?</title>|<link rel="canonical"[^>]*>|<meta (?:name="(?:description|twitter:[^"]+)"|property="og:[^"]+")[^>]*>', '', head)
    if key == 'index':
        head = re.sub(TAG, '', head)
        head = re.sub(r'<script type="application/ld\+json">.*?</script>', '', head, flags=re.S)
        head += verification + structured(key,*CORE[key])
    head += metadata(key,*CORE[key])
    body = discovery_links(body)
    if key == 'platform':
        body = re.sub(r'(<div class="ecosystem-products">).*?</div>',
                      lambda m: m[1] + product_cards(icon) + '</div>', body, count=1, flags=re.S)
    if key == 'addons' and 'href="shared-mcp-tools.html"' not in body:
        body = body.replace('<ul class="addon-list">',link('shared-mcp-tools')+'<ul class="addon-list">')
    if key == 'index' and 'href="simplerag.html"' not in body:
        group = ''.join(link(k) for k in APPS)
        body = body.replace('</main>',f'<nav class="container app-directory-links" aria-label="Product guides">{group}</nav></main>')
    path.write_text(head+'</head>'+body,encoding='utf-8')


def figure(filename,w,h,alt):
    return f'<figure><a href="assets/{filename}"><img src="assets/{filename}" width="{w}" height="{h}" alt="{esc(alt)}"></a></figure>'


def app_page(key):
    name, desc = PRODUCT_INFO[key]
    line, guide, prompt, result, question, answer = APPS[key]
    demo = (f'<div class="work-example">{code_box(prompt,"Example prompt","example-prompt")}'
            f'<details open><summary>Sample result</summary><p>{esc(result)}</p></details></div>')
    art = figure(*IMAGES[key]) if key in IMAGES else demo
    intro = {'signal-c':'Try a code review','reach-docs':'Try a client update',
             'reach-studio':'Plan a team review','simplerag':'Compare two PDFs'}[key]
    body = f"""
    <section class="product-lead"><div><a class="eyebrow" href="platform.html">SignalREACH apps</a>
    <h1>{name}</h1><h2>{line}</h2><p>{esc(desc)}</p>
    <a class="btn btn-primary" href="{guide}.html">{intro} {icon('arrow')}</a></div>{art}</section>
    <section class="reading-grid"><div><h2>{question}</h2><p>{answer}</p>"""
    if key=='reach-studio':
        body += '<p>Windows users can start with the Microsoft Store. Check the releases page for available macOS and Linux builds, or follow the source setup instructions.</p>'+link('download','Get REACH Studio')
    if key=='simplerag':
        body += '<p>SimpleRAG’s desktop workflow supports Windows 10 and 11. Start with a small, text-based PDF and check the source passages before adding a larger library.</p>'+link('offline-pdf-search')
    if key=='signal-c':
        body += '<p>Try a change with a known outcome, such as allowing zero in a quantity field. Ask for a test first and compare the result with your acceptance criteria.</p>'
    if key=='reach-docs':
        body += '<p>With a supported mail tool enabled, you can ask for a source message while you write. Read the message before treating the assistant’s draft as final.</p>'
    body += '</div>'+(demo if key in IMAGES else more((guide,'shared-mcp-tools','platform')))+'</section>'
    return body + more(('guides','answers','ai-disclosure'))


def guide_page(key):
    title, desc, task, steps, prompt, check, links = GUIDES[key]
    rows = ''.join(f'<li><h3>{esc(h)}</h3><p>{esc(p)}</p></li>' for h,p in steps)
    action = link('docs','Play the email walkthrough') if key=='ai-automation' else ''
    return f"""<header class="reading-head"><a href="guides.html" class="eyebrow">Task guides</a>
    <h1>{esc(title)}</h1><p>{esc(desc)}</p>{action}</header>
    <div class="reading-grid"><article><h2>{esc(task)}</h2><ol>{rows}</ol></article>
    <aside>{code_box(prompt,"Try this prompt","example-prompt")}<h2>Check the result</h2>
    <p>{esc(check)}</p>{more(links)}</aside></div>"""


def facts():
    return {'name':'SignalREACH','url':BASE,
            'apps':[{'name':name,'description':desc,'url':url(k)} for k,(name,desc) in PRODUCT_INFO.items()],
            'plan':{'name':'REACH Plus','monthlyCAD':25,'taxIncluded':True,'url':url('subscription')},
            'catalog':{'asOf':'2026-12-11','pricePerServerCAD':1.99,'servers':[r[0] for r in SERVERS],'url':url('addons')},
            'guides':url('guides'),'aiDisclosure':url('ai-disclosure')}

def info_page(key):
    title, desc = INFO[key]
    top = f'<header class="reading-head"><a href="index.html" class="eyebrow">SignalREACH</a><h1>{title}</h1><p>{desc}</p></header>'
    if key=='guides':
        groups = [('Projects and code',('ai-agent-teams','ai-code-review','connect-ai-endpoint')),
                  ('PDFs and documents',('chat-with-pdfs','offline-pdf-search','ai-office-documents')),
                  ('Email and connected tools',('mcp-servers','shared-mcp-tools','proton-mail-mcp','ai-automation'))]
        panels = ''
        for label,keys in groups:
            rows = ''.join('<li>'+link(k)+'<p>'+esc(GUIDES[k][1])+'</p></li>' for k in keys)
            panels += f'<section class="guide-group"><h2>{label}</h2><ul>{rows}</ul></section>'
        return top + panels + more(tuple(APPS))
    if key=='facts':
        data = facts()
        items = ''.join(f'<li>{link(k)}<p>{esc(desc)}</p></li>' for k,(_,desc) in PRODUCT_INFO.items())
        return top + f"""<section class="guide-group"><h2>Applications</h2><ul>{items}</ul></section>
        <section class="guide-group"><h2>Plans and connections</h2><div><p>REACH Plus costs CAD ${data['plan']['monthlyCAD']} per month, tax included.
        The December 11 catalog lists CAD ${data['catalog']['pricePerServerCAD']} per MCP server. Availability depends on the app, account and connected device.</p>
        {more(('subscription','addons','ai-disclosure'))}<a class="text-link" href="facts.json">Read the product data as JSON</a></div></section>"""
    rows = {
        'answers': [
            ('Which app should I open?', 'Use REACH Studio for a project folder and agent team, Signal-C to edit code, REACH-Docs for an office file and SimpleRAG to search a PDF library.', 'platform'),
            ('Can I bring my own model?', 'REACH Studio supports compatible API endpoints. Use the provider’s model ID and base URL. Whether a model runs on your computer or on a remote service depends on that connection.', 'connect-ai-endpoint'),
            ('Will a tool follow me into another app?', 'A supported app using the same account and REACH Subscription can use eligible tools. A device connection may need its paired computer online. Include the details of your question again in the new app.', 'shared-mcp-tools'),
            ('Why is a PDF answer missing a page?', 'Scanned pages can lack searchable text. Try selecting a line in the PDF, check the extracted text and use OCR when necessary. Confirm that the relevant document was indexed.', 'chat-with-pdfs'),
            ('Does the email walkthrough send mail?', 'No. The browser walkthrough uses a fixed sample and simulates approval. A connected mailbox is a different workflow with its own permissions.', 'ai-automation')],
        'ai-disclosure': [
            ('Which examples are scripted?', 'The prompts and sample replies in these guides are written illustrations. Copying one does not run it. The browser email walkthrough simulates a reply and approval without accessing your inbox.', 'docs'),
            ('When does a model receive data?', 'Submitting a request in the hosted website demo sends the prompt and current project to REACH. In a desktop app, the selected connection determines where inference runs. Check each embedding, chat and reranking provider before adding sensitive material.', 'privacy'),
            ('What should I check before acting?', 'Model outputs can contain incorrect quotes, dates and code. Compare the source, inspect changes and review tool permissions. Check the recipient and text before sending any message.', 'mcp-servers')],
        'changelog': [
            ('December 14, 2026 · Product pages and guides', 'Each of the four apps now has a dedicated page. Ten task guides include example prompts and ways to check the result. The home address opens the main site directly. The logo mark on the homepage still opens the welcome screen.', 'guides'),
            ('December 11, 2026 · MCP catalog', 'The catalog describes six connections and explains which tools depend on a device. The delivery example shows how a lookup can be repeated in two supported apps.', 'addons'),
            ('Desktop release history', 'The dates above describe website changes. Check the desktop release notes and available builds separately.', 'download')],
    }[key]
    return top + ''.join(f'<section class="guide-group"><h2>{esc(h)}</h2><div><p>{esc(p)}</p>{link(k)}</div></section>' for h,p,k in rows)


def render(key):
    title, desc = PAGES[key]
    if key in APPS:
        title += ' – ' + APPS[key][0]
        body = app_page(key)
    else:
        body = guide_page(key) if key in GUIDES else info_page(key)
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark" data-motion="on">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="{CSP}"><meta name="color-scheme" content="dark light">
{metadata(key,title,desc)}{structured(key,title,desc)}
<link rel="icon" type="image/svg+xml" href="assets/favicon.svg">
<script src="assets/browser-session.js"></script><script src="assets/theme.js"></script>
<link rel="stylesheet" href="assets/styles.css"><link rel="stylesheet" href="assets/ecosystem.css">
<script src="assets/data.js" defer></script><script src="assets/app.js" defer></script></head>
<body id="top" class="subpage" data-page="{key}">{header(key)}
<main class="container reading" id="main">{body}</main>
{discovery_links(footer(key))}{dialogs()}</body></html>
"""


def verification_tag():
    home = ROOT/'index.html'
    match = re.search(TAG,home.read_text(encoding='utf-8')) if home.exists() else None
    return match[0] if match else ''


def generate(verification):
    if verification and not re.fullmatch(TAG, verification):
        raise ValueError('Invalid public verification meta tag')
    for key in CORE:
        update_core(key,verification)
    for key in [*APPS,*GUIDES,*INFO]:
        (ROOT/f'{key}.html').write_text(render(key),encoding='utf-8')
    entries = [f'  <url><loc>{url(key)}</loc></url>' for key in [*PAGES,'privacy']]
    (ROOT/'sitemap.xml').write_text('\n'.join(['<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',*entries,'</urlset>','']),encoding='utf-8')
    (ROOT/'facts.json').write_text(json.dumps(facts(),indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
    public = ['# SignalREACH','','> Desktop tools for projects, code, office documents and PDF search.','']
    public += [f'- [{name}]({url(k)}) — {desc}' for k,(name,desc) in PAGES.items()]
    (ROOT/'llms.txt').write_text('\n'.join(public)+'\n',encoding='utf-8')


if __name__ == '__main__':
    generate(verification_tag())
