const $ = (selector) => document.querySelector(selector);
const storageKey = 'relay-ui-plans-v1';
let savedTasks = [];
let preferences = { enterToSend: true };
let currentTask = null;
let currentView = 'assistant';
let contextEnabled = true;
let toastTimer;
const preferenceStorage = globalThis.ClickFlowStorage || localStorage;
const extension = globalThis.RelayExtension;
const providerSettings = RelayProviders.create({ preview: !extension, isBusy: () => Boolean(extension?.busy), onChange: () => renderProviderSettings() });
let execution = null, voicePhase = 'idle';
let connectionTest;
function renderProviderSettings() {
  const state = providerSettings.state(), selected = providerSettings.selection();
  $('#model-provider').value = state.selected;
  $('#model-provider').disabled = Boolean(extension?.busy);
  const modelSelect = $('#gemini-model');
  $('#gemini-model-setting').hidden = state.selected !== 'gemini' || !state.geminiModels.length;
  modelSelect.disabled = Boolean(extension?.busy || state.loading || state.error || connectionTest);
  if (modelSelect.options.length !== state.geminiModels.length ||
      state.geminiModels.some((model, index) => modelSelect.options[index].value !== model.id || modelSelect.options[index].text !== model.label)) {
    modelSelect.replaceChildren(...state.geminiModels.map(({ id, label }) => new Option(label, id)));
  }
  modelSelect.value = selected.geminiModel || '';
  $('#connection-check').hidden = !extension;
  $('#test-connection').disabled = Boolean(extension?.busy || connectionTest);
  $('#retry-provider-config').hidden = !state.error;
  $('#retry-provider-config').disabled = Boolean(extension?.busy || state.loading);
  const cloud = globalThis.ClickFlowCloud;
  $('#cloud-key-settings').hidden = !cloud;
  $('#connect-provider').hidden = !cloud || selected.configured || Boolean(extension?.busy || state.loading || state.error);
  $('label[for="cloud-key"]').textContent = selected.name + ' API key';
  for (const id of ['cloud-key', 'save-cloud-key', 'forget-cloud-key']) $('#' + id).disabled = Boolean(extension?.busy);
  const keyName = { gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY' }[selected.id];
  $('#provider-status').textContent = state.preview ? `UI preview · ${selected.model}. Provider connections run in the installed extension.` : state.loading ? 'Checking provider settings…' : state.error || `${selected.model}. ${selected.configured ? 'Ready.' : cloud ? 'Enter your provider key in Settings.' : `Set ${keyName} in the server .env file, restart the server, then reopen Settings.`}`;
  if (extension) {
    $('.preview-badge').textContent = { gemini: 'Gemini', openrouter: 'OpenRouter' }[selected.id];
    $('#tab-actions-description').textContent = `Lets ClickFlow open and switch tabs. Tab titles and site origins from this window go to ${selected.name}. Chrome calls this permission “Read your browsing history.”`;
  }
  updateInput();
}
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(stored)) savedTasks = stored.filter((task) => task && typeof task.prompt === 'string' && task.prompt.length <= 2000 && typeof task.id === 'string' && typeof task.createdAt === 'number' && typeof task.context === 'boolean').slice(0, 50);
  const storedPreference = preferenceStorage.getItem('relay-ui-enter-to-send');
  if (storedPreference !== null) preferences.enterToSend = storedPreference === 'true';
} catch { /* The preview remains usable with storage unavailable. */ }

const icon = (name, className = '') => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (className) element.setAttribute('class', className);
  element.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  element.append(use);
  return element;
};
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 2800);
}
function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify(savedTasks)); return true; }
  catch { notify('Saved for this session. Browser storage is unavailable.'); return false; }
}
function switchView(view) {
  currentView = view;
  $('#assistant-tab').classList.toggle('active', view === 'assistant');
  $('#activity-tab').classList.toggle('active', view === 'activity');
  for (const name of ['assistant', 'activity']) {
    const tab = $(`#${name}-tab`);
    if (view === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $('#welcome-view').hidden = view !== 'assistant' || currentTask !== null;
  $('#plan-view').hidden = view !== 'assistant' || currentTask === null;
  $('#activity-view').hidden = view !== 'activity';
  if (view === 'activity') renderActivity();
  $('#workspace').scrollTop = 0;
}
function setContext(enabled) {
  contextEnabled = enabled;
  $('#context-toggle').setAttribute('aria-checked', String(enabled));
}
function updateInput() {
  const input = $('#task-input');
  if (input.value.length > 2000) input.value = input.value.slice(0, 2000);
  $('#send-button').disabled = ['requesting', 'recording', 'transcribing'].includes(voicePhase) || !input.value.trim() || Boolean(extension?.busy) || Boolean(extension && !providerSettings.ready);
  $('#character-count').hidden = input.value.length < 1800;
  $('#character-count').textContent = `${input.value.length}/2000`;
}
function fillPrompt(prompt) {
  switchView('assistant');
  $('#task-input').value = prompt;
  updateInput();
  $('#task-input').focus();
}
function newTask() {
  if (extension?.busy) return;
  execution = null;
  currentTask = null;
  $('#task-input').value = '';
  updateInput();
  switchView('assistant');
  $('#task-input').focus();
}
function planSteps(prompt) {
  if (/extract|table|page|summari/i.test(prompt)) return [
    ['Understand the page', 'Identify the main content and the information you need.'],
    ['Organize the useful details', 'Bring the key points together in a clear, structured table.'],
    ['Bring it back for review', 'Check the results together before deciding what comes next.']
  ];
  if (/form|fill|repetitive/i.test(prompt)) return [
    ['Review the fields', 'Identify the information needed to complete the form.'],
    ['Prepare the details', 'Match the information you provide to the right fields.'],
    ['Pause for your review', 'Let you check every detail before anything is submitted.']
  ];
  if (/research|compar|option/i.test(prompt)) return [
    ['Define what matters', 'Establish the options and criteria you want to compare.'],
    ['Gather the details', 'Collect relevant information and organize it side by side.'],
    ['Make the choice clearer', 'Bring back a comparison with the key trade-offs for your review.']
  ];
  return [
    ['Understand the task', 'Clarify the goal and the information needed to get started.'],
    ['Prepare a path forward', 'Break the task into manageable browser actions.'],
    ['Check in with you', 'Review the proposed steps before taking any action.']
  ];
}
function promptForInformation(reason, choices, signal) {
  const dialog = element('dialog', 'destination-dialog');
  const heading = element('h2', '', RelayScript.displayMessage(reason, 'Choose an option.'));
  heading.id = 'clarification-title';
  heading.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', heading.id);
  const content = element('div', 'destination-content');
  const options = element('div', 'destination-options');
  const actions = element('div', 'destination-actions');
  const cancel = element('button', 'secondary-button', 'Cancel');
  cancel.type = 'button';
  content.append(heading, options);
  actions.append(cancel);
  dialog.append(content, actions);
  return new Promise((resolve, reject) => {
    const finish = (value) => {
      signal.removeEventListener('abort', abort);
      dialog.remove();
      if (Number.isInteger(value)) resolve(value); else reject(new Error('Task cancelled.'));
    };
    const abort = () => finish();
    if (signal.aborted) return abort();
    choices.forEach(({ title }, index) => {
      const button = element('button', 'destination-option', title);
      button.type = 'button';
      button.onclick = event => { if (event.isTrusted) finish(index); };
      options.append(button);
    });
    signal.addEventListener('abort', abort, { once: true });
    cancel.addEventListener('click', abort);
    dialog.addEventListener('cancel', event => { event.preventDefault(); abort(); });
    document.body.append(dialog);
    dialog.showModal();
    heading.focus();
  });
}
function renderExecution() {
  const root = $('#plan-view');
  const planOpen = root.querySelector('.execution-plan')?.open ?? true;
  root.replaceChildren();
  root.setAttribute('aria-label', 'Task execution');
  const heading = element('h2', '', `${execution.step ? `Step ${execution.step}: ` : ''}${execution.status}`);
  if (execution.running && ['Generating action', 'Replanning'].includes(execution.status)) {
    const dots = element('span', 'thinking-dots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(element('span'), element('span'), element('span'));
    heading.append(dots);
  }
  root.append(element('div', 'task-bubble', currentTask.prompt), heading);
  if (execution.plan) {
    const plan = element('details', 'execution-plan');
    plan.open = planOpen;
    const list = element('ol');
    for (const [steps, complete] of [[execution.plan.done, true], [execution.plan.remaining, false]]) {
      for (const step of steps) {
        const item = element('li', '', complete ? 'Verified · ' + step.goal : step.goal);
        item.append(element('small', '', step.success));
        list.append(item);
      }
    }
    plan.append(element('summary', '', 'Task plan'), list);
    root.append(plan);
  }
  if (execution.running) {
    const stop = element('button', 'execution-stop', 'Stop task');
    stop.type = 'button'; stop.addEventListener('click', () => extension.stop()); root.append(stop);
  }
  const detail = element('p', 'plan-description', RelayScript.displayMessage(execution.detail, execution.status));
  detail.setAttribute('role', 'status'); root.append(detail);
  if (execution.status === 'Tab actions required') {
    const settings = element('button', 'secondary-button', 'Open Tab actions settings');
    settings.type = 'button';
    settings.onclick = openTabSettings;
    root.append(settings);
  }
  if (execution.running && execution.retryId) {
    const retry = element('button', 'secondary-button', 'Retry now');
    retry.onclick = () => extension.retry(execution.retryId).catch(error => notify(error.message));
    root.append(retry);
  }
  if (execution.confirmation) {
    const review = execution.confirmation, card = element('section', 'confirmation-card');
    card.setAttribute('aria-label', 'Review proposed action');
    const categories = { send: 'Send a message', delete: 'Delete', publish: 'Publish', purchase: 'Purchase', submit: 'Submit a form', action: 'Proposed action' };
    card.append(element('h3', '', categories[review.category] || 'Proposed action'), element('p', '', `${review.title} · ${review.origin}`), element('p', '', `Target: ${review.target}`), element('p', '', RelayScript.displayMessage(review.reason, 'Review the proposed action before continuing.')), element('p', 'plan-notice', 'Review the details on the website: recipients/content, deletion targets, publishing details or purchase totals. ClickFlow has not verified the complete transaction details.'));
    const labels = { send: 'Confirm and send', delete: 'Confirm deletion', publish: 'Confirm publishing', purchase: 'Confirm purchase', submit: 'Confirm submission', action: 'Confirm action' };
    const approve = element('button', 'primary-button', labels[review.category] || 'Confirm action'); approve.type = 'button';
    approve.addEventListener('click', async event => {
      if (!event.isTrusted) return;
      approve.disabled = true;
      try {
        if (await extension.confirm(review.id) === false) approve.disabled = false;
      } catch (error) {
        approve.disabled = false;
        notify(error.message);
      }
    });
    const reject = element('button', 'execution-stop', 'Cancel'); reject.type = 'button';
    reject.addEventListener('click', event => { if (event.isTrusted) extension.reject(review.id); });
    if (review.notice) {
      const notice = element('p', 'plan-notice', review.notice);
      notice.setAttribute('role', 'status');
      card.append(notice);
    }
    card.append(approve, reject); root.append(card);
  }
  if (execution.recoveryReason && execution.recoveryReason !== execution.detail) root.append(element('p', 'plan-notice', `Recovery reason: ${RelayScript.displayMessage(execution.recoveryReason, 'The proposed action needs another attempt.')}`));
  if (execution.recoveryAttempts?.length) {
    root.append(element('h3', 'execution-label', 'Recovery attempts'));
    const attempts = element('ol', 'execution-list');
    for (const attempt of execution.recoveryAttempts) attempts.append(element('li', '', `Attempt ${attempt.attempt}${attempt.inputMode ? ` · ${attempt.inputMode === 'dom' ? 'DOM only' : 'DOM + screenshot'}` : ''}: ${RelayScript.displayMessage(attempt.message, 'The proposed action could not run.')}`));
    root.append(attempts);
  }
  const commands = execution.completed || [];
  if (commands.length) {
    root.append(element('h3', 'execution-label', 'Progress'));
    const list = element('ol', 'execution-list');
    for (const command of commands) list.append(element('li', '', RelayScript.progressLabel(command, command.target, true)));
    root.append(list);
  }
}
function renderPlan() {
  if (extension && execution) { renderExecution(); return; }
  const root = $('#plan-view');
  root.replaceChildren();
  root.append(element('div', 'task-bubble', currentTask.prompt));
  const response = element('div', 'response-header');
  const brand = element('span', 'mini-brand'); brand.append(icon('cursor'));
  response.append(brand, element('span', '', 'ClickFlow'));
  root.append(response, element('h2', '', 'A plan before the clicks.'), element('p', 'plan-description', currentTask.context ? 'Here’s a starting point, with the example page included as context.' : 'Here’s a starting point based on your task.'));
  const steps = element('ol', 'plan-steps');
  planSteps(currentTask.prompt).forEach(([title, description], index) => {
    const step = element('li'); const copy = element('div', 'step-copy');
    copy.append(element('strong', '', title), element('p', '', description));
    step.append(element('span', 'step-number', String(index + 1)), copy); steps.append(step);
  });
  root.append(steps, element('div', 'plan-notice', 'This is a UI preview. No pages are read and no browser actions will run.'));
  const actions = element('div', 'plan-actions');
  const isSaved = savedTasks.some((task) => task.id === currentTask.id);
  const save = element('button', 'primary-button', isSaved ? 'Saved to activity' : 'Save plan');
  save.type = 'button'; save.disabled = isSaved;
  if (isSaved) save.prepend(icon('check'));
  save.addEventListener('click', () => {
    savedTasks.unshift({ ...currentTask }); savedTasks = savedTasks.slice(0, 50);
    const persisted = persist(); renderPlan(); updateCount();
    if (persisted) notify('Plan saved to activity');
  });
  const edit = element('button', 'secondary-button', 'Edit task'); edit.type = 'button';
  edit.addEventListener('click', () => { fillPrompt(currentTask.prompt); });
  actions.append(save, edit); root.append(actions);
}
function updateCount() {
  $('#activity-count').textContent = savedTasks.length;
  $('#activity-count').hidden = savedTasks.length === 0;
}
function renderActivity() {
  const list = $('#activity-list'); list.replaceChildren();
  $('#clear-activity').hidden = savedTasks.length === 0;
  if (!savedTasks.length) {
    const empty = element('div', 'empty-activity'); const emptyIcon = element('div', 'empty-icon'); emptyIcon.append(icon('clock'));
    const start = element('button', 'secondary-button', 'Start a task'); start.addEventListener('click', newTask);
    empty.append(emptyIcon, element('h2', '', 'No saved plans'), start);
    list.append(empty); return;
  }
  savedTasks.forEach((task) => {
    const button = element('button', 'activity-item');
    const copy = element('span');
    const date = new Date(task.createdAt);
    copy.append(element('strong', '', task.prompt), element('small', '', `Saved plan · ${Number.isNaN(date.getTime()) ? 'Earlier' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`));
    button.append(icon('chat'), copy, icon('chevron', 'starter-arrow'));
    button.addEventListener('click', () => { currentTask = { ...task }; setContext(task.context); renderPlan(); switchView('assistant'); });
    list.append(button);
  });
}
$('#assistant-tab').addEventListener('click', () => switchView('assistant'));
$('#activity-tab').addEventListener('click', () => switchView('activity'));
$('#new-task').addEventListener('click', newTask);
$('.brand').addEventListener('click', (event) => { event.preventDefault(); newTask(); });
$('#context-toggle').addEventListener('click', () => setContext(!contextEnabled));
document.querySelectorAll('.starter').forEach((button) => button.addEventListener('click', () => fillPrompt(button.dataset.prompt)));
$('#task-input').addEventListener('input', updateInput);
const voiceButton = $('#voice-button'), voiceStatus = $('#voice-status'), voiceCancel = $('#voice-cancel');
const voice = ClickFlowVoice.create({
  base: globalThis.ClickFlowCloud?.base,
  onState({ phase, message }) {
    voicePhase = phase;
    const recording = phase === 'recording';
    voiceStatus.textContent = message;
    voiceButton.setAttribute('aria-label', recording ? 'Stop recording' : 'Start voice input');
    voiceButton.title = recording ? 'Stop recording' : ClickFlowVoice.micTitle();
    voiceButton.classList.toggle('recording', recording);
    voiceButton.setAttribute('aria-pressed', String(recording));
    voiceButton.disabled = ['requesting', 'transcribing'].includes(phase);
    voiceCancel.hidden = !['requesting', 'recording', 'transcribing'].includes(phase);
    updateInput();
  },
  onText(text) {
    const input = $('#task-input');
    input.value = ClickFlowVoice.appendDraft(input.value, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  },
});
voiceCancel.addEventListener('click', () => voice.cancel());
voiceButton.addEventListener('click', event => {
  if (!event.isTrusted) return;
  if (voicePhase === 'recording') voice.stop();
  else if (!extension?.busy) voice.start();
});
voiceButton.title = ClickFlowVoice.micTitle();
const unbindVoiceShortcut = voice.bindShortcut(() => Boolean(extension && !extension.busy));
addEventListener('pagehide', () => { unbindVoiceShortcut(); voice.cancel(); });
extension?.subscribe?.(shared => { if (shared.execution?.running) voice.cancel(); });
$('#task-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && preferences.enterToSend) {
    event.preventDefault(); if (!event.repeat && !$('#send-button').disabled) $('#task-form').requestSubmit();
  }
});
$('#task-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = $('#task-input').value.trim(); if (!prompt || extension?.busy || ['requesting', 'recording', 'transcribing'].includes(voicePhase)) return;
  if (extension && !providerSettings.ready) { notify('Open Settings to configure the selected provider or check your connection.'); return; }
  const provider = providerSettings.selection().id;
  currentTask = { id: crypto.randomUUID(), prompt, context: contextEnabled, createdAt: Date.now() };
  if (extension) execution = { status: 'Reading page', detail: '', completed: [] };
  renderPlan(); switchView('assistant');
  $('#task-input').value = ''; updateInput();
  $('#workspace').focus();
  if (extension) {
    $('#new-task').disabled = true;
    $('#enable-tab-actions').disabled = true;
    document.querySelectorAll('.starter').forEach((button) => { button.disabled = true; });
    try { await extension.run(prompt, (state) => { execution = state; renderPlan(); renderProviderSettings(); }, { provider }); }
    catch (error) { execution = { status: 'Stopped', detail: error.message, completed: [] }; renderPlan(); }
    finally {
      $('#new-task').disabled = false;
      $('#enable-tab-actions').disabled = false;
      document.querySelectorAll('.starter').forEach((button) => { button.disabled = false; });
      updateInput();
      renderProviderSettings();
    }
  }
});
$('#clear-activity').addEventListener('click', () => {
  savedTasks = []; const persisted = persist(); renderActivity(); updateCount();
  if (currentTask) renderPlan();
  if (persisted) notify('Activity cleared');
});
$('#enter-to-send').checked = preferences.enterToSend;
$('#enter-to-send').addEventListener('change', (event) => {
  preferences.enterToSend = event.target.checked;
  try { preferenceStorage.setItem('relay-ui-enter-to-send', String(preferences.enterToSend)); } catch { /* Session preference still works. */ }
});
const clearConnectionTest = () => {
  connectionTest?.abort();
  connectionTest = null;
  $('#connection-results').replaceChildren();
  renderProviderSettings();
};
$('#settings-dialog').addEventListener('close', clearConnectionTest);
$('#retry-provider-config').addEventListener('click', () => {
  void providerSettings.refresh();
  extension?.refreshConfig();
});
$('#test-connection').addEventListener('click', async () => {
  if (connectionTest || extension?.busy) return;
  const controller = new AbortController();
  connectionTest = controller;
  renderProviderSettings();
  const results = $('#connection-results');
  results.replaceChildren();
  const stage = text => {
    const item = element('li', '', text);
    results.append(item);
    return item;
  };
  const cloud = globalThis.ClickFlowCloud;
  const base = cloud?.base || 'http://127.0.0.1:3000';
  const backend = cloud ? 'Worker' : 'Local server';
  const reach = stage(backend + ' · checking');
  const auth = stage('Extension authorization · pending');
  const model = stage('Model response · pending');
  const { id: provider, geminiModel } = providerSettings.selection();
  let current = reach;
  const timer = setTimeout(() => controller.abort(), 125000);
  try {
    const options = { method: 'POST', redirect: 'error', signal: controller.signal, cache: 'no-store' };
    const config = await fetch(base + '/api/llm/config?version=3', options);
    reach.textContent = backend + ' reachable';
    current = auth;
    if (!config.ok) throw Error('Configuration request returned HTTP ' + config.status + '. Check the extension ID.');
    const metadata = await config.json();
    const selected = metadata.providers?.find(item => item.id === provider);
    auth.textContent = 'Extension authorized';
    current = model;
    if (!selected) throw Error('Invalid provider configuration.');
    if (geminiModel && !metadata.geminiModels?.some(item => item.id === geminiModel)) throw Error('This Gemini model is unavailable. Reopen Settings to refresh the model list.');
    if (!(cloud ? await cloud.hasKey(provider) : selected.configured)) throw Error('Save a provider key first.');
    model.textContent = 'Model response · checking';
    const snapshotId = crypto.randomUUID();
    const reply = await fetch(base + '/api/llm/script', { ...options,
      headers: { 'Content-Type': 'application/json', ...(await cloud?.headers(provider)) },
      body: JSON.stringify({ provider, geminiModel, snapshotId, task: 'Report done if the connection test page is ready.', snapshotText: 'page "Connection test"\n[e1] button "Ready"', history: [] })
    });
    const body = await reply.json();
    if (!reply.ok || body.error) throw Error(body.error || 'HTTP ' + reply.status);
    if (body.snapshotId !== snapshotId) throw Error('Unexpected test response.');
    if (geminiModel && body.geminiModel !== geminiModel) throw Error('The server did not confirm the selected Gemini model.');
    RelayScript.parseDecision({ status: body.status, action: body.action, reason: body.reason });
    model.textContent = (geminiModel || selected.model) + ' responded';
  } catch (error) {
    current.textContent = current.textContent.split(' · ')[0] + ' · ' + (controller.signal.aborted ? 'Test cancelled or timed out.' : error.message);
  } finally {
    clearTimeout(timer);
    if (connectionTest === controller) { connectionTest = null; renderProviderSettings(); }
  }
});
let keyView = 0;
function resetKeyView() {
  const view = ++keyView;
  $('#cloud-key').value = '';
  $('#key-feedback').textContent = '';
  $('#forget-cloud-key').hidden = true;
  if (!globalThis.ClickFlowCloud || !$('#settings-dialog').open) return;
  ClickFlowCloud.hasKey(providerSettings.selection().id).then(saved => {
    if (view === keyView) $('#forget-cloud-key').hidden = !saved;
  }).catch(error => { if (view === keyView) keyFeedback(error.message, true); });
}
function keyFeedback(message, error = false) {
  const feedback = $('#key-feedback');
  feedback.dataset.error = String(error);
  feedback.textContent = message;
}
for (const action of ['save', 'forget']) {
  $('#' + action + '-cloud-key').addEventListener('click', async () => {
    if (!globalThis.ClickFlowCloud || extension?.busy) return;
    const input = $('#cloud-key');
    const key = action === 'save' ? input.value.trim() : '';
    if (action === 'save' && !key) {
      input.focus();
      return keyFeedback('Enter your provider key.', true);
    }
    const view = ++keyView;
    try {
      await ClickFlowCloud.save(providerSettings.selection().id, key);
      if (view === keyView) {
        if (document.activeElement === $('#forget-cloud-key')) input.focus();
        $('#forget-cloud-key').hidden = !key;
        keyFeedback(key ? 'API key saved on this device.' : 'API key removed.');
        input.value = '';
      }
      await providerSettings.refresh();
      extension?.refreshConfig();
    } catch (error) { if (view === keyView) keyFeedback(error.message, true); }
  });
}
$('#settings-dialog').addEventListener('close', event => {
  if (!event.currentTarget.open) resetKeyView();
});
$('#model-provider').addEventListener('change', (event) => {
  const selected = event.target.value;
  clearConnectionTest();
  try { providerSettings.select(selected); resetKeyView(); } catch (error) { notify(error.message); renderProviderSettings(); }
});
$('#gemini-model').addEventListener('change', async event => {
  try { await providerSettings.selectGeminiModel(event.target.value); }
  catch (error) { keyFeedback(error.message, true); renderProviderSettings(); }
});
function openKeySettings() {
  if (!$('#settings-dialog').open) $('#settings-open').click();
  $('#cloud-key').focus();
}
function openTabSettings() {
  if (!$('#settings-dialog').open) $('#settings-open').click();
  $('#enable-tab-actions').scrollIntoView({ block: 'center' });
  $('#enable-tab-actions').focus({ preventScroll: true });
}
$('#connect-provider').addEventListener('click', openKeySettings);
$('#settings-open').addEventListener('click', () => {
  let websites = $('#saved-websites');
  if (!websites) { websites = document.createElement('section'); websites.id = 'saved-websites'; $('#settings-done').before(websites); }
  websites.replaceChildren(); globalThis.RelayDestinations?.settings(websites);
  $('#settings-dialog').showModal(); resetKeyView(); providerSettings.refresh(); extension?.refreshConfig?.();
});
for (const selector of ['#settings-close', '#settings-done']) $(selector).addEventListener('click', () => $('#settings-dialog').close());
$('#settings-dialog').addEventListener('click', (event) => {
  if (event.target === $('#settings-dialog')) {
    const bounds = event.target.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.target.close();
  }
});
updateInput(); updateCount();

if (extension) {
  document.body.classList.add('extension-mode');
  $('#website-access').hidden = false;
  async function refreshTabActions() {
    const enabled = await RelayTabs.enabled();
    $('#enable-tab-actions').textContent = enabled ? 'Disable tab actions' : 'Enable tab actions';
    $('#enable-tab-actions').setAttribute('aria-pressed', String(enabled));
    $('#enable-tab-actions').disabled = Boolean(extension.busy);
  }
  $('#enable-tab-actions').addEventListener('click', async () => {
    if (extension.busy) return;
    const button = $('#enable-tab-actions');
    const status = $('#tab-actions-status');
    status.textContent = '';
    button.disabled = true;
    try {
      // Call request synchronously from this click, preserving Chrome's user gesture.
      if (button.getAttribute('aria-pressed') === 'true') RelayTabs.disable();
      else if (!(await RelayTabs.enable())) status.textContent = 'Tab permission denied.';
      await refreshTabActions();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = Boolean(extension.busy); }
  });
  async function refreshAutomaticAccess() {
    const enabled = await ClickFlowAutomaticAccess.enabled();
    $('#enable-automatic-access').textContent = enabled ? 'Disable automatic continuation' : 'Enable automatic continuation';
    $('#enable-automatic-access').setAttribute('aria-pressed', String(enabled));
    $('#enable-automatic-access').disabled = Boolean(extension.busy);
  }
  $('#enable-automatic-access').addEventListener('click', async () => {
    if (extension.busy) return;
    const button = $('#enable-automatic-access');
    const status = $('#automatic-access-status');
    status.textContent = '';
    button.disabled = true;
    try {
      if (button.getAttribute('aria-pressed') === 'true') await ClickFlowAutomaticAccess.disable();
      else if (!(await ClickFlowAutomaticAccess.enable())) status.textContent = 'Website permission denied. Use the toolbar to grant access to a tab.';
    } catch (error) { status.textContent = error.message; }
    finally { await refreshAutomaticAccess(); }
  });
  chrome.permissions.onRemoved.addListener(refreshAutomaticAccess);
  chrome.permissions.onAdded?.addListener(refreshAutomaticAccess);
  $('#settings-open').addEventListener('click', refreshAutomaticAccess);
  extension.subscribe?.(() => refreshAutomaticAccess());
  refreshAutomaticAccess();
  chrome.permissions.onRemoved.addListener(refreshTabActions);
  refreshTabActions();
  $('.preview-mode').hidden = true;
  $('#send-button').setAttribute('aria-label', 'Run task');
  $('#send-button').title = 'Run task';
  $('#plan-view').setAttribute('aria-live', 'polite');
  $('.context-label').textContent = 'Active tab';
  $('#context-toggle').hidden = true;
  $('#activity-tab').hidden = true;
  const starts = document.querySelectorAll('.starter');
  const examples = [
    ['Search this page', 'Use the page’s search field', 'Search for wireless headphones.'],
    ['Click a button', 'Name the button to click', 'Click the Say hello button.'],
    ['Fill a text field', 'Add text to a form field', 'Type wireless headphones in the search field.'],
  ];
  starts.forEach((button, index) => {
    const [title, description, prompt] = examples[index];
    button.querySelector('strong').textContent = title;
    button.querySelector('small').textContent = description;
    button.dataset.prompt = prompt;
  });
  async function refreshTarget() {
    try {
      const tab = await extension.activeTab();
      $('.page-info > span').textContent = tab.title || 'Active page';
      $('.page-info small').textContent = new URL(tab.url).hostname;
    } catch {
      $('.page-info > span').textContent = 'Select a page';
      $('.page-info small').textContent = 'Click ClickFlow in the Chrome toolbar';
    }
  }
  chrome.tabs.onActivated.addListener(refreshTarget);
  chrome.tabs.onUpdated.addListener(refreshTarget);
  refreshTarget();
}
renderProviderSettings();
providerSettings.refresh();
if (extension?.subscribe) {
  let question = null;
  extension.subscribe(shared => {
    if (shared.task && shared.execution) {
      currentTask = shared.task; execution = shared.execution;
      renderPlan(); switchView('assistant');
    }
    const busy = Boolean(shared.execution?.running);
    $('#new-task').disabled = busy; $('#enable-tab-actions').disabled = busy;
    document.querySelectorAll('.starter').forEach(button => { button.disabled = busy; });
    renderProviderSettings();
    if (question && question.id !== shared.clarification?.id) { question.controller.abort(); question = null; }
    if (shared.clarification && !question) {
      const pending = shared.clarification, controller = new AbortController();
      question = { id: pending.id, controller };
      const answer = pending.request.information
        ? promptForInformation(pending.request.reason, pending.choices, controller.signal)
        : RelayDestinations.prompt(pending.request, pending.choices, controller.signal);
      answer
        .then(value => typeof value === 'number' ? extension.answerDestination(pending.id, undefined, false, value) : extension.answerDestination(pending.id, value))
        .catch(error => { if (!controller.signal.aborted) { extension.stop(); notify(error.message); } });
    }
  });
  ClickFlowStorage.ready.then(() => {
    preferences.enterToSend = preferenceStorage.getItem('relay-ui-enter-to-send') !== 'false';
    $('#enter-to-send').checked = preferences.enterToSend;
    providerSettings.refresh();
  });
  ClickFlowStorage.subscribe(keys => {
    if (!extension.busy && keys.includes('clickflow-provider')) providerSettings.refresh();
    if (keys.includes('clickflow-gemini-model')) renderProviderSettings();
  });
}

$('#action-animations').checked = preferenceStorage.getItem('clickflow-action-animations') !== 'false';
$('#action-animations').addEventListener('change', event => preferenceStorage.setItem('clickflow-action-animations', String(event.target.checked)));
globalThis.ClickFlowStorage?.ready.then(() => { $('#action-animations').checked = preferenceStorage.getItem('clickflow-action-animations') !== 'false'; });

if (extension) {
  const button = document.getElementById('switch-to-bot');
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await ClickFlowStorage.setItem('clickflow-composer-draft', document.getElementById('task-input').value);
      voice.cancel();
      await extension.switchToBot();
    } catch (error) { notify(error.message); }
    finally { button.disabled = false; }
  });
  ClickFlowStorage.ready.then(() => {
    document.getElementById('task-input').value = ClickFlowStorage.getItem('clickflow-composer-draft') || '';
    updateInput();
  });
  document.getElementById('task-input').addEventListener('input', event => ClickFlowStorage.setItem('clickflow-composer-draft', event.target.value));
  document.getElementById('task-form').addEventListener('submit', () => ClickFlowStorage.setItem('clickflow-composer-draft', document.getElementById('task-input').value));
}

if (extension) ClickFlowStorage.subscribe(keys => {
  if (keys.includes('clickflow-composer-draft') && document.activeElement !== document.getElementById('task-input')) {
    document.getElementById('task-input').value = ClickFlowStorage.getItem('clickflow-composer-draft') || '';
    updateInput();
  }
});

let previewAudio, previewSound;
function renderSoundSettings() {
  const enabled = preferenceStorage.getItem('clickflow-sounds') !== 'false';
  const saved = preferenceStorage.getItem('clickflow-sound-volume');
  const number = saved === null ? 20 : Number(saved);
  const volume = Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 20;
  $('#sound-effects').checked = enabled;
  $('#sound-volume').value = volume;
  $('#sound-volume-value').textContent = volume + '%';
  $('#sound-volume').disabled = !enabled;
  $('#test-sound').disabled = !enabled || volume === 0;
}
$('#sound-effects').addEventListener('change', event => {
  preferenceStorage.setItem('clickflow-sounds', String(event.target.checked));
  previewSound?.stop(); renderSoundSettings();
});
$('#sound-volume').addEventListener('input', event => {
  preferenceStorage.setItem('clickflow-sound-volume', event.target.value);
  previewSound?.stop(); renderSoundSettings();
});
$('#test-sound').addEventListener('click', async () => {
  $('#sound-test-status').textContent = '';
  if (extension) {
    try {
      await ClickFlowStorage.flush();
      const played = await extension.testSound();
      $('#sound-test-status').textContent = played ? 'Sound played.' : 'Audio playback is unavailable.';
    } catch { $('#sound-test-status').textContent = 'Audio playback is unavailable.'; }
    return;
  }
  try {
    previewAudio ||= new AudioContext(); previewSound ||= ClickFlowSoundSynth.create(previewAudio);
    await previewAudio.resume(); previewSound.play('attention', Number($('#sound-volume').value) / 100);
  } catch { $('#sound-test-status').textContent = 'Audio playback is unavailable.'; }
});
renderSoundSettings();
globalThis.ClickFlowStorage?.ready.then(renderSoundSettings);
globalThis.ClickFlowStorage?.subscribe(keys => {
  if (keys.includes('clickflow-sounds') || keys.includes('clickflow-sound-volume')) renderSoundSettings();
});

// A launcher requests Settings by window so an already-open panel and a freshly
// mounted one can both focus the requested setting after Chrome opens the panel.
if (extension) {
  chrome.windows.getCurrent().then(async ({ id }) => {
    const slot = 'clickflow-open-key-settings-' + id;
    const consume = async stamp => {
      if (!stamp) return;
      await chrome.storage.session.remove(slot);
      if (Date.now() - (stamp.time ?? stamp) < 15000) {
        if (stamp.target === 'tabs') openTabSettings();
        else openKeySettings();
      }
    };
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && changes[slot]?.newValue) consume(changes[slot].newValue);
    });
    await consume((await chrome.storage.session.get(slot))[slot]);
  });
}
