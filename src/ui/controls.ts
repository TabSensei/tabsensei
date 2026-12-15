import { createElement, type Copy } from 'lucide';

export function icon(node: typeof Copy) {
  const svg = createElement(node);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function shortcut() {
  const keys = element('span', '', 'keys');
  const mac = navigator.platform.startsWith('Mac');
  for (const key of [mac ? '⌘' : 'Ctrl', 'Shift', 'T']) keys.append(element('kbd', key));
  return keys;
}
