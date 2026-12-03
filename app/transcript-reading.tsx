'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Search, X } from 'lucide-react';
import type { Broadcast } from '../lib/archive-types';
import { timeLabel } from '../lib/archive-types';
import { cueAtOffset, readingCue, readingParagraphs, type CaptionParagraph } from '../lib/caption-reading';
import './transcript-reading.css';

type Mode = 'reading' | 'raw';
type Props = {
  record: Broadcast & {sourceNote?: string};
  target: number | null;
  term: string;
  copy: (value: string) => Promise<void>;
};

function originalLink(record: Broadcast, start: number | null) {
  if (!record.videoId || start === null) return record.sourceUrl;
  return 'https://www.youtube.com/watch?v=' + record.videoId + '&t=' + Math.floor(start) + 's';
}

function Highlight({ text, needle }: { text: string; needle: string }) {
  if (!needle) return <>{text}</>;
  const lower = text.toLowerCase();
  const pieces = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    pieces.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + needle.length)}</mark>);
    from = at + needle.length;
  }
  return <>{pieces}{text.slice(from)}</>;
}

function exportText(record: Props['record'], rows: CaptionParagraph[], mode: Mode) {
  const lines = [record.title, record.date, record.sourceUrl, mode === 'reading' ? '읽기용 자막' : '원문 자막'];
  if (record.sourceNote) lines.push(record.sourceNote);
  let heading: string | undefined;
  for (const row of rows) {
    const cue = record.segments[row.first];
    if (heading !== cue.heading && cue.heading) lines.push('', cue.heading);
    heading = cue.heading;
    const end = mode === 'raw' && cue.end !== undefined ? ' – ' + timeLabel(cue.end) : '';
    const time = cue.start !== null ? '[' + timeLabel(cue.start) + end + '] ' : '';
    lines.push(time + row.text);
    if (mode === 'reading') lines.push('');
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], {type:'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = '김상욱TV_' + record.date + '_' + record.id + (mode === 'raw' ? '_원문.txt' : '_읽기용.txt');
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TranscriptReading({ record, target, term, copy }: Props) {
  const [mode, setMode] = useState<Mode>(() => {
    const text = term.trim().toLowerCase();
    if (!text || target === null) return 'reading';
    const raw = record.segments[target]?.text.toLowerCase() ?? '';
    return raw.includes(text) && !readingCue(record, target).toLowerCase().includes(text) ? 'raw' : 'reading';
  });
  const [query, setQuery] = useState(term);
  const [anchor, setAnchor] = useState<number | null>(target);
  const [enterAtTarget, setEnterAtTarget] = useState(true);
  const tools = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const all = useMemo(() => mode === 'reading' ? readingParagraphs(record) :
    record.segments.map((s, i) => ({first:i, last:i, text:s.text, offsets:[0]})), [record, mode]);
  const rows = useMemo(() => needle ? all.filter(row => row.text.toLowerCase().includes(needle)) : all, [all, needle]);
  const anchorRow = anchor === null ? -1 : rows.findIndex(row => row.first <= anchor && row.last >= anchor);
  const perPage = mode === 'raw' ? 80 : 16;
  const page = Math.floor(Math.max(0, anchorRow) / perPage);
  const pages = Math.ceil(rows.length / perPage);
  const start = page * perPage;
  useEffect(() => {
    if (!enterAtTarget || target === null || anchorRow < 0) return;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById('reader-line-' + target);
      el?.focus({preventScroll:true});
      el?.scrollIntoView({block:'center', behavior:'instant'});
    });
    return () => cancelAnimationFrame(frame);
  }, [target, enterAtTarget, anchorRow]);

  function changeQuery(next: string) {
    setEnterAtTarget(false);
    setAnchor(null);
    setQuery(next);
  }
  function changePage(next: number) {
    setEnterAtTarget(false);
    setAnchor(rows[next * perPage]?.first ?? null);
    tools.current?.focus({preventScroll:true});
    tools.current?.scrollIntoView({block:'start', behavior:'instant'});
  }

  if (!record.segments.length) return <p className="reader-empty">아직 확보한 자막이 없습니다.</p>;
  return <section className="ct-transcript" aria-label="전문 자막">
    <div className="ct-toolbar" ref={tools} tabIndex={-1}>
      <div className="ct-modes" role="group" aria-label="자막 형식">{(['reading', 'raw'] as const).map(value =>
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => {
          setEnterAtTarget(false);
          setMode(value);
        }}>{value === 'reading' ? '읽기용' : '원문'}</button>
      )}</div>
      <label className="ct-search"><Search size={17} aria-hidden="true"/>
        <input type="search" aria-label="이 방송 자막 검색" placeholder="자막에서 검색" value={query} onChange={e => changeQuery(e.target.value)}/>
        {query && <button aria-label="자막 검색 지우기" onClick={() => changeQuery('')}><X size={16}/></button>}
      </label>
      <button className="ct-download" aria-label={(mode === 'reading' ? '읽기용' : '원문') + ' 자막 TXT 저장'} onClick={() => exportText(record, all, mode)}><Download size={16}/><span>TXT 저장</span></button>
    </div>
    <p className="ct-count" role="status">{needle ? '검색 결과 ' : ''}{rows.length.toLocaleString('ko-KR')}{mode === 'raw' ? '줄' : '문단'}</p>
    {!rows.length && <p className="reader-empty">일치하는 자막이 없습니다.</p>}
    {rows.slice(start, start + perPage).map((row, position) => {
      const selected = target !== null && row.first <= target && target <= row.last;
      const match = needle ? row.text.toLowerCase().indexOf(needle) : -1;
      const cueIndex = selected && enterAtTarget ? target : match >= 0 ? cueAtOffset(row, match) : row.first;
      const cue = record.segments[cueIndex];
      const first = record.segments[row.first];
      const preceding = position > 0 ? record.segments[rows[start + position - 1].last] : null;
      const heading = first.heading && first.heading !== preceding?.heading ? first.heading : null;
      const label = mode === 'raw' ? '원문 자막' : '읽기용 자막';
      return <div key={row.first}>
        {heading && <h3 className="ct-heading">{heading}</h3>}
        <div className={'ct-row' + (selected && enterAtTarget ? ' ct-target' : '')} tabIndex={-1} id={'reader-line-' + cueIndex}>
          {cue.start !== null && record.videoId ?
            <a className="ct-time" href={originalLink(record, cue.start)} target="_blank" rel="noreferrer" aria-label={timeLabel(cue.start) + ' 원본 영상 열기'}>{timeLabel(cue.start)}</a> :
            <span className="ct-time">{cue.start !== null ? timeLabel(cue.start) : (start + position + 1) + (mode === 'raw' ? '행' : '문단')}</span>}
          <p><Highlight text={row.text} needle={needle}/></p>
          <button className="ct-copy" title="출처와 함께 복사" aria-label={(start + position + 1) + (mode === 'raw' ? '행' : '문단') + ' 출처와 함께 복사'}
            onClick={() => copy([row.text, record.title + ' (' + record.date + ') · ' + label, originalLink(record, first.start)].join('\n'))}><Copy size={15}/></button>
        </div>
      </div>;
    })}
    {pages > 1 && <nav className="ct-pager" aria-label="자막 페이지">
      <button disabled={page === 0} onClick={() => changePage(page - 1)}>이전</button>
      <span>{page + 1} / {pages}</span>
      <button disabled={page + 1 === pages} onClick={() => changePage(page + 1)}>다음</button>
    </nav>}
  </section>;
}
