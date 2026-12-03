// 画面でよく使う部品
import { el } from './dom';

export function card(title: string, ...children: Node[]): HTMLElement {
  return el('section', { class: 'card' }, [el('h2', {}, [title]), ...children]);
}

export function button(label: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const node = el('button', { type: 'button', ...attrs }, [label]);
  node.addEventListener('click', onClick);
  return node;
}

export const errorBox = (text: string) => el('p', { class: 'error', role: 'alert' }, [text]);

let messageNode: HTMLElement | null = null;
let messageTimer = 0;

/** 画面の下に短いお知らせを出す */
export function showMessage(text: string): void {
  messageNode?.remove();
  window.clearTimeout(messageTimer);
  const node = el('div', { class: 'notice', role: 'status' }, [el('span', {}, [text])]);
  node.append(button('閉じる', () => node.remove()));
  document.body.append(node);
  messageNode = node;
  messageTimer = window.setTimeout(() => node.remove(), 8000);
}
