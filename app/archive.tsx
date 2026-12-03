'use client';

import { useEffect, useRef, useState } from 'react';
import { AudioLines, Bookmark, Check, Clock3, Search, Video, X } from 'lucide-react';
import { CHANNEL_ID } from '../lib/archive-types';
import BroadcastList, { initialFilters, type ListFilters } from './broadcast-list';
import BroadcastReader, { type ReaderRecord } from './broadcast-reader';

type View = 'archive' | 'topics' | 'saved' | 'sources';
type Tab = 'summary' | 'agenda' | 'transcript';
type Route = {view: View; filters: ListFilters; id: string | null; tab: Tab; at: number | null; target: number | null; term: string};
type CheckRun = {status: string; created_at: string; message: string; record_count: number};
type ArchiveData = {
  broadcasts: ReaderRecord[];
  storageAvailable: boolean;
  lastReflectedAt?: string | null;
  schedule: {enabled: boolean; description: string} | null;
  runs: CheckRun[];
  latestCheck?: CheckRun | null;
};
const menu = [['archive','전체 방송'],['topics','주제별'],['saved','보관함']] as const;
const channel = 'https://www.youtube.com/channel/' + CHANNEL_ID + '/streams';
const updateTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

type Notice = {message: string; kind: 'bookmark' | 'update'};

function lastReflection(data: ArchiveData | null) {
  if (!data?.storageAvailable) return null;
  const value = data.lastReflectedAt ?? data.runs.find(run => run.status !== 'failed' && run.record_count > 0)?.created_at;
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}
const baseRoute = (view: View = 'archive'): Route => ({
  view, filters: {...initialFilters}, id: null, tab: 'summary', at: null, target: null, term: ''
});
function nonnegative(value: string | null) {
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}
function readRoute(): Route {
  const p = new URLSearchParams(location.search);
  const v = p.get('view');
  const r = baseRoute(v === 'topics' || v === 'saved' || v === 'sources' ? v : 'archive');
  r.id = p.get('broadcast'); r.at = nonnegative(p.get('t')); r.target = nonnegative(p.get('item')); r.term = p.get('find') || '';
  r.tab = p.get('tab') === 'agenda' ? 'agenda' : p.get('tab') === 'transcript' ? 'transcript' : 'summary';
  r.filters = {query: p.get('q') || '', topic: p.get('topic') || '전체', month: p.get('month') || 'all',
    order: p.get('order') === 'old' ? 'old' : 'new', mayorOnly: p.get('mayor') === '1',
    limit: Math.max(initialFilters.limit, nonnegative(p.get('limit')) || 0)};
  return r;
}
function routeUrl(r: Route) {
  const p = new URLSearchParams();
  if (r.view !== 'archive') p.set('view', r.view);
  const f = r.filters;
  if (f.query) p.set('q', f.query);
  if (f.topic !== '전체') p.set('topic', f.topic);
  if (f.month !== 'all') p.set('month', f.month);
  if (f.order !== 'new') p.set('order', f.order);
  if (f.mayorOnly) p.set('mayor', '1');
  if (f.limit !== initialFilters.limit) p.set('limit', String(f.limit));
  if (r.id) {
    p.set('broadcast', r.id);
    if (r.tab !== 'summary') p.set('tab', r.tab);
    if (r.at !== null) p.set('t', String(r.at));
    if (r.target !== null) p.set('item', String(r.target));
    if (r.term) p.set('find', r.term);
  }
  return location.pathname + (p.size ? '?' + p : '');
}
function checkLabel(run: CheckRun) {
  if (run.status === 'failed') return '방송 확인 실패';
  if (run.status === 'partial') return run.record_count > 0 ? `방송 ${run.record_count}편 반영 · 일부 자료 대기` : '일부 자료 확인 대기';
  if (run.record_count > 0) return `방송 ${run.record_count}편 반영`;
  return '새 방송 없음';
}

function checkIsDue(checkedAt: string, now: number) {
  const koreaOffset = 9 * 60 * 60 * 1000;
  const scheduled = new Date(now + koreaOffset);
  scheduled.setUTCHours(10, 0, 0, 0);
  if (scheduled.getTime() - koreaOffset > now) scheduled.setUTCDate(scheduled.getUTCDate() - 1);
  return Date.parse(checkedAt) < scheduled.getTime() - koreaOffset;
}

function UpdateInfo({data, reflectedAt, now, onViewChecks}: {
  data: ArchiveData; reflectedAt: string | null; now: number; onViewChecks?: () => void;
}) {
  if (!data.schedule?.enabled && !reflectedAt) return null;
  const check = data.storageAvailable ? data.latestCheck : null;
  const due = check && data.schedule?.enabled && checkIsDue(check.created_at, now);
  return <section className="archive-update" aria-label="방송 확인 상태">
    {data.storageAvailable && data.latestCheck !== undefined && <div className="archive-update-check">
      <strong className={due || check?.status !== 'success' ? 'archive-update-attention' : undefined}>
        {due ? '정기 확인 대기' : check ? checkLabel(check) : '방송 확인 기록 없음'}
      </strong>
      {check && <span>마지막 확인 <time dateTime={check.created_at}>{updateTime.format(new Date(check.created_at))}</time>
        {due && <> · {checkLabel(check)}</>}
      </span>}
    </div>}
    <div className="archive-update-meta">
      {reflectedAt && <span>마지막 방송 반영 <time dateTime={reflectedAt}>{updateTime.format(new Date(reflectedAt))}</time></span>}
      {data.schedule?.enabled && <span>{data.schedule.description}</span>}
      {onViewChecks && <button type="button" onClick={onViewChecks}>확인 기록</button>}
    </div>
  </section>;
}

function Sources({data, reload, reflectedAt, now}: {data:ArchiveData;reload:()=>void;reflectedAt:string|null;now:number}) {
  return <section className="sources-page">
    <h1>출처와 업데이트</h1>
    <h2>자료 출처</h2>
    <div className="source-entry"><a href={channel} target="_blank" rel="noreferrer">김상욱TV 공식 채널</a><p>라이브 방송 · 한국어 자막</p></div>
    <div className="sources-heading"><h2>업데이트</h2><button onClick={reload}>새로고침</button></div>
    <UpdateInfo data={data} reflectedAt={reflectedAt} now={now}/>
    {data.runs.length > 0 && <ul>{data.runs.map((run,i)=><li key={run.created_at+i}>
      <time>{new Date(run.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</time>
      <b>{data.latestCheck !== undefined ? checkLabel(run) : run.status==='success'?'확인 완료':run.status==='partial'?'일부 수집':'수집 실패'}</b>
      <p>{run.message}</p>
    </li>)}</ul>}
  </section>;
}

export default function Archive({fallbackArchive}: {fallbackArchive?: string} = {}) {
  const [route, setRoute] = useState<Route>(()=>baseRoute());
  const [data, setData] = useState<ArchiveData | null>(null);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(Date.now);
  const announcedAt = useRef<string | null>(null);
  const reflectedAt = lastReflection(data);
  const notify = (message: string) => setNotice({message, kind: 'bookmark'});
  const main = useRef<HTMLElement>(null);
  const restoreY = useRef<number|null>(null);
  const reload = async () => {
    setError(false);
    setNow(Date.now());
    try {
      const response = await fetch('/api/archive', {cache:'no-store'});
      if (!response.ok) throw Error();
      const archive = await response.json() as ArchiveData;
      if (!Array.isArray(archive.broadcasts)) throw Error();
      setData(archive);
    } catch {
      if (fallbackArchive) {
        try {
          const response = await fetch(fallbackArchive, {cache: 'no-store'});
          if (!response.ok) throw Error();
          const archive = await response.json() as ArchiveData;
          if (!Array.isArray(archive.broadcasts)) throw Error();
          setData({...archive, storageAvailable: false});
          return;
        } catch {}
      }
      setError(true);
    }
  };
  useEffect(()=>{
    setRoute(readRoute());
    void reload();
    try {
      const ids = JSON.parse(localStorage.getItem('ulsan-saved') || '[]');
      if (Array.isArray(ids)) setSaved(ids.filter((v): v is string => typeof v === 'string'));
    } catch {}
    function pop() { restoreY.current = Number(history.state?.archiveY) || 0; setRoute(readRoute()); }
    const old = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    window.addEventListener('popstate', pop);
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return ()=>{window.clearInterval(tick); history.scrollRestoration=old; window.removeEventListener('popstate',pop)};
  }, []);
  useEffect(()=>{
    if (restoreY.current===null || !data) return;
    const top=restoreY.current;
    restoreY.current=null;
    const frame=requestAnimationFrame(()=>window.scrollTo(0,top));
    return ()=>cancelAnimationFrame(frame);
  },[route,data]);
  useEffect(() => {
    if (!reflectedAt || announcedAt.current === reflectedAt) return;
    announcedAt.current = reflectedAt;
    setNotice({message: '마지막 방송 반영 ' + updateTime.format(new Date(reflectedAt)), kind: 'update'});
  }, [reflectedAt]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.kind === 'update' ? 3000 : 2800);
    return () => clearTimeout(timer);
  }, [notice]);
  const current = data?.broadcasts.find(b=>b.id===route.id);
  const savedCount = data?.broadcasts.filter(broadcast => saved.includes(broadcast.id)).length ?? 0;
  useEffect(()=>{
    document.title = current ? (current.displayTitle || current.title)+' · 김상욱TV 요약' :
      (route.view==='archive'?'김상욱TV 요약':(menu.find(([id])=>id===route.view)?.[1] || '출처와 업데이트')+' · 김상욱TV 요약');
  },[current,route.view]);
  function move(next:Route, replace=false) {
    if (!replace) {
      history.replaceState({...history.state,archiveY:window.scrollY},'',location.href);
      history.pushState({fromArchive:true},'',routeUrl(next));
    } else history.replaceState(history.state,'',routeUrl(next));
    setRoute(next);
    if (!replace) {
      main.current?.focus({preventScroll:true});
      window.scrollTo(0,0);
    }
  }
  function back() {
    if (history.state?.fromArchive) history.back();
    else {move({...route,id:null,at:null,target:null,term:''},true); main.current?.focus();window.scrollTo(0,0)}
  }
  function open(record:ReaderRecord, tab:Tab='summary', at:number|null=null, target:number|null=null, term='') {
    move({...route,id:record.id,tab,at,target,term});
  }
  function toggle(id:string) {
    const next=saved.includes(id)?saved.filter(v=>v!==id):[...saved,id];
    try {localStorage.setItem('ulsan-saved',JSON.stringify(next));setSaved(next);notify(next.includes(id)?'보관함에 저장했습니다.':'보관함에서 해제했습니다.')}
    catch {notify('이 브라우저에서 저장할 수 없습니다.')}
  }
  function toSearch() {
    move(baseRoute('archive'));
    requestAnimationFrame(()=>main.current?.querySelector<HTMLInputElement>('input[type="search"],input[placeholder]')?.focus());
  }
  return <div className="digest">
    <a className="skip-link" href="#digest-content">본문으로</a>
    <header className="masthead"><div className="wrap mast-inner">
      <a className="wordmark" href="/" onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();move(baseRoute())}}}>
        <span className="station-mark"><AudioLines size={24} strokeWidth={2.4}/></span>
        <span>김상욱TV <b>요약</b><small className="auto-edition">자동판</small></span>
      </a>
      <nav className="mast-nav" aria-label="주 메뉴">{menu.map(([view,label])=><button key={view} aria-current={!current && route.view===view?'page':undefined} onClick={()=>move(baseRoute(view))}>
        {view==='saved'&&<Bookmark size={16} aria-hidden/>}{label}{view==='saved' && savedCount>0 && <span className="saved-count">{savedCount}</span>}
      </button>)}</nav>
      <button className="mast-search" onClick={toSearch} aria-label="전체 방송 검색"><Search size={19}/><span>검색</span></button>
    </div></header>
    <main className="wrap digest-main" ref={main} tabIndex={-1} id="digest-content">
      {error && <div className="status-banner" role="alert">방송을 불러오지 못했습니다.<button onClick={reload}>다시 시도</button></div>}
      {data && !data.storageAvailable && <div className="status-banner" role="status">최신 자료 연결 지연 · 초기 자료 표시 중<button onClick={reload}>새로고침</button></div>}
      {!data ? !error && <p className="page-status" role="status">방송 불러오는 중…</p> :
        route.id ? current ? <BroadcastReader key={current.id} record={current} tab={route.tab} at={route.at} target={route.target} term={route.term}
          saved={saved.includes(current.id)} onSave={()=>toggle(current.id)} onBack={back}
          onRead={(tab,at=null,target=null,term='')=>move({...route,tab,at,target,term},true)}
          onKeyword={query=>move({...baseRoute('archive'),filters:{...initialFilters,query}})} notify={notify}/> :
          <div className="page-status"><p>방송을 찾을 수 없습니다.</p><button onClick={()=>move(baseRoute('archive'))}>전체 방송</button></div> :
        route.view==='sources' ? <Sources data={data} reload={reload} reflectedAt={reflectedAt} now={now}/> : <>
          {route.view === 'archive' && <UpdateInfo data={data} reflectedAt={reflectedAt} now={now}
            onViewChecks={data.latestCheck !== undefined ? () => move(baseRoute('sources')) : undefined}/>}
          <BroadcastList broadcasts={data.broadcasts} view={route.view} filters={route.filters}
            setFilters={filters=>move({...route,filters},true)} saved={saved} onSave={toggle} onOpen={open} onArchive={()=>move(baseRoute('archive'))}/>
        </>}
    </main>
    <footer className="digest-footer"><div className="wrap footer-inner"><span>울산의 말들 <i>·</i> 김상욱TV 비공식 요약</span>
      <div><button onClick={()=>move(baseRoute('sources'))}>출처와 업데이트</button><a href={channel} target="_blank" rel="noreferrer"><Video size={17} aria-hidden/>김상욱TV</a></div>
    </div></footer>
    <div className="digest-notices" role="status" aria-live="polite">
      {notice && <div className="digest-toast">
        {notice.kind === 'update' ? <Clock3 size={17} aria-hidden /> : <Check size={17} aria-hidden />}
        <span>{notice.message}</span>
        {notice.kind === 'update' && <button type="button" aria-label="업데이트 알림 닫기" onClick={() => setNotice(null)}><X size={17} aria-hidden /></button>}
      </div>}
    </div>
  </div>;
}
