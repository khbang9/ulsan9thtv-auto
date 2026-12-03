import type { Broadcast } from './archive-types';

export type CaptionParagraph = {
  first: number;
  last: number;
  text: string;
  offsets: number[];
};

// Use an established spelling only when this broadcast's editorial record uses it.
const spacedTerms: Record<string, string> = {
  '울산 대공원': '울산대공원', '시내 버스': '시내버스', '공영 주차장': '공영주차장',
  '체육 시설': '체육시설', '아시안 게임': '아시안게임', '국가 정원': '국가정원',
  '대중 교통': '대중교통', '신혼 부부': '신혼부부', '소상 공인': '소상공인',
  '민원 센터': '민원센터', '전국 법관 대표 회의': '전국법관대표회의',
};
const termPattern = new RegExp(Object.keys(spacedTerms).join('|'), 'g');
const evidence = new WeakMap<Broadcast, string>();

function recordVocabulary(record: Broadcast) {
  let text = evidence.get(record);
  if (text === undefined) {
    text = [record.title, record.displayTitle, record.description, ...record.summary,
      ...(record.agendas ?? []).map(a => a.title + ' ' + a.summary)].join('\n');
    evidence.set(record, text);
  }
  return text;
}

export function readingCue(record: Broadcast, index: number): string {
  const cue = record.segments[index];
  if (!cue) return '';
  if (cue.readingText?.trim()) return cue.readingText;
  if (record.transcriptStatus !== 'youtube-auto') return cue.text;
  let text = cue.text.replace(/\s+/g, ' ').trim()
    .replace(/([가-힣][.!?])(?=[가-힣])/g, '$1 ')
    .replace(/수 밖에(?=\s*없)/g, '수밖에')
    .replace(termPattern, word => recordVocabulary(record).includes(spacedTerms[word]) ? spacedTerms[word] : word);
  if (cue.start !== null && cue.start < 90 && record.title.includes('신문 읽어주는 시장')) {
    text = text.replace(/신문 읽어 준 시장(?=\s*시작)/g, '신문 읽어주는 시장');
  }
  return text;
}

const endsSentence = (line: string) => /[.!?…]["'”’)]*$/.test(line.trimEnd());

// Each original cue belongs to exactly one paragraph. Offsets map search hits
// back to their original timing, including hits that cross a cue boundary.
export function readingParagraphs(record: Broadcast): CaptionParagraph[] {
  const paragraphs: CaptionParagraph[] = [];
  const agendaStarts = new Set((record.agendas ?? []).map(a => a.start).filter(t => t !== null));
  let paragraph: CaptionParagraph | undefined;
  let previousLine = '';
  for (const [index, segment] of record.segments.entries()) {
    const previous = record.segments[index - 1];
    const line = readingCue(record, index).trim();
    const startsTurn = /^>>\s*/.test(line);
    const newTopic = segment.start !== null && segment.start !== previous?.start && agendaStarts.has(segment.start);
    const newHeading = segment.heading !== previous?.heading;
    const longPause = previous?.end !== undefined && segment.start !== null && segment.start - previous.end >= 8;
    const naturalBreak = paragraph && paragraph.text.length >= 150 && (startsTurn || endsSentence(previousLine));
    if (!paragraph || newTopic || newHeading || longPause || naturalBreak || paragraph.text.length >= 300) {
      paragraph = {first: index, last: index, text: '', offsets: []};
      paragraphs.push(paragraph);
    }
    if (paragraph.offsets.length) paragraph.text += startsTurn ? '\n' : ' ';
    paragraph.offsets.push(paragraph.text.length);
    // The source marker identifies a turn, without assigning it to a person.
    paragraph.text += startsTurn ? line.replace(/^>>\s*/, '— ') : line;
    paragraph.last = index;
    previousLine = line;
  }
  return paragraphs;
}

export function cueAtOffset(row: CaptionParagraph, offset: number): number {
  const next = row.offsets.findIndex(start => start > offset);
  return next < 0 ? row.last : row.first + Math.max(0, next - 1);
}
