// ---------- conversations (project-scoped, branching) ----------
let agentProjectDir = null;   // project the sidebar tree is scoped to
let agentTreeRevision = 0;

function renderBackgroundAgentGates() {
  backgroundAgentAlertsEl.replaceChildren();
  backgroundAgentAlertsEl.classList.toggle('hidden', !backgroundAgentGates.size);
  for (const gate of backgroundAgentGates.values()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'background-agent-alert';
    button.title = `${gate.name} — ${gate.detail}`;
    const name = document.createElement('strong');
    name.textContent = gate.name;
    const state = document.createElement('span');
    state.textContent = gate.action || 'Open';
    button.append(name, state);
    button.onclick = async () => {
      backgroundAgentGates.delete(gate.agentId);
      renderBackgroundAgentGates();
      await showTab('agents');
      await selectAgent({ id: gate.agentId });
    };
    backgroundAgentAlertsEl.appendChild(button);
  }
}

function setBackgroundAgentGate(agentId, detail, { clear = false, action = 'Open' } = {}) {
  const id = String(agentId || '');
  if (!id) return;
  if (clear) backgroundAgentGates.delete(id);
  else {
    const known = agents.find(agent => agent.id === id);
    backgroundAgentGates.set(id, { agentId: id, name: known?.name || 'Background agent', detail: String(detail || 'Needs attention'), action });
    if (!known) void reachApi.agents.get(id).then(agent => {
      const gate = backgroundAgentGates.get(id);
      if (!agent || !gate) return;
      gate.name = agent.name || gate.name;
      renderBackgroundAgentGates();
    }).catch(() => {});
  }
  renderBackgroundAgentGates();
}

async function loadAgentProjectSelect() {
  const revision = projectSelectionRevision;
  // Options = saved projects (plus an explicitly active project that was not
  // just removed). Historical chats must not resurrect removed projects here.
  const projects = await reachApi.getProjects();
  agents = await reachApi.agents.list();
  if (revision !== projectSelectionRevision) return;
  const dirs = new Set(projects.map(p => p.dir));
  const removed = typeof removedProjectDirs !== 'undefined' ? removedProjectDirs : null;
  if (currentProject && !removed?.has(currentProject.dir)) dirs.add(currentProject.dir);
  const select = $('#agent-project-select');
  const prev = agentProjectDir;
  select.innerHTML = '';
  const sorted = [...dirs].sort();
  for (const d of sorted) {
    const opt = document.createElement('option');
    opt.value = d;
    const p = projects.find(p => p.dir === d);
    opt.textContent = p ? p.name : d.split(/[\\/]/).pop();
    opt.title = d;
    select.appendChild(opt);
  }
  if (prev && dirs.has(prev)) { select.value = prev; agentProjectDir = prev; }
  else if (sorted.length) { agentProjectDir = sorted[0]; select.value = agentProjectDir; }
  else { agentProjectDir = null; }
}

$('#agent-project-select').onchange = async (e) => {
  const option = e.target.selectedOptions[0];
  if (option) await selectProject({ name: option.textContent, dir: option.value });
};

function relativeTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const delta = Date.now() - n;
  if (delta < 45000) return 'now';
  const mins = Math.round(delta / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 36) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d`;
  const d = new Date(n);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function shortStatus(status) {
  switch (status) {
    case 'running': return 'run';
    case 'waiting_input':
    case 'waiting_edits':
    case 'waiting_approval': return 'wait';
    case 'paused': return 'pause';
    case 'failed':
    case 'error': return 'err';
    case 'stopped': return 'stop';
    case 'completed': return 'done';
    default: return 'idle';
  }
}

async function loadAgentTree() {
  const revision = ++agentTreeRevision;
  const treeEl = $('#agent-tree');
  treeEl.innerHTML = '';
  const draftRow = document.createElement('div');
  draftRow.className = 'tree-node';
  const draftButton = document.createElement('button');
  draftButton.id = 'tree-new-chat';
  draftButton.className = 'tree-label tree-new-chat';
  draftButton.type = 'button';
  draftButton.textContent = 'New Chat';
  draftButton.onclick = () => selectNewChat();
  draftRow.appendChild(draftButton);
  const markDraft = () => {
    const selected = !currentAgent || currentAgent.draft === true;
    draftRow.classList.toggle('active', selected);
    if (selected) draftButton.setAttribute('aria-current', 'page');
    else draftButton.removeAttribute('aria-current');
  };
  markDraft();
  treeEl.appendChild(draftRow);
  if (!agentProjectDir) {
    const hint = document.createElement('div');
    hint.className = 'dim tree-empty';
    hint.textContent = 'Choose a project when you send your first message.';
    treeEl.appendChild(hint);
    return;
  }
  const dir = agentProjectDir;
  const res = await reachApi.agents.tree(dir);
  if (dir !== agentProjectDir || revision !== agentTreeRevision) return;
  if (!res.ok || !res.tree.length) {
    return;
  }
  const renderNode = (node) => {
    if (currentAgent?.id === node.id && currentAgent.draft) {
      delete currentAgent.draft;
      newChatDrafts.delete(node.id);
      currentAgent.name = node.name;
      agentNameEl.textContent = agentNameEl.title = node.name;
      $('#agent-info-summary-name').textContent = node.name;
    }
    const row = document.createElement('div');
    row.className = 'tree-node';
    row.style.paddingLeft = (6 + node.depth * 16) + 'px';
    const label = document.createElement('div');
    label.className = 'tree-label';
    const dot = document.createElement('span');
    const attention = ['waiting_input', 'waiting_edits', 'paused', 'failed', 'error'].includes(node.status);
    dot.className = 'tree-dot ' + (node.status === 'running' ? 'run' : attention ? 'attention' : node.messageCount ? 'ok' : 'idle');
    label.appendChild(dot);
    const brief = document.createElement('span');
    brief.className = 'tree-brief';
    const word = String(node.name || '').trim().split(/\s+/)[0] || '';
    brief.dataset.word = word;
    brief.textContent = word;
    brief.setAttribute('aria-hidden', 'true');
    label.appendChild(brief);
    const name = document.createElement('span');
    name.className = 'tree-name';
    name.textContent = node.depth > 0 ? '⑂ ' + node.name : node.name;
    name.title = `${node.messageCount} msgs · ${node.status}` + (node.forkIndex !== null ? ` · branched at message ${node.forkIndex}` : '');
    label.appendChild(name);
    const meta = document.createElement('span');
    const tone = node.status === 'running' ? 'run' : attention ? 'attention' : node.messageCount ? 'ok' : 'idle';
    meta.className = 'tree-meta ' + tone;
    const statusText = shortStatus(node.status);
    const timeText = relativeTime(node.updatedAt || node.createdAt);
    if (statusText) {
      const statusEl = document.createElement('span');
      statusEl.className = 'tree-status';
      statusEl.textContent = statusText;
      meta.appendChild(statusEl);
    }
    if (timeText) {
      if (statusText) {
        const sep = document.createElement('span');
        sep.className = 'tree-sep';
        sep.textContent = ' · ';
        meta.appendChild(sep);
      }
      const timeEl = document.createElement('span');
      timeEl.className = 'tree-time';
      timeEl.textContent = timeText;
      meta.appendChild(timeEl);
    }
    meta.title = name.title;
    label.title = node.name;
    label.appendChild(meta);
    const del = document.createElement('button');
    del.className = 'tree-delete';
    del.title = `Delete "${node.name}"`;
    del.setAttribute('aria-label', `Delete conversation "${node.name}"`);
    del.textContent = 'x';
    del.onclick = async (e) => {
      e.stopPropagation();
      await deleteAgentById(node.id, node.name);
    };
    label.appendChild(del);
    row.appendChild(label);
    row.onclick = () => selectAgent(node);
    if (currentAgent && currentAgent.id === node.id) row.classList.add('active');
    treeEl.appendChild(row);
    for (const child of node.children || []) renderNode(child);
  };
  for (const root of [...res.tree].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))) renderNode(root);
  markDraft();
  window.ReachWorkspace?.syncControls();
}

function rememberNewChatDraft() {
  rememberChatScroll();
  if (currentAgent) newChatDrafts.set(currentAgent.id, {
    text: composerInput.value, attachments: [...composerAttachments],
  });
}

reachApi.onCompanionOpen?.(async ({ agentId }) => {
  try {
    await showTab('agents');
    if (agentId) await selectAgent({ id: agentId }, { preserveEditors: true });
  } catch (error) { showNotice(error.message); }
});

async function selectAgent(a, { preserveEditors = false } = {}) {
  closeComposerSuggestions();
  invalidateComposerCatalog();
  if (!preserveEditors && [...openFiles.values()].some(f => f.dirty) && !await confirmAction('There are unsaved editor changes. Discard them and switch conversation?')) return;
  const revision = ++projectSelectionRevision;
  let selected = await reachApi.agents.get(a.id);
  if (!selected || revision !== projectSelectionRevision) return;
  if (jevAutoRoutingAgentId && jevAutoRoutingAgentId !== selected.id) {
    jevAutoCancelled = true;
    await reachApi.agents.stop(jevAutoRoutingAgentId);
    if (revision !== projectSelectionRevision) return;
  }
  setBackgroundAgentGate(selected.id, '', { clear: true });
  if (!preserveEditors) resetEditors();

  if (selected.dir && !await selectProject({
    name: [...$('#agent-project-select').options].find(o => o.value === selected.dir)?.textContent || selected.dir.split(/[\\/]/).pop(),
    dir: selected.dir,
  }, { openDraft: false })) return;
  // Project selection refreshes several panels asynchronously. A background
  // run may finish during that work, before its events target this chat.
  const selectedRevision = projectSelectionRevision;
  const latest = await reachApi.agents.get(a.id);
  if (!latest || selectedRevision !== projectSelectionRevision || latest.dir !== selected.dir) return;
  selected = latest;
  rememberNewChatDraft();
  currentAgent = selected;
  syncSelectedTeamRun();
  const draft = newChatDrafts.get(selected.id);
  composerInput.value = draft?.text || '';
  composerAttachments = draft?.attachments || [];
  queuedIndicator.classList.add('hidden');
  renderComposerAttachments();
  window.ReachActivity.select(currentAgent);
  agentNameEl.textContent = agentNameEl.title = currentAgent.draft ? 'New Chat' : currentAgent.name;
  const lineage = currentAgent.parentChatId ? ' · ⑂ branch' : '';
  agentMetaEl.textContent = `${currentAgent.dir} · ${currentAgent.model || 'default model'}${lineage}`;
  agentMetaEl.title = agentMetaEl.textContent;
  $('#agent-info-summary-name').textContent = agentNameEl.textContent;
  $('#agent-info-summary-model').textContent = currentAgent.model || 'Default model';
  noAgent.classList.add('hidden');
  agentView.classList.remove('hidden');
  agentRunning = currentAgent.runState && currentAgent.runState.status === 'running';
  updateStatusPill();
  renderChatHistory();
  refreshContextStatus();
  renderTodos();
  renderPendingEdits();
  window.ReachWorkspace?.sync();
  restoreChatScroll();
  await refreshFileTree();
  await loadAgentTree();
  queueWorkspaceSessionSave();
}

/* Fork the current chat's history up to (and including) message index i.
 * The new branch opens immediately; the sidebar tree shows the stem. */
async function branchFromMessage(msgIndex) {
  if (!currentAgent || currentAgent.draft) return;
  const res = await reachApi.agents.fork(currentAgent.id, msgIndex, null);
  if (!res.ok) { showNotice('Could not branch: ' + res.err); return; }
  await selectAgent(res.agent);
}

$('#btn-branch-chat').onclick = () => {
  if (!currentAgent) { showNotice('Select a conversation first.'); return; }
  branchFromMessage(-1); // fork the full history
};

function updateStatusPill(status, reason) {
  const pill = $('#agent-status');
  if (!currentAgent) return;
  const s = status || (agentRunning ? 'running' : (currentAgent.runState?.status || 'idle'));
  currentAgent.runState = { ...currentAgent.runState, status: s };
  pill.textContent = s;
  pill.className = 'chip ' + (s === 'running' ? 'pending' : s === 'completed' ? 'ok' : s === 'paused' || s === 'waiting_input' ? 'bad' : 'dim');
  const summaryStatus = $('#agent-info-summary-status');
  summaryStatus.textContent = s;
  summaryStatus.dataset.status = s;
  $('#btn-agent-stop').classList.toggle('hidden', s !== 'running');
  $('#btn-agent-continue').classList.toggle('hidden', currentAgent.draft || !['stopped', 'stalled', 'paused', 'waiting_edits'].includes(s));
  $('#btn-agent-continue').textContent = ['stopped', 'stalled'].includes(s) ? 'Start' : 'Continue';
  $('#btn-agent-compact').disabled = currentAgent.draft || s === 'running';
  updateSendControl();
  if (reason) pill.title = reason;
}

let lastContextStatusSnapshot = null;
let contextStatusRevision = 0;
const REACH_REALTIME_BPE_PATTERN = /'[a-zA-Z]+|[ \t]?[A-Za-z]+|[ \t]?[0-9]{1,3}|[ \t]?[^\sA-Za-z0-9]+|\s+/g;

function countRealtimeComposerTokens(value) {
  const text = String(value ?? '');
  if (!text) return 0;
  const matches = text.match(REACH_REALTIME_BPE_PATTERN);
  if (!matches) return 0;
  let total = 0;
  for (const piece of matches) {
    let byteLength = piece.length;
    for (let i = 0; i < piece.length; i += 1) {
      const code = piece.charCodeAt(i);
      if (code > 0x7f) byteLength += code > 0x7ff ? 2 : 1;
    }
    if (byteLength <= 4) total += 1;
    else if (/^\s+$/.test(piece)) total += Math.max(1, Math.ceil(byteLength / 8));
    else total += Math.max(1, Math.ceil(byteLength / 4));
  }
  return Math.max(1, total);
}

function renderContextStatus(context = lastContextStatusSnapshot) {
  if (!context) return;
  if (context !== lastContextStatusSnapshot) contextStatusRevision++;
  lastContextStatusSnapshot = context;
  const draftTokens = agentRunning
    ? 0
    : countRealtimeComposerTokens(composerInput?.value || '')
      + (Array.isArray(composerAttachments)
        ? composerAttachments.reduce((sum, item) => sum + Math.max(8, Math.ceil((Number(item?.size) || 0) / 4)), 0)
        : 0);
  const baseUsed = Math.max(0, Math.round(Number(context.usedTokens ?? context.estimatedTokens) || 0));
  const usedTokens = baseUsed + draftTokens;
  const limit = context.contextWindowTokens || context.maxInputTokens;
  const remainingTokens = limit ? Math.max(0, limit - usedTokens) : null;
  const last = context.lastCompression;
  const total = document.createElement('span');
  const label = !context.contextWindowTokens && context.maxInputTokens ? 'Input' : 'Context';
  total.textContent = limit
    ? `${label}: ~${usedTokens.toLocaleString()} / ${limit.toLocaleString()} tokens · ${remainingTokens.toLocaleString()} left`
    : `Context: ~${usedTokens.toLocaleString()} tokens · window unknown`;
  const extra = document.createElement('span');
  extra.className = 'context-extra';
  extra.textContent = ` · Auto ${context.automatic ? 'on' : 'off'}`
    + (last ? ` · Last compression ${Math.round((1 - last.after / last.before) * 100)}% smaller` : '');
  const contextEl = $('#agent-context');
  if (!contextEl) return;
  const barEl = contextEl.closest?.('.context-bar');
  if (barEl) {
    barEl.style.setProperty('--context-remaining-ratio', limit ? (remainingTokens / limit).toFixed(6) : '0');
    barEl.dataset.active = String(!!limit);
  }
  contextEl.replaceChildren(total, extra);
  contextEl.title = [
    context.model, total.textContent + extra.textContent,
    !context.contextWindowTokens && 'The provider has not reported a context window for this model.',
    context.maxInputTokens && `Input limit: ${context.maxInputTokens.toLocaleString()} tokens`,
    'Usage is estimated. Automatic compression and output limits are separate.',
  ].filter(Boolean).join('\n');
}
async function refreshContextStatus() {
  const id = currentAgent?.id;
  if (!id) return;
  const revision = ++contextStatusRevision;
  lastContextStatusSnapshot = null;
  const el = $('#agent-context');
  el.textContent = 'Checking context…';
  el.title = '';
  el.closest('.context-bar')?.style.setProperty('--context-remaining-ratio', '0');
  const context = await reachApi.agents.context(id).catch(() => null);
  if (currentAgent?.id !== id || revision !== contextStatusRevision) return;
  if (context) renderContextStatus(context);
  else el.textContent = 'Context unavailable';
}
$('#btn-agent-compact').onclick = async () => {
  if (!currentAgent || agentRunning) return;
  const id = currentAgent.id;
  $('#btn-agent-compact').disabled = true;
  const result = await reachApi.agents.compact(id);
  if (currentAgent?.id === id) {
    $('#btn-agent-compact').disabled = agentRunning;
    if (result.ok) renderContextStatus(result.context);
    else showNotice(result.err);
  }
};

$('#btn-agent-continue').onclick = async () => {
  if (!currentAgent || agentRunning) return;
  agentRunning = true;
  updateStatusPill('running');
  const res = await reachApi.agents.send(currentAgent.id, 'continue');
  if (!res.ok) { agentRunning = false; updateStatusPill('paused', res.err); showNotice(res.err); }
};

// ---------- chat rendering ----------
// Only restore a reading position once, when the conversation becomes visible.
// A hidden page reports zero for all scroll measurements.
const chatReadingOffsets = new Map();
function rememberChatScroll() {
  if (!currentAgent || !chatScroll.clientHeight || chatLog.hidden || !chatLog.childElementCount) return;
  if (isTeamsChatNewestFirst() || activeTeamRun) return;
  if (shouldFollowChat()) chatReadingOffsets.delete(currentAgent.id);
  else chatReadingOffsets.set(currentAgent.id, chatScroll.scrollTop);
}
function restoreChatScroll() {
  chatWheelUpUntil = 0;
  if (!currentAgent || !chatScroll.clientHeight || chatLog.hidden) return;
  const top = chatReadingOffsets.get(currentAgent.id);
  chatReadingOffsets.delete(currentAgent.id);
  if (!chatLog.childElementCount && !activeTeamRun) return;
  if (top === undefined || isTeamsChatNewestFirst() || activeTeamRun) followChatTail(true);
  else chatScroll.scrollTop = top;
}

// Capture this BEFORE changing content. Streaming must follow a reader at the
// newest edge, but never drag someone away from a message or edit they are reading.
function chatNewestScrollTop() {
  const top = chatLog.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top
    - chatScroll.clientTop + chatScroll.scrollTop;
  // Returning to the newest reply expands the floating Teams rail. Its
  // anchor reserves the full height even while the rail is folded.
  const covered = teamDeckSlot.querySelector('.team-nav-anchor')?.offsetHeight || 0;
  return Math.max(0, Math.min(top - covered, chatScroll.scrollHeight - chatScroll.clientHeight));
}
// Chromium can animate wheel input after the next chunk arrives. Give the
// wheel time to move away from the bottom before resuming position checks.
let chatWheelUpUntil = 0;
chatScroll.addEventListener('wheel', event => {
  if (event.ctrlKey || event.shiftKey || !event.deltaY || event.target.closest('.activity-steps, .team-deck')) return;
  chatWheelUpUntil = event.deltaY < 0 && chatScroll.scrollTop > 0 ? performance.now() + 150 : 0;
}, { passive: true });

// At fractional zoom the rounded heights can differ from scrollTop by
// almost two CSS pixels. Larger wheel or trackpad movements leave the tail.
const chatScrollTolerance = 2;
function shouldFollowChat() {
  if (isTeamsChatNewestFirst()) return Math.abs(chatScroll.scrollTop - chatNewestScrollTop()) <= 24;
  return performance.now() >= chatWheelUpUntil
    && chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop <= chatScrollTolerance;
}
function captureChatReadingPosition(follow) {
  if (follow || !isTeamsChatNewestFirst()) return null;
  const viewport = chatScroll.getBoundingClientRect();
  const anchor = [...chatLog.children].find(child => {
    const rect = child.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
  });
  return anchor ? { anchor, top: anchor.getBoundingClientRect().top - viewport.top } : null;
}
let chatReadingScrollRemainder = 0;
function followChatTail(follow, readingPosition = null) {
  if (!follow && !readingPosition) return;
  if (!chatScroll.clientHeight || chatLog.hidden) return;
  if (follow) {
    chatReadingScrollRemainder = 0;
    const target = isTeamsChatNewestFirst() ? chatNewestScrollTop() : chatScroll.scrollHeight - chatScroll.clientHeight;
    if (Math.abs(chatScroll.scrollTop - target) > chatScrollTolerance) chatScroll.scrollTop = target;
  }
  else if (readingPosition?.anchor.isConnected) {
    const delta = readingPosition.anchor.getBoundingClientRect().top
      - chatScroll.getBoundingClientRect().top - readingPosition.top;
    if (Math.abs(delta) < 0.01) return;
    const requested = Math.max(0, Math.min(chatScroll.scrollTop + delta + chatReadingScrollRemainder,
      chatScroll.scrollHeight - chatScroll.clientHeight));
    chatScroll.scrollTop = requested;
    // Chromium may round scrollTop; retain fractions across streamed chunks.
    chatReadingScrollRemainder = requested - chatScroll.scrollTop;
  }
}

