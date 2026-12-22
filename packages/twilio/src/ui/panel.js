(() => {
  const STYLE = `
    :host { --bg:#0f1115; --panel:#171a21; --line:#262b36; --text:#e6e8ee; --muted:#8b93a7; --accent:#6ea8fe; --ok:#3fb950; --warn:#d29922; --bad:#f85149; --chip:#222735;
      display:block; color:var(--text); font:13px/1.45 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif; box-sizing:border-box; }
    @media (prefers-color-scheme: light) { :host { --bg:#f4f5f7; --panel:#ffffff; --line:#dfe3ea; --text:#1b1f27; --muted:#5d667a; --accent:#0b62d6; --chip:#eef1f6; } }
    :host([theme="dark"]) { --bg:#0f1115; --panel:#171a21; --line:#262b36; --text:#e6e8ee; --muted:#8b93a7; --accent:#6ea8fe; --chip:#222735; }
    :host([theme="light"]) { --bg:#f4f5f7; --panel:#ffffff; --line:#dfe3ea; --text:#1b1f27; --muted:#5d667a; --accent:#0b62d6; --chip:#eef1f6; }
    * { box-sizing:border-box; }
    .root { background:var(--bg); height:100%; min-height:0; display:flex; flex-direction:column; padding:12px; gap:12px; overflow:hidden; }
    header { display:flex; align-items:center; gap:10px; }
    header h1 { font-size:15px; margin:0; font-weight:650; letter-spacing:.2px; }
    .dot { width:9px; height:9px; border-radius:50%; background:var(--bad); }
    .dot.live { background:var(--ok); box-shadow:0 0 0 3px color-mix(in srgb,var(--ok) 25%,transparent); }
    .spacer { flex:1; }
    .stats { color:var(--muted); font-size:12px; }
    .grid { display:grid; grid-template-columns: minmax(300px,1fr) minmax(300px,1fr) minmax(360px,1.3fr); gap:12px; flex:1; min-height:0; }
    @media (max-width: 1100px) { .grid { grid-template-columns: 1fr; overflow:auto; } }
    .col { display:flex; flex-direction:column; gap:12px; min-height:0; min-width:0; }
    section { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:10px 12px; min-height:0; display:flex; flex-direction:column; }
    section > h2 { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); margin:0 0 8px; font-weight:600; display:flex; align-items:center; gap:8px; }
    section > h2 .count { background:var(--chip); border-radius:9px; padding:0 7px; font-size:11px; }
    .scroll { overflow:auto; min-height:0; flex:1; }
    .empty { color:var(--muted); padding:6px 0; }
    .row { display:flex; align-items:center; gap:8px; padding:6px 0; border-top:1px solid var(--line); }
    .row:first-child { border-top:0; }
    .row .grow { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
    .muted { color:var(--muted); }
    .chip { background:var(--chip); border-radius:9px; padding:1px 8px; font-size:11px; white-space:nowrap; }
    .chip.ringing, .chip.queued, .chip.initiated { color:var(--warn); }
    .chip.in-progress { color:var(--ok); }
    .chip.busy, .chip.failed, .chip.no-answer, .chip.canceled { color:var(--bad); }
    .chip.completed { color:var(--muted); }
    button { background:var(--chip); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:3px 9px; font:inherit; cursor:pointer; }
    button:hover { border-color:var(--accent); }
    button.primary { background:var(--accent); color:#fff; border-color:var(--accent); }
    button.danger:hover { border-color:var(--bad); color:var(--bad); }
    button:disabled { opacity:.4; cursor:default; }
    input, select { background:var(--bg); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:4px 7px; font:inherit; min-width:0; }
    input:focus, select:focus { outline:1px solid var(--accent); }
    .form { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:8px; }
    .form input { flex:1; min-width:90px; }
    .phone { border:1px solid var(--line); border-radius:8px; padding:8px; margin-bottom:8px; }
    .phone.ringing { border-color:var(--warn); box-shadow:0 0 0 2px color-mix(in srgb,var(--warn) 25%,transparent); animation:pulse 1.2s infinite; }
    .phone.active { border-color:var(--ok); }
    @keyframes pulse { 50% { box-shadow:0 0 0 5px color-mix(in srgb,var(--warn) 10%,transparent); } }
    .phone .top { display:flex; align-items:center; gap:8px; }
    .phone .actions { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
    .filters { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px; }
    .filters label { display:flex; align-items:center; gap:4px; color:var(--muted); font-size:12px; cursor:pointer; }
    .tl-row { padding:3px 0; border-top:1px solid var(--line); cursor:default; }
    .tl-row:first-child { border-top:0; }
    .tl-row .head { display:flex; gap:8px; }
    .tl-row .t { color:var(--muted); width:54px; text-align:right; flex:none; }
    .tl-row .type { width:62px; flex:none; font-weight:600; }
    .tl-row .msg { flex:1; min-width:0; word-break:break-word; }
    .tl-row.has-detail { cursor:pointer; }
    .tl-row pre { margin:4px 0 4px 124px; padding:6px 8px; background:var(--bg); border:1px solid var(--line); border-radius:6px; overflow:auto; max-height:220px; white-space:pre-wrap; word-break:break-word; }
    .type.call { color:#6ea8fe; } .type.conf { color:#c297ff; } .type.webhook { color:#56d4dd; } .type.rest { color:#8b93a7; }
    .type.twiml { color:#e3b341; } .type.phone { color:#3fb950; } .type.caller { color:#3fb950; } .type.fault { color:var(--bad); }
    .type.warn { color:var(--warn); } .type.error { color:var(--bad); }

    :host([mode="compact"]) { width:100%; max-width:380px; }
    :host([mode="compact"]) .root { height:auto; padding:0; background:transparent; overflow:visible; }
    :host([floating]) { position:fixed; right:16px; bottom:16px; width:360px; z-index:2147482000; }
    .mini { background:var(--panel); border:1px solid var(--line); border-radius:12px; box-shadow:0 6px 24px rgba(0,0,0,.28); overflow:hidden; }
    .mini .bar { display:flex; align-items:center; gap:8px; padding:8px 10px; border-bottom:1px solid var(--line); }
    .mini .bar strong { font-size:13px; }
    .mini .sum { color:var(--muted); font-size:12px; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .mini .sum b { color:var(--text); font-weight:600; }
    .mini .sum .hot { color:var(--warn); }
    .iconbtn { padding:1px 7px; line-height:1.4; }
    .mini .sec { padding:6px 10px; border-bottom:1px solid var(--line); }
    .mini .sec:last-child { border-bottom:0; }
    .mini .sec > .label { font-size:10.5px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); margin-bottom:3px; }
    .mini .line { display:flex; align-items:center; gap:6px; padding:3px 0; min-height:26px; }
    .mini .line .grow { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .mini .line.ringing { animation:pulse 1.2s infinite; border-radius:6px; }
    .mini button { padding:2px 8px; font-size:12px; }
    .mini input { padding:3px 6px; font-size:12px; }
    .mini .dial { display:flex; gap:6px; }
    .mini .dial input { flex:1; }
    .mini .dial select { max-width:120px; font-size:12px; padding:3px 4px; }
    .mini .foot { display:flex; align-items:center; gap:8px; color:var(--muted); font-size:11.5px; }
    .mini .foot .tick { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:ui-monospace,Menlo,monospace; }
    .mini .badge { background:var(--chip); border-radius:9px; padding:0 7px; white-space:nowrap; }
    .mini .badge.bad { color:var(--bad); }
    .mini .badge.warn { color:var(--warn); }
    .pill { display:flex; align-items:center; gap:8px; background:var(--panel); border:1px solid var(--line); border-radius:999px; padding:6px 12px; cursor:pointer; box-shadow:0 6px 24px rgba(0,0,0,.28); width:max-content; margin-left:auto; color:var(--text); font:inherit; }
    .pill.hot { border-color:var(--warn); animation:pulse 1.2s infinite; }
    .overlay { position:fixed; inset:0; background:rgba(0,0,0,.55); z-index:2147483000; display:flex; align-items:center; justify-content:center; }
    .sheet { background:var(--bg); border:1px solid var(--line); border-radius:12px; width:min(1400px,calc(100vw - 32px)); height:calc(100vh - 32px); display:flex; flex-direction:column; padding:12px; gap:12px; overflow:hidden; box-shadow:0 20px 60px rgba(0,0,0,.5); }
    .sheet > .grid, .sheet > .settings { flex:1; min-height:0; }
    .err { color:var(--bad); margin-top:6px; }
    .tabs { display:flex; gap:4px; margin-left:12px; }
    .tabs button { border-radius:6px; }
    .tabs button.on { background:var(--accent); color:#fff; border-color:var(--accent); }
    .settings { display:grid; grid-template-columns: minmax(320px,1.2fr) minmax(300px,1fr) minmax(300px,1fr); gap:12px; flex:1; min-height:0; }
    @media (max-width: 1100px) { .settings { grid-template-columns: 1fr; overflow:auto; } }
    .group { margin-bottom:12px; }
    .group > h3 { font-size:12px; margin:0 0 4px; color:var(--accent); font-weight:600; }
    .field { display:grid; grid-template-columns: 1fr 1fr; gap:4px 10px; align-items:center; padding:5px 0; border-top:1px solid var(--line); }
    .field:first-of-type { border-top:0; }
    .field label { font-weight:500; }
    .field .help { grid-column:1 / -1; color:var(--muted); font-size:11.5px; }
    .field .bad { grid-column:1 / -1; color:var(--bad); font-size:11.5px; }
    .field input[type=checkbox] { justify-self:start; width:16px; height:16px; }
    .field input, .field select, .field textarea { width:100%; }
    textarea { background:var(--bg); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:6px 8px; font:12px ui-monospace,Menlo,monospace; resize:vertical; width:100%; min-height:70px; }
    .editor { border:1px solid var(--line); border-radius:8px; padding:8px; margin-bottom:8px; }
    .editor .top { display:flex; align-items:center; gap:8px; margin-bottom:6px; }
    .toast { color:var(--ok); font-size:12px; margin-left:8px; }
  `;

  const h = (tag, props, ...children) => {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (key === 'value') el.value = value;
        else el.setAttribute(key, value === true ? '' : String(value));
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  };

  const formatSeconds = (value) => (Array.isArray(value) ? `${value[0]}-${value[1]}` : value === null || value === undefined ? '' : String(value));
  const parseSeconds = (text) => {
    const trimmed = String(text).trim();
    if (trimmed === '') return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    const range = trimmed.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
    if (range && Number(range[1]) <= Number(range[2])) return [Number(range[1]), Number(range[2])];
    return undefined;
  };

  const short = (sid) => (sid ? `${sid.slice(0, 10)}…` : '');

  class CallsimPanel extends HTMLElement {
    static get observedAttributes() { return ['src']; }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this.state = { maximized: false, collapsed: false, tab: 'live', config: null, fieldErrors: {}, toast: '', exportText: '', snapshot: null, entries: [], live: false, error: '', hidden: new Set(['rest']), expanded: new Set(), paused: false };
      this.draft = { from: '+15550009001', to: '', patience: '', number: '', voiceUrl: '', phoneId: '', faultLabel: '', faultUrl: '', faultAction: 'status', faultValue: '503', faultTimes: '' };
      this.focusKey = null;
    }

    get base() {
      const src = this.getAttribute('src') || (location.protocol.startsWith('http') ? location.origin : 'http://127.0.0.1:4010');
      return src.replace(/\/+$/, '');
    }

    connectedCallback() {
      if (this.hasAttribute('collapsed')) this.state.collapsed = true;
      const style = document.createElement('style');
      style.textContent = STYLE;
      this.root = h('div', { class: 'root' });
      this.shadowRoot.append(style, this.root);
      this.connect();
      this.render();
    }

    disconnectedCallback() {
      this.source?.close();
    }

    attributeChangedCallback() {
      if (this.isConnected) this.connect();
    }

    connect() {
      this.source?.close();
      this.state.entries = [];
      this.source = new EventSource(`${this.base}/_callsim/events`);
      this.source.onopen = () => { this.state.live = true; this.state.error = ''; this.render(); };
      this.source.onerror = () => { this.state.live = false; this.state.error = `Cannot reach ${this.base}`; this.render(); };
      this.source.addEventListener('entry', (event) => {
        this.state.entries.push(JSON.parse(event.data));
        if (this.state.entries.length > 1500) this.state.entries.splice(0, 300);
        this.scheduleRender();
      });
      this.source.addEventListener('snapshot', (event) => { this.state.snapshot = JSON.parse(event.data); this.scheduleRender(); });
      this.source.addEventListener('reset', () => { this.state.entries = []; this.state.expanded.clear(); this.scheduleRender(); });
    }

    scheduleRender() {
      if (this.raf || this.state.tab === 'settings') return;
      this.raf = setTimeout(() => { this.raf = null; this.render(); }, 120);
    }

    async control(method, path, body) {
      try {
        const response = await fetch(`${this.base}/_callsim${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const json = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) throw new Error(json?.error || `${method} ${path} → ${response.status}`);
        this.state.error = '';
        return json;
      } catch (err) {
        this.state.error = err.message;
        this.render();
        return null;
      }
    }

    field(key, props = {}) {
      return h('input', { ...props, value: this.draft[key], onInput: (e) => { this.draft[key] = e.target.value; }, 'data-key': key });
    }

    render() {
      const active = this.shadowRoot.activeElement;
      const activeKey = active?.getAttribute?.('data-key');
      const selection = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
      const scrollers = [...this.root.querySelectorAll('.scroll')].map((el) => [el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop < 40]);
      const snap = this.state.snapshot;
      const children = [
        h('header', null,
          h('span', { class: `dot ${this.state.live ? 'live' : ''}` }),
          h('h1', null, 'callsim'),
          h('span', { class: 'muted mono' }, this.base),
          h('div', { class: 'tabs' },
            h('button', { class: this.state.tab === 'live' ? 'on' : '', onClick: () => this.setTab('live') }, 'Live'),
            h('button', { class: this.state.tab === 'settings' ? 'on' : '', onClick: () => this.setTab('settings') }, 'Settings')),
          h('span', { class: 'spacer' }),
          snap ? h('span', { class: 'stats' }, `${snap.calls.length} calls · ${snap.conferences.length} conferences · webhooks ${snap.webhooks.sent} sent, ${snap.webhooks.failed} failed`) : null,
          h('button', { class: 'danger', onClick: () => this.control('POST', '/reset') }, 'Reset'),
          this.isCompact() && this.state.maximized ? h('button', { onClick: () => { this.state.maximized = false; this.render(); } }, 'Close') : null),
        this.state.error ? h('div', { class: 'err' }, this.state.error) : null,
        this.state.tab === 'settings' ? this.settingsView(snap) : h('div', { class: 'grid' },
          h('div', { class: 'col' }, this.callsSection(snap), this.conferencesSection(snap)),
          h('div', { class: 'col' }, this.phonesSection(snap), this.dialSection(snap), this.faultsSection(snap)),
          h('div', { class: 'col' }, this.timelineSection())),
      ];
      const full = children.filter(Boolean);
      if (this.isCompact()) {
        const nodes = [this.state.collapsed ? this.pillView(snap) : this.compactView(snap)];
        if (this.state.maximized) {
          nodes.push(h('div', { class: 'overlay', onClick: (e) => { if (e.target.classList.contains('overlay')) { this.state.maximized = false; this.render(); } } }, h('div', { class: 'sheet' }, ...full)));
        }
        this.root.replaceChildren(...nodes);
      } else this.root.replaceChildren(...full);
      [...this.root.querySelectorAll('.scroll')].forEach((el, i) => {
        const saved = scrollers[i];
        if (!saved) return;
        el.scrollTop = el.dataset.follow === 'true' && saved[1] ? el.scrollHeight : saved[0];
      });
      if (activeKey) {
        const next = this.root.querySelector(`[data-key="${activeKey}"]`);
        if (next) { next.focus(); if (selection && next.setSelectionRange) try { next.setSelectionRange(...selection); } catch {} }
      }
    }



    isCompact() {
      return this.getAttribute('mode') === 'compact';
    }

    stats(snap) {
      const calls = snap?.calls ?? [];
      const live = calls.filter((c) => !['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(c.status));
      const ringing = (snap?.phones ?? []).filter((p) => p.ringing.length > 0).length;
      const callerSids = this.callerSids(snap);
      return { live: live.filter((c) => c.status === 'in-progress' && callerSids.has(c.sid)).length, ringing, liveCalls: live };
    }

    pillView(snap) {
      const { live, ringing } = this.stats(snap);
      return h('button', { class: `pill ${ringing ? 'hot' : ''}`, onClick: () => { this.state.collapsed = false; this.render(); } },
        h('span', { class: `dot ${this.state.live ? 'live' : ''}` }), h('strong', null, 'callsim'),
        ringing ? h('span', { class: 'badge warn' }, `${ringing} ringing`) : live ? h('span', { class: 'badge' }, `${live} on call`) : null);
    }

    compactView(snap) {
      const { live, ringing, liveCalls } = this.stats(snap);
      const phones = snap?.phones ?? [];
      const shownPhones = phones.slice(0, 4);
      const numbers = snap?.numbers ?? [];
      if (!this.draft.to && numbers[0]) this.draft.to = numbers[0].number;
      const callerSids = this.callerSids(snap);
      const recent = (snap?.calls ?? []).filter((c) => callerSids.has(c.sid)).slice(-3).reverse();
      const last = this.state.entries[this.state.entries.length - 1];
      const faults = snap?.faults?.length ?? 0;
      const failed = snap?.webhooks?.failed ?? 0;
      return h('div', { class: 'mini' },
        h('div', { class: 'bar' },
          h('span', { class: `dot ${this.state.live ? 'live' : ''}` }), h('strong', null, 'callsim'),
          h('span', { class: 'sum' }, this.state.live ? [h('b', null, live), ' on call · ', h('b', { class: ringing ? 'hot' : '' }, ringing), ' ringing'] : 'not connected'),
          this.hasAttribute('floating') ? h('button', { class: 'iconbtn', title: 'Collapse', onClick: () => { this.state.collapsed = true; this.render(); } }, '–') : null,
          h('button', { class: 'iconbtn', title: 'Expand', onClick: () => { this.state.maximized = true; this.render(); } }, '⤢')),
        this.state.error ? h('div', { class: 'sec err' }, this.state.error) : null,
        h('div', { class: 'sec' }, h('div', { class: 'label' }, 'Phones'),
          phones.length === 0 ? h('div', { class: 'muted' }, 'No phones yet. Expand to add one.') : null,
          shownPhones.map((phone) => {
            const isRinging = phone.ringing.length > 0;
            return h('div', { class: `line ${isRinging ? 'ringing' : ''}` },
              h('span', { class: `chip ${isRinging ? 'ringing' : phone.activeCallSid ? 'in-progress' : ''}` }, isRinging ? 'ringing' : phone.activeCallSid ? 'on call' : phone.behavior),
              h('span', { class: 'grow' }, phone.name),
              isRinging ? [h('button', { class: 'primary', onClick: () => this.control('POST', `/phones/${phone.identity}/answer`, {}) }, 'Answer'), h('button', { onClick: () => this.control('POST', `/phones/${phone.identity}/decline`, {}) }, 'Decline')] : null,
              phone.activeCallSid ? h('button', { class: 'danger', onClick: () => this.control('POST', `/phones/${phone.identity}/hangup`, {}) }, 'Hang up') : null);
          }),
          phones.length > 4 ? h('div', { class: 'muted' }, `+${phones.length - 4} more (expand)`) : null),
        h('div', { class: 'sec' }, h('div', { class: 'label' }, 'Calls'),
          recent.length === 0 ? h('div', { class: 'muted' }, 'No calls yet') : null,
          recent.map((call) => h('div', { class: 'line' },
            h('span', { class: `chip ${call.status}` }, call.status), h('span', { class: 'grow' }, call.who), h('span', { class: 'muted mono' }, `${call.seconds}s`),
            callerSids.has(call.sid) && liveCalls.includes(call) ? h('button', { class: 'danger', onClick: () => this.control('POST', `/callers/${call.sid}/hangup`) }, 'End') : null))),
        h('div', { class: 'sec' },
          h('div', { class: 'dial' },
            this.field('from', { placeholder: 'caller number' }),
            h('select', { onChange: (e) => { this.draft.to = e.target.value; } }, numbers.map((n) => h('option', { value: n.number, selected: n.number === this.draft.to }, n.number)), numbers.length === 0 ? h('option', { value: '' }, 'no numbers') : null),
            h('button', { class: 'primary', disabled: !this.draft.to, onClick: () => this.control('POST', '/dial', { from: this.draft.from, to: this.draft.to }) }, 'Dial'))),
        h('div', { class: 'sec foot' },
          h('span', { class: 'tick', title: last?.message ?? '' }, last ? last.message : 'Waiting for activity…'),
          faults ? h('span', { class: 'badge warn', title: 'Active failure injections' }, `⚠ ${faults} fault${faults === 1 ? '' : 's'}`) : null,
          failed ? h('span', { class: 'badge bad', title: 'Failed webhooks' }, `${failed} failed`) : null));
    }

    async setTab(tab) {
      this.state.tab = tab;
      if (tab === 'settings') await this.loadConfig();
      this.render();
    }

    async loadConfig() {
      const config = await this.control('GET', '/config');
      if (config) this.state.config = config;
    }

    flash(text) {
      this.state.toast = text;
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => { this.state.toast = ''; if (this.state.tab === 'settings') this.render(); }, 2000);
    }

    async saveSetting(path, value) {
      const result = await this.control('POST', '/config', { values: { [path]: value } });
      if (result) { this.state.fieldErrors[path] = ''; this.state.config.values = result.values; this.flash(`Saved ${path}`); }
      this.render();
    }

    async saveSettingRaw(path, raw, spec) {
      let value = raw;
      if (spec.type === 'number') value = raw === '' ? NaN : Number(raw);
      else if (spec.type === 'seconds') value = parseSeconds(raw);
      else if (spec.type === 'json') { try { value = JSON.parse(raw); } catch { this.state.fieldErrors[path] = 'not valid JSON'; this.render(); return; } }
      if (spec.type === 'number' && Number.isNaN(value)) { this.state.fieldErrors[path] = 'must be a number'; this.render(); return; }
      if (spec.type === 'seconds' && value === undefined) { this.state.fieldErrors[path] = 'use a number or a range like 2-5'; this.render(); return; }
      if (spec.type === 'seconds' && value === null) { this.state.fieldErrors[path] = 'a value is required'; this.render(); return; }
      const response = await fetch(`${this.base}/_callsim/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { [path]: value } }) }).catch(() => null);
      if (!response) { this.state.error = `Cannot reach ${this.base}`; this.render(); return; }
      const json = await response.json().catch(() => ({}));
      if (!response.ok) this.state.fieldErrors[path] = json.errors?.[path] || 'rejected';
      else { this.state.fieldErrors[path] = ''; this.state.config.values = json.values; this.flash(`Saved ${spec.label}`); }
      this.render();
    }

    settingControl(spec) {
      const current = this.state.config.values[spec.path];
      const error = this.state.fieldErrors[spec.path];
      let input;
      if (spec.type === 'boolean') input = h('input', { type: 'checkbox', checked: !!current, onChange: (e) => this.saveSetting(spec.path, e.target.checked) });
      else if (spec.type === 'select') input = h('select', { onChange: (e) => this.saveSetting(spec.path, e.target.value) }, spec.options.map((o) => h('option', { value: o, selected: o === current }, o)));
      else if (spec.type === 'json') input = h('textarea', { rows: 3, onChange: (e) => this.saveSettingRaw(spec.path, e.target.value, spec) }, JSON.stringify(current, null, 2));
      else input = h('input', { type: spec.type === 'secret' ? 'password' : 'text', value: spec.type === 'seconds' ? formatSeconds(current) : (current ?? ''), onChange: (e) => this.saveSettingRaw(spec.path, e.target.value, spec) });
      return h('div', { class: 'field' }, h('label', null, spec.label), input, spec.help ? h('div', { class: 'help' }, spec.help) : null, error ? h('div', { class: 'bad' }, error) : null);
    }

    async savePhone(identity, patch) {
      await this.control('POST', `/phones/${encodeURIComponent(identity)}`, patch);
      this.flash(`Saved phone ${identity}`);
      await this.refreshSnapshot();
    }

    async refreshSnapshot() {
      const snap = await this.control('GET', '/snapshot');
      if (snap) this.state.snapshot = snap;
      this.render();
    }

    secondsField(label, value, onSave, help) {
      return h('div', { class: 'field' }, h('label', null, label), h('input', { type: 'text', value: formatSeconds(value), placeholder: 'e.g. 3 or 2-5', onChange: (e) => {
        const parsed = parseSeconds(e.target.value);
        if (parsed === undefined) { this.state.error = `${label}: use a number or a range like 2-5`; this.render(); return; }
        this.state.error = '';
        onSave(parsed);
      } }), help ? h('div', { class: 'help' }, help) : null);
    }

    phoneEditor(phone) {
      const settings = phone.settings || {};
      return h('div', { class: 'editor' },
        h('div', { class: 'top' }, h('strong', null, `client:${phone.identity}`), h('span', { class: 'spacer' }),
          h('button', { class: 'danger', onClick: async () => { await this.control('DELETE', `/phones/${encodeURIComponent(phone.identity)}`); this.flash(`Removed ${phone.identity}`); await this.refreshSnapshot(); } }, 'Delete')),
        h('div', { class: 'field' }, h('label', null, 'Display name'), h('input', { type: 'text', value: settings.name ?? '', placeholder: phone.identity, onChange: (e) => this.savePhone(phone.identity, { name: e.target.value || undefined }) })),
        h('div', { class: 'field' }, h('label', null, 'Behaviour'), h('select', { onChange: (e) => this.savePhone(phone.identity, { behavior: e.target.value }) }, ['answer', 'decline', 'ignore', 'random'].map((b) => h('option', { value: b, selected: b === (settings.behavior ?? 'answer') }, b)))),
        this.secondsField('Answer after (s)', settings.answerAfterSeconds, (v) => this.savePhone(phone.identity, { answerAfterSeconds: v }), 'Delay before an answering phone picks up. Range = random in between.'),
        this.secondsField('Decline after (s)', settings.declineAfterSeconds, (v) => this.savePhone(phone.identity, { declineAfterSeconds: v })),
        this.secondsField('Talk for (s)', settings.talkSeconds, (v) => this.savePhone(phone.identity, { talkSeconds: v }), 'Hang up by itself after this long. Empty = stays on the call.'));
    }

    numberEditor(n) {
      const save = async (patch) => { await this.control('POST', '/numbers', { number: n.number, ...patch }); this.flash(`Saved ${n.number}`); await this.refreshSnapshot(); };
      return h('div', { class: 'editor' },
        h('div', { class: 'top' }, h('strong', { class: 'mono' }, n.number), h('span', { class: 'spacer' }),
          h('button', { class: 'danger', onClick: async () => { await this.control('DELETE', `/numbers/${encodeURIComponent(n.number)}`); await this.refreshSnapshot(); } }, 'Delete')),
        h('div', { class: 'field' }, h('label', null, 'Voice URL'), h('input', { type: 'text', value: n.voiceUrl ?? '', onChange: (e) => save({ voiceUrl: e.target.value || null }) })),
        h('div', { class: 'field' }, h('label', null, 'Voice method'), h('select', { onChange: (e) => save({ voiceMethod: e.target.value }) }, ['POST', 'GET'].map((m) => h('option', { value: m, selected: m === (n.voiceMethod || 'POST') }, m)))),
        h('div', { class: 'field' }, h('label', null, 'SMS URL'), h('input', { type: 'text', value: n.smsUrl ?? '', onChange: (e) => save({ smsUrl: e.target.value || null }) })));
    }

    settingsView(snap) {
      const config = this.state.config;
      if (!config) return h('div', { class: 'empty' }, 'Loading settings…');
      const groups = [...new Set(config.fields.map((f) => f.group))];
      const phones = snap?.phones ?? [];
      const numbers = snap?.numbers ?? [];
      return h('div', { class: 'settings' },
        h('section', null,
          h('h2', null, 'Runtime settings', h('span', { class: 'toast' }, this.state.toast)),
          h('div', { class: 'muted', style: 'margin-bottom:8px' }, `Applied live. Listening on ${config.readonly.url}.`),
          h('div', { class: 'scroll' }, groups.map((group) => h('div', { class: 'group' }, h('h3', null, group), config.fields.filter((f) => f.group === group).map((f) => this.settingControl(f)))))),
        h('section', null,
          h('h2', null, 'Phones', h('span', { class: 'count' }, phones.length)),
          h('div', { class: 'scroll' },
            phones.length === 0 ? h('div', { class: 'empty' }, 'No phones yet.') : phones.map((p) => this.phoneEditor(p)),
            h('div', { class: 'form' }, this.field('phoneId', { placeholder: 'new phone id' }),
              h('button', { class: 'primary', onClick: async () => { const id = this.draft.phoneId.trim(); if (id) { await this.control('POST', `/phones/${encodeURIComponent(id)}`, { behavior: 'answer', answerAfterSeconds: 3 }); this.draft.phoneId = ''; await this.refreshSnapshot(); } } }, 'Add phone')))),
        h('section', null,
          h('h2', null, 'Numbers', h('span', { class: 'count' }, numbers.length)),
          h('div', { class: 'scroll' },
            numbers.length === 0 ? h('div', { class: 'empty' }, 'No numbers yet.') : numbers.map((n) => this.numberEditor(n)),
            h('div', { class: 'form' }, this.field('number', { placeholder: '+1555…' }), this.field('voiceUrl', { placeholder: 'voice URL' }),
              h('button', { class: 'primary', onClick: async () => { if (this.draft.number && this.draft.voiceUrl) { await this.control('POST', '/numbers', { number: this.draft.number, voiceUrl: this.draft.voiceUrl }); this.draft.number = ''; this.draft.voiceUrl = ''; await this.refreshSnapshot(); } } }, 'Add number')),
            h('h2', { style: 'margin-top:14px' }, 'Import / export'),
            h('div', { class: 'muted', style: 'margin-bottom:6px' }, 'Same format as the CLI --config file.'),
            h('textarea', { rows: 9, placeholder: 'Export to see the current config, or paste one here and Import.', onInput: (e) => { this.state.exportText = e.target.value; } }, this.state.exportText),
            h('div', { class: 'form' },
              h('button', { onClick: async () => { const data = await this.control('GET', '/config/export'); if (data) { this.state.exportText = JSON.stringify(data, null, 2); this.render(); } } }, 'Export current'),
              h('button', { onClick: () => { const blob = new Blob([this.state.exportText || '{}'], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'callsim.json'; a.click(); URL.revokeObjectURL(a.href); } }, 'Download'),
              h('button', { class: 'primary', onClick: async () => {
                let parsed; try { parsed = JSON.parse(this.state.exportText); } catch { this.state.error = 'Import: not valid JSON'; this.render(); return; }
                const response = await fetch(`${this.base}/_callsim/config/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed) }).catch(() => null);
                const json = response ? await response.json().catch(() => ({})) : {};
                this.state.error = response && response.ok ? '' : `Import failed: ${JSON.stringify(json.errors ?? 'unreachable')}`;
                if (response && response.ok) { this.flash('Imported'); await this.loadConfig(); await this.refreshSnapshot(); } else this.render();
              } }, 'Import'))))
      );
    }

    callsSection(snap) {
      const calls = snap?.calls ?? [];
      return h('section', { style: 'flex:2' },
        h('h2', null, 'Calls', h('span', { class: 'count' }, calls.length)),
        h('div', { class: 'scroll' },
          calls.length === 0 ? h('div', { class: 'empty' }, 'No calls yet. Dial one, or point your app at this simulator.') :
            [...calls].reverse().map((call) => h('div', { class: 'row' },
              h('span', { class: `chip ${call.status}` }, call.status),
              h('span', { class: 'grow' }, call.who, call.conference ? h('span', { class: 'muted' }, ` · ${call.conference}`) : null, call.hold ? h('span', { class: 'chip' }, 'hold') : null, call.waiting ? h('span', { class: 'chip' }, 'waiting') : null),
              h('span', { class: 'muted mono' }, short(call.sid)),
              h('span', { class: 'muted mono' }, `${call.seconds}s`),
              !['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(call.status) && this.callerSids(snap).has(call.sid)
                ? h('button', { class: 'danger', onClick: () => this.control('POST', `/callers/${call.sid}/hangup`) }, 'Hang up') : null))));
    }

    callerSids(snap) {
      return new Set((snap?.callers ?? []).map((caller) => caller.callSid));
    }

    conferencesSection(snap) {
      const conferences = snap?.conferences ?? [];
      return h('section', { style: 'flex:1' },
        h('h2', null, 'Conferences', h('span', { class: 'count' }, conferences.length)),
        h('div', { class: 'scroll' },
          conferences.length === 0 ? h('div', { class: 'empty' }, 'None') :
            [...conferences].reverse().map((conf) => h('div', { class: 'row' },
              h('span', { class: `chip ${conf.status === 'in-progress' ? 'in-progress' : conf.status}` }, conf.status),
              h('span', { class: 'grow' }, conf.name),
              h('span', { class: 'muted' }, conf.participants.join(', ') || 'empty')))));
    }

    phonesSection(snap) {
      const phones = snap?.phones ?? [];
      return h('section', null,
        h('h2', null, 'Simulated phones', h('span', { class: 'count' }, phones.length)),
        phones.length === 0 ? h('div', { class: 'empty' }, 'No phones. Add one below; legs to client:<id> will ring it.') : null,
        phones.map((phone) => {
          const ringing = phone.ringing.length > 0;
          return h('div', { class: `phone ${ringing ? 'ringing' : ''} ${phone.activeCallSid ? 'active' : ''}` },
            h('div', { class: 'top' },
              h('strong', null, phone.name === phone.identity ? phone.identity : `${phone.name}`), h('span', { class: 'muted mono' }, `client:${phone.identity}`),
              h('span', { class: 'spacer' }),
              h('select', { onChange: (e) => this.control('POST', `/phones/${phone.identity}`, { behavior: e.target.value }) },
                ['answer', 'decline', 'ignore', 'random'].map((b) => h('option', { value: b, selected: b === phone.behavior }, b)))),
            ringing ? h('div', { class: 'muted', style: 'margin-top:6px' }, `Ringing from ${phone.ringing[0].from}`) : null,
            phone.activeCallSid ? h('div', { class: 'muted', style: 'margin-top:6px' }, `On call ${short(phone.activeCallSid)}`) : null,
            h('div', { class: 'actions' },
              h('button', { class: ringing ? 'primary' : '', disabled: !ringing, onClick: () => this.control('POST', `/phones/${phone.identity}/answer`, {}) }, 'Answer'),
              h('button', { disabled: !ringing, onClick: () => this.control('POST', `/phones/${phone.identity}/decline`, {}) }, 'Decline'),
              h('button', { class: 'danger', disabled: !phone.activeCallSid, onClick: () => this.control('POST', `/phones/${phone.identity}/hangup`, {}) }, 'Hang up')));
        }),
        h('div', { class: 'form' },
          this.field('phoneId', { placeholder: 'new phone id, e.g. alice' }),
          h('button', { onClick: async () => { if (this.draft.phoneId.trim()) { await this.control('POST', `/phones/${this.draft.phoneId.trim()}`, { behavior: 'ignore' }); this.draft.phoneId = ''; this.render(); } } }, 'Add phone')));
    }

    dialSection(snap) {
      const numbers = snap?.numbers ?? [];
      const callers = (snap?.callers ?? []).filter((caller) => !caller.ended);
      if (!this.draft.to && numbers[0]) this.draft.to = numbers[0].number;
      return h('section', null,
        h('h2', null, 'Dial in as a caller'),
        h('div', { class: 'form', style: 'margin-top:0' },
          this.field('from', { placeholder: 'from +1555…' }),
          h('select', { onChange: (e) => { this.draft.to = e.target.value; } }, numbers.map((n) => h('option', { value: n.number, selected: n.number === this.draft.to }, n.number)), numbers.length === 0 ? h('option', { value: '' }, 'no numbers configured') : null),
          this.field('patience', { placeholder: 'patience s', style: 'max-width:90px' }),
          h('button', { class: 'primary', onClick: () => this.control('POST', '/dial', { from: this.draft.from, to: this.draft.to, patienceSeconds: this.draft.patience ? Number(this.draft.patience) : undefined }) }, 'Dial')),
        callers.length ? h('div', { style: 'margin-top:8px' }, callers.map((caller) => h('div', { class: 'row' },
          h('span', { class: `chip ${caller.status}` }, caller.status), h('span', { class: 'grow mono' }, `${caller.from} → ${caller.to}`),
          h('input', { 'data-key': `press-${caller.callSid}`, placeholder: 'digits', style: 'width:64px', onKeydown: (e) => { if (e.key === 'Enter' && e.target.value) { this.control('POST', `/callers/${caller.callSid}/press`, { digits: e.target.value }); e.target.value = ''; } } }),
          h('button', { class: 'danger', onClick: () => this.control('POST', `/callers/${caller.callSid}/hangup`) }, 'Hang up')))) : null,
        h('h2', { style: 'margin-top:12px' }, 'Numbers'),
        numbers.map((n) => h('div', { class: 'row' }, h('span', { class: 'mono' }, n.number), h('span', { class: 'grow muted' }, n.voiceUrl || 'no voice URL'))),
        h('div', { class: 'form' },
          this.field('number', { placeholder: '+1555…' }), this.field('voiceUrl', { placeholder: 'voice URL' }),
          h('button', { onClick: async () => { if (this.draft.number && this.draft.voiceUrl) { await this.control('POST', '/numbers', { number: this.draft.number, voiceUrl: this.draft.voiceUrl }); this.draft.number = ''; this.draft.voiceUrl = ''; this.render(); } } }, 'Save number')));
    }

    faultsSection(snap) {
      const faults = snap?.faults ?? [];
      const needsValue = ['status', 'delay'].includes(this.draft.faultAction);
      return h('section', null,
        h('h2', null, 'Failure injection', h('span', { class: 'count' }, faults.length), h('span', { class: 'spacer' }), faults.length ? h('button', { onClick: () => this.control('DELETE', '/faults') }, 'Clear all') : null),
        faults.length === 0 ? h('div', { class: 'empty' }, 'No faults. Break your webhooks on purpose.') : null,
        faults.map((fault) => h('div', { class: 'row' },
          h('span', { class: 'chip' }, fault.action.type + (fault.action.status ? ` ${fault.action.status}` : '') + (fault.action.ms ? ` ${fault.action.ms}ms` : '')),
          h('span', { class: 'grow muted' }, [fault.match?.label && `label ${fault.match.label}`, fault.match?.urlIncludes && `url ~ ${fault.match.urlIncludes}`, fault.probability != null && `p=${fault.probability}`].filter(Boolean).join(' · ') || 'all webhooks'),
          h('span', { class: 'muted' }, `${fault.hits} hit${fault.hits === 1 ? '' : 's'}${fault.remaining != null ? ` · ${fault.remaining} left` : ''}`),
          h('button', { class: 'danger', onClick: () => this.control('DELETE', `/faults/${fault.index}`) }, '×'))),
        h('div', { class: 'form' },
          this.field('faultLabel', { placeholder: 'label (e.g. status, inbound)' }), this.field('faultUrl', { placeholder: 'url contains' }),
          h('select', { onChange: (e) => { this.draft.faultAction = e.target.value; this.render(); } }, ['status', 'drop', 'delay', 'duplicate'].map((a) => h('option', { value: a, selected: a === this.draft.faultAction }, a))),
          needsValue ? this.field('faultValue', { placeholder: this.draft.faultAction === 'delay' ? 'ms' : 'HTTP status', style: 'max-width:80px' }) : null,
          this.field('faultTimes', { placeholder: 'times', style: 'max-width:64px' }),
          h('button', { onClick: () => {
            const action = { type: this.draft.faultAction };
            if (action.type === 'status') action.status = Number(this.draft.faultValue || 503);
            if (action.type === 'delay') action.ms = Number(this.draft.faultValue || 1000);
            const match = {};
            if (this.draft.faultLabel) match.label = this.draft.faultLabel;
            if (this.draft.faultUrl) match.urlIncludes = this.draft.faultUrl;
            this.control('POST', '/faults', { match: Object.keys(match).length ? match : undefined, action, times: this.draft.faultTimes ? Number(this.draft.faultTimes) : undefined });
          } }, 'Inject')));
    }

    timelineSection() {
      const types = [...new Set(this.state.entries.map((entry) => entry.type))].sort();
      const visible = this.state.entries.filter((entry) => !this.state.hidden.has(entry.type));
      return h('section', { style: 'flex:1' },
        h('h2', null, 'Timeline', h('span', { class: 'count' }, visible.length), h('span', { class: 'spacer' }),
          h('button', { onClick: () => { this.state.paused = !this.state.paused; this.render(); } }, this.state.paused ? 'Resume scroll' : 'Following')),
        h('div', { class: 'filters' }, types.map((type) => h('label', null,
          h('input', { type: 'checkbox', checked: !this.state.hidden.has(type), onChange: (e) => { if (e.target.checked) this.state.hidden.delete(type); else this.state.hidden.add(type); this.render(); } }), type))),
        h('div', { class: 'scroll mono', 'data-follow': String(!this.state.paused) },
          visible.length === 0 ? h('div', { class: 'empty' }, 'Waiting for activity…') :
            visible.slice(-400).map((entry, index) => {
              const key = `${entry.t}-${entry.type}-${index}-${entry.message.slice(0, 20)}`;
              const detail = entry.params || entry.response || entry.fault ? { params: entry.params, response: entry.response, status: entry.status, url: entry.url, fault: entry.fault } : null;
              const open = detail && this.state.expanded.has(entry.t + entry.message);
              return h('div', { class: `tl-row ${detail ? 'has-detail' : ''}`, onClick: detail ? () => { const id = entry.t + entry.message; if (this.state.expanded.has(id)) this.state.expanded.delete(id); else this.state.expanded.add(id); this.render(); } : undefined },
                h('div', { class: 'head' },
                  h('span', { class: 't' }, `${(entry.t / 1000).toFixed(2)}s`),
                  h('span', { class: `type ${entry.type}` }, entry.type),
                  h('span', { class: 'msg' }, entry.message)),
                open ? h('pre', null, JSON.stringify(detail, null, 2)) : null);
            })));
    }
  }

  if (!customElements.get('callsim-panel')) customElements.define('callsim-panel', CallsimPanel);
})();
