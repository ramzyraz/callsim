import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildGlobal } from './global-build.mjs';

mkdirSync('dist/ui', { recursive: true });
cpSync('src/ui', 'dist/ui', { recursive: true });
writeFileSync('dist/ui/voice-sdk.global.js', buildGlobal(readFileSync('src/ui/voice-sdk.js', 'utf8')));
