// Run locally next to the ulsan-live-archive checkout. Pass its verified JSON and the destination data directory.
import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { publicArchive } from '../../ulsan-live-archive/netlify/archive-protocol.mjs';

const [snapshotFile, outputDirectory, ...extra] = process.argv.slice(2);
if (!snapshotFile || !outputDirectory || extra.length) {
  throw new Error('Usage: node scripts/seed-auto.mjs <verified-source.json> <output-data-directory>');
}

const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8'));
const archive = publicArchive(snapshot);

// The source protocol filters private records and replaces audit messages with public descriptions.
// Export only fields used by the public site, including within transcript and agenda objects.
const broadcastFields = [
  'id', 'title', 'displayTitle', 'date', 'videoId', 'sourceUrl', 'description', 'summary',
  'keywords', 'summaryLabels', 'topics', 'transcriptStatus', 'durationSeconds', 'publishedAt',
  'collectedAt', 'mayorPresent', 'speaker', 'sourceNote', 'startedAt', 'dateBasis',
];

function selectPublicFields(object, fields) {
  return Object.fromEntries(fields.filter(field => Object.hasOwn(object, field)).map(field => [field, object[field]]));
}

archive.broadcasts = archive.broadcasts.map(record => {
  const url = new URL(record.sourceUrl);
  if (!['www.youtube.com', 'youtube.com'].includes(url.host) || url.pathname !== '/watch' || url.searchParams.get('v') !== record.videoId) {
    throw new Error(`Unexpected YouTube source for ${record.id}`);
  }
  return {
    ...selectPublicFields(record, broadcastFields),
    sourceUrl: `https://www.youtube.com/watch?v=${record.videoId}`,
    segments: record.segments.map(cue => selectPublicFields(cue, ['start', 'end', 'text', 'readingText'])),
    agendas: record.agendas.map(agenda => ({
      ...selectPublicFields(agenda, ['title', 'topic', 'start', 'summary']),
      ...(agenda.excerpts && {excerpts: agenda.excerpts.map(excerpt => selectPublicFields(excerpt, ['start', 'text']))}),
    })),
  };
});

const contents = JSON.stringify(archive);
await mkdir(outputDirectory, { recursive: true });
const destination = path.resolve(outputDirectory, 'archive.json');
const temporary = path.join(path.dirname(destination), `.seed-${randomUUID()}.tmp`);
try {
  await writeFile(temporary, contents, { flag: 'wx' });
  try {
    // Publish the complete file atomically and preserve an archive that has already received updates.
    await link(temporary, destination);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await readFile(destination, 'utf8') !== contents) {
      throw new Error(`An archive already exists at ${destination}. Use an empty directory to export a new seed.`);
    }
  }
} finally {
  await rm(temporary, {force: true});
}
console.log(JSON.stringify({records: archive.broadcasts.length, runs: archive.runs.length, destination}));
