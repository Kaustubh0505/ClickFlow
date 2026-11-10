document.querySelector('#run').addEventListener('click', () => {
  const fixture = document.querySelector('#fixture'), results = [];
  const assert = (value, message) => { if (!value) throw Error(message); };
  const capture = (options) => RelayDOM.capture(options);
  const mount = html => { fixture.innerHTML = html; };
  const has = (snapshot, text) => assert(snapshot.text.includes(text), `Missing ${text}: ${snapshot.text}`);
  const lacks = (snapshot, text) => assert(!snapshot.text.includes(text), `Unexpected ${text}: ${snapshot.text}`);
  const test = (name, fn) => { try { fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); } };
  let comparison;
  document.querySelector('header').inert = true;
  for (const id of ['summary', 'results', 'measurements']) document.getElementById(id).hidden = true;
  fixture.hidden = false;
  test('Covered controls are omitted and counted; exposed controls remain', () => {
    mount('<button style="position:absolute;left:0;top:0;width:160px;height:40px">COVERED_SECRET</button><div style="position:absolute;left:0;top:0;width:180px;height:50px;background:white;z-index:10"></div><button style="position:absolute;left:220px;top:0">Exposed</button>');
    const snapshot = capture(); lacks(snapshot, 'COVERED_SECRET'); has(snapshot, 'Exposed'); assert(snapshot.stats.rejections.occluded === 1, 'Missing occlusion diagnostic');
  });
  test('Inset corners preserve a partially covered control even when its center is blocked', () => {
    mount('<button aria-label="Partial control" style="position:absolute;left:0;top:0;width:200px;height:40px">Partial</button><div style="position:absolute;left:0;top:0;width:170px;height:40px;background:white;z-index:10"></div>');
    has(capture(), 'Partial control');
  });
  test('Nonmodal popup excludes covered background but keeps exposed outside actions', () => {
    mount('<button style="position:absolute;left:0;top:0">BACKGROUND_SECRET</button><button style="position:absolute;left:300px;top:0">Outside action</button><section role="dialog" aria-label="Popup" style="position:absolute;left:0;top:0;width:220px;height:70px;background:white;z-index:10"><button>Popup action</button></section>');
    const snapshot = capture(); lacks(snapshot, 'BACKGROUND_SECRET'); has(snapshot, 'Outside action'); has(snapshot, 'Popup action');
  });
  test('Visible wrappers cannot contribute hidden or clipped descendant text', () => {
    mount('<button style="position:relative;overflow:hidden;width:280px;height:40px"><span>Visible label</span><span style="position:absolute;top:200px">OFFSCREEN_SECRET</span><span hidden>HIDDEN_SECRET</span></button>');
    const snapshot = capture(); has(snapshot, 'Visible label'); lacks(snapshot, 'SECRET');
  });
  test('A single horizontally clipped text node only contributes visible characters', () => {
    mount('<button style="width:110px;overflow:hidden;white-space:nowrap;text-align:left;font:14px monospace">Visible OFFSCREEN_SECRET_LONG_TEXT</button>');
    const snapshot = capture(); has(snapshot, 'Visible'); lacks(snapshot, 'SECRET');
  });
  test('Oversized controls retain visible text while excluding far-away descendants', () => {
    mount('<div role="button" style="position:relative;width:300px;height:3000px"><span>Top label</span><span style="position:absolute;top:2500px">FAR_SECRET</span></div>');
    const snapshot = capture(); has(snapshot, 'Top label'); lacks(snapshot, 'FAR_SECRET');
  });
  test('Open shadow roots and slots resolve hit tests through composed descendants', () => {
    mount('<div id="host"><button slot="action">Slotted action</button></div>');
    const root = fixture.firstElementChild.attachShadow({ mode: 'open' });
    root.innerHTML = '<div><slot name="action"></slot><div id="nested"></div></div>';
    root.querySelector('#nested').attachShadow({ mode: 'open' }).innerHTML = '<button>Nested action</button>';
    const snapshot = capture(); has(snapshot, 'Slotted action'); has(snapshot, 'Nested action');
    assert(snapshot.text.match(/Slotted action/g).length === 1, 'Duplicated slot');
  });
  test('Associated hidden labels remain bounded metadata, not context rows', () => {
    mount('<h2 hidden id="hidden-name">Accessible search</h2><input type="search" aria-labelledby="hidden-name"><span id="sr-label" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Screen reader label</span><input aria-labelledby="sr-label">');
    const snapshot = capture(); has(snapshot, 'searchbox "Accessible search"'); has(snapshot, 'textbox "Screen reader label"'); lacks(snapshot, 'heading "Accessible search"');
  });
  test('Offscreen and zero-height wrappers do not prune fixed-position descendants', () => {
    mount('<div style="position:absolute;left:-10000px;height:0"><button style="position:fixed;left:30px;top:150px">Fixed descendant</button></div>');
    has(capture(), 'Fixed descendant');
  });
  test('Nested scrolling changes the captured controls without leaking clipped siblings', () => {
    mount('<div style="height:70px;width:250px;overflow:auto;position:relative"><div style="height:220px"><button style="position:absolute;top:0">First row</button><button style="position:absolute;top:150px">Second row</button></div></div>');
    const before = capture(); has(before, 'First row'); lacks(before, 'Second row');
    fixture.firstElementChild.scrollTop = 150;
    const after = capture(); has(after, 'Second row'); lacks(after, 'First row');
  });
  test('Scrolling invalidates an old visible target and fresh capture binds the newly visible target', () => {
    mount('');
    const floating = document.createElement('div');
    floating.innerHTML = '<button style="position:absolute;top:150px;left:30px">Before scroll</button><button style="position:absolute;top:1800px;left:30px">After scroll</button>';
    document.body.append(floating);
    try {
      const first = RelayPage.capture(), ref = first.snapshotText.match(/^\[(e\d+)\] button "Before scroll"/m)?.[1];
      assert(ref, 'Missing first reference'); window.scrollTo(0, 1700);
      let rejected = false;
      try { RelayPage.validate(first.snapshotId, `relay.click("${ref}");`); } catch (error) { rejected = error.code === 'TARGET_CHANGED'; }
      assert(rejected, 'Old offscreen target remained executable');
      const second = RelayPage.capture(); assert(second.snapshotText.includes('After scroll') && !second.snapshotText.includes('Before scroll'), 'Fresh viewport did not update');
    } finally { floating.remove(); window.scrollTo(0, 0); }
  });
  test('Context has independent line/character limits and controls retain priority', () => {
    for (const label of ['Short', 'Long '.repeat(30)]) {
      mount(Array.from({ length: 30 }, (_, i) => `<h2 style="font-size:6px;margin:0;height:10px">${label}${i}</h2>`).join('') + '<button>Priority action</button>');
      const snapshot = capture(), lines = snapshot.text.split('\n').filter(line => line.startsWith('heading '));
      has(snapshot, 'Priority action'); assert(lines.length <= 20 && lines.join('\n').length + lines.length <= 2500, 'Context budget exceeded'); assert(snapshot.stats.truncated, 'Context omission not reported');
    }
  });
  test('HTML IDs stay local without changing element identity or marking output truncated', () => {
    mount('<button>Bounded ID</button>');
    const button = fixture.firstElementChild; button.id = 'ab"\n\u2028'.repeat(100);
    const original = button.id, snapshot = capture(), line = snapshot.text.split('\n').find(line => line.includes('Bounded ID'));
    assert(!line.includes(' id='), 'HTML ID transmitted'); assert(button.id === original, 'Page ID changed');
    assert(snapshot.getControlIdentity(button).includes(JSON.stringify(original)) && !snapshot.stats.truncated, 'Local ID lost or compaction treated as truncation');
    assert(snapshot.getElement(line.match(/^\[(e\d+)\]/)[1]) === button, 'Registry identity lost');
  });
  test('Large native selections retain bounded state instead of full option lists', () => {
    mount('<select multiple size="2" aria-label="Options">' + Array.from({ length: 30 }, (_, i) => `<option selected>Choice ${i}</option>`).join('') + '</select>');
    const snapshot = capture(); has(snapshot, 'selectedCount=30'); lacks(snapshot, 'Choice 29');
  });
  test('Balanced defaults shrink dense snapshots and never register budget-omitted controls', () => {
    mount('<div style="display:flex;flex-wrap:wrap;width:500px">' + '<button style="padding:0;width:12px;height:12px;font:8px monospace" aria-label="X">X</button>'.repeat(160) + '</div><button style="position:fixed;top:200vh">OFFSCREEN_SECRET</button>');
    const balanced = capture(), legacyBudget = capture({ maxElements: 150, maxChars: 12000 });
    assert(balanced.stats.includedControls === 80 && balanced.text.length <= 9000, 'Context defaults missing');
    assert(legacyBudget.stats.includedControls === 150 && balanced.text.length < legacyBudget.text.length, 'Custom budget override or reduction failed');
    assert(balanced.getElement('e81') === null, 'Omitted reference registered'); lacks(balanced, 'OFFSCREEN_SECRET');
    comparison = { balanced: balanced.stats, legacyBudget: legacyBudget.stats, rawHTMLChars: fixture.outerHTML.length };
    mount('<div style="display:flex;flex-wrap:wrap">' + '<button aria-label="'.concat('N'.repeat(300), '" aria-description="', 'D'.repeat(300), '" style="width:12px;height:12px;padding:0">X</button>').repeat(100) + '</div>');
    const long = capture(); assert(long.text.length <= 9000 && long.stats.truncated, 'Character budget failed');
    lacks(long, 'N'.repeat(101)); lacks(long, 'D'.repeat(61));
    for (const id of RelayScript.references(long.text)) assert(long.getElement(id), 'Emitted unresolvable reference');
  });
  test('Runtime snapshots match extractor defaults and advertise only emitted visible links', () => {
    mount('<a href="https://visible.test/">Visible link</a><a style="position:fixed;top:200vh" href="https://offscreen.test/">Offscreen link</a>');
    const expected = capture(), actual = RelayPage.capture();
    assert(actual.snapshotText === expected.text && actual.snapshotText.length <= 9000, 'Runtime used a different capture profile');
    assert(actual.navigationTargets.length === 1 && actual.navigationTargets[0].url === 'https://visible.test/', 'Hidden destinations leaked');
    mount('<div style="display:flex;flex-wrap:wrap;width:500px">' + '<button style="padding:0;width:12px;height:12px;font:8px monospace" aria-label="X">X</button>'.repeat(80) + '</div><a href="https://budget.test/">Budget omitted link</a>');
    const limited = RelayPage.capture();
    assert(limited.navigationTargets.length === 0 && !limited.snapshotText.includes('Budget omitted link'), 'Budget-omitted destination advertised');
  });
  fixture.hidden = true; document.querySelector('header').inert = false;
  for (const id of ['summary', 'results', 'measurements']) document.getElementById(id).hidden = false;
  const passed = results.filter(row => row.pass).length;
  document.querySelector('#summary').textContent = `${passed}/${results.length} viewport checks passed`;
  document.querySelector('#results').replaceChildren(...results.map(row => { const li = document.createElement('li'); li.className = row.pass ? 'pass' : 'fail'; li.textContent = `${row.pass ? 'PASS' : 'FAIL'}: ${row.name}${row.error ? ' — ' + row.error : ''}`; return li; }));
  document.querySelector('#measurements').textContent = JSON.stringify(comparison, null, 2);
  document.title = `${passed === results.length ? 'PASS' : 'FAIL'}: ClickFlow viewport checks`;
});
