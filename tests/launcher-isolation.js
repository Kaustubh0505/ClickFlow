document.querySelector('#run').addEventListener('click', async () => {
  const results = document.querySelector('#results'), overlay = document.querySelector('#overlay'), search = document.querySelector('#search');
  results.replaceChildren();
  const check = (value, text) => { if (!value) throw new Error(text); const item = document.createElement('li'); item.textContent = `PASS: ${text}`; results.append(item); };
  const owns = node => node === overlay || overlay.contains(node);
  globalThis.ClickFlowPageUI = { owns, activeElement: () => owns(document.activeElement) ? search : document.activeElement, setHidden: value => { overlay.style.visibility = value ? 'hidden' : 'visible'; } };
  try {
    const snapshot = RelayDOM.capture();
    check(!snapshot.text.includes('private launcher') && !snapshot.text.includes('Private launcher') && !snapshot.text.includes('must never'), 'Launcher controls and contents stay out of DOM text');
    check(snapshot.text.includes('Website search'), 'Controls underneath ClickFlow remain eligible without weakening ordinary overlay checks');
    for (let i = 1; i <= snapshot.stats.includedControls; i++) check(!owns(snapshot.getElement(`e${i}`)), `Reference e${i} belongs to the website`);
    const before = performance.now(), churn = setInterval(() => { overlay.style.opacity = String(Math.random() * .1 + .9); }, 40);
    await RelayPage.settle(); clearInterval(churn);
    check(performance.now() - before < 1200, 'Launcher animation does not extend page settling');
    await RelayPage.setUIHidden(true); check(overlay.style.visibility === 'hidden', 'Capture can hide the launcher');
    await RelayPage.setUIHidden(false); check(overlay.style.visibility === 'visible', 'Capture cleanup restores the launcher');
    overlay.querySelector('input').focus();
    check(RelayDOM.capture().text.includes('focused'), 'Launcher input preserves the website working-area focus');
    search.focus();
    const capture = RelayPage.capture();
    let sendId;
    for (let i = 1; i <= capture.stats.includedControls; i++) if (capture.snapshotText.split('\n').find(line => line.startsWith(`[e${i}]`) && line.includes('Send message'))) sendId = `e${i}`;
    RelayPage.validate(capture.snapshotId, `relay.click("${sendId}");`);
    const approval = RelayPage.prepareConfirmation(capture.snapshotId);
    overlay.querySelector('input').value = 'Changed launcher task';
    overlay.querySelector('button').textContent = 'Updated launcher status';
    check(RelayPage.confirmationStatus(capture.snapshotId, approval.token).valid, 'Launcher values cannot invalidate a website review');
    RelayPage.clearConfirmation();
    document.title = 'PASS: ClickFlow launcher isolation';
  } catch (error) { const item = document.createElement('li'); item.textContent = `FAIL: ${error.message}`; results.append(item); document.title = 'FAIL: ClickFlow launcher isolation'; }
});
