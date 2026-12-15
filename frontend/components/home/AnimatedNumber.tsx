'use client';

import { useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';

/** Counts up to the target when `start` becomes true, then animates on later value changes. */
export default function AnimatedNumber({
  value,
  start,
  duration = 900,
}: {
  value: number;
  start: boolean;
  duration?: number;
}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  const currentRef = useRef(0);

  useEffect(() => {
    if (!start) return;
    const from = currentRef.current;
    if (reduce || from === value) {
      currentRef.current = value;
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (value - from) * eased);
      currentRef.current = next;
      setShown(next);
      if (t < 1) raf = requestAnimationFrame(tick);
      else {
        currentRef.current = value;
        setShown(value);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [start, value, duration, reduce]);

  return <>{shown.toLocaleString()}</>;
}
