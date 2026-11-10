const dialog = document.querySelector('dialog'), session = document.querySelector('#session'), choices = document.querySelector('#choices');
document.querySelectorAll('form').forEach(form => form.addEventListener('submit', event => event.preventDefault()));
document.querySelector('#open').addEventListener('click', () => dialog.showModal());
session.addEventListener('click', () => { choices.hidden = !choices.hidden; session.setAttribute('aria-expanded', String(!choices.hidden)); });
for (const option of choices.children) option.addEventListener('click', () => {
  session.value = option.textContent;
  session.textContent = option.textContent; document.querySelector('#selection').textContent = `${option.textContent} selected.`;
  for (const item of choices.children) item.setAttribute('aria-selected', String(item === option));
  choices.hidden = true; session.setAttribute('aria-expanded', 'false'); session.removeAttribute('aria-invalid'); session.removeAttribute('aria-errormessage'); document.querySelector('#error').hidden = true;
});
document.querySelector('#continue').addEventListener('click', () => {
  if (!session.value) { document.querySelector('#error').hidden = false; session.setAttribute('aria-invalid', 'true'); session.setAttribute('aria-errormessage', 'error'); return; }
  // Displayed result belongs to the synthetic page; it is not sent to a service.
  document.querySelector('#result').textContent = `Workshop draft prepared: ${session.value}.`; dialog.close();
});
document.querySelector('#cancel').addEventListener('click', () => dialog.close());
