'use strict';

// Sample data stays in the page. No browser tab APIs or persistent storage.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const simulation = document.querySelector('.sim');
const defaultCommand = simulation.dataset.command || 'duplicates';
const samples = [
  { name: 'Inbox (12)', icon: 'mail', url: 'https://mail.example.com/', pinned: true },
  { name: 'Meeting Notes', icon: 'doc', url: 'https://docs.example.com/notes', current: true },
  { name: 'YouTube', icon: 'film', url: 'https://video.example.com/watch' },
  { name: 'Meeting Notes', icon: 'doc', url: 'https://docs.example.com/notes' },
  { name: 'Project Plan', icon: 'doc', url: 'https://docs.example.com/plan' },
  { name: 'YouTube', icon: 'film', url: 'https://video.example.com/watch' }
];
const current = samples.findIndex(tab => tab.current);
const filters = {
  duplicates: (tab, index) => samples.findIndex(other => other.url === tab.url) < index,
  other: () => true,
  right: (_, index) => index > current,
  site: tab => new URL(tab.url).host === new URL(samples[current].url).host
};
const rows = document.querySelector('#rows');
const filtersField = document.querySelector('fieldset');
const apply = document.querySelector('#apply');
const demoInstall = document.querySelector('.demo-install');
const count = document.querySelector('#count');
const checked = () => [...rows.querySelectorAll('input:checked')];
const quantity = n => n + (n === 1 ? ' tab' : ' tabs');
let closed = false;

function setClosed(value) {
  closed = value;
  apply.classList.toggle('outline', closed);
  demoInstall.hidden = !closed;
}

function updateCount() {
  const n = checked().length;
  count.textContent = 'Keep ' + quantity(samples.length - n);
  apply.textContent = 'Close ' + quantity(n);
  apply.disabled = n === 0;
}

function preview() {
  setClosed(false);
  const matches = filters[filtersField?.querySelector(':checked').value ?? defaultCommand];
  rows.replaceChildren();
  samples.forEach((tab, index) => {
    const eligible = !tab.pinned && !tab.current && matches(tab, index);
    const row = document.createElement(eligible ? 'label' : 'div');
    row.className = 'row';
    row.title = tab.url;
    row.innerHTML = '<svg aria-hidden="true"><use href="#' + tab.icon + '"/></svg>' +
      '<span>' + tab.name + '</span><span class="label"></span>';
    const state = row.querySelector('.label');
    if (eligible) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.setAttribute('aria-label', 'Close sample tab ' + (index + 1) + ', ' + tab.name);
      state.textContent = 'Close';
      box.addEventListener('change', () => {
        state.textContent = box.checked ? 'Close' : 'Keep';
        updateCount();
      });
      row.append(box);
    } else if (tab.pinned) {
      state.innerHTML = '<svg class="line" aria-hidden="true"><use href="#pin"/></svg>Pinned';
    } else {
      state.textContent = tab.current ? 'Current tab' : 'Keep';
    }
    rows.append(row);
  });
  updateCount();
}

apply.addEventListener('click', () => {
  if (closed) {
    preview();
    count.textContent = 'All tabs restored';
    return;
  }
  const selection = checked();
  const before = [...rows.children].map(row => [row, row.offsetTop]);
  selection.forEach(box => box.parentElement.remove());
  for (const [row, top] of before) {
    if (!row.isConnected) continue;
    const box = row.querySelector('input');
    if (box) box.remove();
    if (!reduceMotion.matches && top !== row.offsetTop) {
      row.animate([{ transform: 'translateY(' + (top - row.offsetTop) + 'px)' }, { transform: 'none' }],
        { duration: 350, easing: 'ease-out' });
    }
  }
  if (rows.childElementCount <= 3) {
    const note = document.createElement('p');
    note.className = 'sim-result';
    note.textContent = 'Your pinned and current tabs stayed open. Try reopening the tabs you just closed.';
    rows.append(note);
  }
  count.textContent = 'Closed ' + quantity(selection.length);
  apply.textContent = 'Reopen last cleanup';
  setClosed(true);
});
filtersField?.addEventListener('change', preview);
document.querySelector('#reset').addEventListener('click', () => {
  if (filtersField) filtersField.querySelector('[value="duplicates"]').checked = true;
  preview();
});
preview();
if (filtersField) filtersField.hidden = false;
simulation.hidden = false;
document.querySelector('#practice')?.removeAttribute('hidden');
document.querySelector('a[href="#practice"]')?.removeAttribute('hidden');
