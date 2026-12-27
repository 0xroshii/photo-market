// Keep the embedded game's buttons as the single source of labels and choices.
(() => {
  const $ = selector => document.querySelector(selector);
  const shift = $('#shiftRow');
  const picker = document.createElement('select');
  const selected = document.createElement('span');
  selected.setAttribute('aria-hidden', 'true');
  const field = document.createElement('div');
  field.className = 'shiftField';
  picker.id = 'shiftPicker';
  field.append(selected, picker);
  shift.after(field);
  for (const group of document.querySelectorAll('.seg')) {
    const label = group.previousElementSibling;
    label.id = group.id + 'Label';
    group.setAttribute('aria-labelledby', label.id);
  }
  picker.setAttribute('aria-labelledby', 'shiftRowLabel');

  function syncShift() {
    const options = Array.from(shift.children, (button, index) => {
      const label = Array.from(button.childNodes, child => child.textContent).join(' · ');
      return new Option(label, index, false, button.matches('.on'));
    });
    picker.replaceChildren(...options);
    selected.textContent = picker.selectedOptions[0]?.text || '';
  }
  new MutationObserver(syncShift).observe(shift, {childList: true});
  syncShift();
  picker.addEventListener('change', () => shift.children[picker.selectedIndex]?.click());

  // The game rebuilds the option buttons after each choice.
  $('#ready').addEventListener('click', event => {
    const button = event.target.closest('.segb');
    if (!button || !button.matches(':focus-visible')) return;
    const row = button.parentElement;
    queueMicrotask(() => row.querySelector('.on')?.focus({preventScroll: true}));
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('select,summary,a')) event.stopPropagation();
  }, true);

  // Keep the first answer outlined. Give the hint its own space outside the photo.
  const counter = $('#counter');
  const coach = $('#coach');
  new MutationObserver(() => {
    if (coach.parentElement !== counter) counter.append(coach);
  }).observe($('#cards'), {childList: true, subtree: true});
  if (coach.parentElement !== counter) counter.append(coach);

  const mandarin = document.body.classList.contains('mandarin');
  if (mandarin) {
    // The embedded view restarts .arrive once per order. Keep its original
    // customer until the entire 3 × 2 portrait sheet is available.
    const avatar = $('#avatar');
    const portraits = new Image();
    portraits.onload = () => {
      function showCustomer() {
        const index = window.__GA__.state().orderNo % 6;
        avatar.style.backgroundPosition = (index % 3) * 50 + '% ' + Math.floor(index / 3) * 100 + '%';
      }
      avatar.classList.add('portrait');
      new MutationObserver(showCustomer).observe(avatar, {attributeFilter: ['class']});
      if (avatar.classList.contains('arrive')) showCustomer();
    };
    portraits.src = 'assets/customers.webp';
  }

  // Keep keyboard navigation inside the foreground sheet.
  const sheets = ['#copyBox', '#settings', '#paused', '#end', '#ready'].map($);
  let active;
  let opener;
  function syncSheets() {
    const sheet = sheets.find(element => !element.hidden);
    if (sheet === active) return;
    const modal = sheet === $('#settings') || sheet === $('#copyBox');
    if (modal) opener = document.activeElement;
    for (const element of sheets) element.inert = element !== sheet;
    if (modal) {
      sheet.querySelector('textarea, input')?.focus({preventScroll: true});
    } else if (opener) {
      opener.focus({preventScroll: true});
      opener = null;
    }
    active = sheet;
  }
  const observer = new MutationObserver(syncSheets);
  for (const sheet of sheets) {
    observer.observe(sheet, {attributes: true, attributeFilter: ['hidden']});
    if (sheet.id !== 'ready') {
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.querySelector('h2').id ||= sheet.id + 'Title';
      sheet.setAttribute('aria-labelledby', sheet.querySelector('h2').id);
    }
  }
  syncSheets();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('../sw.js').then(async () => {
      if (mandarin) (await navigator.serviceWorker.ready).active.postMessage('cache-mandarin-art');
    }).catch(() => {});
  }
})();
