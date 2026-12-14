/* Opt-in Qwen4 35B A3B workspace. Files stay local; requests use the visitor's REACH session. */
(() => {
  'use strict';
  const STORAGE = 'signalreach.website-workspace.v1';
  function mount() {
    const core = globalThis.SignalREACHWorkspaceCore;
    const studio = document.querySelector('.studio-window'), panel = document.querySelector('#preview-workspace');
    if (!core || !studio || !panel) return () => {};
    if (!document.body.classList.contains('demo-page')) {
      const link = document.createElement('a'); link.href = 'demo.html'; link.className = 'gemma-button gemma-toggle'; link.textContent = 'Try Qwen4 35B A3B';
      studio.querySelector('.window-bar').append(link);
      return () => link.remove();
    }
    const lifetime = new AbortController(), signal = lifetime.signal;
    const history = [];
    const on = (node, name, fn) => node.addEventListener(name, fn, {signal});
    const el = (tag, cls, text) => { const node = document.createElement(tag); node.className = cls || ''; if (text !== undefined) node.textContent = text; return node; };
    const button = text => { const node = el('button', 'gemma-button', text); node.type = 'button'; return node; };
    let files; try { files = core.restore(localStorage.getItem(STORAGE)); } catch (_) { files = {...core.starter}; }
    let enabled = false, destroyed = false, active = 'index.html', edit = null, request = null, frame = null, channel = '', composing = false, previewTimer = 0, knownToken = '';
    let previewStorage = {}, frameActivity = null;
    let draftFiles = null, websiteEntry = 'index.html', savedEntry = '';
    let documentMode = false;
    const documentStarter = {'document.md':'# Project brief\n\nUse this brief to agree on the outcome, the work involved, and the first decision your team needs to make.\n\n## Objective\n\nDescribe who the project serves and what should be different when the work is complete.\n\n## Deliverables\n\n- Define what the team will hand over.\n- Identify who will review and approve each item.\n\n## Next steps\n\n1. Confirm the scope with the project owner.\n2. Set a date for the first review.'};
    const storageKey = () => documentMode ? 'signalreach.document-workspace.v1' : STORAGE;
    try { const stored = JSON.parse(localStorage.getItem('signalreach.website-preview.v1') || '{}'); if (validStorage(stored)) previewStorage = stored; } catch (_) {}
    const original = [...panel.children].map(node => [node, node.hidden]);
    const pill = studio.querySelector('.window-bar > .pill'), oldPill = pill?.textContent;
    const hint = studio.parentElement.querySelector('.preview-hint'), oldHint = hint?.innerHTML;
    const footer = studio.querySelector('.window-footer'), oldFooter = footer?.innerHTML;
    const caption = studio.parentElement.querySelector('.preview-caption'), oldCaption = caption?.textContent;
    const toggle = button('Try Qwen4 35B A3B'); toggle.classList.add('gemma-toggle'); toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', 'false'); toggle.setAttribute('aria-controls', 'gemma-workspace');
    studio.querySelector('.window-bar').append(toggle);
    const workspace = el('div', 'gemma-workspace'); workspace.id = 'gemma-workspace'; workspace.hidden = true;
    const explorer = el('aside', 'gemma-explorer'); explorer.setAttribute('aria-label', 'AI website files');
    const fileCount = el('p'), fileList = el('div', 'gemma-file-list');
    explorer.append(el('strong', '', 'YOUR PROJECT'), fileCount, fileList);
    let fileButtons = [];
    const reset = button('Start over'); explorer.append(reset, el('p', 'gemma-small', 'Saved in this browser. Ask Qwen4 35B A3B to build your idea and create the files it needs. No uploads.'));
    const center = el('section', 'gemma-center'); center.setAttribute('aria-label', 'Website source and preview');
    const bar = el('div', 'gemma-bar'), fileTitle = el('strong', '', active), viewCode = button('Code'), run = button('Preview website');
    const mode = el('select', 'gemma-button'); mode.setAttribute('aria-label', 'Project type');
    for (const [value, text] of [['website','Website'], ['document','Word document']]) { const option = el('option', '', text); option.value = value; mode.append(option); }
    const download = button('Download .docx'); download.hidden = true;
    bar.append(mode, fileTitle, viewCode, run, download);
    const source = el('pre', 'gemma-source'); source.tabIndex = 0; source.setAttribute('aria-label', 'Read-only website source');
    const preview = el('div', 'gemma-preview'); preview.hidden = true;
    const previewStatus = el('p', 'gemma-small', 'Select Preview website to run the starter.'); previewStatus.setAttribute('role', 'status');
    center.append(bar, source, preview, previewStatus);
    const chat = el('section', 'gemma-chat'); chat.setAttribute('aria-label', 'Build with Qwen4 35B A3B');
    const header = el('div', 'gemma-bar assistant-header'), identity = el('div', 'assistant-identity');
    identity.append(el('strong', '', 'Project assistant'), el('small', '', 'Qwen4 35B A3B'));
    header.append(identity);
    const login = el('a', 'gemma-button', 'Sign in'); login.href = 'login.html'; header.append(login);
    const log = el('div', 'gemma-log'); log.setAttribute('role', 'log'); log.setAttribute('aria-live', 'polite'); log.tabIndex = 0;
    const thinking = el('div', 'gemma-thinking'); thinking.hidden = true; thinking.setAttribute('role', 'status');
    const thinkingTrack = el('span', 'gemma-thinking-track'); thinkingTrack.setAttribute('aria-hidden', 'true');
    thinking.append(el('span', '', 'Working'), thinkingTrack);
    const review = el('div', 'gemma-review'); review.hidden = true;
    const form = el('form', 'gemma-form');
    const label = el('label', '', 'Describe your website or the next change'); label.htmlFor = 'gemma-prompt';
    const input = el('textarea'); input.id = 'gemma-prompt'; input.maxLength = core.maxPrompt; input.rows = 3; input.required = true; input.placeholder = 'Build a landing page for a neighbourhood bakery…';
    input.setAttribute('aria-describedby', 'gemma-context-note');
    const actions = el('div', 'gemma-bar'), send = button('Send message'), stop = button('Stop'); send.type = 'submit'; stop.hidden = true;
    actions.append(send, stop);
    const status = el('p', 'gemma-small'); status.setAttribute('role', 'status');
    const note = el('p', 'gemma-small', 'Your prompt and generated project files go to REACH when you send. Your account’s model access and usage limits apply. No uploads; keep secrets out.'); note.id = 'gemma-context-note';
    form.append(label, input, actions, status, note); chat.append(header, log, thinking, review, form);
    workspace.append(explorer, center, chat); panel.append(workspace);
    const session = globalThis.ReachBrowserSession.current;
    function accountState(resetStatus = false) {
      const token = session(); login.hidden = Boolean(token);
      if (resetStatus || !status.textContent || token !== knownToken) status.textContent = token ? 'Ready · Requests use your REACH account' : 'Sign in to REACH, then return here to build with Qwen4 35B A3B.';
      knownToken = token; send.disabled = Boolean(request) || !token;
    }
    function activityTree(title, state, open = false) {
      const root = el('details', 'assistant-activity'), summary = el('summary');
      const badge = el('span', 'activity-state', state), list = el('ul', 'activity-tree');
      summary.append(el('strong', '', title), badge); root.append(summary, list); root.open = open;
      log.append(root);
      const branches = new Map();
      return {
        state(value) { badge.textContent = value; },
        record(tool, detail) {
          const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
          let branch = branches.get(tool);
          if (!branch) {
            const row = el('li'), items = el('ul');
            row.append(el('strong', '', tool), items); list.append(row);
            branch = {items, seen:new Set()}; branches.set(tool, branch);
          }
          if (!branch.seen.has(detail)) {
            branch.items.append(el('li', '', detail)); branch.seen.add(detail);
            if (follow) log.scrollTop = log.scrollHeight;
          }
        }
      };
    }
    function welcome() {
      history.length = 0; log.replaceChildren();
      addMessage(documentMode ? 'What are you writing? Tell me the audience and what the document needs to cover.' : 'What would you like to build? Describe a website or a change to this project.');
      const tools = activityTree('Workspace tools', 'Available');
      tools.record('Project files', 'Read the current files and prepare edits for review.');
      tools.record('Qwen4 35B A3B', 'Generate a draft using your REACH account.');
      if (documentMode) {
        tools.record('Document preview', 'Format headings, paragraphs, and lists.');
        tools.record('Word export', 'Download an applied document as .docx.');
      } else tools.record('Live website preview', 'Run completed file edits in the isolated browser preview.');
      tools.record('Review and save', 'Compare the files, then apply or discard the draft.');
    }
    function addMessage(text, role = '') {
      const node = el('div', 'assistant-message ' + (role === 'user' ? 'gemma-user' : ''));
      node.append(el('strong', 'message-author', role === 'user' ? 'You' : role === 'error' ? 'Request error' : 'REACH'), el('p', '', text)); log.append(node);
      if (role === 'error') { node.classList.add('gemma-error'); node.setAttribute('role', 'alert'); }
      while (log.children.length > 16) log.firstElementChild.remove(); log.scrollTop = log.scrollHeight;
    }
    function save() {
      try { localStorage.setItem(storageKey(), JSON.stringify({version:1, files})); return true; }
      catch (_) { status.textContent = 'Changes are in this tab only; browser storage is unavailable.'; return false; }
    }
    function showFile(name) {
      if (!Object.hasOwn(files, name)) name = Object.keys(files)[0];
      clearTimeout(previewTimer); frame?.remove(); frame = null; channel = '';
      active = name; source.textContent = files[name]; source.hidden = false; preview.hidden = true; fileTitle.textContent = name;
      download.hidden = !/\.(md|txt)$/i.test(active);
      previewStatus.textContent = 'Read-only source · Ask Qwen4 35B A3B to make changes, then preview.';
      fileButtons.forEach(node => node.setAttribute('aria-pressed', String(node.dataset.projectFile === name)));
    }
    function renderFiles() {
      fileList.replaceChildren(); fileButtons = Object.keys(files).map(name => {
        const node = button(name); node.dataset.projectFile = name; node.title = name;
        node.onclick = () => showFile(name); fileList.append(node); return node;
      }); fileCount.textContent = `${fileButtons.length} files · AI edits`;
    }
    let reviewActivity = null;
    function clearReview(outcome = 'Superseded') {
      reviewActivity?.state(outcome); reviewActivity = null;
      edit = null; review.replaceChildren(); review.hidden = true;
    }
    function refreshWebsite(project, preferred = websiteEntry, activity = null) {
      if (project && !draftFiles) savedEntry = websiteEntry;
      draftFiles = project;
      const current = project || files;
      const entry = Object.hasOwn(current, preferred) ? preferred : Object.keys(current).find(name => /\.html?$/i.test(name));
      if (entry) runPreview(entry, activity);
      else showFile(active);
    }
    function discardDraft() {
      if (draftFiles) refreshWebsite(null, savedEntry);
    }
    function stopRequest(message = 'Stopped. No files were changed. The server may still count a request already accepted.') {
      if (!request) return;
      const pending = request; request = null; pending.abort(); pending.activity.state('Stopped'); discardDraft(); setBusy(false); status.textContent = message;
    }
    function setBusy(value) {
      thinking.hidden = !value;
      send.disabled = value || !session(); input.disabled = value; reset.disabled = value; mode.disabled = value; stop.hidden = !value;
      log.setAttribute('aria-busy', String(value));
    }
    function showReview(proposed, activity) {
      clearReview(); edit = proposed;
      if (!edit.changed.length) return;
      reviewActivity = activity;
      review.hidden = false; review.append(el('strong', '', `Review ${edit.changed.length} changed file${edit.changed.length === 1 ? '' : 's'}`));
      for (const name of edit.changed) {
        const details = el('details'), summary = el('summary', '', name);
        details.append(summary, el('p', 'gemma-small', Object.hasOwn(files, name) ? 'Current' : 'New file'), el('pre', '', files[name] || ''), el('p', 'gemma-small', 'Proposed'), el('pre', '', edit.files[name])); review.append(details);
      }
      const apply = button('Apply changes'), discard = button('Discard'); review.append(apply, discard);
      on(apply, 'click', () => {
        try {
          const selected = edit.changed.find(name => /\.(md|txt)$/i.test(name));
          files = core.apply(edit, files); clearReview('Applied'); renderFiles();
          status.textContent = 'Changes applied.';
          activity.record('Project storage', save() ? 'Saved in this browser' : 'Applied in this tab only');
          if (documentMode) { showFile(selected || active); runPreview(); }
          else refreshWebsite(null, websiteEntry, activity);
          if (documentMode && !preview.hidden) activity.record('Document preview', active);
        } catch (error) { clearReview('Failed'); discardDraft(); status.textContent = error.message; }
      });
      on(discard, 'click', () => { clearReview('Discarded'); discardDraft(); status.textContent = 'Proposal discarded. Your files are unchanged.'; });
    }
    async function api(path, token, abortSignal, body, onFile) {
      const response = await globalThis.ReachBrowserSession.request(path, token, {method:body ? 'POST' : 'GET', signal:abortSignal, credentials:'omit', cache:'no-store', redirect:'error',
        headers:body ? {'Content-Type':'application/json'} : {}, ...(body ? {body:JSON.stringify(body)} : {})});
      if (response.status === 401 && session() === token) { globalThis.ReachBrowserSession.clear(token); accountState(true); }
      return onFile ? core.readWebsiteReply(response, onFile) : core.readJSON(response);
    }
    async function ask(event) {
      event.preventDefault(); if (!enabled || request || composing) return;
      const token = session(); if (!token) { accountState(); return; }
      let messages, rawReply = '';
      try { messages = core.messages(input.value, files, history, documentMode); } catch (error) { status.textContent = error.message; addMessage(error.message, 'error'); return; }
      const prompt = input.value.trim(), base = core.snapshot(files), pending = new AbortController(); request = pending;
      clearReview(); discardDraft(); setBusy(true); addMessage(prompt, 'user'); status.textContent = 'Checking REACH model access…';
      const activity = activityTree('Tool activity', 'Connecting', true);
      pending.activity = activity;
      for (const name of Object.keys(files)) activity.record('Project context', name);
      log.scrollTop = log.scrollHeight;
      try {
        await api('/v1/account', token, pending.signal);
        if (pending.signal.aborted) return;
        activity.record('REACH account', 'Session verified');
        const catalog = await api('/v1/models', token, pending.signal);
        if (pending.signal.aborted) return;
        activity.record('REACH account', 'Model catalog received');
        const result = await core.requestQwen(catalog, messages, model => {
          pending.signal.throwIfAborted();
          if (session() !== token) throw new Error('Your sign-in changed. Please send your request again.');
          const hardware = model === 'qwen4-35b-petpig' ? 'PetPigFarm · NVIDIA' : 'Hermes · AMD fallback';
          activity.state('Generating');
          activity.record('Model request', hardware);
          status.textContent = `Qwen4 35B A3B is building a proposal on ${hardware}…`;
          const onFile = documentMode ? undefined : block => {
            pending.signal.throwIfAborted();
            if (session() !== token || request !== pending) throw new Error('This request is no longer active.');
            const partial = core.proposal(block, draftFiles || files);
            if (partial.changed.length) {
              for (const name of partial.changed) activity.record('Draft edits', name);
              refreshWebsite(partial.files, partial.changed.find(name => /\.html?$/i.test(name)), activity);
            }
          };
          return api('/v1/chat/completions', token, pending.signal, {model, messages, stream:!documentMode}, onFile);
        });
        if (!enabled || destroyed || request !== pending || pending.signal.aborted) return;
        if (session() !== token) throw new Error('Your sign-in changed. No files were changed.');
        if (core.snapshot(files) !== base) throw new Error('The project changed during this request. Please try again.');
        rawReply = documentMode ? core.completion(result) : result;
        const proposed = core.proposal(rawReply, files);
        for (const name of proposed.changed) activity.record('Draft edits', name);
        if (!documentMode && proposed.changed.length) {
          if (!draftFiles || core.snapshot(draftFiles) !== core.snapshot(proposed.files)) {
            refreshWebsite(proposed.files, proposed.changed.includes(websiteEntry) ? websiteEntry : proposed.changed.find(name => /\.html?$/i.test(name)), activity);
          }
        } else discardDraft();
        history.push({role:'user',content:prompt},{role:'assistant',content:proposed.message}); if (history.length > 8) history.splice(0,history.length-8);
        activity.state(proposed.changed.length ? 'Ready for review' : 'Complete');
        if (proposed.changed.length) activity.record('File review', `${proposed.changed.length} changed ${proposed.changed.length === 1 ? 'file' : 'files'}`);
        addMessage(proposed.message || (proposed.changed.length ? 'The draft is ready for review.' : 'No files changed.')); showReview(proposed, activity); input.value = '';
        status.textContent = proposed.changed.length ? 'Review the proposed files, then apply or discard.' : 'Qwen4 35B A3B replied without changing any files.';
      } catch (error) {
        if (request === pending && !pending.signal.aborted) {
          activity.state('Failed');
          discardDraft();
          status.textContent = error instanceof TypeError ? 'Could not reach REACH. Check your connection and try again.' : error.message;
          addMessage(status.textContent, 'error');
          if (rawReply) { const details = el('details', 'gemma-raw-reply'); details.append(el('summary', '', 'Read Qwen4 35B A3B’s reply'), el('pre', '', rawReply)); log.append(details); }
        }
      } finally {
        if (request === pending) { request = null; setBusy(false); }
      }
    }
    function validStorage(value) { return value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(item => typeof item === 'string') && JSON.stringify(value).length <= 262144; }
    function runPreview(entry, activity = null) {
      if (!enabled) return;
      frameActivity = activity;
      const current = draftFiles || files;
      if (documentMode && /\.(md|txt)$/i.test(active) && !entry) {
        clearTimeout(previewTimer); frame?.remove(); frame = null; channel = '';
        const paper = el('article', 'gemma-document'); paper.setAttribute('aria-label', 'Document preview');
        let list = null;
        for (const block of core.documentBlocks(files[active])) {
          if (block.type !== 'li') {
            list = null;
            paper.append(el(block.type, '', block.text));
            continue;
          }
          const marker = /^(?:(\d+)[.)]|[-*+])\s+/.exec(block.text);
          const tag = marker[1] ? 'ol' : 'ul';
          if (list?.localName !== tag) { list = el(tag); paper.append(list); }
          const item = el('li', '', block.text.slice(marker[0].length));
          if (tag === 'ol') item.value = Number(marker[1]);
          list.append(item);
        }
        preview.replaceChildren(paper); preview.hidden = false; source.hidden = true;
        fileTitle.textContent = active + ' · Preview'; previewStatus.textContent = 'Document preview · Download .docx to open in Word. Basic headings, paragraphs, and lists; other Markdown stays as text.'; return;
      }
      entry = entry || (/\.html?$/i.test(active) && !source.hidden ? active : Object.hasOwn(current, websiteEntry) ? websiteEntry : Object.keys(current).find(name => /\.html?$/i.test(name)));
      if (!entry || !core.validPath(entry) || !Object.hasOwn(current, entry)) { previewStatus.textContent = 'Ask Qwen4 35B A3B to create an HTML entry page to preview this project.'; return; }
      websiteEntry = entry;
      core.validate(current); frame?.remove(); channel = crypto.randomUUID();
      frame = document.createElement('iframe'); frame.title = 'Your website preview'; frame.setAttribute('sandbox', 'allow-scripts'); frame.referrerPolicy = 'no-referrer';
      frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
      frame.dataset.entry = entry; frame.src = 'assets/workspace-preview.html?v=d5ee6142826a'; preview.replaceChildren(frame); preview.hidden = false; source.hidden = true; fileTitle.textContent = entry + (draftFiles ? ' · Live draft' : ' · Preview');
      previewStatus.textContent = 'Loading isolated preview…';
      activity?.record('Live preview', 'Opened ' + entry);
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => { if (frame) previewStatus.textContent = 'The preview could not start. Try Preview website again.'; }, 10000);
    }
    on(window, 'message', event => {
      if (!enabled || !frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
      if (event.data?.type === 'reach-preview-ready') frame.contentWindow.postMessage({type:'reach-preview-render', files:core.validate(draftFiles || files), entry:frame.dataset.entry, storage:previewStorage, channel}, '*');
      if (event.data?.type === 'reach-preview-status' && event.data.channel === channel && typeof event.data.text === 'string') {
        clearTimeout(previewTimer); previewStatus.textContent = event.data.text.slice(0,300);
        if (previewStatus.textContent.startsWith('Preview ready')) frameActivity?.record('Live preview', 'Rendered ' + frame.dataset.entry);
      }
      if (event.data?.type === 'reach-preview-navigate' && event.data.channel === channel && core.validPath(event.data.path) && Object.hasOwn(draftFiles || files, event.data.path) && /\.html?$/i.test(event.data.path)) runPreview(event.data.path);
      if (!draftFiles && event.data?.type === 'reach-preview-storage' && event.data.channel === channel && validStorage(event.data.storage)) { previewStorage = event.data.storage; try { localStorage.setItem('signalreach.website-preview.v1', JSON.stringify(previewStorage)); } catch (_) {} }
    });
    function setEnabled(value) {
      stopRequest(); enabled = value; clearReview(); toggle.setAttribute('aria-checked', String(value)); toggle.textContent = value ? 'Try Qwen4 35B A3B · On' : 'Try Qwen4 35B A3B';
      workspace.hidden = !value; panel.classList.toggle('gemma-enabled', value);
      original.forEach(([node, hidden]) => { node.hidden = value || hidden; });
      if (pill) pill.textContent = value ? 'Your browser workspace' : oldPill;
      if (caption) caption.textContent = value ? 'LIVE Qwen4 35B A3B · YOUR BROWSER PROJECT' : oldCaption;
      if (hint) { if (value) hint.textContent = 'Website changes appear live as files are written. Apply to save the draft or discard to restore your site. In Word document mode, apply your draft to download it as .docx.'; else hint.innerHTML = oldHint; }
      if (footer) { if (value) footer.textContent = 'Browser-local projects · AI edits with review · Website previews & Word downloads'; else footer.innerHTML = oldFooter; }
      if (value) { document.querySelector('[data-preview="workspace"]')?.click(); welcome(); renderFiles(); showFile(active); accountState(true); refreshWebsite(null); }
      else { clearTimeout(previewTimer); frame?.remove(); frame = null; }
    }
    on(toggle, 'click', () => setEnabled(!enabled)); on(form, 'submit', ask); on(stop, 'click', () => stopRequest());
    on(input, 'compositionstart', () => { composing = true; }); on(input, 'compositionend', () => { composing = false; });
    on(workspace, 'keydown', event => { if (event.key === 'Escape' && request) { event.preventDefault(); stopRequest(); } });
    on(viewCode, 'click', () => showFile(active)); on(run, 'click', () => runPreview());
    on(mode, 'change', () => {
      save(); clearReview(); draftFiles = null; documentMode = mode.value === 'document';
      files = {...(documentMode ? documentStarter : core.starter)};
      try { const saved = JSON.parse(localStorage.getItem(storageKey())); if (saved?.version === 1) files = core.validate(saved.files); } catch (_) {}
      active = documentMode ? 'document.md' : 'index.html';
      run.textContent = documentMode ? 'Preview document' : 'Preview website'; viewCode.textContent = documentMode ? 'Text' : 'Code';
      label.textContent = documentMode ? 'Describe your document or the next revision' : 'Describe your website or the next change';
      input.placeholder = documentMode ? 'Write a one-page proposal for a community garden, with a budget and next steps...' : 'Build a landing page for a neighbourhood bakery...'; input.value = '';
      center.setAttribute('aria-label', documentMode ? 'Document text and preview' : 'Website source and preview'); explorer.setAttribute('aria-label', 'AI project files'); source.setAttribute('aria-label', 'Read-only project text');
      renderFiles(); showFile(active); welcome(); accountState(true); if (documentMode) runPreview(); else refreshWebsite(null);
    });
    on(download, 'click', () => {
      try {
        const blob = core.docx(files[active]), url = URL.createObjectURL(blob), link = el('a');
        link.href = url; link.download = active.split('/').pop().replace(/\.(md|txt)$/i, '') + '.docx'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        activityTree('Word export', 'Download started').record('Document to Word', active + ' → ' + link.download);
        while (log.children.length > 16) log.firstElementChild.remove();
        log.scrollTop = log.scrollHeight;
        status.textContent = 'Word document downloaded from the currently applied text.';
      } catch (error) { status.textContent = error.message; }
    });
    on(reset, 'click', () => { if (!confirm('Replace this browser’s project with the starter?')) return; files = {...(documentMode ? documentStarter : core.starter)}; draftFiles = null; previewStorage = {}; try { localStorage.removeItem('signalreach.website-preview.v1'); } catch (_) {} clearReview(); renderFiles(); showFile(documentMode ? 'document.md' : 'index.html'); welcome(); status.textContent = 'Starter restored.'; save(); runPreview(); });
    on(window, 'storage', () => { if (enabled && !request) accountState(); });
    on(window, 'focus', () => { if (enabled && !request) accountState(); });
    setEnabled(true); toggle.hidden = true;
    return () => { destroyed = true; setEnabled(false); lifetime.abort(); workspace.remove(); toggle.remove(); };
  }
  globalThis.SignalREACHWorkspaceUI = Object.freeze({mount});
})();
