export type TypeStyle = {
  /** Light-mode hex colour (fallback only — UI uses cssColor). */
  color: string;
  /** CSS custom property reference, so the colour follows the theme. */
  cssColor: string;
  label: string;
  icon: string;
};

/** One terracotta-and-sand palette for every node type. No green or blue. */
const NODE_HEX: Record<string, string> = {
  clay: '#C4623F',
  peach: '#D68B66',
  sand: '#D8B48C',
  cream: '#E2C9AD',
  brown: '#8B5E3C',
  umber: '#6E4A34',
  taupe: '#A98B72',
  roseclay: '#B98067'
};

function style(token: keyof typeof NODE_HEX, label: string): TypeStyle {
  return {
    color: NODE_HEX[token],
    cssColor: `var(--node-${token})`,
    label,
    icon: ''
  };
}

const TYPES: Record<string, TypeStyle> = {
  institution: style('umber', 'Institution'),
  department: style('brown', 'Department'),
  faculty: style('roseclay', 'Faculty'),
  course: style('taupe', 'Course'),
  student: style('clay', 'Student'),
  skill: style('sand', 'Skill'),
  project: style('umber', 'Project'),
  company: style('clay', 'Company'),
  job: style('brown', 'Job'),
  placement: style('roseclay', 'Placement'),
  concept: style('clay', 'Concept'),
  process: style('brown', 'Process'),
  command: style('sand', 'Command'),
  metric: style('taupe', 'Metric'),
  application: style('umber', 'Application'),
  operation: style('roseclay', 'Operation'),
  algorithm: style('peach', 'Algorithm')
};

const EXTRA: Array<keyof typeof NODE_HEX> = ['taupe', 'umber', 'brown', 'cream', 'roseclay', 'sand'];

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function typeStyle(type: string): TypeStyle {
  const known = TYPES[type];
  if (known) return known;
  const label = type ? type.charAt(0).toUpperCase() + type.slice(1).replace(/[_-]/g, ' ') : 'Other';
  return style(EXTRA[hash(type) % EXTRA.length], label);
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
