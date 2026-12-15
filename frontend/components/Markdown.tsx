import { Fragment, type ReactNode } from 'react';

/** Renders the markdown the model uses: headings, lists, bold, italic, code, quotes, tables. */

/** Citation keys like [hassan-ali] or [cs401, cs410] are hidden: sources show at the end of the answer. */
function stripCitations(text: string): string {
  return text
    .replace(/【[^】]+】/g, '')
    .replace(/\[[a-z0-9][a-z0-9_-]*(?:\s*,\s*[a-z0-9][a-z0-9_-]*)*\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .trim();
}

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyBase}-${i++}`;
    if (token.startsWith('**')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    last = match.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function headingClass(level: number): string {
  if (level <= 1) return 'md-h md-h1';
  if (level === 2) return 'md-h md-h2';
  return 'md-h md-h3';
}

function tableCells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export default function Markdown({ text }: { text: string }) {
  const lines = stripCitations(text.replace(/\r/g, '')).split('\n');
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  let table: string[] = [];

  const flushList = () => {
    if (!list) return;
    const items = list.items.map((item, idx) => <li key={idx}>{inline(item, `li${blocks.length}-${idx}`)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };

  const flushPara = () => {
    if (para.length === 0) return;
    blocks.push(<p key={blocks.length}>{inline(para.join(' '), `p${blocks.length}`)}</p>);
    para = [];
  };

  const flushTable = () => {
    if (table.length === 0) return;
    const rows = table.filter((row) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(row)).map(tableCells);
    const [head, ...body] = rows;
    const key = blocks.length;
    blocks.push(
      <div className="md-table-wrap" key={key}>
        <table className="md-table">
          {head && (
            <thead>
              <tr>
                {head.map((cell, ci) => (
                  <th key={ci}>{inline(cell, `th${key}-${ci}`)}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {body.map((cells, ri) => (
              <tr key={ri}>
                {cells.map((cell, ci) => (
                  <td key={ci}>{inline(cell, `td${key}-${ri}-${ci}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    table = [];
  };

  const flushAll = () => {
    flushList();
    flushPara();
    flushTable();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const boldLine = /^\s*\*\*([^*]+?)\*\*:?\s*$/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    const isTableRow = /^\s*\|.+\|\s*$/.test(line);

    if (isTableRow) {
      flushList();
      flushPara();
      table.push(line);
      continue;
    }
    flushTable();

    if (bullet || numbered) {
      flushPara();
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }

    flushList();
    if (!line.trim()) {
      flushPara();
      continue;
    }

    if (heading) {
      flushPara();
      blocks.push(
        <h4 className={headingClass(heading[1].length)} key={blocks.length}>
          {inline(heading[2], `h${blocks.length}`)}
        </h4>,
      );
    } else if (boldLine) {
      flushPara();
      const isTitle = blocks.length === 0;
      blocks.push(
        <h4 className={isTitle ? 'md-h md-h1' : 'md-h md-h3'} key={blocks.length}>
          {inline(boldLine[1], `h${blocks.length}`)}
        </h4>,
      );
    } else if (/^-{3,}$/.test(line.trim())) {
      flushPara();
      blocks.push(<hr key={blocks.length} />);
    } else if (quote) {
      flushPara();
      blocks.push(
        <blockquote key={blocks.length}>{inline(quote[1], `q${blocks.length}`)}</blockquote>,
      );
    } else {
      para.push(line.trim());
    }
  }
  flushAll();

  return <Fragment>{blocks}</Fragment>;
}
