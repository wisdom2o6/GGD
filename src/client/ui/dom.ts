export function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function button(text: string, action: () => void, style: string, signal: AbortSignal) {
  const element = node('button', style, text);
  element.type = 'button';
  element.addEventListener('click', action, { signal });
  return element;
}

export function link(url: string, text: string, style: string, signal: AbortSignal) {
  const element = node('a', style, text);
  element.href = url;
  element.addEventListener('click', event => {
    if (element.getAttribute('aria-disabled') === 'true') event.preventDefault();
  }, { signal });
  return element;
}

export function composeSafely(form: HTMLFormElement, signal: AbortSignal) {
  let composing = false;
  form.addEventListener('compositionstart', () => { composing = true; }, { signal });
  form.addEventListener('compositionend', () => { composing = false; }, { signal });
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (composing || event.isComposing || event.keyCode === 229)) event.preventDefault();
  }, { signal });
  return () => composing;
}
