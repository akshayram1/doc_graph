'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useState } from 'react';
import type { ToastKind } from '@/lib/toast';

type ToastItem = { id: number; message: string; kind: ToastKind };

export default function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    let seq = 0;
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; kind?: ToastKind }>).detail;
      const message = detail?.message;
      if (!message) return;
      const id = Date.now() + seq++;
      setItems((prev) => [...prev.slice(-3), { id, message, kind: detail.kind ?? 'info' }]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    };
    window.addEventListener('gm:toast', onToast);
    return () => window.removeEventListener('gm:toast', onToast);
  }, []);

  return (
    <div className="toast-host" aria-live="polite" aria-atomic="true">
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div
            key={item.id}
            className={`toast-pill toast-${item.kind}`}
            role="status"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 16, scale: reduceMotion ? 1 : 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : 8, scale: reduceMotion ? 1 : 0.97 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="toast-dot" aria-hidden />
            <span>{item.message}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
