import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REST_PARAMS, TWIML_ATTRS } from '../src/support.js';

const sdkRoot = path.join(path.dirname(createRequire(import.meta.url).resolve('twilio/package.json')), 'lib');
const read = (file: string) => readFileSync(path.join(sdkRoot, file), 'utf8');

const interfaceNames = (text: string, name: string): Set<string> => {
  const found = new Set<string>();
  for (const block of text.matchAll(new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\s*\\}`, 'g'))) {
    for (const property of block[1].matchAll(/^\s*"?([A-Za-z]+)"?\??:/gm)) found.add(property[1]);
  }
  return found;
};

const pascal = (value: string) => value[0].toUpperCase() + value.slice(1);
const listed = (spec: { supported: readonly string[]; known: readonly string[]; inert?: readonly string[] } | undefined) => new Set([...(spec?.supported ?? []), ...(spec?.known ?? []), ...(spec?.inert ?? [])]);

describe('support tables against the twilio package types', () => {
  const voice = read('twiml/VoiceResponse.d.ts');

  it.each(['Dial', 'Gather', 'Pause', 'Play', 'Record', 'Redirect', 'Reject', 'Say', 'Start', 'Transcription', 'Client', 'Conference', 'Number'])('lists every <%s> attribute the SDK knows', (element) => {
    const known = listed(TWIML_ATTRS[element]);
    const missing = [...interfaceNames(voice, `${element}Attributes`)].filter((name) => !known.has(name));
    expect(missing).toEqual([]);
  });

  it('has no TwiML attribute the SDK does not know, apart from the documented extras', () => {
    const extras: string[] = [];
    for (const element of ['Dial', 'Gather', 'Pause', 'Play', 'Record', 'Redirect', 'Reject', 'Say', 'Start', 'Transcription', 'Client', 'Conference', 'Number']) {
      const sdk = interfaceNames(voice, `${element}Attributes`);
      for (const name of listed(TWIML_ATTRS[element])) if (!sdk.has(name)) extras.push(`${element}.${name}`);
    }
    expect(extras).toEqual(['Conference.recordingTrack']);
  });

  const rest: [string, string, string][] = [
    ['Calls.create', 'rest/api/v2010/account/call.d.ts', 'CallListInstanceCreateOptions'],
    ['Calls.update', 'rest/api/v2010/account/call.d.ts', 'CallContextUpdateOptions'],
    ['Calls.Recordings.create', 'rest/api/v2010/account/call/recording.d.ts', 'RecordingListInstanceCreateOptions'],
    ['Recordings.update', 'rest/api/v2010/account/call/recording.d.ts', 'RecordingContextUpdateOptions'],
    ['Conferences.update', 'rest/api/v2010/account/conference.d.ts', 'ConferenceContextUpdateOptions'],
    ['Participants.update', 'rest/api/v2010/account/conference/participant.d.ts', 'ParticipantContextUpdateOptions'],
    ['IncomingPhoneNumbers.update', 'rest/api/v2010/account/incomingPhoneNumber.d.ts', 'IncomingPhoneNumberContextUpdateOptions'],
  ];

  it.each(rest)('lists every %s parameter the SDK knows and nothing it does not', (endpoint, file, iface) => {
    const sdk = new Set([...interfaceNames(read(file), iface)].map(pascal));
    const known = listed(REST_PARAMS[endpoint]);
    expect([...sdk].filter((name) => !known.has(name))).toEqual([]);
    expect([...known].filter((name) => !sdk.has(name))).toEqual([]);
  });
});
