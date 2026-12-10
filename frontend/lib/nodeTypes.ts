export type TypeStyle = {
  /** Light-mode hex colour (fallback only — UI uses cssColor). */
  color: string;
  /** CSS custom property reference, so the colour follows the theme. */
  cssColor: string;
  label: string;
  icon: string;
};

/** One muted, earthy categorical palette (matches the --node-* tokens). */
const NODE_HEX: Record<string, string> = {
  teal: '#2F6F7E',
  orange: '#C4532D',
  amber: '#D9A441',
  sage: '#5B6B3A',
  deep: '#3F5D45',
  clay: '#B5617A',
  bronze: '#8C6D46',
  olive: '#7A5C8E',
  grey: '#8A8174'
};

function style(token: keyof typeof NODE_HEX, label: string, icon: string): TypeStyle {
  return {
    color: NODE_HEX[token],
    cssColor: `var(--node-${token})`,
    label,
    icon
  };
}

const TYPES: Record<string, TypeStyle> = {
  institution: style('deep', 'Institution', '🏫'),
  department: style('bronze', 'Department', '🏛️'),
  faculty: style('clay', 'Faculty', '👩‍🏫'),
  course: style('sage', 'Course', '📚'),
  student: style('teal', 'Student', '🎓'),
  skill: style('amber', 'Skill', '⚡'),
  project: style('olive', 'Project', '🧩'),
  company: style('orange', 'Company', '🏢'),
  job: style('bronze', 'Job', '💼'),
  placement: style('clay', 'Placement', '🎯'),
  concept: style('teal', 'Concept', '💡'),
  process: style('orange', 'Process', '🔁'),
  command: style('amber', 'Command', '⌘'),
  metric: style('sage', 'Metric', '📈'),
  application: style('deep', 'Application', '🧱'),
  operation: style('clay', 'Operation', '⚙️'),
  algorithm: style('olive', 'Algorithm', '🧠')
};

const EXTRA: Array<keyof typeof NODE_HEX> = ['sage', 'olive', 'bronze', 'grey', 'clay', 'amber'];

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function typeStyle(type: string): TypeStyle {
  const known = TYPES[type];
  if (known) return known;
  const label = type ? type.charAt(0).toUpperCase() + type.slice(1).replace(/[_-]/g, ' ') : 'Other';
  return style(EXTRA[hash(type) % EXTRA.length], label, '◆');
}

/** Resolve a type's CSS variable to a concrete colour for canvas drawing. */
export function resolveTypeColor(el: Element | null, type: string): string {
  const cssColor = typeStyle(type).cssColor;
  const match = /^var\((--[^)]+)\)$/.exec(cssColor);
  if (!match || !el) return typeStyle(type).color;
  const value = getComputedStyle(el).getPropertyValue(match[1]).trim();
  return value || typeStyle(type).color;
}

export function relationLabel(type: string) {
  return type.replace(/[_-]+/g, ' ');
}
