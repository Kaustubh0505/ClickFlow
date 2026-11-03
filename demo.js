// Replace the button and insert a focusable control on input: snapshot references
// shift, so a command generated before typing cannot safely pick the new button.
document.querySelector('#search').addEventListener('input', () => {
  const form = document.querySelector('#search-form');
  form.querySelector('[type="submit"]').replaceWith(Object.assign(document.createElement('button'), { type: 'submit', textContent: 'Search' }));
  if (!form.querySelector('[data-clear]')) {
    const clear = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Clear query' });
    clear.dataset.clear = ''; clear.addEventListener('click', () => { document.querySelector('#search').value = ''; });
    form.insertBefore(clear, form.querySelector('[type="submit"]'));
  }
});
document.querySelector('#search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  document.querySelector('#result').textContent = `Searched for: ${document.querySelector('#search').value || '(empty)'}`;
});
document.querySelector('#hello').addEventListener('click', () => { document.querySelector('#hello-result').textContent = 'Hello from ClickFlow! The button received a click.'; });
