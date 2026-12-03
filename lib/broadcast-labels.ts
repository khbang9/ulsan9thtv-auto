import { TOPICS, type Broadcast } from './archive-types';

const genericTerms = new Set([
  ...TOPICS, '울산', '시민', '시장', '방송', '관련', '설명', '소개', '의견', '발언', '계획', '구상',
  '입장', '방향', '필요성', '대응', '검토', '현장', '마무리', '논의', '주요', '이야기',
]);

function distinct(values: string[]) {
  const seen = new Set<string>();
  return values.map(value => value.trim()).filter(value => {
    const key = value.toLowerCase().replace(/\s+/g, ' ');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function headingText(value: string) {
  return value.replace(/^(?:시장 발언|진행자 안내|진행자·기자 연결)\s*[:：]\s*/, '').trim();
}

// For older records without editorial labels, use a heading only when its
// subject occurs in the actual paragraph. Keep the original heading intact.
function matchingHeading(paragraph: string, titles: string[]) {
  const text = paragraph.toLowerCase();
  let best = '';
  let bestScore = 0;
  for (const title of titles) {
    const words = distinct(title.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    const subjects = words.filter(word => word.length >= 2 && !genericTerms.has(word));
    const overlaps = subjects.filter(word => text.includes(word));
    if (!overlaps.length) continue;
    const score = overlaps.length * overlaps.length / subjects.length;
    if (score > bestScore) {
      best = title;
      bestScore = score;
    }
  }
  return best;
}

export function summaryLabels(record: Broadcast): string[] {
  const labels = record.summaryLabels;
  if (labels?.length === record.summary.length && labels.every(label => label.trim())) {
    return labels.map(label => label.trim());
  }
  const headings = distinct((record.agendas ?? []).map(agenda => headingText(agenda.title)));
  return record.summary.map(paragraph => matchingHeading(paragraph, headings));
}

export const keywordLimit = 16;

export function broadcastKeywords(record: Broadcast): string[] {
  const authored = distinct(record.keywords ?? []);
  if (authored.length) return authored.slice(0, keywordLimit);

  const headings = (record.agendas ?? []).map(agenda => headingText(agenda.title));
  const specificTopics = record.topics.filter(topic => !TOPICS.includes(topic));
  return distinct([...summaryLabels(record), ...headings, ...specificTopics])
    .filter(keyword => !TOPICS.includes(keyword))
    .slice(0, keywordLimit);
}
