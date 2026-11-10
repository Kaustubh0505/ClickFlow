(async () => {
  const fixture = document.querySelector('#fixture'), results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const mount = (html) => { fixture.innerHTML = html; return fixture.firstElementChild; };
  const reference = (snapshot, label) => snapshot.snapshotText.split('\n').find((line) => line.includes(JSON.stringify(label)))?.match(/^\[(e\d+)\]/)?.[1];
  const setup = (html, label = 'Editor') => {
    const node = mount(html), snapshot = RelayPage.capture();
    return { node, snapshot, id: reference(snapshot, label) };
  };
  const test = async (name, fn) => {
    try { await fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); }
  };
  for (const html of ['<input aria-label="Editor">', '<textarea aria-label="Editor"></textarea>', '<div contenteditable="true" aria-label="Editor"></div>', '<div contenteditable="plaintext-only" aria-label="Editor"></div>']) {
    await test(`Replacement, events and verification: ${html.split(' ')[0].slice(1)} ${html.includes('plaintext') ? 'plaintext-only' : ''}`, async () => {
      const { node, snapshot, id } = setup(html), events = [];
      node.addEventListener('beforeinput', (event) => { assert(event.cancelable && event.bubbles && event.composed, 'beforeinput flags'); events.push('beforeinput'); });
      node.addEventListener('input', () => events.push('input'));
      node.addEventListener('change', () => events.push('change'));
      const text = html.startsWith('<input') ? 'Hello 🐈 <b>literal</b>' : 'Hello 🐈\r\n<b>literal</b>\n\n';
      RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", ${JSON.stringify(text)});`);
      RelayPage.execute(snapshot.snapshotId, 0); await RelayPage.settle();
      assert(RelayPage.verifyEdit(snapshot.snapshotId, 0).verified, 'Replacement did not verify');
      assert(!node.querySelector('b'), 'Text interpreted as HTML');
      assert(events.join(',') === (node.isContentEditable ? 'beforeinput,input' : 'beforeinput,input,change'), 'Wrong event order');
    });
  }
  await test('Contenteditable clear and selectText use its host', async () => {
    let run = setup('<div contenteditable="true" aria-label="Editor"><b>Hello</b> world</div>');
    RelayPage.validate(run.snapshot.snapshotId, `relay.selectText("${run.id}");`); RelayPage.execute(run.snapshot.snapshotId, 0);
    assert(window.getSelection().toString() === 'Hello world', 'Incorrect selection');
    const snapshot = RelayPage.capture(), id = reference(snapshot, 'Editor');
    RelayPage.validate(snapshot.snapshotId, `relay.clear("${id}");`); RelayPage.execute(snapshot.snapshotId, 0); await RelayPage.settle();
    assert(RelayPage.verifyEdit(snapshot.snapshotId, 0).verified && run.node.textContent === '', 'Clear failed');
  });
  await test('Native combobox advertises capabilities and private filled state', () => {
    mount('<input role="combobox" aria-label="Recipient" value="private@example.com">');
    const text = RelayDOM.capture().text;
    assert(text.includes('combobox "Recipient" filled editor=native actions=type,fill,clear,selectText,focus'), 'Missing native capabilities');
    assert(!text.includes('private@example.com'), 'Value leaked');
  });
  await test('A native combobox may expand on focus without invalidating its edit', async () => {
    const { node, snapshot, id } = setup('<input role="combobox" aria-expanded="false" aria-label="Editor">');
    node.addEventListener('focus', () => node.setAttribute('aria-expanded', 'true'));
    RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", "recipient@example.com");`); RelayPage.execute(snapshot.snapshotId, 0); await RelayPage.settle();
    assert(RelayPage.verifyEdit(snapshot.snapshotId, 0).verified, 'Expected focus expansion invalidated the field');
  });
  await test('Nested editable descendants are not duplicate editing targets', () => {
    const node = mount('<div contenteditable="true" aria-label="Editor"><span contenteditable="true" role="textbox" aria-label="Nested">Private text</span></div>');
    const text = RelayDOM.capture().text;
    assert(text.includes('"Editor"') && !text.includes('"Nested"') && !text.includes('Private text'), 'Nested target or contents leaked');
    assert(RelayDOM.getCapabilities(node).editor === 'unsupported', 'Nested interactive role should conservatively protect replacement');
  });
  await test('Inline formatting without interactive roles remains supported', () => {
    const node = mount('<div contenteditable="true" aria-label="Editor"><b>Bold</b><span> plain</span></div>');
    assert(RelayDOM.getCapabilities(node).canEdit, 'Formatting prevented editing');
  });
  for (const content of ['<span contenteditable="false">Protected</span>', '<button>Embedded</button>', '<input value="Protected">']) {
    await test('Protected or embedded content is never replaced: ' + content.split('>')[0], () => {
      const { node, snapshot, id } = setup(`<div contenteditable="true" aria-label="Editor">${content}</div>`), before = node.innerHTML;
      let error; try { RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", "replacement");`); } catch (failure) { error = failure; }
      assert(error?.code === 'UNSUPPORTED_ACTION' && before === node.innerHTML && !RelayDOM.getCapabilities(node).canEdit, 'Protected content was editable');
    });
  }
  await test('Readonly, disabled and custom ARIA textboxes do not advertise editing', () => {
    mount('<section><input readonly aria-label="Readonly"><input disabled aria-label="Disabled"><div contenteditable="false" role="textbox" aria-label="Custom">Private value</div></section>');
    for (const node of fixture.querySelectorAll('input,[role="textbox"]')) assert(!RelayDOM.getCapabilities(node).actions.includes('fill'), 'Disallowed editing advertised');
    const snapshot = RelayPage.capture(), id = reference(snapshot, 'Custom');
    let code; try { RelayPage.validate(snapshot.snapshotId, `relay.type("${id}", "x");`); } catch (error) { code = error.code; }
    assert(code === 'UNSUPPORTED_ACTION', 'Custom textbox not rejected before focus');
    assert(!snapshot.snapshotText.includes('Private value'), 'Custom text value leaked');
  });
  await test('Canceled beforeinput prevents mutation and consumes the command', () => {
    const { node, snapshot, id } = setup('<div contenteditable="true" aria-label="Editor">Original</div>');
    node.addEventListener('beforeinput', (event) => event.preventDefault());
    RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", "Changed");`);
    let error; try { RelayPage.execute(snapshot.snapshotId, 0); } catch (failure) { error = failure; }
    assert(error?.code === 'EDIT_CANCELLED' && error.dispatched === true && node.textContent === 'Original', 'Canceled edit was applied or retryable');
  });
  await test('Focus handler replacement cannot receive text or trigger automatic replay', () => {
    const { node, snapshot, id } = setup('<div contenteditable="true" aria-label="Editor">Original</div>');
    node.addEventListener('focus', () => { node.replaceWith(node.cloneNode(true)); });
    RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", "Changed");`);
    let error; try { RelayPage.execute(snapshot.snapshotId, 0); } catch (failure) { error = failure; }
    assert(error?.dispatched === true && fixture.textContent === 'Original', 'Focus replacement got edited');
  });
  await test('Reverted or detached edits fail verification without exposing actual contents', async () => {
    for (const detach of [false, true]) {
      const { node, snapshot, id } = setup('<div contenteditable="true" aria-label="Editor">Original</div>');
      node.addEventListener('input', () => { if (detach) node.remove(); else node.textContent = 'Private reverted contents'; });
      RelayPage.validate(snapshot.snapshotId, `relay.fill("${id}", "Changed");`); RelayPage.execute(snapshot.snapshotId, 0); await RelayPage.settle();
      const result = RelayPage.verifyEdit(snapshot.snapshotId, 0);
      assert(result.verified === false && JSON.stringify(result) === '{"verified":false}', 'Verification leaked value or accepted reverted content');
    }
  });
  await test('Append supports literal Unicode and multiline plain text in each supported editor', async () => {
    for (const html of ['<input aria-label="Editor" value="Start">', '<textarea aria-label="Editor">Start</textarea>', '<div contenteditable aria-label="Editor">Start</div>']) {
      const {node, snapshot, id} = setup(html);
      const extra = node.localName === 'input' ? ' 🐱 <b>text</b>' : '\n🐱 <b>text</b>';
      RelayPage.validate(snapshot.snapshotId, `relay.appendText("${id}", ${JSON.stringify(extra)});`);
      RelayPage.execute(snapshot.snapshotId, 0);
      assert(RelayPage.verifyEdit(snapshot.snapshotId, 0).verified, 'Append did not persist');
      assert(!node.querySelector('b'), 'Append interpreted HTML');
    }
  });
  await test('Numeric values enforce bounds and fractional steps without exposing contents', async () => {
    for (const type of ['number', 'range']) {
      const {node, snapshot, id} = setup(`<input aria-label="Editor" type="${type}" min="0" max="10" step="0.5">`);
      assert(snapshot.snapshotText.includes('setValue') && snapshot.snapshotText.includes('min='), 'Numeric capability missing');
      for (const value of ['11', '-1', '1.1', 'NaN', 'Infinity']) {
        let rejected = false; try { RelayPage.validate(snapshot.snapshotId, `relay.setValue("${id}", "${value}");`); } catch { rejected = true; }
        assert(rejected, 'Invalid number accepted');
      }
      RelayPage.validate(snapshot.snapshotId, `relay.setValue("${id}", "2.5");`); RelayPage.execute(snapshot.snapshotId, 0);
      assert(node.value === '2.5' && RelayPage.verifyEdit(snapshot.snapshotId, 0).verified, 'Numeric edit unverified');
    }
  });
  await test('Radio selection preserves exclusivity and verifies selection', async () => {
    mount('<input type="radio" name="group" aria-label="Editor"><input type="radio" name="group" checked aria-label="Other">');
    const snapshot = RelayPage.capture(), id = reference(snapshot, 'Editor');
    RelayPage.validate(snapshot.snapshotId, `relay.choose("${id}");`); RelayPage.execute(snapshot.snapshotId, 0);
    assert(fixture.firstElementChild.checked && !fixture.lastElementChild.checked && RelayPage.verifyEdit(snapshot.snapshotId, 0).verified, 'Radio did not select exclusively');
  });
  await test('Targeted panels scroll vertically and horizontally and report exhausted movement', async () => {
    const {node, snapshot, id} = setup('<div aria-label="Editor" style="width:180px;height:70px;overflow:auto"><div style="width:700px;height:300px">Panel content</div></div>');
    assert(id, 'Scrollable panel missing');
    RelayPage.validate(snapshot.snapshotId, `relay.scrollIn("${id}", "right", 1500);`);
    assert(RelayPage.execute(snapshot.snapshotId, 0).moved && node.scrollLeft > 0, 'Horizontal scroll failed');
    const fresh = RelayPage.capture(), next = reference(fresh, 'Editor');
    RelayPage.validate(fresh.snapshotId, `relay.scrollIn("${next}", "right", 1500);`);
    assert(!RelayPage.execute(fresh.snapshotId, 0).moved, 'Exhausted scroll reported movement');
  });
  await test('Bounded waits accept state changes and stop on timeout, cancellation or replacement', async () => {
    for (const scenario of ['enabled', 'timeout', 'cancel', 'replace']) {
      const {node, snapshot, id} = setup('<button disabled aria-label="Editor">Proceed</button>');
      RelayPage.validate(snapshot.snapshotId, `relay.waitFor("${id}", "enabled", 500);`);
      const pending = RelayPage.execute(snapshot.snapshotId, 0);
      if (scenario === 'enabled') setTimeout(() => { node.disabled = false; }, 50);
      if (scenario === 'cancel') setTimeout(() => RelayPage.cancelWait(), 50);
      if (scenario === 'replace') setTimeout(() => node.replaceWith(node.cloneNode(true)), 50);
      let failed = false; try { await pending; } catch (error) { failed = true; assert(error.dispatched === true, 'Wait could replay'); }
      assert(failed === (scenario !== 'enabled'), 'Unexpected wait outcome');
    }
  });
  fixture.replaceChildren();
  const passed = results.filter((result) => result.pass).length;
  document.querySelector('#summary').textContent = `${passed}/${results.length} editing checks passed`;
  for (const result of results) { const row = document.createElement('li'); row.textContent = `${result.pass ? 'PASS' : 'FAIL'}: ${result.name}${result.error ? ' — ' + result.error : ''}`; document.querySelector('#results').append(row); }
  document.title = `${passed === results.length ? 'PASS' : 'FAIL'}: ClickFlow editing checks`;
})();
