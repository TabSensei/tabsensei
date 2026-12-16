import { Check, Pin, X } from 'lucide';
import { element, icon, shortcut } from './controls.ts';

const example = document.querySelector('select')!;
const strip = document.querySelector('#strip')!;
function illustrate() {
  const duplicates = example.value === 'duplicates';
  const keepLeft = example.value === 'right';
  const keepRight = example.value === 'left';
  strip.replaceChildren();
  for (const [i, keep] of [true, keepLeft || duplicates, true, keepRight].entries()) {
    const tab = element('div', '', keep ? 'stay' : 'close');
    const label = element('span');
    if (duplicates) {
      if (i === 0) label.append(icon(Pin));
      label.append(i === 2 ? 'Mail' : 'Notes');
    } else if (i === 2) label.textContent = 'This tab';
    else label.append(icon(i === 0 ? Pin : keep ? Check : X));
    const position = 'Tab ' + (i + 1) + (i === 0 ? ', pinned' : '');
    label.prepend(element('span', position + ' ', 'visually-hidden'));
    tab.append(label, element('strong', keep ? 'Keep' : 'Close'));
    strip.append(tab);
  }
}
example.onchange = illustrate;
illustrate();
document.querySelector('#reopen')!.append(shortcut());
