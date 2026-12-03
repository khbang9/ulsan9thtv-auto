import { timeLabel, type Agenda } from '../lib/archive-types';
import './agenda-excerpts.css';

type Props = {
  agenda: Agenda;
  onRead: (start: number) => void;
};

export default function AgendaExcerpts({ agenda, onRead }: Props) {
  if (!agenda.excerpts?.length) return null;
  return <div className="agenda-excerpts">{agenda.excerpts.map(passage => (
    <figure key={passage.start}>
      <figcaption>
        <button onClick={() => onRead(passage.start)} aria-label={'전문 자막 ' + timeLabel(passage.start) + '에서 읽기'}>
          방송 자막 · <time>{timeLabel(passage.start)}</time>
        </button>
      </figcaption>
      <blockquote>{passage.text}</blockquote>
    </figure>
  ))}</div>;
}
