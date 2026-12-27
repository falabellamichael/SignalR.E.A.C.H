'use strict';

/* Reach Studio — agent run control, ported from the VS Code extension's
 * media/agent-run.js. Studio also checks evidence for workspace inspections.
 */

const protocol = 'AGENT RUN CONTROL (required; ordinary prose never ends the task):\n'
  + 'Use fenced tool blocks to take the next action. A progress update alone is not an action.\n'
  + 'When the user request is fully handled, finish with exactly one standalone block:\n'
  + '```agent_status\n{"status":"complete","summary":"Concrete result delivered and validation performed."}\n```\n'
  + 'Only claim completion after all plan items are completed and no edits or approvals are pending. '
  + 'If you maintain a todo list, update its completed items through todo_write before sending completion.\n'
  + 'For missing user input or approval use this block, then stop:\n```confirm\n{"question":"What decision is needed?","options":["Choice A","Choice B"]}\n```\n'
  + 'For an external blocker use:\n```agent_status\n{"status":"blocked","reason":"What prevents progress and what is needed."}\n```\n'
  + 'Do not emit completion together with tools, edits, or a question. Do not use these blocks as examples in your answer.';

const actionResponseReminder = 'Return exactly one JSON object with status, message, actions and options; no prose outside the object. '
  + 'Answer the latest user request. Earlier answers are context. If work remains, use status "actions" with actual tool calls. '
  + 'When finished, use status "complete" with the answer itself in message and empty arrays for actions and options. '
  + 'Give the requested details or list items directly. Do not just announce completion. '
  + 'Use status "question" only for necessary user input, or "blocked" for a concrete external blocker. '
  + 'Do not invent completion, tool results or project facts.';

function start(previous) {
  return { status: 'running', noActionRounds: 0, reason: '',
    structuredActions: !!(previous && previous.status !== 'completed' && (previous.structuredActions || previous.noActionRounds > 0)),
    todos: previous && previous.status !== 'completed' && Array.isArray(previous.todos)
      ? previous.todos.map(t => ({ ...t })) : [] };
}

// Closed, standalone top-level fences only. Never recover malformed JSON
// into a terminal command or interpret markers inside quoted/code examples.
function parse(text) {
  const lines = String(text || '').split('\n');
  let fence = null, controlStart = -1, blocks = [], remove = new Set(), invalid = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const opener = /^ {0,3}(`{3,}|~{3,})([^`]*)$/.exec(line);
    if (!fence) {
      if (!opener) continue;
      fence = opener[1];
      controlStart = fence === '```' && opener[2].trim() === 'agent_status' ? i : -1;
    } else if (new RegExp('^ {0,3}' + (fence[0] === '`' ? '`' : '~') + '{' + fence.length + ',}\\s*$').test(line)) {
      if (controlStart >= 0) {
        try {
          const value = JSON.parse(lines.slice(controlStart + 1, i).join('\n'));
          if (!value || Array.isArray(value) || typeof value !== 'object'
              || !['complete', 'blocked', 'continue'].includes(value.status)
              || (value.status === 'complete' && !(typeof value.summary === 'string' && value.summary.trim()))
              || (value.status === 'blocked' && !(typeof value.reason === 'string' && value.reason.trim()))) throw Error();
          blocks.push(value);
          for (let n = controlStart; n <= i; n++) remove.add(n);
        } catch { invalid = true; }
      }
      fence = null; controlStart = -1;
    }
  }
  if (controlStart >= 0) invalid = true;
  if (blocks.length > 1) invalid = true;
  return { text: lines.filter((_, i) => !remove.has(i)).join('\n').trim(),
    control: !invalid && blocks.length === 1 ? blocks[0] : null, invalid };
}

// Only direct requests to inspect the selected workspace need a new observation.
// Keep advice, quoted examples and requests to use existing information conversational.
function requestsWorkspaceInspection(text) {
  const request = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (/\b(?:no tools|from memory|using only|(?:from|based on|using) (?:the )?(?:previous|prior|above|existing|pasted|provided))\b/.test(request)
    || /\b(?:without|do not|don['’]t) (?:using |calling |any )?(?:tools?|read\w*|inspect\w*|scan(?:ning)?|access\w*|open\w*)\b/.test(request)) return false;
  const task = request.replace(/^(?:(?:please|can you|could you|would you|kindly|go ahead and|now|actually),? )+/, '');
  const target = task
    .replace(/^(?:inspect|read|scan|review|explore|summari[sz]e|list|look (?:at|through|inside)|check out)(?: and (?:inspect|summari[sz]e|read))? /, '')
    .replace(/^(?:give me |write )?(?:a |an )?(?:brief |short |concise )?(?:summary|overview) of /, '')
    .replace(/^(?:(?:show me )?what(?:'s| is) (?:in|inside)|show me (?:the )?contents of) /, '');
  if (target === task) return false;
  return /^(?:(?:the|this|my|our|current|selected|bound|open|local|entire|whole|project|root) )*(?:workspace|folder|directory|project|repository|repo|codebase|files)(?: (?:tree|structure|contents|files))?(?=$|[,.!?]| (?:and|in|for|please|now|again|without|then|under|at|with|to)\b)/.test(target);
}

function decide(run, input) {
  const state = { ...run, todos: Array.isArray(run.todos) ? run.todos : [] };
  const end = (status, reason, action) => ({ state: { ...state, status, reason }, action, reason });
  if (input.stopped) return end('stopped', 'Stopped by you.', 'stop');
  if (input.answerNow) return end('paused', 'Answer now ended this agent run; work may remain.', 'answer');
  if (!input.enabled) return end('paused', 'Agent mode is off.', 'answer');
  if (input.confirm) return end('waiting_input', input.confirm.question, 'wait');
  if (input.control?.status === 'blocked') return end('waiting_input', input.control.reason, 'wait');
  if (input.edits) return end('waiting_edits', 'Review the proposed edits before continuing.', 'wait');
  if (input.tools) {
    if (input.rounds >= input.roundLimit) return end('paused', 'Agent round limit reached. Send continue to resume.', 'pause');
    return { state: { ...state, status: 'running', reason: '', noActionRounds: 0 }, action: 'tools' };
  }
  const open = state.todos.filter(t => !['completed', 'cancelled'].includes(t.status));
  if (input.control?.status === 'complete' && !open.length && !input.invalid) {
    if (input.inspection) {
      // A failed read or an unrelated tool resets noActionRounds. It must
      // never buy unlimited retries for the same unsupported completion.
      const reason = 'No successful workspace inspection was recorded for this request.';
      if (!input.inspection.available || state.inspectionRetry || input.rounds >= input.roundLimit) {
        const detail = input.inspection.available ? 'The requested inspection is unfinished.' : 'Workspace inspection tools are unavailable.';
        return { ...end('paused', reason + ' ' + detail, 'pause'), rejectedCompletion: true };
      }
      return { action: 'continue', rejectedCompletion: true, reason,
        state: { ...state, inspectionRetry: true, status: 'running', reason },
        instruction: input.inspection.instruction };
    }
    // Older chats can teach the model to repeat the former example or a
    // response to the compliance check. Match only whole replies.
    const answer = String(input.answer ?? input.control.summary).trim();
    const echo = /^the full delivered answer[.!]?$/i.test(answer)
      || /^the requested answer is ready:[\s\S]*no corrections or remaining authorized work are needed[.!]?$/i.test(answer);
    if (!input.native && echo && !input.request?.toLowerCase().includes(answer.toLowerCase())) {
      const reason = 'The model repeated completion instructions instead of answering the request.';
      if (state.answerRetry || input.rounds >= input.roundLimit) {
        return { ...end('paused', reason, 'pause'), rejectedCompletion: true };
      }
      return { action: 'continue', rejectedCompletion: true, reason,
        state: { ...state, answerRetry: true, status: 'running', reason },
        instruction: 'Write the actual answer in message. Include the requested details instead of describing task status.' };
    }
    return end('completed', input.control.summary, 'complete');
  }
  if (input.native) {
    // Native tool protocol: recovery asks for another real tool call or a
    // task_complete — it must NEVER switch the member into the JSON contract
    // mid-run (that mix produced the dialect failures of 2026-09-19).
    const count = (state.noActionRounds || 0) + 1;
    state.noActionRounds = count;
    // Format correction is independent of retryLimit, which controls transport
    // failures. Permit two corrective replies while keeping Stop/round caps.
    const limit = 3;
    if (count >= limit || input.rounds >= input.roundLimit) {
      return end('paused', input.rounds >= input.roundLimit
        ? 'Agent round limit reached. Send continue to resume.'
        : 'The model stopped calling tools without task_complete. The task is paused, not complete. The saved run will resume in action mode.', 'pause');
    }
    const reason = input.invalid ? 'The native tool call was invalid.'
      : input.control?.status === 'complete' && open.length ? 'Completion was rejected: ' + open.length + ' plan item(s) remain open.'
      : 'The response ended without a tool call or task_complete.';
    const instruction = reason + '\nCall the tools you still need with real arguments now, or call task_complete with the final delivered answer if the work is finished; task_blocked for a concrete external blocker.'
      + (open.length ? '\nOpen plan items: ' + JSON.stringify(open) + '\n' : '');
    return { state: { ...state, status: 'running', reason }, action: 'continue', reason, instruction };
  }
  const count = (state.noActionRounds || 0) + 1;
  state.noActionRounds = count;
  state.structuredActions = true;
  const limit = 3;
  if (count >= limit || input.rounds >= input.roundLimit) {
    return end('paused', input.rounds >= input.roundLimit
      ? 'Agent round limit reached. Send continue to resume.'
      : 'The endpoint did not supply a usable action after structured recovery. The task is paused, not complete. The saved run will resume in action mode.'
        + (input.validationError ? ' Last validation error: ' + input.validationError : ''), 'pause');
  }
  let reason = input.invalid ? (input.validationError || 'The run-control block was invalid.')
    : input.control?.status === 'complete' && open.length ? 'Completion was rejected: ' + open.length + ' plan item(s) remain open.'
    : 'The response ended without an action or an explicit task completion.';
  const instruction = reason + '\n'
    + (input.invalid ? 'No actions from the rejected response were executed. Generate a fresh valid response; do not repeat the malformed response. '
      + 'Use one small tool call. For edit_patch, send one hunk per response and keep every hunk inside arguments.hunks. '
      + 'Close the hunk, hunks array, arguments object, action object, actions array, and response object. '
      + (/Expected } before \]/.test(input.validationError || '')
        ? 'Your response is missing an object-closing brace before an array ends. For edit_patch, after the replacement string the exact closing sequence is }]}}], then "options":[]}. The two consecutive object braces after the hunks array close arguments and the action separately. Do not emit only }]}] there. '
        : '')
      + 'Keep the requested targeted edit; do not replace the whole file to work around a response-format error.\n'
      + 'Valid edit_patch shape (replace placeholders with actual values): '
      + '{"status":"actions","message":"Apply the next targeted change.","actions":[{"name":"edit_patch","arguments":{"path":"<actual path>","hunks":[{"search":"<exact existing text>","replace":"<replacement text>"}]}}],"options":[]}\n' : '')
    + actionResponseReminder + '\n'
    + (open.length ? 'Open plan items: ' + JSON.stringify(open) + '\n' : '');
  return { state: { ...state, status: 'running', reason }, action: 'continue', reason, instruction };
}

module.exports = { protocol, actionResponseReminder, start, parse, decide, requestsWorkspaceInspection };
