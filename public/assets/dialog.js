// Native <dialog> with a fallback for browsers without showModal(), plus the
// phone Back button: every open window or sheet adds a history entry, so Back
// closes it instead of leaving the page.
const openers = new WeakMap();
const layers = [];
let ownBacks = 0;

// Call when a sheet or window opens; close() runs if Back is pressed.
export function pushLayer(close) {
  const layer = {close};
  layers.push(layer);
  try {
    history.pushState({frameLayer: layers.length}, '');
  } catch {
    // Some embedded browsers refuse history changes; Back then just leaves.
  }
  return layer;
}

// Call when a sheet or window closes some other way (a button, Esc, a tap outside).
export function releaseLayer(layer) {
  const index = layers.indexOf(layer);
  if (index < 0) return;
  layers.splice(index, 1);
  if (history.state && history.state.frameLayer) {
    ownBacks++;
    history.back();
  }
}

window.addEventListener('popstate', () => {
  if (ownBacks) {
    ownBacks--;
    return;
  }
  const layer = layers.pop();
  if (layer) layer.close();
});

function restore(dialog) {
  const opener = openers.get(dialog);
  if (opener) opener.focus({preventScroll: true});
  openers.delete(dialog);
}

let fallback = null;
const initialFocus = dialog => dialog.querySelector('[autofocus]') || focusables(dialog)[0] || dialog;
function focusables(dialog) {
  return Array.from(dialog.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]'))
    .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
}

function beginFallback(dialog) {
  const siblings = Array.from(document.body.children).filter(el => el !== dialog && !/^(SCRIPT|STYLE)$/.test(el.tagName))
    .map(el => ({el, aria: el.getAttribute('aria-hidden'), inert: el.hasAttribute('inert')}));
  const role = dialog.getAttribute('role');
  const modal = dialog.getAttribute('aria-modal');
  const tab = dialog.getAttribute('tabindex');
  const previous = fallback;
  fallback = {dialog, siblings, role, modal, tab, previous};
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('tabindex', '-1');
  initialFocus(dialog).focus();
  siblings.forEach(({el}) => {
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('inert', '');
  });
}

function restoreAttr(el, name, value) {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

function endFallback(dialog) {
  if (!fallback || fallback.dialog !== dialog) return;
  const {siblings, role, modal, tab, previous} = fallback;
  fallback = previous;
  siblings.forEach(({el, aria, inert}) => {
    restoreAttr(el, 'aria-hidden', aria);
    if (!inert) el.removeAttribute('inert');
  });
  restoreAttr(dialog, 'role', role);
  restoreAttr(dialog, 'aria-modal', modal);
  restoreAttr(dialog, 'tabindex', tab);
}

document.addEventListener('keydown', event => {
  if (!fallback) return;
  const {dialog} = fallback;
  if (event.key === 'Escape' || event.key === 'Esc') {
    event.preventDefault();
    event.stopPropagation();
    closeDialog(dialog);
  } else if (event.key === 'Tab') {
    const candidates = focusables(dialog);
    const index = candidates.indexOf(document.activeElement);
    if (!candidates.length || index === -1 || (event.shiftKey ? index === 0 : index === candidates.length - 1)) {
      event.preventDefault();
      const next = event.shiftKey ? candidates[candidates.length - 1] : candidates[0];
      (next || dialog).focus();
    }
  }
}, true);

document.addEventListener('focusin', event => {
  if (fallback && !fallback.dialog.contains(event.target)) initialFocus(fallback.dialog).focus();
}, true);

document.addEventListener('click', event => {
  if (!fallback || fallback.dialog.contains(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
}, true);

export function openDialog(dialog, opener = document.activeElement) {
  openers.set(dialog, opener);
  dialog.layer = pushLayer(() => closeDialog(dialog));
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
    return;
  }
  dialog.classList.add('no-modal');
  dialog.setAttribute('open', '');
  beginFallback(dialog);
}

// Before iOS 15.4 <dialog> is an unknown element with no .open property.
export function isOpen(dialog) {
  return dialog.hasAttribute('open');
}

export function closeDialog(dialog) {
  if (typeof dialog.close === 'function') {
    if (dialog.open) dialog.close();
    return;
  }
  if (!dialog.hasAttribute('open')) return;
  dialog.removeAttribute('open');
  dialog.dispatchEvent(new Event('close'));
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    releaseLayer(dialog.layer);
    dialog.layer = null;
    endFallback(dialog);
    restore(dialog);
  });
  for (const form of dialog.querySelectorAll('form[method="dialog"]')) {
    form.addEventListener('submit', event => {
      if (typeof dialog.close === 'function') return;
      event.preventDefault();
      closeDialog(dialog);
    });
  }
}
