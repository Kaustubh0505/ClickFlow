document.querySelector('#search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  document.querySelector('#result').textContent = `Searched for: ${document.querySelector('#search').value || '(empty)'}`;
});
document.querySelector('#hello').addEventListener('click', () => { document.querySelector('#hello-result').textContent = 'Hello from Relay! The button received a click.'; });
