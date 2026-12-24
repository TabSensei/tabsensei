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

// The link also plays the MP4 directly without JavaScript.
const watch = document.querySelector('.watch');
const player = document.querySelector('#demo-video');
const video = player.querySelector('video');
const videoError = player.querySelector('[role="alert"]');
watch.addEventListener('click', event => {
  if (!player.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  video.hidden = false;
  videoError.hidden = true;
  player.showModal();
  video.poster = watch.querySelector('img').src;
  video.src = watch.href;
  // Native controls handle a blocked play request. Media errors show the text alternative.
  video.play().catch(() => {});
});
video.addEventListener('error', () => {
  video.hidden = true;
  videoError.hidden = false;
});
player.addEventListener('close', () => {
  video.removeAttribute('src');
  video.load();
});

document.querySelector('#reset').addEventListener('click', () => {
  for (const tab of skyTabs) tab.hidden = false;
  refreshScene();
});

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
