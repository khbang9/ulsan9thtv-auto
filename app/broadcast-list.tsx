'use client';

import { useMemo, useState } from 'react';
import { Bookmark, ChevronDown, FileText, ImageOff, Search, X } from 'lucide-react';
import AgendaExcerpts from './agenda-excerpts';
import { broadcastKeywords } from '../lib/broadcast-labels';
import { cueAtOffset, readingParagraphs, type CaptionParagraph } from '../lib/caption-reading';
import { TOPICS, timeLabel } from '../lib/archive-types';
import type { Agenda } from '../lib/archive-types';
import type { ReaderRecord } from './broadcast-reader';
import './broadcast-list.css';

export type ListFilters = {
  query: string;
  topic: string;
  month: string;
  order: 'new' | 'old';
  mayorOnly: boolean;
  limit: number;
};

export const initialFilters: ListFilters = {
  query: '', topic: '전체', month: 'all', order: 'new', mayorOnly: false, limit: 18,
};

type View = 'archive' | 'topics' | 'saved';
type Props = {
  broadcasts: ReaderRecord[];
  view: View;
  filters: ListFilters;
  setFilters: (next: ListFilters) => void;
  saved: string[];
  onSave: (id: string) => void;
  onOpen: (record: ReaderRecord, tab?: 'summary' | 'agenda' | 'transcript', at?: number | null, target?: number | null, term?: string) => void;
  onArchive: () => void;
};

const topicAliases: Record<string, string[]> = {
  'AI·산업': ['산업 AX', '기업·투자', '데이터센터', '에너지'],
  '재정·경제': ['재정·예산', '국비사업', '소상공인', '기업·투자'],
  '행정·소통': ['시민소통', '행정', '공공기관'],
  '도시·교통': ['도시·공간', '정주여건'],
  '교육·청년': ['UNIST', '인재·연구', '청년', '창업'],
  '생활·복지': ['노동'],
};

function fitsTopic(value: string, selected: string) {
  return selected === '전체' || value === selected || Boolean(topicAliases[selected]?.includes(value));
}

function firstSentence(value: string) {
  const text = value.trim();
  return /^(.*?[.!?。])(?:\s|$)/u.exec(text)?.[1] || text;
}

const broadcastTitle = (record: ReaderRecord) => record.displayTitle || record.title;
const hasTerm = (text: string, query: string) => text.toLocaleLowerCase().includes(query);
const monthLabel = (month: string) => month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월';
const dateLabel = (date: string) => date.replaceAll('-', '.');

function agendaText(agenda: Agenda) {
  return [agenda.title, agenda.topic, agenda.detail || agenda.summary, ...(agenda.excerpts ?? []).map(p => p.text)];
}

function agendasFor(record: ReaderRecord): Agenda[] {
  if (record.agendas?.length) return record.agendas;
  return record.summary.map((summary, i) => {
    const topic = record.topics[i % record.topics.length] || '기타';
    return { title: topic, topic, summary, start: null };
  });
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const pieces = [];
  const lower = text.toLocaleLowerCase();
  let cursor = 0;
  for (let index = lower.indexOf(query); index !== -1; index = lower.indexOf(query, cursor)) {
    pieces.push(text.slice(cursor, index), <mark key={index}>{text.slice(index, index + query.length)}</mark>);
    cursor = index + query.length;
  }
  return <>{pieces}{text.slice(cursor)}</>;
}

function excerpt(text: string, query: string) {
  const index = text.toLocaleLowerCase().indexOf(query);
  const start = Math.max(0, index - 35);
  const end = Math.min(text.length, index + query.length + 65);
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

function RecordFacts({ record }: { record: ReaderRecord }) {
  const participants = record.mayorPresent === false ? '시장 미출연' : null;
  const status = !record.segments.length ? '자막 미확보' : record.transcriptStatus === 'reference-corrected' ? '보정 자막' : null;
  const facts = [participants, record.dateBasis === 'youtube-published-pending-start' ? '공개일 기준' : null, status].filter(Boolean);
  return facts.length ? <span className="bl-facts">{facts.join(' · ')}</span> : null;
}

// Search the same joined text readers see, while keeping exact links to the source cues.
function findCaption(record: ReaderRecord, query: string, cache: WeakMap<ReaderRecord, CaptionParagraph[]>) {
  let paragraphs = cache.get(record);
  if (!paragraphs) {
    paragraphs = readingParagraphs(record);
    cache.set(record, paragraphs);
  }
  for (const paragraph of paragraphs) {
    const offset = paragraph.text.toLowerCase().indexOf(query);
    if (offset >= 0) return { index: cueAtOffset(paragraph, offset), text: paragraph.text };
  }
  const index = record.segments.findIndex(segment => hasTerm(segment.text, query));
  return index >= 0 ? { index, text: record.segments[index].text } : null;
}

function Thumbnail({ record }: { record: ReaderRecord }) {
  const [failed, setFailed] = useState(false);
  if (!record.videoId || failed) {
    return <span className="bl-thumbnail bl-thumbnail-empty" aria-hidden="true">
      {record.videoId ? <ImageOff size={26} /> : <FileText size={26} />}
    </span>;
  }
  return <span className="bl-thumbnail">
    <img src={'https://i.ytimg.com/vi/' + record.videoId + '/mqdefault.jpg'} alt="" width="320" height="180"
      loading="lazy" decoding="async" onError={() => setFailed(true)} />
    {!!record.durationSeconds && <span className="bl-duration">{timeLabel(record.durationSeconds)}</span>}
  </span>;
}

export default function BroadcastList({ broadcasts, view, filters, setFilters, saved, onSave, onOpen, onArchive }: Props) {
  const topics = view === 'topics';
  const bookmarks = view === 'saved';
  const query = filters.query.trim().toLocaleLowerCase();
  const source = useMemo(() => {
    if (bookmarks) return broadcasts.filter(record => saved.includes(record.id));
    return broadcasts;
  }, [broadcasts, bookmarks, saved]);

  const months = useMemo(() => [...new Set(source.map(record => record.date.slice(0, 7)))].sort().reverse(), [source]);
  const inPeriod = useMemo(() => {
    const records = source.filter(record => (filters.month === 'all' || record.date.slice(0, 7) === filters.month)
      && (!filters.mayorOnly || record.mayorPresent === true));
    return records.sort((a, b) => filters.order === 'old' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  }, [source, filters.month, filters.mayorOnly, filters.order]);

  const captionCache = useMemo(() => new WeakMap<ReaderRecord, CaptionParagraph[]>(), [broadcasts]);
  const results = useMemo(() => {
    if (topics) return [];
    return inPeriod.flatMap(record => {
      if (filters.topic !== '전체' && !record.topics.some(t => fitsTopic(t, filters.topic))
        && !record.agendas?.some(a => fitsTopic(a.topic, filters.topic))) return [];
      const keywords = broadcastKeywords(record);
      const caption = query ? findCaption(record, query, captionCache) : null;
      if (!query) return [{ record, keywords, caption, agendaIndex: -1 }];
      const agendaIndex = agendasFor(record).findIndex(a => agendaText(a).some(value => hasTerm(value, query)));
      if (!caption && agendaIndex < 0
        && ![record.title, record.displayTitle || '', record.description, record.speaker || '',
          ...record.summary, ...record.topics, ...keywords].some(text => hasTerm(text, query))) return [];
      return [{ record, keywords, caption, agendaIndex }];
    });
  }, [inPeriod, topics, filters.topic, query, captionCache]);

  const agendaResults = useMemo(() => topics ? inPeriod.flatMap(record =>
    agendasFor(record).flatMap((agenda, index) => {
      if (!fitsTopic(agenda.topic, filters.topic)) return [];
      if (query && ![...agendaText(agenda), record.title, broadcastTitle(record)].some(text => hasTerm(text, query))) return [];
      return [{ record, agenda, index }];
    })
  ) : [], [inPeriod, topics, filters.topic, query]);

  const total = topics ? agendaResults.length : results.length;
  const limit = filters.limit;
  const heading = topics ? '주제별 보기' : bookmarks ? '저장한 방송' : '전체 방송';
  const hasFilters = filters.topic !== '전체' || filters.month !== 'all' || Boolean(query) || filters.mayorOnly;
  const change = (patch: Partial<ListFilters>) => setFilters({ ...filters, limit: initialFilters.limit, ...patch });

  return (
    <section className="bl-section" aria-label={heading}>
      <header className="bl-heading">
        <h1>{heading}</h1>
        {bookmarks && <span className="bl-local">이 브라우저에 저장</span>}
      </header>
      {!(bookmarks && !source.length) && (
        <div className="bl-tools">
          <div className="bl-search-row">
            <label className="bl-search">
              <Search size={19} aria-hidden="true" />
              <input type="text" aria-label={topics ? '주제·방송 검색' : '제목·키워드·자막 검색'} placeholder={topics ? '주제·방송 검색' : '제목·키워드·자막 검색'}
                value={filters.query} onChange={event => change({ query: event.target.value })} />
            </label>
            {filters.query && <button className="bl-clear" aria-label="검색어 지우기" onClick={() => change({ query: '' })}><X size={17} /></button>}
          </div>
          <div className="bl-topics" aria-label="주제 필터">
            {['전체', ...TOPICS, ...(filters.topic !== '전체' && !TOPICS.includes(filters.topic) ? [filters.topic] : [])].map(topic => <button key={topic} aria-pressed={filters.topic === topic} onClick={() => change({ topic })}>{topic}</button>)}
          </div>
          <div className="bl-sort-row">
            <div className="bl-selects">
              <select aria-label="방송 월" value={filters.month} onChange={event => change({ month: event.target.value })}>
                <option value="all">모든 기간</option>
                {months.map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
              </select>
              <select aria-label="정렬" value={filters.order} onChange={event => change({ order: event.target.value as ListFilters['order'] })}>
                <option value="new">최신순</option><option value="old">오래된순</option>
              </select>
            </div>
            <label className="bl-check"><input type="checkbox" checked={filters.mayorOnly} onChange={event => change({ mayorOnly: event.target.checked })} />시장 출연만</label>
          </div>
        </div>
      )}
      {!(bookmarks && !source.length) && <div className="bl-results-line"><span role="status">{topics ? '주제' : '방송'} {total.toLocaleString('ko-KR')}{topics ? '건' : '편'}</span>{hasFilters && <button onClick={() => setFilters({ ...initialFilters })}>필터 초기화</button>}</div>}
      {topics ? <ul className="bl-items bl-agendas">
        {agendaResults.slice(0, limit).map(({ record, agenda, index }) => <li key={record.id + '-' + index}>
          <details className="bl-agenda">
            <summary>
              <time className="bl-date" dateTime={record.date}>{dateLabel(record.date)}</time>
              <span className="bl-agenda-title"><Highlight text={agenda.title} query={query} /></span>
              <ChevronDown className="bl-chevron" size={18} aria-hidden="true" />
            </summary>
            <div className="bl-agenda-body">
              <p className="bl-description"><Highlight text={agenda.detail || agenda.summary} query={query} /></p>
              <AgendaExcerpts agenda={agenda} onRead={start => onOpen(record, 'transcript', start)} />
              <p className="bl-origin">{broadcastTitle(record)} <RecordFacts record={record} /></p>
              <div className="bl-agenda-actions">
                <button onClick={() => onOpen(record, 'agenda', agenda.start, index)}>{record.videoId ? '방송에서 보기' : '자료에서 보기'}</button>
                {record.videoId && agenda.start !== null &&
                  <a href={'https://www.youtube.com/watch?v=' + record.videoId + '&t=' + Math.floor(agenda.start) + 's'} target="_blank" rel="noreferrer">원본 {timeLabel(agenda.start)}</a>}
              </div>
            </div>
          </details>
        </li>)}
      </ul> : <ul className="bl-items">
        {results.slice(0, limit).map(({ record, keywords, caption, agendaIndex }) => {
          const segment = caption ? record.segments[caption.index] : null;
          const agenda = agendaIndex >= 0 ? agendasFor(record)[agendaIndex] : undefined;
          const isSaved = saved.includes(record.id);
          return <li key={record.id}>
            <article className="bl-row">
              <button className="bl-picture" tabIndex={-1} aria-label={broadcastTitle(record) + ' 요약 보기'} onClick={() => onOpen(record)}>
                <Thumbnail key={record.videoId} record={record} />
              </button>
              <header className="bl-record-heading">
                <div className="bl-meta"><time className="bl-date" dateTime={record.date}>{dateLabel(record.date)}</time><RecordFacts record={record} /></div>
                <h2><button className="bl-title" onClick={() => onOpen(record)}><Highlight text={broadcastTitle(record)} query={query} /></button></h2>
              </header>
              <button className="bl-bookmark" aria-label={broadcastTitle(record) + (isSaved ? ' 저장 해제' : ' 저장')} aria-pressed={isSaved} onClick={() => onSave(record.id)}>
                <Bookmark size={19} fill={isSaved ? 'currentColor' : 'none'} aria-hidden="true" />
              </button>
              <div className="bl-content">
                {keywords.length > 0 && <ul className="bl-keywords" aria-label="방송 키워드">
                  {keywords.map(word => <li key={word}><Highlight text={word} query={query} /></li>)}
                </ul>}
                <p className="bl-description"><Highlight text={firstSentence(record.summary[0] || record.description || '')} query={query} /></p>
                {segment && caption ? <button className="bl-match" onClick={() => onOpen(record, 'transcript', segment.start, caption.index, filters.query.trim())}>
                  <span className="bl-time">자막{segment.start !== null ? ' ' + timeLabel(segment.start) : ''}</span>
                  <span><Highlight text={excerpt(caption.text, query)} query={query} /></span>
                </button> : agenda && <button className="bl-match" onClick={() => onOpen(record, 'agenda', agenda.start, agendaIndex)}>
                  <span className="bl-time">주제{agenda.start !== null ? ' ' + timeLabel(agenda.start) : ''}</span>
                  <span><Highlight text={excerpt(agendaText(agenda).find(value => hasTerm(value, query)) || agenda.title, query)} query={query} /></span>
                </button>}
              </div>
            </article>
          </li>;
        })}
      </ul>}
      {total === 0 && <div className="bl-empty">
        <p>{bookmarks && !source.length ? '저장한 방송이 없습니다.' : '조건에 맞는 결과가 없습니다.'}</p>
        {bookmarks && !source.length ? <button className="bl-all" onClick={onArchive}>전체 방송 보기</button>
          : hasFilters && <button className="bl-all" onClick={() => setFilters({ ...initialFilters })}>전체 보기</button>}
      </div>}
      {total > limit && <div className="bl-more-wrap"><button className="bl-more" onClick={() => change({ limit: limit + initialFilters.limit })}>
        더 보기 <span>{Math.min(limit, total)} / {total}</span>
      </button></div>}
    </section>
  );
}
