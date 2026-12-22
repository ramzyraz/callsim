export function buildGlobal(source) {
  const body = source
    .replace(/^export default .*$/m, '')
    .replace(/^export (class|function|const) /gm, '$1 ')
    .replace('new URL(import.meta.url)', 'new URL(SCRIPT_SRC)');
  if (/\bimport\.meta\b|^export /m.test(body)) throw new Error('voice-sdk.global.js: unconverted module syntax');
  return `(function (root) {
  'use strict';
  var SCRIPT = typeof document !== 'undefined' && document.currentScript ? document.currentScript : null;
  var SCRIPT_SRC = SCRIPT && SCRIPT.src ? SCRIPT.src : '';
  if (SCRIPT && SCRIPT.dataset && SCRIPT.dataset.callsimUrl && !root.__CALLSIM_URL__) root.__CALLSIM_URL__ = SCRIPT.dataset.callsimUrl;
${body}
  root.Twilio = Object.assign(root.Twilio || {}, { Device: Device, Call: Call, TwilioError: TwilioError });
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : window);
`;
}
