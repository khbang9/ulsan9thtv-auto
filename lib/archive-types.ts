export type Segment = {start:number|null; end?:number; text:string; readingText?:string; heading?:string; timestampKnown?:boolean; speaker?:string};
export type Agenda = {
  title: string;
  topic: string;
  start: number | null;
  summary: string;
  detail?: string;
  excerpts?: {start: number; text: string}[];
};
export type Broadcast = {id:string;title:string;displayTitle?:string;date:string;videoId:string|null;sourceUrl:string;description:string;summary:string[];keywords?:string[];summaryLabels?:string[];topics:string[];segments:Segment[];agendas?:Agenda[];transcriptStatus:string;durationSeconds?:number;publishedAt?:string;collectedAt?:string};
export const CHANNEL_ID='UCwFcwmKmiwj69Btk0hvZF0g';
export const TOPICS=['AI·산업','재정·경제','행정·소통','도시·교통','교육·청년','생활·복지','문화·관광'];
export const timeLabel=(n:number)=> {const h=Math.floor(n/3600);return `${h?h+':':''}${String(Math.floor(n/60)%60).padStart(2,'0')}:${String(Math.floor(n%60)).padStart(2,'0')}`};
