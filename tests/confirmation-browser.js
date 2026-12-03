document.querySelector('#run').addEventListener('click', () => {
  const fixture = document.querySelector('#fixture'), results = [];
  document.querySelector('header').inert = true;
  document.querySelector('#results').hidden = true; document.querySelector('#summary').hidden = true;
  const assert = (value, message) => { if (!value) throw Error(message); };
  const test = (name, fn) => { try { fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); } };
  const errorOf = (fn) => { try { fn(); } catch (error) { return error; } throw Error('Expected rejection'); };
  function setup(label = 'Send', extra = '') {
    fixture.innerHTML = `<form><label>Recipient<input type="email" value="private@example.test"></label><textarea aria-label="Message">Private message body</textarea>${extra}<button>${label}</button></form>`;
    let count = 0;
    fixture.querySelector('form').addEventListener('submit', event => { event.preventDefault(); count++; });
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.split('\n').find(line => line.includes(`button ${JSON.stringify(label)}`))?.match(/^\[(e\d+)\]/)[1];
    return { snapshot, ref, script: `relay.click("${ref}");`, button: fixture.querySelector('button'), get count() { return count; } };
  }
  for (const [label, category] of [['Send', 'send'], ['Delete draft', 'delete'], ['Publish post', 'publish'], ['Buy now', 'purchase']]) test(`${label} requires one approval and dispatches only once`, () => {
    const run = setup(label), validated = RelayPage.validate(run.snapshot.snapshotId, run.script);
    assert(validated.confirmationRequired, 'Runtime did not require confirmation');
    assert(errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0)).code === 'CONFIRMATION_REQUIRED' && run.count === 0, 'Unapproved action ran');
    const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    assert(review.category === category && !JSON.stringify(review).includes('Private message') && !JSON.stringify(review).includes('private@example'), 'Review exposed private state or wrong category');
    assert(RelayPage.confirmationStatus(run.snapshot.snapshotId, review.token).valid, 'Checkpoint invalid');
    RelayPage.execute(run.snapshot.snapshotId, 0, review.token);
    assert(run.count === 1, 'Approved action not dispatched exactly once');
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 1, 'Approval replayed');
  });
  test('Model-requested approval gates an otherwise ordinary action', () => {
    fixture.innerHTML = '<button type="button">Continue</button>'; let count = 0;
    fixture.firstElementChild.addEventListener('click', () => count++);
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Continue"/m)[1], script = `relay.click("${ref}");`;
    const validated = RelayPage.validate(snapshot.snapshotId, script, { confirmationRequested: true });
    assert(validated.confirmationRequired, 'Model request ignored');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)); assert(count === 0, 'Action ran without approval');
    const review = RelayPage.prepareConfirmation(snapshot.snapshotId); RelayPage.execute(snapshot.snapshotId, 0, review.token); assert(count === 1, 'Approved action not dispatched');
  });
  test('Ordinary clicks and search submissions remain automatic', () => {
    for (const markup of ['<form role="search"><input type="search" aria-label="Search"><button>Search</button></form>', '<form><input type="text" aria-label="Query"><button>Search</button></form>']) {
    fixture.innerHTML = markup;
    let count = 0; fixture.querySelector('form').addEventListener('submit', event => { event.preventDefault(); count++; });
    let snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Search"/m)[1];
    assert(!RelayPage.validate(snapshot.snapshotId, `relay.click("${ref}");`).confirmationRequired, 'Search unnecessarily gated'); RelayPage.execute(snapshot.snapshotId, 0);
    fixture.querySelector('input').focus(); snapshot = RelayPage.capture();
    assert(!RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");').confirmationRequired, 'Search Enter gated'); RelayPage.execute(snapshot.snapshotId, 0);
    assert(count === 2, 'Search submissions failed');
    }
  });
  test('Choosing a suggestion by click or Enter does not require approval or submit the form', () => {
    for (const enter of [false, true]) {
      const run = setup('Send', '<input aria-label="To recipients" role="combobox" aria-expanded="true" aria-controls="suggestions" aria-activedescendant="contact"><div id="suggestions" role="listbox"><div id="contact" role="option">Example contact</div></div>');
      const field = fixture.querySelector('[role="combobox"]'), option = fixture.querySelector('[role="option"]');
      let selections = 0;
      option.addEventListener('click', () => selections++);
      field.focus();
      const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] option "Example contact"/m)[1];
      const script = enter ? 'relay.press("ENTER");' : `relay.click("${ref}");`;
      assert(!RelayPage.validate(snapshot.snapshotId, script, { confirmationRequested: true }).confirmationRequired, 'Suggestion was gated');
      RelayPage.execute(snapshot.snapshotId, 0);
      assert(selections === 1 && run.count === 0, 'Suggestion did not activate exactly once without submitting');
      const fresh = RelayPage.capture();
      const send = fresh.snapshotText.match(/^\[(e\d+)\] button "Send"/m)[1];
      assert(RelayPage.validate(fresh.snapshotId, `relay.click("${send}");`).confirmationRequired, 'Send was not gated after selection');
    }
  });
  test('Enter on an unresolvable or changed suggestion stops before dispatch', () => {
    const run = setup('Send', '<input aria-label="To recipients" role="combobox" aria-expanded="true" aria-controls="suggestions"><div id="suggestions" role="listbox"><div id="contact" role="option">Example contact</div><div id="other" role="option">Other contact</div></div>');
    const field = fixture.querySelector('[role="combobox"]');
    field.focus();
    let snapshot = RelayPage.capture();
    const script = 'relay.press("ENTER");';
    assert(errorOf(() => RelayPage.validate(snapshot.snapshotId, script)).code === 'UNSUPPORTED_ACTION', 'Unknown suggestion could submit the form');
    field.setAttribute('aria-activedescendant', 'contact');
    snapshot = RelayPage.capture();
    RelayPage.validate(snapshot.snapshotId, script);
    let selections = 0;
    fixture.querySelector('#other').addEventListener('click', () => selections++);
    field.setAttribute('aria-activedescendant', 'other');
    assert(errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)).dispatched === false, 'Replacement suggestion was dispatched');
    field.setAttribute('aria-activedescendant', 'contact');
    snapshot = RelayPage.capture();
    RelayPage.validate(snapshot.snapshotId, script);
    fixture.querySelector('textarea').focus();
    assert(errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)).code === 'TARGET_CHANGED', 'Moving focus changed Enter into a submit action');
    assert(run.count === 0 && selections === 0, 'Enter submitted or selected a different option');
  });
  test('Background title updates leave a stable send confirmation valid', () => {
    const original = document.title, run = setup('Send');
    RelayPage.validate(run.snapshot.snapshotId, run.script);
    const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    try {
      document.title = 'New unread count';
      assert(RelayPage.confirmationStatus(run.snapshot.snapshotId, review.token).valid, 'Title changed the confirmation checkpoint');
      RelayPage.execute(run.snapshot.snapshotId, 0, review.token);
      assert(run.count === 1, 'Approved action did not run');
    } finally { document.title = original; }
  });
  test('Layout wrappers and scrolling leave the same review valid when the target returns to view', () => {
    const run = setup('Send', '<p>Message summary</p>');
    const id = run.snapshot.snapshotId;
    const spacer = document.createElement('div');
    spacer.style.height = '180vh';
    fixture.after(spacer);
    try {
      RelayPage.validate(id, run.script);
      const review = RelayPage.prepareConfirmation(id);
      const summary = fixture.querySelector('p');
      summary.innerHTML = '<span class="wrapper">Message </span><span>summary</span>';
      const wrapper = document.createElement('div');
      wrapper.className = 'layout-update';
      run.button.before(wrapper);
      wrapper.append(run.button);
      scrollTo(0, innerHeight);
      const scrolled = RelayPage.confirmationStatus(id, review.token, true);
      assert(scrolled.needsView && !scrolled.valid && run.count === 0, 'Offscreen target did not keep approval pending');
      scrollTo(0, 0);
      assert(RelayPage.confirmationStatus(id, review.token, true).valid, 'Layout-only rerender invalidated approval');
      RelayPage.execute(id, 0, review.token);
      assert(run.count === 1, 'Same approved target did not dispatch once');
    } finally { scrollTo(0, 0); spacer.remove(); }
  });
  test('Equivalent fields, autosave and inbox updates preserve approval in a compose dialog', () => {
    fixture.innerHTML = '<p id="inbox">Inbox (1)</p><section role="dialog" aria-label="Compose"><span data-email="fixture@example.test">Fixture recipient</span><input aria-label="Subject" value="Fixture subject"><div role="textbox" contenteditable aria-label="Message body">Fixture body</div><p role="status">Saving…</p><button type="button">Send</button></section>';
    const send = fixture.querySelector('button');
    let sends = 0;
    send.onclick = () => sends++;
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Send"/m)[1];
    RelayPage.validate(snapshot.snapshotId, `relay.click("${ref}");`);
    const review = RelayPage.prepareConfirmation(snapshot.snapshotId);
    fixture.querySelector('#inbox').outerHTML = '<p id="inbox">Inbox (2)</p>';
    for (const field of fixture.querySelectorAll('input,[contenteditable]')) field.replaceWith(field.cloneNode(true));
    fixture.querySelector('[role="status"]').outerHTML = '<span aria-live="polite"><span>Draft saved</span></span>';
    assert(RelayPage.confirmationStatus(snapshot.snapshotId, review.token, true, true).valid, 'Equivalent draft lost approval');
    RelayPage.execute(snapshot.snapshotId, 0, review.token);
    assert(sends === 1, 'The original approval did not dispatch exactly once');
  });
  test('Draft edits rotate the approval token and leave dispatch waiting for a new click', () => {
    for (const mutate of [
      () => { fixture.querySelector('[type=email]').value = 'other@example.test'; },
      () => { fixture.querySelector('[aria-label=Subject]').value = 'Updated subject'; },
      () => { fixture.querySelector('textarea').value = 'Updated body'; },
      () => { fixture.querySelector('[data-attachment-id]').setAttribute('data-attachment-id', 'updated'); },
      () => { fixture.querySelector('[data-email]').setAttribute('data-email', 'other@example.test'); },
    ]) {
      const run = setup('Send', '<input aria-label="Subject"><span data-email="fixture@example.test">Recipient chip</span><span data-attachment-id="first">Attachment</span>');
      const id = run.snapshot.snapshotId;
      RelayPage.validate(id, run.script);
      const review = RelayPage.prepareConfirmation(id);
      mutate();
      const fresh = RelayPage.confirmationStatus(id, review.token, true, true);
      assert(!fresh.valid && fresh.replacementToken && fresh.replacementToken !== review.token && run.count === 0, 'Draft change did not require new approval');
      assert(errorOf(() => RelayPage.execute(id, 0, review.token)).code === 'INVALID_APPROVAL' && run.count === 0, 'Old approval could dispatch the changed draft');
      assert(RelayPage.confirmationStatus(id, fresh.replacementToken, true, true).valid, 'The new review could not be approved');
      RelayPage.execute(id, 0, fresh.replacementToken);
      assert(run.count === 1, 'New approval did not dispatch exactly once');
    }
  });
  test('A same-name replacement attachment requires a new review', () => {
    const run = setup('Send', '<input type="file" aria-label="Attachment">');
    const attach = content => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], 'fixture.txt', { type: 'text/plain', lastModified: 1 }));
      fixture.querySelector('[type=file]').files = transfer.files;
    };
    attach('old');
    const id = run.snapshot.snapshotId;
    RelayPage.validate(id, run.script);
    const review = RelayPage.prepareConfirmation(id);
    assert(RelayPage.confirmationStatus(id, review.token, true, true).valid, 'An unchanged attachment lost approval');
    attach('new');
    assert(RelayPage.confirmationStatus(id, review.token, true, true).replacementToken && run.count === 0, 'Changed attachment retained approval');
  });
  test('A fresh draft review inherits the original deadline', () => {
    const run = setup('Send'), id = run.snapshot.snapshotId;
    RelayPage.validate(id, run.script);
    const original = Date.now, start = original();
    const review = RelayPage.prepareConfirmation(id);
    try {
      fixture.querySelector('textarea').value = 'Updated';
      Date.now = () => start + 299999;
      const fresh = RelayPage.confirmationStatus(id, review.token, true, true);
      assert(fresh.replacementToken, 'Late edit did not open a new review');
      Date.now = () => start + 300010;
      assert(errorOf(() => RelayPage.confirmationStatus(id, fresh.replacementToken, true, true)).code === 'CONFIRMATION_EXPIRED' && run.count === 0, 'New card extended the deadline');
    } finally { Date.now = original; }
  });
  test('Target replacement ends the review and a pre-dispatch edit prevents the approved send', () => {
    let run = setup('Send'), id = run.snapshot.snapshotId;
    RelayPage.validate(id, run.script);
    let review = RelayPage.prepareConfirmation(id);
    run.button.replaceWith(run.button.cloneNode(true));
    assert(errorOf(() => RelayPage.confirmationStatus(id, review.token, true, true)).code === 'CONFIRMATION_TARGET_CHANGED' && run.count === 0, 'Replaced target received a new approval');
    run = setup('Send'); id = run.snapshot.snapshotId;
    RelayPage.validate(id, run.script);
    review = RelayPage.prepareConfirmation(id);
    assert(RelayPage.confirmationStatus(id, review.token, true, true).valid, 'Approval should be valid before the edit');
    fixture.querySelector('textarea').value = 'Late edit';
    assert(errorOf(() => RelayPage.execute(id, 0, review.token)).code === 'CONFIRMATION_CHANGED' && run.count === 0, 'Edit between approval and dispatch did not stop Send');
  });
  test('Review text, rendered transaction details, and submission destinations still invalidate approval', () => {
    for (const change of [
      () => { fixture.querySelector('p span').textContent = 'New amount'; },
      () => { fixture.querySelector('p span').style.display = 'none'; },
      run => { run.button.setAttribute('formaction', '/different'); },
    ]) {
      const run = setup('Submit', '<p><span>Amount: 12</span></p>');
      const id = run.snapshot.snapshotId;
      RelayPage.validate(id, run.script);
      const review = RelayPage.prepareConfirmation(id);
      change(run);
      assert(errorOf(() => RelayPage.confirmationStatus(id, review.token, true)).code === 'CONFIRMATION_CHANGED' && run.count === 0,
        'Changed amount or submission destination retained approval');
    }
  });
  test('Enter on non-search form submission is gated before keyboard handlers run', () => {
    const run = setup('Submit'); fixture.querySelector('input').focus(); const snapshot = RelayPage.capture();
    let keyEvents = 0; fixture.addEventListener('keydown', () => keyEvents++, { once: true });
    assert(RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");').confirmationRequired, 'Enter submission not gated');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)); assert(keyEvents === 0 && run.count === 0, 'Keyboard event ran before approval');
    const review = RelayPage.prepareConfirmation(snapshot.snapshotId); RelayPage.execute(snapshot.snapshotId, 0, review.token); assert(run.count === 1, 'Approved Enter failed');
  });
  test('Consequential double-clicks fail without any event', () => {
    const run = setup('Send'); const error = errorOf(() => RelayPage.validate(run.snapshot.snapshotId, `relay.doubleClick("${run.ref}");`));
    assert(error.code === 'CONFIRMATION_UNSUPPORTED' && run.count === 0, 'Double-click not rejected');
  });
  test('Form value, selection, check-state and editable-text changes invalidate approval privately', () => {
    for (const mutate of [() => fixture.querySelector('input').value = 'different@example.test', () => fixture.querySelector('textarea').value = 'Changed private body', () => fixture.querySelector('[type=checkbox]').checked = true, () => fixture.querySelector('select').value = 'B', () => fixture.querySelector('[contenteditable]').textContent = 'Changed rich text']) {
      const run = setup('Send', '<input type="checkbox" aria-label="Copy"><select aria-label="Folder"><option>A</option><option>B</option></select><div contenteditable aria-label="Editor">Private editor</div>');
      RelayPage.validate(run.snapshot.snapshotId, run.script); const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId); mutate();
      const error = errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token));
      assert(error.code === 'CONFIRMATION_CHANGED' && error.dispatched === false && run.count === 0 && !error.message.includes('private'), 'Changed details executed or leaked');
    }
  });
  test('Detached/replaced, hidden and disabled targets cannot inherit an approval', () => {
    for (const mutate of [run => run.button.outerHTML = '<button>Send</button>', run => run.button.hidden = true, run => run.button.disabled = true]) {
      const run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId); mutate(run);
      const error = errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(error.dispatched === false && run.count === 0, 'Changed target ran');
    }
  });
  test('Forged and cross-snapshot approval identifiers cannot authorize execution', () => {
    let run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); const first = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, 'forged')); assert(run.count === 0, 'Forged token ran');
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, first.token)); assert(run.count === 0, 'Cross-snapshot token ran'); RelayPage.clearConfirmation(run.snapshot.snapshotId);
  });
  test('Cancel/clear, expiration and navigation discard the checkpoint without dispatch', () => {
    let run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); let review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    RelayPage.clearConfirmation(run.snapshot.snapshotId); errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Cleared approval ran');
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    const original = Date.now; Date.now = () => original() + 300001;
    try { errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Expired approval ran'); } finally { Date.now = original; }
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    const href = location.href; history.replaceState(null, '', '#changed');
    try { errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Navigated approval ran'); } finally { history.replaceState(null, '', href); RelayPage.clearConfirmation(); }
  });
  test('Default document scope and open-shadow fields participate in checkpoint comparison', () => {
    fixture.innerHTML = '<div id="host"></div><button type="button">Publish</button>';
    const root = fixture.querySelector('#host').attachShadow({ mode: 'open' }); root.innerHTML = '<input aria-label="Shadow value" value="Before">';
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Publish"/m)[1];
    RelayPage.validate(snapshot.snapshotId, `relay.click("${ref}");`); const review = RelayPage.prepareConfirmation(snapshot.snapshotId);
    root.querySelector('input').value = 'After'; assert(errorOf(() => RelayPage.confirmationStatus(snapshot.snapshotId, review.token)).code === 'CONFIRMATION_CHANGED', 'Shadow field change ignored');
  });
  test('Events after approval consume the command and cannot be retried on an error', () => {
    const run = setup('Submit'); const input = fixture.querySelector('input'); input.focus(); const snapshot = RelayPage.capture();
    input.addEventListener('keydown', () => fixture.querySelector('textarea').value = 'Changed by handler', { once: true });
    RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");'); const review = RelayPage.prepareConfirmation(snapshot.snapshotId);
    const error = errorOf(() => RelayPage.execute(snapshot.snapshotId, 0, review.token));
    assert(error.dispatched === true && run.count === 0, 'Started command was replayable or submitted changed details');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Consumed approval replayed');
  });
  test('Live workflow stages a file in a multi-step form and approves only the final submission', () => {
    let submissions = 0;
    fixture.innerHTML = '<form role="search"><label>Search<input type="search"></label><button>Find</button></form>';
    const captureAndValidate = (script, label) => {
      const current = RelayPage.capture();
      const ref = label && current.snapshotText.split('\n').find(line => line.startsWith('[e') && line.includes(JSON.stringify(label)))?.match(/^\[(e\d+)\]/)?.[1];
      const text = ref ? script.replace('TARGET', ref) : script;
      return { current, ...RelayPage.validate(current.snapshotId, text, { workflow: true }) };
    };
    let phase = captureAndValidate('relay.fill("TARGET", "sample");', 'Search');
    assert(!phase.confirmationRequired, 'Search edit was gated');
    RelayPage.execute(phase.current.snapshotId, 0);
    assert(RelayPage.verifyEdit(phase.current.snapshotId, 0).verified, 'Search edit did not verify');
    fixture.querySelector('form').onsubmit = event => {
      event.preventDefault();
      fixture.innerHTML = '<form method="post"><label>Category<select><option>General</option><option>Testing</option></select></label><label>Attachment<input type="file" accept=".txt"></label><button type="button">Continue</button></form>';
      const form = fixture.querySelector('form'), next = form.querySelector('button');
      next.onclick = () => { next.remove(); form.insertAdjacentHTML('beforeend', '<button>Continue</button>'); };
      form.onsubmit = submit => { submit.preventDefault(); submissions++; fixture.textContent = 'Receipt ready'; };
    };
    phase = captureAndValidate('relay.click("TARGET");', 'Find');
    assert(!phase.confirmationRequired, 'Read-only search was gated');
    RelayPage.execute(phase.current.snapshotId, 0);
    phase = captureAndValidate('relay.selectOption("TARGET", "Testing");', 'Category');
    RelayPage.execute(phase.current.snapshotId, 0);
    assert(RelayPage.verifyEdit(phase.current.snapshotId, 0).verified, 'Dropdown selection did not verify');
    phase = captureAndValidate('relay.uploadFile("TARGET", "f1");', 'Attachment');
    assert(!phase.confirmationRequired, 'Selecting a form attachment was gated');
    RelayPage.execute(phase.current.snapshotId, 0, null, { id: 'f1', origin: location.origin, data: 'SGk=', name: 'sample.txt', type: 'text/plain', size: 2 });
    assert(RelayPage.verifyEdit(phase.current.snapshotId, 0).verified, 'Attachment did not verify');
    phase = captureAndValidate('relay.click("TARGET");', 'Continue');
    assert(!phase.confirmationRequired, 'Intermediate Continue was gated');
    RelayPage.execute(phase.current.snapshotId, 0);
    phase = captureAndValidate('relay.click("TARGET");', 'Continue');
    assert(phase.confirmationRequired, 'Final Continue did not require approval');
    const cancelled = RelayPage.prepareConfirmation(phase.current.snapshotId);
    RelayPage.clearConfirmation(phase.current.snapshotId);
    errorOf(() => RelayPage.execute(phase.current.snapshotId, 0, cancelled.token));
    assert(submissions === 0, 'Cancelled submission ran');
    const approved = RelayPage.prepareConfirmation(phase.current.snapshotId);
    RelayPage.execute(phase.current.snapshotId, 0, approved.token);
    errorOf(() => RelayPage.execute(phase.current.snapshotId, 0, approved.token));
    assert(submissions === 1 && fixture.textContent === 'Receipt ready', 'Approved submission did not produce one receipt');
  });
  RelayPage.clearConfirmation(); fixture.replaceChildren(); document.querySelector('header').inert = false;
  document.querySelector('#results').hidden = false; document.querySelector('#summary').hidden = false;
  const passed = results.filter(item => item.pass).length;
  document.querySelector('#summary').textContent = `${passed}/${results.length} confirmation checks passed`;
  document.querySelector('#results').replaceChildren(...results.map(item => { const row = document.createElement('li'); row.className = item.pass ? 'pass' : 'fail'; row.textContent = `${item.pass ? 'PASS' : 'FAIL'}: ${item.name}${item.error ? ' — ' + item.error : ''}`; return row; }));
  document.title = `${passed === results.length ? 'PASS' : 'FAIL'}: ClickFlow confirmation checks`;
});

if (new URLSearchParams(location.search).has('autorun')) document.querySelector('#run').click();
