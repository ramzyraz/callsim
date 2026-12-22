# Recording and transcription emulation

callsim fakes the Twilio recording and transcription callbacks and REST resources, so recording flows run without Twilio cost. **No real audio is captured.** Media files are placeholders (a short tone or silence).

## What starts a recording

| Source | How | `RecordingSource` |
| --- | --- | --- |
| `<Record>` | Voicemail: finishes after `delays.recordSeconds` | `RecordVerb` |
| `<Dial record="record-from-answer\|record-from-ringing[-dual]">` | Starts when the dialled `<Number>`/`<Client>` answers (or rings); stops when the dial ends | `DialVerb` |
| `<Conference record="record-from-start">` | Starts when the conference starts, stops when it ends | `Conference` |
| `POST /Calls/{CallSid}/Recordings` | Starts on a live call. Honours `RecordingChannels=dual`, `RecordingTrack`, `RecordingStatusCallback`, `RecordingStatusCallbackEvent`, `RecordingStatusCallbackMethod` | `StartCallRecordingAPI` |

`recordingStatusCallback`, `recordingStatusCallbackEvent` (space separated, default `completed`), `recordingStatusCallbackMethod` and `recordingTrack` are read from the TwiML attributes.

REST: `POST /Calls/{sid}/Recordings/{RE}` (`Status=paused|in-progress|stopped`), `GET /Calls/{sid}/Recordings`, `GET /Conferences/{sid}/Recordings`, `GET /Recordings` (filter `CallSid`, `ConferenceSid`), `GET /Recordings/{RE}.json`, `DELETE /Recordings/{RE}`.

## Callbacks

`RecordingStatusCallback` carries `AccountSid, CallSid, RecordingSid, RecordingUrl, RecordingStatus, RecordingDuration, RecordingChannels, RecordingSource, RecordingStartTime, RecordingTrack` (plus `ConferenceSid` for conference recordings, `ErrorCode` when failed). `in-progress` is sent only if listed in the event list. `completed` (or `absent` when listed) is sent after the recording stops and processes.

## Media

`RecordingUrl` points at callsim (`urlHost: 'sim'`, the default) so apps can download it with the account credentials. `GET .../Recordings/{RE}` and `.wav` return a WAV (8 kHz, mono or stereo for dual); `.mp3` returns silent MP3 frames; `.json` returns metadata. Files are capped at 2 seconds whatever `RecordingDuration` says. Set `urlHost: 'twilio'` to keep `https://api.twilio.com/...` URLs.

## Timing and failure controls

Settings (options, `/_callsim/config`, or the dashboard's Recording group):

| Setting | Effect |
| --- | --- |
| `recording.completedDelaySeconds` (default 1) | Time between stop and the completed callback. Real Twilio takes seconds; raise it to test slow processing. Scaled by `timeScale`. |
| `recording.outcome` | `completed` (default), `absent` or `failed` for every finished recording. |
| `recording.failureErrorCode` | `ErrorCode` on failed callbacks. **Placeholder, not verified against Twilio.** |
| `recording.mediaReadyDelaySeconds` (default 0) | The completed callback arrives first, but downloading the media returns 404 until this many seconds later (the "callback before media is ready" race). |
| `recording.mediaKind` | `tone` or `silence` for WAV. |
| `recording.urlHost` | `sim` or `twilio`. |

Callback faults use the normal fault injection with the labels `recording-status:in-progress`, `recording-status:completed`, `recording-status:absent`, `recording-status:failed`:

```ts
sim.injectFault({ match: { label: 'recording-status' }, action: { type: 'drop' }, times: 1 });          // never arrives
sim.injectFault({ match: { label: 'recording-status:completed' }, action: { type: 'duplicate' } });     // arrives twice
sim.injectFault({ match: { label: 'recording-status' }, action: { type: 'status', status: 500 } });     // app errors
sim.injectFault({ match: { label: 'recording-status' }, action: { type: 'delay', ms: 5000 } });         // arrives late
```

## Transcription

**Voicemail** (`<Start><Transcription statusCallbackUrl>` before `<Record>`): `transcription-started`, then one `transcription-content` with `transcription.text` and `transcription.confidence`.

**Live** (off by default, enable with `transcription.live: true`): `<Start><Transcription statusCallbackUrl name languageCode track partialResults>` sends `transcription-started` immediately, then a `transcription-content` line every `transcription.contentIntervalSeconds` while the call is connected (cycling `transcription.lines`, alternating `inbound_track` / `outbound_track` unless `track` is set; with `partialResults="true"` each line is preceded by a partial), and `transcription-stopped` when the call ends or `<Stop><Transcription/>` runs. With `partialResults="true"`, `transcription.interimResults` growing partials (`Final=false`) precede each final line. `transcription.callerSpeaks: false` simulates a silent caller: started and stopped, but no content. Live events also flow during a `<Record>` leg. Parameters: `AccountSid, CallSid, TranscriptionSid, TranscriptionEvent, Timestamp, SequenceId, LanguageCode, TranscriptionName, Track, Final, TranscriptionData`. Fault labels: `transcription:started`, `transcription:content`, `transcription:stopped` (and plain `transcription` for the voicemail flow).

## Not emulated

Real audio and transcription, Twilio Voice Intelligence (`/v2/Transcripts`), recording encryption, add-ons, `Recordings/{sid}/Transcriptions`, Twilio-side callback retries, billing. Exact `ErrorCode` values, when Twilio sends `absent`/`failed` callbacks, and processing delays are approximations until the contract tests (roadmap) compare them with real Twilio.
