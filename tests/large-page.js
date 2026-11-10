const articleSections = Array.from(document.querySelectorAll('article > section'));
const query = document.querySelector('#query'), inspector = document.querySelector('#inspector'), help = document.querySelector('#help');
if (matchMedia('(max-width:700px)').matches) document.querySelector('#contents').open = false;

document.querySelector('.search').addEventListener('submit', event => {
  event.preventDefault();
  const term = query.value.trim().toLocaleLowerCase();
  for (const section of articleSections) section.hidden = Boolean(term && !section.textContent.toLocaleLowerCase().includes(term));
  const count = articleSections.filter(section => !section.hidden).length;
  document.querySelector('#search-status').textContent = term ? `Showing ${count} of 12 sections.` : 'Showing all 12 sections.';
});
document.querySelector('#clear').addEventListener('click', () => {
  query.value = ''; for (const section of articleSections) section.hidden = false;
  document.querySelector('#search-status').textContent = 'Showing all 12 sections.';
});

function captureViewport() {
  // The inspector opens only after capture; it cannot copy its own previous output.
  if (inspector.open) inspector.close();
  const pageCopy = document.documentElement.cloneNode(true);
  pageCopy.querySelector('#inspector').remove();
  const htmlChars = pageCopy.outerHTML.length;
  const snapshot = RelayDOM.capture();
  window.clickFlowTestSnapshot = snapshot;
  document.querySelector('#html-size').textContent = htmlChars.toLocaleString();
  document.querySelector('#snapshot-size').textContent = snapshot.text.length.toLocaleString();
  document.querySelector('#control-count').textContent = snapshot.stats.includedControls;
  document.querySelector('#filtered-output').textContent = snapshot.text;
  document.querySelector('#diagnostics').textContent = JSON.stringify(snapshot.stats, null, 2);
  console.log('[ClickFlow manual test] Filtered DOM:\n' + snapshot.text);
  console.log('[ClickFlow manual test] DOM diagnostics:', snapshot.stats);
  inspector.showModal();
}
for (const id of ['capture', 'capture-help']) {
  const button = document.getElementById(id);
  // Mouse capture preserves the currently focused field and its working-area priority.
  button.addEventListener('pointerdown', event => event.preventDefault());
  button.addEventListener('click', captureViewport);
}
for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => document.getElementById(button.dataset.close).close());
document.querySelector('#open-help').addEventListener('click', () => help.showModal());

document.querySelector('[aria-label="Workshop draft"]').addEventListener('submit', event => {
  event.preventDefault();
  const attendee = document.querySelector('#attendee'), error = document.querySelector('#attendee-error');
  const invalid = !attendee.value.trim(); error.hidden = !invalid;
  if (invalid) { attendee.setAttribute('aria-invalid', 'true'); attendee.setAttribute('aria-errormessage', 'attendee-error'); attendee.focus(); }
  else { attendee.removeAttribute('aria-invalid'); attendee.removeAttribute('aria-errormessage'); }
  event.currentTarget.querySelector('.form-status').textContent = invalid ? 'Check the required field above.' : 'Workshop draft prepared locally. Nothing was sent.';
});
document.querySelector('[aria-label="Reading preferences"]').addEventListener('submit', event => {
  event.preventDefault();
  document.body.classList.toggle('compact', document.querySelector('#density').value === 'Compact');
  document.body.classList.toggle('hide-numbers', !document.querySelector('#reminders').checked);
  event.currentTarget.querySelector('.form-status').textContent = 'Reading preferences updated for this page.';
});
document.querySelector('#reminders').checked = true;
