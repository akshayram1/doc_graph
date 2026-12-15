export type ToastKind = 'success' | 'error' | 'info';

export function toast(message: string, kind: ToastKind = 'info') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('gm:toast', { detail: { message, kind } }));
}
