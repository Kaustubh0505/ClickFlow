for (const form of document.querySelectorAll('form')) {
  let count = 0;
  form.addEventListener('submit', event => {
    event.preventDefault(); count++;
    const output = form.querySelector('output'); output.textContent = output.textContent.replace(/\d+$/, String(count));
  });
}
