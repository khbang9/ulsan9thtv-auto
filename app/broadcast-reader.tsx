'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { ArrowLeft, Bookmark, Captions, ChevronDown, Copy, ExternalLink, Play } from 'lucide-react';
import { timeLabel } from '../lib/archive-types';
import type { Agenda, Broadcast } from '../lib/archive-types';
import { broadcastKeywords, summaryLabels } from '../lib/broadcast-labels';
import AgendaExcerpts from './agenda-excerpts';
import TranscriptReading from './transcript-reading';
import './broadcast-reader.css';

export type ReaderRecord = Broadcast & { speaker?: string; mayorPresent?: boolean; sourceNote?: string; summaryMethod?: string; dateBasis?: string };
export type ReaderTab = 'summary' | 'agenda' | 'transcript';
type ReaderProps = {
  record: ReaderRecord;
  tab: ReaderTab;
  at: number | null;
  target: number | null;
  term: string;
  saved: boolean;
  onSave: () => void;
  onRead: (tab: ReaderTab, at?: number | null, target?: number | null, term?: string) => void;
  onBack: () => void;
  onKeyword: (keyword: string) => void;
  notify: (message: string) => void;
};

const tabs = [
  { id: 'summary', label: '요약' },
  { id: 'agenda', label: '주제별 정리' },
  { id: 'transcript', label: '전문 자막' },
] as const;

function sourceLink(record: ReaderRecord, at: number | null = null) {
  if (!record.videoId) return record.sourceUrl;
  const url = new URL('https://www.youtube.com/watch');
  url.searchParams.set('v', record.videoId);
  if (at !== null && Number.isFinite(at) && at >= 0) url.searchParams.set('t', Math.floor(at) + 's');
  return url.href;
}

function captionLabel(record: ReaderRecord) {
  if (!record.segments.length) return '자막 미확보';
  if (record.transcriptStatus === 'youtube-auto') return 'YouTube 한국어 자동 자막';
  if (record.transcriptStatus === 'reference-corrected') return '한국어 보정 자막';
  return '한국어 자막';
}

function agendasOf(record: ReaderRecord): Agenda[] {
  if (record.agendas?.length) return record.agendas;
  return record.summary.map((summary, index) => {
    const topic = record.topics[index % record.topics.length] || '기타';
    return { summary, title: topic, topic, start: null };
  });
}

function TopicSections({ record, at, target, onRead }: Pick<ReaderProps, 'record' | 'at' | 'target' | 'onRead'>) {
  const agendas = agendasOf(record);
  const active = target ?? (at === null ? -1 : agendas.findIndex(a => a.start === at));
  const manual = useRef(false);
  useEffect(() => {
    if (active < 0 || manual.current) return;
    const frame = requestAnimationFrame(() => {
      const button = document.getElementById('reader-topic-' + active);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  if (!agendas.length) return <p className="reader-empty">등록된 주제가 없습니다.</p>;
  return <div className="reader-agendas">{agendas.map((agenda, index) => {
    const expanded = active === index;
    const panelId = 'reader-agenda-' + index;
    const segment = expanded && agenda.start !== null ? record.segments.findIndex(s => s.start === agenda.start) : -1;
    return <section className="reader-agenda" key={index}>
      <h2><button id={'reader-topic-' + index} className="reader-agenda-toggle" aria-expanded={expanded} aria-controls={panelId} onClick={() => {
        manual.current = true;
        onRead('agenda', expanded ? null : agenda.start, expanded ? null : index);
      }}>{agenda.title}<ChevronDown size={18} aria-hidden /></button></h2>
      <div id={panelId} className="reader-agenda-body" hidden={!expanded}>
        <p>{agenda.detail || agenda.summary}</p>
          {expanded && <AgendaExcerpts agenda={agenda} onRead={start => onRead('transcript', start)} />}
        <div className="reader-agenda-links">
          {record.videoId && agenda.start !== null && <a href={sourceLink(record, agenda.start)} target="_blank" rel="noreferrer"><Play size={14} />원본 {timeLabel(agenda.start)}</a>}
          {segment >= 0 && <button onClick={() => onRead('transcript', agenda.start, segment)}><Captions size={16} />해당 자막</button>}
        </div>
      </div>
    </section>;
  })}</div>;
}

export default function BroadcastReader({ record, tab, at, target, term, saved, onSave, onRead, onBack, onKeyword, notify }: ReaderProps) {
  const [font, setFont] = useState(1.0625);
  const [playback, setPlayback] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => {
    try {
      const stored = Number(localStorage.getItem('ulsan-reading-size'));
      if (stored >= 1 && stored <= 1.5) setFont(stored);
    } catch {}
  }, []);
  const changeFont = (size: number) => {
    setFont(size);
    try { localStorage.setItem('ulsan-reading-size', String(size)); } catch {}
  };
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); notify('복사했습니다.'); }
    catch { notify('복사 권한을 확인해 주세요.'); }
  };
  const chooseTab = (event: KeyboardEvent<HTMLButtonElement>, pos: number) => {
    let next = pos;
    if (event.key === 'ArrowRight') next = (pos + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (pos + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    onRead(tabs[next].id);
    document.getElementById('reader-tab-' + tabs[next].id)?.focus();
  };
  const keywords = broadcastKeywords(record);
  const labels = summaryLabels(record);
  const title = record.displayTitle || record.title;
  const source = record.videoId ? '김상욱TV' : '방송 기록';
  const speaker = record.speaker?.trim() || (record.mayorPresent === true ? '김상욱 시장 출연' : record.mayorPresent === false ? '' : '출연자 미확인');
  const playing = playback?.id === record.id;
  const point = at !== null && Number.isFinite(at) && at >= 0 ? at : 0;
  const transcriptIndex = target !== null ? target : at !== null ? record.segments.findIndex(s => s.start === at) : null;
  return <article className="reader-paper" style={{ '--reader-size': font + 'rem' } as CSSProperties}>
    <button onClick={onBack} className="reader-back"><ArrowLeft size={16} />목록</button>
    <header className="reader-intro">
      <div className="reader-dateline"><time dateTime={record.date}>{record.dateBasis === 'youtube-published-pending-start' && '공개일 '}{record.date.replaceAll('-', '. ')}</time><span>{source}</span>{record.durationSeconds ? <span>{timeLabel(record.durationSeconds)}</span> : null}</div>
      <h1>{title}</h1>
      {!!keywords.length && <ul className="reader-keywords" aria-label="방송 키워드">{keywords.map(word => <li key={word}><button onClick={() => onKeyword(word)}>{word}</button></li>)}</ul>}
      <div className="reader-byline">
        {record.mayorPresent === false && <strong>시장 미출연</strong>}{speaker && <span>{speaker}</span>}<span>{captionLabel(record)}</span>
      </div>
      <div className="reader-actions">
        <button onClick={onSave} aria-pressed={saved}><Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />{saved ? '저장됨' : '저장'}</button>
        <button onClick={() => copy(location.href)}><Copy size={16} />링크 복사</button>
        <div className="reader-size" role="group" aria-label="본문 글자 크기">
          <button aria-label="글자 작게" disabled={font <= 1} onClick={() => changeFont(Math.max(1, font - .125))}>가−</button>
          <button aria-label="글자 크게" disabled={font >= 1.5} onClick={() => changeFont(Math.min(1.5, font + .125))}>가+</button>
        </div>
      </div>
    </header>
    <div className="reader-columns">
      <div className="reader-main">
        <div className="reader-modebar" role="tablist" aria-label="방송 내용">
          {tabs.map(({ id, label }, i) => <button key={id} id={'reader-tab-' + id} type="button" role="tab" aria-selected={id === tab} aria-controls="reader-panel" tabIndex={id === tab ? 0 : -1} onClick={() => onRead(id)} onKeyDown={event => chooseTab(event, i)}>{label}</button>)}
        </div>
        <div id="reader-panel" role="tabpanel" aria-labelledby={'reader-tab-' + tab} className="reader-panel">
          {tab === 'summary' && <div className="reader-summary">
            {record.summaryMethod === 'extractive' && <p className="reader-deck">자막 주요 발췌</p>}
            {!record.summary.length && record.description && <p className="reader-deck">{record.description}</p>}
            {record.summary.length > 0 ? <div className="reader-paragraphs">{record.summary.map((paragraph, i) => <p key={i}>{labels[i] && <><strong>({labels[i]})</strong>{' '}</>}{paragraph}</p>)}</div> : <p className="reader-empty">{record.segments.length ? '등록된 요약이 없습니다.' : '한국어 자막을 기다리고 있습니다.'}</p>}
          </div>}
          {tab === 'agenda' && <TopicSections key={record.id} record={record} at={at} target={target} onRead={onRead} />}
          {tab === 'transcript' && <TranscriptReading key={JSON.stringify([record.id, transcriptIndex, term])} record={record} target={transcriptIndex} term={term} copy={copy} />}
        </div>
      </div>
      <aside className="reader-source">
        {record.videoId && <div className="reader-video">
          {playing ? <iframe title="원본 방송 재생" src={'https://www.youtube-nocookie.com/embed/' + record.videoId + '?start=' + Math.floor(playback.at) + '&autoplay=1'} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen /> :
            <button className="reader-poster" aria-label={'원본 영상 재생' + (point ? ' ' + timeLabel(point) : '')} onClick={() => setPlayback({ id: record.id, at: point })}>
              <img src={'https://i.ytimg.com/vi/' + record.videoId + '/hqdefault.jpg'} alt="" /><span><Play size={22} fill="currentColor" /></span>
            </button>}
        </div>}
        <a className="reader-origin" href={sourceLink(record, at)} target="_blank" rel="noreferrer">{record.videoId ? 'YouTube 원본' : '원문 보기'}{record.videoId && at !== null && ' ' + timeLabel(at)}<ExternalLink size={15} /></a>
        <details className="reader-notes"><summary>출처 및 자막 정보<ChevronDown size={15} /></summary>
          <div>{title !== record.title && <p><b>원제</b> {record.title}</p>}
            <p>{captionLabel(record)}</p>
            {record.sourceNote && <p>{record.sourceNote}</p>}
            {record.transcriptStatus === 'youtube-auto' && !record.sourceNote && <p>자동 인식 과정에서 이름·수치·화자가 잘못 표기될 수 있습니다.</p>}
            <a href={record.sourceUrl} target="_blank" rel="noreferrer">자료 출처<ExternalLink size={13} /></a>
          </div>
        </details>
      </aside>
    </div>
  </article>;
}
