/* Shared, dependency-free recovery policy and snapshot observations. No DOM writes. */
(() => {
  'use strict';
  const maxReplans = 5;
  const codes = Object.freeze(['INVALID_DECISION', 'UNKNOWN_REFERENCE', 'DETACHED_TARGET', 'TARGET_CHANGED', 'SNAPSHOT_CHANGED', 'DOCUMENT_CHANGED', 'MODEL_BLOCKED', 'NO_PROGRESS', 'UNSUPPORTED_ACTION', 'UNKNOWN_TAB', 'TAB_UNAVAILABLE']);
  const visualCodes = new Set(['TARGET_CHANGED', 'MODEL_BLOCKED', 'NO_PROGRESS']);
  const events = Object.freeze(['initial_observation', 'document_changed', 'url_changed', 'dialogs_changed', 'validation_errors_changed', 'status_messages_changed', 'visible_controls_changed', 'context_changed', 'occlusion_increased', 'no_filtered_change']);
  const outcomes = Object.freeze(['none', 'dispatched', 'unconfirmed', 'edit_verified']);
  const tokens = line => line.match(/"(?:\\.|[^"\\])*"|[^\s"]+/g) || [];
  const quoted = token => token?.startsWith('"') ? JSON.parse(token) : token;
  const signature = values => JSON.stringify(values.map(value => JSON.stringify(value)).sort());
  const clip = text => {
    if (text.length <= 100) return text;
    let end = 99; if (/[\uD800-\uDBFF]/.test(text[end - 1] || '')) end--;
    return text.slice(0, end) + '…';
  };

  function observe(snapshot, documentKey) {
    const lines = snapshot.snapshotText.split('\n'), profiles = new Map(), controls = new Map();
    for (const line of lines) {
      const match = line.match(/^capability (p[1-9]\d*) (.+)$/);
      if (match) profiles.set(match[1], tokens(match[2]));
    }
    for (const line of lines) {
      const match = line.match(/^\[(e[1-9]\d*)\] (\S+) ("(?:\\.|[^"\\])*")(.*)$/);
      if (!match) continue;
      const [, id, role, name, tail] = match, parts = tokens(tail), attributes = [], descriptions = [];
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        // Legacy HTML IDs stay out of semantic comparisons and observation payloads.
        if (part === 'id=') { if (parts[index + 1]?.startsWith('"')) index++; continue; }
        if (part.startsWith('id=')) continue;
        if (part === 'description=' && parts[index + 1]?.startsWith('"')) { descriptions.push(JSON.parse(parts[++index])); continue; }
        if (part.startsWith('profile=')) attributes.push(...(profiles.get(part.slice(8)) || ['unresolved_profile']));
        else attributes.push(quoted(part));
      }
      controls.set(id, { label: [role, JSON.parse(name)], attributes: attributes.sort(), descriptions });
    }
    for (const line of lines) {
      const parts = tokens(line);
      if (parts[0] !== 'description' || !/^e[1-9]\d*(,e[1-9]\d*)*$/.test(parts[1] || '') || !parts[2]?.startsWith('"')) continue;
      const text = JSON.parse(parts[2]);
      for (const id of parts[1].split(',')) if (controls.has(id)) controls.get(id).descriptions.push(text);
    }
    for (const control of controls.values()) control.descriptions = [...new Set(control.descriptions)].sort();
    function normalize(parts) {
      return parts.map(part => {
        if (part.startsWith('"')) return JSON.parse(part); // Never rewrite quoted page text.
        if (/^e[1-9]\d*(,e[1-9]\d*)*$/.test(part)) return part.split(',').map(id => controls.get(id)?.label || ['unknown']);
        const match = part.match(/^([^=]+)=(e[1-9]\d*(?:,e[1-9]\d*)*)$/);
        return match ? [match[1], match[2].split(',').map(id => controls.get(id)?.label || ['unknown'])] : part;
      });
    }
    const dialogs = [], errors = [], statuses = [], context = [], details = [];
    for (const line of lines) {
      if (/^\[e\d+\] |^capability |^\[truncated:/.test(line)) continue;
      const parts = tokens(line), kind = parts[0];
      if (kind === 'description') continue; // Fold inline/shared descriptions into controls.
      const value = normalize(parts);
      if (kind === 'state') {
        const stable = parts.filter(part => part !== 'focused');
        if (stable.some(part => part.startsWith('invalid='))) errors.push(normalize(stable));
        continue;
      }
      const isDialog = ['dialog', 'alertdialog'].includes(kind) || (kind === 'group' && ['dialog', 'alertdialog'].includes(quoted(parts[1])));
      if (isDialog) {
        // Compare semantic members, never snapshot-local reference numbers.
        const text = quoted(parts[kind === 'group' ? 2 : 1]);
        if (typeof text === 'string') { dialogs.push(kind === 'group' ? value : [kind, text]); details.push({ kind: 'dialog', text }); }
      } else if (kind === 'error' || kind === 'alert') {
        errors.push(value); const text = quoted(parts[kind === 'error' ? 2 : 1]);
        if (typeof text === 'string') details.push({ kind: 'error', text });
      } else if (kind === 'status') {
        statuses.push(value); const text = quoted(parts[1]);
        if (typeof text === 'string') details.push({ kind: 'status', text });
      } else context.push(value);
    }
    return Object.freeze({ documentKey, url: snapshot.url || snapshot.viewState?.url || '', controls: signature([...controls.values()]), dialogs: signature(dialogs), errors: signature(errors), statuses: signature(statuses), context: signature(context), occluded: Number(snapshot.stats?.rejections?.occluded) || 0, details });
  }
  function compare(previous, current, lastAction = 'none') {
    const changed = [];
    if (!previous) changed.push('initial_observation');
    else {
      if (previous.documentKey !== current.documentKey) changed.push('document_changed');
      if (previous.url !== current.url) changed.push('url_changed');
      for (const [property, event] of [['dialogs', 'dialogs_changed'], ['errors', 'validation_errors_changed'], ['statuses', 'status_messages_changed'], ['controls', 'visible_controls_changed'], ['context', 'context_changed']]) if (previous[property] !== current[property]) changed.push(event);
      if (current.occluded > previous.occluded) changed.push('occlusion_increased');
      if (!changed.length) changed.push('no_filtered_change');
    }
    const details = [], seen = new Set();
    for (const item of current.details) {
      if (!changed.includes('initial_observation') && !changed.includes({ dialog: 'dialogs_changed', error: 'validation_errors_changed', status: 'status_messages_changed' }[item.kind])) continue;
      const detail = { kind: item.kind, text: clip(item.text) }, key = JSON.stringify(detail);
      if (!detail.text || seen.has(key) || details.length >= 6) continue;
      seen.add(key); details.push(detail);
    }
    return { events: changed, details, lastAction };
  }
  function mode(recovery, observation, forceVisual = false) {
    if (recovery.code === 'INVALID_DECISION') return 'dom';
    if (forceVisual || recovery.attempt >= 2 || visualCodes.has(recovery.code) || observation?.events?.some(event => ['initial_observation', 'dialogs_changed', 'occlusion_increased'].includes(event))) return 'visual';
    return 'dom';
  }
  function validObservation(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'details,events,lastAction' || !outcomes.includes(value.lastAction)) return false;
    if (!Array.isArray(value.events) || !value.events.length || value.events.length > 8 || new Set(value.events).size !== value.events.length || value.events.some(event => !events.includes(event))) return false;
    if (value.events.some(event => ['initial_observation', 'no_filtered_change'].includes(event)) && value.events.length !== 1) return false;
    return Array.isArray(value.details) && value.details.length <= 6 && value.details.every(item => item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).sort().join(',') === 'kind,text' && ['dialog', 'error', 'status'].includes(item.kind) && typeof item.text === 'string' && item.text.trim() && item.text.length <= 100);
  }
  function metrics(payload) {
    const body = JSON.stringify(payload);
    let requestBytes = 0; for (const character of body) { const code = character.codePointAt(0); requestBytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4; }
    const encoded = payload.screenshot?.split(',')[1] || '';
    return { inputMode: payload.screenshot ? 'visual' : 'dom', domCharacters: payload.snapshotText.length, observationCharacters: JSON.stringify(payload.observation || null).length, historyEntries: payload.history?.length || 0, screenshotBytes: encoded ? encoded.length * 3 / 4 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0) : 0, requestBytes };
  }
  globalThis.RelayRecovery = Object.freeze({ maxReplans, codes, observe, compare, mode, validObservation, metrics });
})();
