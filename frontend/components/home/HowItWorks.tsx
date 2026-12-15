'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useRef } from 'react';

const STEPS = [
  {
    num: '01',
    title: 'Upload',
    text: 'Drop a PDF or CSV. Each file keeps its own graph.',
    art: 'upload',
  },
  {
    num: '02',
    title: 'Extract',
    text: 'The model reads the file and maps the entities and the links between them.',
    art: 'nodes',
  },
  {
    num: '03',
    title: 'Chat & explore',
    text: 'Ask across one file or several. Every answer shows the nodes it used.',
    art: 'chat',
  },
];

function StepArt({ kind, reduce }: { kind: string; reduce: boolean | null }) {
  if (kind === 'upload') {
    return (
      <svg viewBox="0 0 96 64" className="how-art" aria-hidden>
        <rect x="20" y="42" width="56" height="14" rx="7" className="how-art-soft" />
        <motion.g
          animate={reduce ? undefined : { y: [0, 6, 0], opacity: [1, 0.95, 1] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
        >
          <rect x="36" y="1" width="24" height="30" rx="6" className="how-art-fill" />
          <path d="M44 19h8M48 15v8" className="how-art-stroke" strokeLinecap="round" />
        </motion.g>
        <motion.path
          d="M10 35c6-8 12-11 18-10M86 35c-6-8-12-11-18-10"
          className="how-art-line"
          fill="none"
          initial={{ pathLength: 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
        />
      </svg>
    );
  }
  if (kind === 'nodes') {
    return (
      <svg viewBox="0 0 96 64" className="how-art" aria-hidden>
        <path d="M18 44 46 22l30 22M18 44l52-4" className="how-art-line" fill="none" />
        {[
          [18, 44, 7, 0],
          [46, 22, 9, 0.35],
          [76, 44, 7, 0.7],
          [70, 20, 5, 0.5],
          [32, 18, 5, 0.9],
        ].map(([cx, cy, r, delay], i) => (
          <motion.circle
            key={i}
            cx={cx}
            cy={cy}
            r={r}
            className={i === 1 ? 'how-art-accent' : 'how-art-fill'}
            initial={reduce ? { scale: 1, opacity: 1 } : { scale: 0, opacity: 0 }}
            animate={reduce ? undefined : { scale: [0, 1.18, 1], opacity: [0, 1, 1] }}
            transition={{ duration: 1.6, delay: Number(delay) + 1.1, repeat: Infinity, repeatDelay: 1.8 }}
            style={{ transformOrigin: `${cx}px ${cy}px` }}
          />
        ))}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 96 64" className="how-art" aria-hidden>
      <rect x="10" y="12" width="46" height="24" rx="10" className="how-art-fill" />
      <circle cx="23" cy="24" r="2.2" className="how-art-dot" />
      <circle cx="33" cy="24" r="2.2" className="how-art-dot" />
      <motion.circle
        cx="43"
        cy="24"
        r="2.2"
        className="how-art-dot"
        animate={reduce ? undefined : { opacity: [1, 0.25, 1] }}
        transition={{ duration: 1.2, repeat: Infinity }}
      />
      <motion.g
        animate={reduce ? undefined : { y: [0, -4, 0], opacity: [0.7, 1, 0.7] }}
        transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
      >
        <rect x="44" y="35" width="44" height="22" rx="8" className="how-art-soft" />
        <circle cx="55" cy="46" r="4" className="how-art-accent" />
        <path d="M63 43h17M63 49h11" className="how-art-line" strokeLinecap="round" />
      </motion.g>
    </svg>
  );
}

export default function HowItWorks() {
  const reduce = useReducedMotion();
  const listRef = useRef<HTMLOListElement | null>(null);
  return (
    <section className="how-studio" aria-labelledby="how-title">
      <div className="how-head">
        <span className="mono-label">How it works</span>
        <h2 id="how-title">Three steps from a raw file to a cited answer.</h2>
      </div>
      <div className="how-track-wrap">
        <motion.div
          className="how-track"
          aria-hidden
          initial={{ scaleX: 0 }}
          whileInView={{ scaleX: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: reduce ? 0 : 1.1, ease: 'easeInOut', delay: reduce ? 0 : 0.15 }}
        />
        <ol className="how-list-studio" ref={listRef}>
          {STEPS.map((step, i) => (
            <motion.li
              key={step.title}
              className="how-step"
              initial={{ opacity: 0, y: reduce ? 0 : 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.5 }}
              transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : i * 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="how-step-top">
                <span className="how-num">{step.num}</span>
                <StepArt kind={step.art} reduce={reduce} />
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </motion.li>
          ))}
        </ol>
      </div>
    </section>
  );
}
