import {copyFile} from 'node:fs/promises';

// A local snapshot remains readable when the live data endpoint is unavailable.
await copyFile(new URL('../data/archive.json', import.meta.url), new URL('../public/archive-seed.json', import.meta.url));
