"""Public product and subscription server descriptions for the website."""

PRODUCTS = [
    ('reach-studio', 'desktop', 'REACH Studio', 'Keep project files, chats, and agent teams in one desktop workspace. Give a team a brief and review its work alongside your files.'),
    ('signal-c', 'code', 'Signal-C', 'Write and edit code, then switch to the Agents workspace to plan a change or follow up on a coding session.'),
    ('reach-docs', 'file', 'REACH-Docs', 'Draft a letter, build a spreadsheet, or prepare slides. Ask the assistant for a revision while you work in the document.'),
    ('simplerag', 'book', 'SimpleRAG', 'Search your PDF library and ask questions about the documents. Use a local model to work with your files offline.'),
]

# Public snapshot of the subscription gateway's registered servers and its
# dedicated Thunderbird bridge. Store display copy only, never registry records.
SERVERS = [
    ('Vivaldi', 'globe', 'Browse a page and inspect its contents with the desktop browser connection.', ''),
    ('Vivaldi Mobile', 'window', 'Find a message or look up a calendar event through the connected Vivaldi service. Browser actions depend on the paired device.', ''),
    ('Proton Mail', 'send', 'Search a connected mailbox, read a message, or prepare a reply from your REACH conversation.', ''),
    ('Local CLI', 'code', 'Work with GitHub repositories and Hugging Face resources through the connected desktop command-line tools.', ''),
    ('Thunderbird', 'chat', 'Work with email, address book contacts, and calendar events through the connected desktop app.', 'Desktop bridge was offline'),
    ('Proton Calendar', 'grid', 'Look up events and manage a schedule in a connected Proton calendar.', 'Calendar connection was unavailable'),
]


def product_strip(icon):
    return ''.join(
        f'<a class="surface-label" href="platform.html#{key}">{icon(symbol)}<span>{name}</span></a>'
        for key, symbol, name, _ in PRODUCTS
    )


def account_callout(icon):
    return f'''<aside class="ecosystem-account">{icon('link')}<div><h2>Your tools follow your REACH account</h2>
      <p>Switch from REACH Studio to REACH-Docs and ask about the same connected mailbox. With REACH Subscription, each supported app can use the MCP servers enabled for your account and device.</p>
      <a class="text-link" href="addons.html">Explore MCP add-ons {icon('arrow')}</a></div></aside>'''


def product_cards(icon):
    return ''.join(
        f'<a id="{key}" class="ecosystem-product" href="{key}.html" aria-label="Explore {name}">'
        f'{icon(symbol)}<h2>{name}</h2><p>{description}</p>'
        f'<span class="text-link">Explore {name} {icon("arrow")}</span></a>'
        for key, symbol, name, description in PRODUCTS
    )


def ecosystem(icon):
    return f'''<section class="container ecosystem-directory" aria-label="REACH apps">
      <div class="ecosystem-products">{product_cards(icon)}</div>
      {account_callout(icon)}
    </section>'''


def addons_content(icon, page_hero):
    rows = []
    for name, symbol, description, status in SERVERS:
        note = f'<small>Dec 11 catalog check · {status}</small>' if status else ''
        rows.append(f'''<li class="addon-entry"><div class="addon-name">{icon(symbol)}<h3>{name}</h3></div>
          <p>{description}</p><strong class="addon-price">CAD $1.99</strong>{note}</li>''')
    return page_hero('REACH SUBSCRIPTION', 'MCP server <span class="accent">add-ons.</span>',
                     'Your tools follow your REACH account across apps.') + f'''
    <div class="container addon-directory">
      <section class="addon-explainer" aria-labelledby="addon-how"><h2 id="addon-how">One connection across your apps</h2>
        <div><p>A Model Context Protocol (MCP) server gives the assistant a way to use a tool, like searching your mailbox.
        REACH Subscription keeps track of the servers your account can use. Sign in with the same account and choose REACH Subscription in another supported app to use those connections there.</p>
        <p>For example, ask REACH Studio to find a delivery date in Proton Mail. Later, while drafting a letter in REACH-Docs, ask its assistant to look up the date in the same mailbox. One mail connection serves both apps.</p>
        <p>The available actions depend on the app, device, and permissions. Desktop tools such as Thunderbird need their connected desktop running.</p></div>
      </section>
      <section aria-labelledby="addon-servers"><div class="addon-heading"><h2 id="addon-servers">MCP servers</h2>
        <p>Catalog preview · December 11, 2026</p></div>
        <ul class="addon-list">{''.join(rows)}</ul>
      </section>
    </div>'''
