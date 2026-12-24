'use strict';

const menu = document.querySelector('.menu');
const nav = document.querySelector('nav');
const mobile = matchMedia('(max-width: 880px)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  if (open) nav.querySelector('a').focus();
}
menu.hidden = false;
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});
document.addEventListener('focusin', event => {
  if (!event.target.closest('header')) setMenu(false);
});
mobile.addEventListener('change', () => setMenu(false));

// Sample data stays in the page. No browser tab APIs or persistent storage.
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
  const matches = filters[filtersField.querySelector(':checked').value];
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
    if (!reduced.matches && top !== row.offsetTop) {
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
filtersField.addEventListener('change', preview);
document.querySelector('#reset').addEventListener('click', () => {
  filtersField.querySelector('[value="duplicates"]').checked = true;
  preview();
  for (const tab of skyTabs) tab.hidden = false;
  refreshScene();
});
preview();
filtersField.hidden = false;
document.querySelector('.sim').hidden = false;

// Let narrow screens expand each screenshot in place without a scroll jump.
function layoutTour() {
  document.querySelectorAll('.tour details').forEach(panel => {
    if (mobile.matches) panel.removeAttribute('name');
    else panel.setAttribute('name', 'tour');
  });
}
layoutTour();
mobile.addEventListener('change', layoutTour);

const skyTabs = [...document.querySelectorAll('.floating')];
const hero = document.querySelector('.hero');
document.querySelector('.sky').hidden = false;
skyTabs.forEach(tab => {
  tab.addEventListener('click', async () => {
    if (!reduced.matches) {
      await tab.animate([{scale: 1}, {scale: .68, opacity: 0}], {duration: 180}).finished;
    }
    if (tab === document.activeElement) {
      (skyTabs.find(other => other !== tab && !other.hidden) || document.querySelector('.outline')).focus();
    }
    tab.hidden = true;
    positionTabs();
  });
});

// Each paper tab shrinks into a leaf. Keep the motion
// reversible and tied to scroll distance, with no timers or idle work.
const leaves = skyTabs.map(tab => {
  const leaf = document.createElement('span');
  leaf.className = 'leaf';
  tab.after(leaf);
  return leaf;
});
function layoutLeaves() {
  skyTabs.forEach((tab, i) => {
    const leaf = leaves[i];
    leaf.style.left = tab.offsetLeft + (tab.offsetWidth - leaf.offsetWidth) / 2 + 'px';
    leaf.style.top = tab.offsetTop + (tab.offsetHeight - leaf.offsetHeight) / 2 + 'px';
  });
}
function positionTabs() {
  const distance = reduced.matches ? 0 : Math.max(0, window.scrollY / hero.offsetHeight);
  skyTabs.forEach((tab, i) => {
    const side = i < 2 ? -1 : 1;
    const bottom = i % 2;
    const t = Math.min(1, Math.max(0, (distance - i * .014) / (bottom ? .54 : .36)));
    const fold = Math.min(1, t * 3);
    // Keep the upper leaves clear of the headline on narrow screens.
    const narrow = mobile.matches && !bottom;
    const dx = side * (narrow ? 2 * t : Math.sin(t * 5) * 4);
    const dy = t * (narrow ? 2 : bottom ? 36 : 32);
    const path = `translate(${dx}vw, ${dy}svh) rotate(${side * t * 42}deg)`;
    tab.style.transform = t ? `${path} scale(${1 - .7 * fold})` : '';
    tab.style.opacity = 1 - fold ** 2;
    tab.inert = fold === 1;
    const leaf = leaves[i];
    leaf.style.transform = `${path} rotate(${side * t * 265}deg)`;
    leaf.style.opacity = tab.hidden ? 0 : Math.min(1, Math.max(0, t * 8 - 1.6), (1 - t) * 4);
  });
}
function refreshScene() {
  layoutLeaves();
  positionTabs();
}
let inView = false;
function syncMotion() {
  if (inView && !reduced.matches) {
    window.addEventListener('scroll', positionTabs, { passive: true });
  } else {
    window.removeEventListener('scroll', positionTabs);
  }
  positionTabs();
}
new ResizeObserver(refreshScene).observe(hero);
document.fonts.ready.then(refreshScene);
reduced.addEventListener('change', syncMotion);
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  syncMotion();
}).observe(hero);

if (!reduced.matches) {
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.remove('waiting');
        reveal.unobserve(entry.target);
      }
    }
  });
  document.querySelectorAll('.reveal').forEach(section => {
    if (section.getBoundingClientRect().top >= innerHeight) {
      section.classList.add('waiting');
      reveal.observe(section);
    }
  });
}
