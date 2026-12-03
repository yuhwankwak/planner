'use strict';
/* =========================================================
   내 플래너 — 일정(Google 캘린더) · 할 일/메모(Google 스프레드시트) · 손글씨(Drive)
   ========================================================= */

// ---------- 유틸 ----------
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const fmtDate = s => { const d = parseYmd(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`; };
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);

/* ---------- 반복(루틴) 규칙 ----------
   repeat = { freq:'DAILY'|'WEEKDAYS'|'WEEKLY'|'MONTHLY'|'YEARLY', interval, byday:['MO',..], bymonthday:[5,15],
              endType:''|'until'|'count', until:'YYYY-MM-DD', count } */
const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function occursOn(r, start, day) {
  if (!r?.freq || !start || day < start) return false;
  if (r.endType === 'until' && r.until && day > r.until) return false;
  const s = parseYmd(start), iv = Math.max(1, +r.interval || 1);
  const match = x => {
    const diff = Math.round((x - s) / 864e5);
    switch (r.freq) {
      case 'DAILY': return diff % iv === 0;
      case 'WEEKDAYS': return x.getDay() > 0 && x.getDay() < 6;
      case 'WEEKLY': {
        const days = r.byday?.length ? r.byday : [CODES[s.getDay()]];
        return days.includes(CODES[x.getDay()]) && Math.floor((diff + s.getDay()) / 7) % iv === 0;
      }
      case 'MONTHLY': {
        const days = r.bymonthday?.length ? r.bymonthday : [s.getDate()];
        return days.includes(x.getDate()) && ((x.getFullYear() - s.getFullYear()) * 12 + x.getMonth() - s.getMonth()) % iv === 0;
      }
      case 'YEARLY': return x.getMonth() === s.getMonth() && x.getDate() === s.getDate() && (x.getFullYear() - s.getFullYear()) % iv === 0;
    }
    return false;
  };
  const d = parseYmd(day);
  if (!match(d)) return false;
  if (r.endType === 'count' && r.count) {
    let n = 0;
    for (const x = new Date(s); x <= d; x.setDate(x.getDate() + 1)) if (match(x) && ++n > r.count) return false;
  }
  return true;
}
function nextOccurrence(r, start, after) {
  let d = addDays(after, 1);
  for (let i = 0; i < 1500; i++, d = addDays(d, 1)) {
    if (r.endType === 'until' && r.until && d > r.until) return '';
    if (occursOn(r, start, d)) return d;
  }
  return '';
}
function toRRule(r, allDay) {
  if (!r?.freq) return null;
  const p = [];
  if (r.freq === 'WEEKDAYS') p.push('FREQ=WEEKLY', 'BYDAY=MO,TU,WE,TH,FR');
  else {
    p.push('FREQ=' + r.freq);
    if (r.interval > 1) p.push('INTERVAL=' + r.interval);
    if (r.freq === 'WEEKLY' && r.byday?.length) p.push('BYDAY=' + r.byday.join(','));
    if (r.freq === 'MONTHLY' && r.bymonthday?.length) p.push('BYMONTHDAY=' + r.bymonthday.join(','));
  }
  if (r.endType === 'until' && r.until) p.push('UNTIL=' + (allDay ? r.until.replace(/-/g, '') : new Date(r.until + 'T23:59:59').toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')));
  if (r.endType === 'count' && r.count) p.push('COUNT=' + r.count);
  return 'RRULE:' + p.join(';');
}
function fromRRule(list) {
  const s = (list || []).find(x => x.startsWith('RRULE:')); if (!s) return null;
  const kv = Object.fromEntries(s.slice(6).split(';').map(x => x.split('=')));
  const r = { freq: kv.FREQ, interval: +kv.INTERVAL || 1 };
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq) || kv.BYSETPOS || kv.BYMONTH || (kv.BYDAY && r.freq !== 'WEEKLY') || (list.length > 1)) return { unsupported: true };
  if (kv.BYDAY) r.byday = kv.BYDAY.split(',');
  if (kv.BYMONTHDAY) r.bymonthday = kv.BYMONTHDAY.split(',').map(Number);
  if (r.freq === 'WEEKLY' && r.interval === 1 && r.byday?.join() === 'MO,TU,WE,TH,FR') { r.freq = 'WEEKDAYS'; delete r.byday; }
  if (kv.UNTIL) {
    const u = kv.UNTIL; r.endType = 'until';
    r.until = u.length > 8 ? ymd(new Date(Date.UTC(+u.slice(0, 4), +u.slice(4, 6) - 1, +u.slice(6, 8), +u.slice(9, 11) || 0, +u.slice(11, 13) || 0))) : `${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}`;
  }
  if (kv.COUNT) { r.endType = 'count'; r.count = +kv.COUNT; }
  return r;
}
function repeatLabel(r) {
  if (!r?.freq) return '';
  const iv = r.interval > 1 ? r.interval : 0;
  let s = {
    DAILY: iv ? `${iv}일마다` : '매일',
    WEEKDAYS: '평일',
    WEEKLY: (iv ? `${iv}주마다 ` : '매주 ') + (r.byday || []).map(c => DOW[CODES.indexOf(c)]).join('·'),
    MONTHLY: (iv ? `${iv}개월마다 ` : '매월 ') + (r.bymonthday || []).join('·') + '일',
    YEARLY: '매년'
  }[r.freq] || '';
  if (r.endType === 'until' && r.until) s += ` · ${r.until.slice(0, 4)}.${+r.until.slice(5, 7)}.${+r.until.slice(8)}까지`;
  if (r.endType === 'count' && r.count) s += ` · ${r.count}회만`;
  return s;
}

// 반복 설정 UI (일정·할 일 다이얼로그 공용)
function repeatBox(root, getStart) {
  root.innerHTML = `
    <label class="field">🔁 반복
      <select data-r="freq">
        <option value="">반복 안 함</option>
        <option value="DAILY">매일</option>
        <option value="WEEKDAYS">평일 (월~금)</option>
        <option value="WEEKLY">매주 · 요일 선택</option>
        <option value="MONTHLY">매월 · 날짜 선택</option>
        <option value="YEARLY">매년</option>
      </select>
    </label>
    <div class="r-more">
      <div class="byday r-weekly">${DOW.map((d, i) => `<label><input type="checkbox" value="${CODES[i]}"><span>${d}</span></label>`).join('')}</div>
      <label class="field r-monthly">반복할 날짜 (여러 개는 쉼표로)<input data-r="monthdays" inputmode="numeric" placeholder="예: 5, 15, 25"></label>
      <div class="r-row r-interval"><input type="number" data-r="interval" min="1" max="99" value="1"><span data-r="unit"></span></div>
      <div class="field">언제까지 반복할까요?</div>
      <div class="endchips">
        <label><input type="radio" name="end-${root.id}" value="" checked><span>♾️ 계속</span></label>
        <label><input type="radio" name="end-${root.id}" value="until"><span>📅 날짜까지</span></label>
        <label><input type="radio" name="end-${root.id}" value="count"><span>🔢 횟수만큼</span></label>
      </div>
      <label class="field r-until">이 날짜까지 반복<input type="date" data-r="until"></label>
      <label class="field r-count">반복 횟수<input type="number" min="1" max="999" data-r="count" value="10"></label>
      <p class="r-summary"></p>
    </div>`;
  const q = k => root.querySelector(`[data-r=${k}]`);
  const boxes = [...root.querySelectorAll('.byday input')];
  const ends = [...root.querySelectorAll('.endchips input')];
  const endVal = () => (ends.find(x => x.checked) || ends[0]).value;
  const setEnd = v => ends.forEach(x => x.checked = x.value === (v || ''));
  const summary = () => {
    const r = q('freq').value ? this_.get() : null;
    root.querySelector('.r-summary').textContent = r ? `📌 ${repeatLabel(r)}${r.endType ? '' : ' · 끝나는 날 없이 계속'}` : '';
  };
  const refresh = () => {
    const f = q('freq').value;
    root.dataset.freq = f; root.dataset.end = endVal();
    q('unit').textContent = { DAILY: '일마다', WEEKLY: '주마다', MONTHLY: '개월마다', YEARLY: '년마다' }[f] || '';
    const sd = getStart() ? parseYmd(getStart()) : new Date();
    if (f === 'WEEKLY' && !boxes.some(b => b.checked)) boxes[sd.getDay()].checked = true;
    if (f === 'MONTHLY' && !q('monthdays').value.trim()) q('monthdays').value = sd.getDate();
    if (endVal() === 'until' && !q('until').value) { const d = new Date(sd); d.setMonth(d.getMonth() + 3); q('until').value = ymd(d); }
    summary();
  };
  root.addEventListener('change', () => { root.touched = true; refresh(); });
  root.addEventListener('input', () => { root.touched = true; summary(); });
  const this_ = {
    set(r) {
      r = r || {};
      q('freq').value = r.freq || ''; q('interval').value = r.interval || 1;
      boxes.forEach(b => b.checked = (r.byday || []).includes(b.value));
      q('monthdays').value = (r.bymonthday || []).join(', ');
      setEnd(r.endType); q('until').value = r.until || ''; q('count').value = r.count || 10;
      refresh(); root.touched = false;
    },
    get() {
      const freq = q('freq').value; if (!freq) return null;
      const start = getStart() || ymd(new Date());
      const r = { freq, interval: freq === 'WEEKDAYS' ? 1 : Math.max(1, parseInt(q('interval').value) || 1) };
      if (freq === 'WEEKLY') { r.byday = boxes.filter(b => b.checked).map(b => b.value); if (!r.byday.length) r.byday = [CODES[parseYmd(start).getDay()]]; }
      if (freq === 'MONTHLY') {
        r.bymonthday = [...new Set(q('monthdays').value.split(/[,\s]+/).map(Number).filter(n => n >= 1 && n <= 31))].sort((a, b) => a - b);
        if (!r.bymonthday.length) r.bymonthday = [parseYmd(start).getDate()];
      }
      const et = endVal();
      if (et === 'until' && q('until').value) { r.endType = 'until'; r.until = q('until').value; }
      if (et === 'count') { r.endType = 'count'; r.count = Math.max(1, parseInt(q('count').value) || 1); }
      return r;
    },
    get touched() { return !!root.touched; }
  };
  return this_;
}

/* ---------- 알람 ----------
   alarm = { mode:'off'|'custom'|'default', minutes:[10, 60] }  — Google 캘린더 알림으로 전달됨 */
const ALARM_TIME = [[0, '정각'], [5, '5분 전'], [10, '10분 전'], [15, '15분 전'], [30, '30분 전'], [60, '1시간 전'], [120, '2시간 전'], [1440, '하루 전']];
// 날짜만 정한 일정은 '그날 0시' 기준으로 계산됨 (Google 캘린더 규칙)
const ALARM_DATE = [[0, '당일 0시'], [180, '전날 밤 9시'], [900, '전날 오전 9시'], [2340, '2일 전 오전 9시'], [9540, '1주 전 오전 9시']];
const DEFAULT_MIN = { time: 10, date: 180 };

function alarmLabel(a, dateOnly) {
  if (!a || a.mode === 'off') return '';
  if (a.mode === 'default') return '기본 알림';
  const list = dateOnly ? ALARM_DATE : ALARM_TIME;
  return a.minutes.map(m => (list.find(x => x[0] === m) || [m, m >= 1440 && m % 1440 === 0 ? `${m / 1440}일 전` : m >= 60 && m % 60 === 0 ? `${m / 60}시간 전` : `${m}분 전`])[1]).join(', ');
}
function alarmBox(root) {
  const chips = (list, cls) => `<div class="achips ${cls}">${list.map(([m, t]) => `<label><input type="checkbox" value="${m}"><span>${t}</span></label>`).join('')}</div>`;
  root.innerHTML = `
    <div class="alarm-head"><b>🔔 알람</b><label class="switch"><input type="checkbox" data-a="on"><span></span></label></div>
    <div class="a-more">
      ${chips(ALARM_TIME, 'a-time')}${chips(ALARM_DATE, 'a-date')}
      <p class="muted small a-note"></p>
    </div>`;
  const on = root.querySelector('[data-a=on]');
  const boxes = kind => [...root.querySelectorAll(`.a-${kind} input`)];
  let baseMode = 'custom';
  const note = () => {
    const kind = root.dataset.kind, picked = boxes(kind).filter(b => b.checked).length;
    root.querySelector('.a-note').textContent = !picked
      ? (baseMode === 'default' ? 'Google 캘린더 기본 알림 사용 중 (원하는 시간을 고르면 바뀝니다)' : '알림 시간을 하나 이상 골라 주세요')
      : `알림은 Google 캘린더 앱으로 옵니다 · 최대 5개`;
  };
  const ensurePick = () => {
    const kind = root.dataset.kind;
    if (on.checked && baseMode !== 'default' && !boxes(kind).some(b => b.checked)) {
      const b = boxes(kind).find(x => +x.value === DEFAULT_MIN[kind]); if (b) b.checked = true;
    }
  };
  root.addEventListener('change', e => {
    if (e.target === on) { root.classList.toggle('on', on.checked); if (on.checked && baseMode === 'off') baseMode = 'custom'; ensurePick(); }
    else if (e.target.checked && boxes(root.dataset.kind).filter(b => b.checked).length > 5) { e.target.checked = false; toast('알람은 최대 5개까지 정할 수 있습니다'); }
    else if (e.target.checked) baseMode = 'custom';
    note();
  });
  return {
    set(a, dateOnly) {
      a = a || { mode: 'off', minutes: [] };
      baseMode = a.mode;
      root.dataset.kind = dateOnly ? 'date' : 'time';
      on.checked = a.mode !== 'off'; root.classList.toggle('on', on.checked);
      for (const k of ['time', 'date']) boxes(k).forEach(b => b.checked = a.mode === 'custom' && k === root.dataset.kind && a.minutes.includes(+b.value));
      note();
    },
    setKind(dateOnly) { root.dataset.kind = dateOnly ? 'date' : 'time'; ensurePick(); note(); },
    get() {
      if (!on.checked) return { mode: 'off', minutes: [] };
      const mins = boxes(root.dataset.kind).filter(b => b.checked).map(b => +b.value).sort((x, y) => x - y);
      if (!mins.length) return baseMode === 'default' ? { mode: 'default', minutes: [] } : { mode: 'off', minutes: [] };
      return { mode: 'custom', minutes: mins.slice(0, 5) };
    }
  };
}
// '⏰ 시간 지정 / 📅 날짜만' 전환 버튼
function modeSwitch(root, onChange) {
  const btns = [...root.querySelectorAll('button')];
  let dateOnly = false;
  const paint = () => btns.forEach(b => b.classList.toggle('active', (b.dataset.mode === 'date') === dateOnly));
  btns.forEach(b => b.onclick = () => { dateOnly = b.dataset.mode === 'date'; paint(); onChange(dateOnly); });
  return { set(v) { dateOnly = !!v; paint(); }, get dateOnly() { return dateOnly; } };
}

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- 로컬 저장소 (IndexedDB) ----------
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('planner', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this._db = r.result; res(this._db); };
      r.onerror = () => rej(r.error);
    });
  },
  async get(k) {
    const db = await this.open();
    return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  },
  async set(k, v) {
    const db = await this.open();
    return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  },
  async del(k) {
    const db = await this.open();
    return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  }
};

// ---------- 손글씨 낱장 보관 ----------
// 손글씨(획 데이터)는 메모마다 따로 'ink:<id>' 에, 목록용 작은 미리보기는 'thumb:<id>' 에 보관.
// 할 일 하나를 고칠 때 모든 메모의 손글씨까지 다시 쓰지 않도록 state 와 분리함.
const InkStore = {
  cache: new Map(), thumbs: new Map(),
  _keep(map, id, v, max) { map.delete(id); map.set(id, v); while (map.size > max) map.delete(map.keys().next().value); },
  async get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const v = await DB.get('ink:' + id).catch(() => null);
    if (v) this._keep(this.cache, id, v, 8);
    return v || null;
  },
  put(id, v) { this._keep(this.cache, id, v, 8); return DB.set('ink:' + id, v).catch(e => console.error(e)); },
  async del(id) { this.cache.delete(id); this.thumbs.delete(id); await DB.del('ink:' + id).catch(() => { }); await DB.del('thumb:' + id).catch(() => { }); },
  async thumb(id) {
    if (this.thumbs.has(id)) return this.thumbs.get(id);
    const v = await DB.get('thumb:' + id).catch(() => null);
    if (v) this.thumbs.set(id, v);
    return v || null;
  },
  // 목록 카드용 미리보기(첫 쪽 윗부분 400×300)를 만들어 보관. 사진·PDF 배경도 함께
  async makeThumb(id, ink) {
    ink = normInk(ink);
    const bg = !!ink.pages[0].bg;
    if (!ink.strokes.length && !inkHasBg(ink)) { this.thumbs.delete(id); DB.del('thumb:' + id).catch(() => { }); return null; }
    const { canvas } = await composeInk(ink, { scale: 0.4, maxH: 1, white: bg });
    const c = document.createElement('canvas'); c.width = 400; c.height = 300;
    const ctx = c.getContext('2d');
    if (bg) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 400, 300); }
    ctx.drawImage(canvas, 0, 0); canvas.width = canvas.height = 0;
    const url = bg ? c.toDataURL('image/jpeg', 0.8) : c.toDataURL('image/png');
    this.thumbs.set(id, url); DB.set('thumb:' + id, url).catch(() => { });
    return url;
  }
};

// ---------- 상태 ----------
// items: { [id]: { id, type:'event'|'task'|'memo', updatedAt, deleted?, ... } }
let state = { items: {} };
// OAuth 클라이언트 ID (공개용 값 — 비밀번호 아님). 모든 기기에서 따로 입력할 필요 없도록 기본값으로 넣어 둠
const DEFAULT_CLIENT_ID = '852022044128-tqvst37dsfp0pctol9jnp6cj1c8nt2gs.apps.googleusercontent.com';
const settings = Object.assign({ clientId: '', autoSync: true, folderId: '', sheetId: '', lastSync: 0 },
  JSON.parse(localStorage.getItem('settings') || '{}'));
if (!settings.clientId) settings.clientId = DEFAULT_CLIENT_ID;
const saveSettings = () => localStorage.setItem('settings', JSON.stringify(settings));

const live = type => Object.values(state.items).filter(i => i.type === type && !i.deleted);

let saveTimer, dbReady = false; // 저장된 데이터를 다 불러오기 전에는 덮어쓰지 않음
function persist({ silent = false, sync = true } = {}) {
  clearTimeout(saveTimer);
  if (dbReady) saveTimer = setTimeout(() => DB.set('state', state).catch(e => console.error(e)), 150);
  if (!silent) render();
  if (sync) scheduleSync();
}
function upsert(item, opts) { item.updatedAt = Date.now(); state.items[item.id] = item; persist(opts); }
function removeItem(id) {
  const it = state.items[id]; if (!it) return;
  it.deleted = true; it.updatedAt = Date.now();
  if (it.type === 'event') it.dirty = true;
  if (it.type === 'task' && it.gcalId) it.calDirty = true;
  persist();
}

/* =========================================================
   Google 인증 + API
   ========================================================= */
const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',      // 이 앱이 만든 파일만 접근 (스프레드시트, 손글씨)
  'https://www.googleapis.com/auth/calendar.events'  // 캘린더 일정 읽기/쓰기
].join(' ');

class AuthError extends Error {}

const G = {
  client: null, token: null, exp: 0,
  load() {
    try { const t = JSON.parse(localStorage.getItem('gtoken') || 'null'); if (t && t.exp > Date.now() + 60000) { this.token = t.token; this.exp = t.exp; } } catch { }
  },
  valid() { return !!this.token && Date.now() < this.exp - 60000; },
  ensureClient() {
    if (!settings.clientId) throw new Error('설정에서 OAuth 클라이언트 ID를 먼저 입력하세요.');
    if (!window.google?.accounts?.oauth2) throw new Error('Google 로그인 스크립트를 불러오지 못했습니다. 인터넷 연결을 확인하세요.');
    if (!this.client || this.client._cid !== settings.clientId) {
      this.client = google.accounts.oauth2.initTokenClient({ client_id: settings.clientId, scope: SCOPES, callback: () => { } });
      this.client._cid = settings.clientId;
    }
    return this.client;
  },
  // 반드시 사용자 클릭(버튼)에서 호출해야 팝업이 차단되지 않음
  login() {
    return new Promise((res, rej) => {
      let c; try { c = this.ensureClient(); } catch (e) { return rej(e); }
      c.callback = r => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPES.split(' '))) return rej(new Error('캘린더·드라이브 권한을 모두 허용해야 합니다.'));
        this.token = r.access_token; this.exp = Date.now() + r.expires_in * 1000;
        localStorage.setItem('gtoken', JSON.stringify({ token: this.token, exp: this.exp }));
        localStorage.setItem('everConnected', '1');
        res();
      };
      c.error_callback = e => rej(new Error({
        popup_failed_to_open: '로그인 창이 차단되었습니다. 브라우저(Chrome/Safari)에서 주소를 직접 열어 다시 시도하세요.',
        popup_closed: '로그인 창이 닫혔습니다. 다시 눌러 주세요.'
      }[e.type] || e.message || e.type || '로그인 취소'));
      c.requestAccessToken({ prompt: '' });
    });
  },
  logout() {
    if (this.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(this.token, () => { });
    localStorage.removeItem('everConnected');
    this.token = null; this.exp = 0; localStorage.removeItem('gtoken');
  },
  async req(url, opts = {}, as = 'json') {
    if (!this.valid()) throw new AuthError('로그인 필요');
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + this.token, ...(opts.headers || {}) } });
    if (r.status === 401) { this.token = null; localStorage.removeItem('gtoken'); throw new AuthError('로그인 만료'); }
    if (!r.ok) { const e = new Error(`Google API ${r.status}: ${(await r.text()).slice(0, 300)}`); e.status = r.status; throw e; }
    if (r.status === 204 || as === 'none') return null;
    return as === 'text' ? r.text() : as === 'blob' ? r.blob() : r.json();
  }
};
G.load();

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const FOLDER_NAME = '내 플래너';
const SHEET_NAME = '내 플래너 DB';

const Drive = {
  async find(q) {
    const r = await G.req(`${DRIVE}/files?q=${encodeURIComponent(q + ' and trashed=false')}&fields=files(id,name)&spaces=drive`);
    return r.files[0]?.id || null;
  },
  async createMeta(meta) { return (await G.req(`${DRIVE}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) })).id; },
  async upload(name, parentId, blob, fileId) {
    if (fileId) {
      return (await G.req(`${UPLOAD}/files/${fileId}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': blob.type }, body: blob })).id;
    }
    const fd = new FormData();
    fd.append('metadata', new Blob([JSON.stringify({ name, parents: [parentId] })], { type: 'application/json' }));
    fd.append('file', blob);
    return (await G.req(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: fd })).id;
  },
  download(id) { return G.req(`${DRIVE}/files/${id}?alt=media`, {}, 'json'); },
  rename(id, name) { return G.req(`${DRIVE}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); },
  // 휴지통으로 (Drive 휴지통에서 30일 안에 되살릴 수 있음)
  async trash(id) { try { await G.req(`${DRIVE}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); } catch (e) { if (![403, 404].includes(e.status)) throw e; } },
  async exists(id) { try { const f = await G.req(`${DRIVE}/files/${id}?fields=id,trashed`); return !f.trashed; } catch (e) { if (e.status === 404) return false; throw e; } },
  async ensureFolder() {
    if (settings.folderId && await this.exists(settings.folderId)) return settings.folderId;
    settings.folderId = await this.find(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder'`)
      || await this.createMeta({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' });
    saveSettings(); return settings.folderId;
  }
};

/* ---------- 스프레드시트 DB (할 일 · 메모) ---------- */
const COLS = {
  tasks: ['id', 'title', 'due', 'done', 'priority', 'note', 'updatedAt', 'deleted', 'repeat', 'repeatStart', 'lastDone', 'time', 'alarm', 'gcalId', 'calDirty', 'start', 'dday', 'gantt', 'doneDates', 'ddayDate'],
  memos: ['id', 'title', 'text', 'date', 'height', 'inkFileId', 'inkUpdatedAt', 'updatedAt', 'deleted', 'pngFileId'],
  logs: ['id', 'title', 'note', 'date', 'start', 'end', 'seconds', 'mode', 'updatedAt', 'deleted']
};
const TABS = Object.keys(COLS);
const TYPE_OF = { tasks: 'task', memos: 'memo', logs: 'log' };
const TAB_OF = { task: 'tasks', memo: 'memos', log: 'logs' };

// 시트 칸 값을 비교용 문자열로 (쓸 때와 읽을 때 같은 모양이 되도록)
const cellStr = v => v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const cellsOf = (tab, get) => Object.fromEntries(COLS[tab].map(c => [c, cellStr(get(c))]));

// AI나 사람이 시트에 직접 적은 값도 받아들이도록 느슨하게 읽기
const toBool = v => v === true || /^(true|1|y|yes|o|v|✓|✔|예|완료)$/i.test(String(v ?? '').trim());
const toYmd = v => {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'number') return new Date(Math.round((Math.floor(v) - 25569) * 864e5)).toISOString().slice(0, 10); // 시트 날짜 일련번호
  const s = String(v).trim(), m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  return m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : s;
};
const toHm = v => {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'number') { const min = Math.round((v % 1) * 1440); return `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`; }
  const s = String(v).trim(), m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${pad(+m[1])}:${m[2]}` : s;
};
const toJson = (v, fallback) => { if (v === '' || v === null || v === undefined) return fallback; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return undefined; } };

// 시트의 'AI 안내' 탭 내용 (Claude·ChatGPT·제미나이가 시트를 고칠 때 읽는 규칙)
const GUIDE_TAB = 'AI 안내', GUIDE_VER = 4;
const GUIDE_ROWS = [
  ['내 플래너 DB — AI·사람이 직접 고칠 때 규칙', ''],
  ['이 시트는 "내 플래너" 앱의 데이터입니다. 앱이 동기화할 때(앱을 열거나 5분마다) 바뀐 내용을 알아서 가져갑니다.', ''],
  ['', ''],
  ['공통', ''],
  ['새로 추가', 'tasks 또는 memos 시트 맨 아래에 새 줄을 넣고 title(메모는 title 또는 text)만 채우면 됩니다. id·updatedAt은 비워 두세요. 앱이 채웁니다.'],
  ['수정', '원하는 칸만 고치세요. updatedAt은 건드리지 않아도 됩니다.'],
  ['삭제', '줄을 지우거나 deleted 칸에 TRUE.'],
  ['날짜', 'YYYY-MM-DD (예: 2026-12-05)'],
  ['시간', 'HH:MM 24시간 (예: 09:30, 15:00)'],
  ['참/거짓', 'TRUE 또는 FALSE'],
  ['건드리지 말 칸', 'id(기존 줄), updatedAt, gcalId, calDirty, inkFileId, inkUpdatedAt, pngFileId, height, 헤더(1행). 칸 순서와 이름을 바꾸지 마세요.'],
  ['', ''],
  ['tasks (할 일)', ''],
  ['title', '할 일 제목 (필수)'],
  ['due', '마감일(날짜). 비우면 날짜 없는 할 일'],
  ['start', '시작일(날짜). 간트 막대 시작점. 비워도 됨'],
  ['time', '시간(선택). 비우면 하루 종일'],
  ['done', '완료 여부 TRUE/FALSE (반복 루틴은 아래 doneDates 사용)'],
  ['priority', '중요도 0~3 (0 보통, 3 가장 중요)'],
  ['note', '메모'],
  ['dday', 'D-Day 표시 TRUE/FALSE'],
  ['ddayDate', 'D-Day 기준 날짜(선택). 비우면 due 기준'],
  ['gantt', '간트 차트에 표시 TRUE/FALSE'],
  ['repeat', '반복 루틴(선택, JSON). 예: {"freq":"DAILY","interval":1} / {"freq":"WEEKLY","interval":1,"byday":["MO","WE"]} / {"freq":"WEEKDAYS"} / {"freq":"MONTHLY","interval":1,"bymonthday":[5]} / 끝: "endType":"until","until":"2027-03-31" 또는 "endType":"count","count":10'],
  ['repeatStart', '반복 시작일(날짜)'],
  ['doneDates', '반복 루틴의 완료한 날짜 목록(JSON). 예: ["2026-12-01","2026-12-02"]. 반복 루틴에 done=TRUE를 넣으면 due 날짜를 완료로 처리합니다.'],
  ['alarm', '알림(JSON, 선택). 비워 두고 앱에서 설정하는 것을 권장. 예: {"mode":"custom","minutes":[10,60]} (시간 지정 할 일: 몇 분 전)'],
  ['lastDone', '마지막 완료일(앱이 관리)'],
  ['', ''],
  ['memos (메모)', ''],
  ['title / text', '메모 제목 / 본문 글. 손글씨는 앱에서만 편집됩니다.'],
  ['pngFileId', '손글씨를 이미지로 만든 Drive 파일 ID(앱이 관리, 항상 최신). 손글씨 내용을 읽으려면 이 ID의 PNG 이미지를 여세요. "내 플래너" 폴더의 "메모 날짜 제목.png" 파일과 같습니다. 불러온 사진·PDF 위에 쓴 필기도 함께 들어 있고, 아주 긴 메모는 앞 약 10쪽까지만 들어갑니다. 불러온 원본은 "메모첨부 …" 파일입니다.'],
  ['date', '메모 날짜(날짜). 비우면 오늘'],
  ['', ''],
  ['logs (공부·업무 시간 기록)', ''],
  ['title / note', '무엇을 했는지 제목 / 내용'],
  ['date', '기록 날짜(날짜)'],
  ['start / end', '시작·끝 시간(HH:MM)'],
  ['seconds', '실제로 측정한 시간(초). 예: 3000 = 50분'],
  ['mode', 'stopwatch(스톱워치) 또는 timer(타이머) 또는 manual(직접 입력)'],
  ['', ''],
  ['일정', '일정(약속 등)은 이 시트가 아니라 Google 캘린더(기본 캘린더)에 직접 등록하면 앱에 보입니다.']
];

const Sheet = {
  async ensure() {
    const folder = await Drive.ensureFolder();
    if (settings.sheetId && await Drive.exists(settings.sheetId)) return settings.sheetId;
    let id = await Drive.find(`name='${SHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet'`);
    if (!id) {
      id = await Drive.createMeta({ name: SHEET_NAME, mimeType: 'application/vnd.google-apps.spreadsheet', parents: [folder] });
      await G.req(`${SHEETS}/${id}:batchUpdate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: [
          { updateSheetProperties: { properties: { sheetId: 0, title: 'tasks', gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } },
          { addSheet: { properties: { title: 'memos', gridProperties: { frozenRowCount: 1 } } } }
        ] })
      });
    }
    settings.sheetId = id; saveSettings(); return id;
  },
  // 나중에 생긴 탭(logs 등)이 예전 시트에 없으면 추가
  async ensureTabs(id) {
    if (settings.tabsSheet === id && settings.tabsVer === TABS.join()) return;
    const meta = await G.req(`${SHEETS}/${id}?fields=sheets.properties.title`);
    const have = new Set(meta.sheets.map(x => x.properties.title));
    const missing = TABS.filter(t => !have.has(t));
    if (missing.length) await G.req(`${SHEETS}/${id}:batchUpdate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: missing.map(title => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) })
    });
    settings.tabsSheet = id; settings.tabsVer = TABS.join(); saveSettings();
  },
  // 'AI 안내' 탭 만들기/갱신 (안내 내용이 바뀌었을 때만)
  async ensureGuide(id) {
    if (settings.guideVer === GUIDE_VER && settings.guideSheet === id) return;
    const meta = await G.req(`${SHEETS}/${id}?fields=sheets.properties.title`);
    if (!meta.sheets.some(s => s.properties.title === GUIDE_TAB)) {
      await G.req(`${SHEETS}/${id}:batchUpdate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: [{ addSheet: { properties: { title: GUIDE_TAB, index: 0, gridProperties: { frozenRowCount: 1 } } } }] })
      });
    }
    await G.req(`${SHEETS}/${id}/values/${encodeURIComponent(`'${GUIDE_TAB}'!A1:B`)}:clear`, { method: 'POST' });
    await G.req(`${SHEETS}/${id}/values/${encodeURIComponent(`'${GUIDE_TAB}'!A1`)}?valueInputOption=RAW`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: GUIDE_ROWS })
    });
    settings.guideVer = GUIDE_VER; settings.guideSheet = id; saveSettings();
  },
  async read(id) {
    const r = await G.req(`${SHEETS}/${id}/values:batchGet?${TABS.map(t => `ranges=${t}!A1:Z`).join('&')}&valueRenderOption=UNFORMATTED_VALUE`);
    const out = [];
    r.valueRanges.forEach((vr, i) => {
      const tab = TABS[i];
      const rows = vr.values || []; if (!rows.length) return;
      const head = rows[0].map(h => String(h ?? '').trim());
      for (const row of rows.slice(1)) {
        const raw = {};
        head.forEach((h, j) => { if (h) raw[h] = row[j] ?? ''; });
        const o = { ...raw, type: TYPE_OF[tab] };
        o.id = String(o.id ?? '').trim();
        if (!o.id) {   // id 없는 새 줄 = 시트에 직접 추가한 항목
          if (!String(o.title ?? '').trim() && !(tab === 'memos' && String(o.text ?? '').trim())) continue;
          o.id = uid(); o.updatedAt = Date.now(); o._added = true;
        } else {
          o._cells = cellsOf(tab, c => raw[c]);   // 지난번에 쓴 값과 비교해 바뀐 칸을 찾는 데 씀
          o.updatedAt = Number(o.updatedAt) || 0;
        }
        o.deleted = toBool(o.deleted);
        o.title = String(o.title ?? '');
        if (tab === 'tasks') {
          o.done = toBool(o.done); o.priority = Math.max(0, Math.min(3, Math.round(Number(o.priority) || 0)));
          o.repeat = toJson(o.repeat, null) ?? null; if (o.repeat && !o.repeat.freq) o.repeat = null;
          o.alarm = toJson(o.alarm, null) ?? null;
          let dd = toJson(o.doneDates, []);
          if (!Array.isArray(dd)) dd = String(o.doneDates).split(/[,\s]+/).filter(Boolean);
          o.doneDates = dd.map(toYmd);
          for (const k of ['due', 'start', 'ddayDate', 'repeatStart', 'lastDone']) o[k] = toYmd(o[k]);
          o.time = toHm(o.time); o.note = String(o.note ?? '');
          o.gcalId = String(o.gcalId ?? ''); o.calDirty = toBool(o.calDirty);
          o.dday = toBool(o.dday); o.gantt = toBool(o.gantt);
          if (o._added && o.alarm?.mode && o.alarm.mode !== 'off') o.calDirty = true;
        } else if (tab === 'logs') {
          o.note = String(o.note ?? ''); o.date = toYmd(o.date) || ymd(new Date());
          o.start = toHm(o.start); o.end = toHm(o.end);
          o.seconds = Math.max(0, Math.round(Number(o.seconds) || 0)); o.mode = String(o.mode || 'manual');
        } else {
          o.text = String(o.text ?? ''); o.date = toYmd(o.date) || ymd(new Date());
          o.height = Number(o.height) || 1400; o.inkUpdatedAt = Number(o.inkUpdatedAt) || 0; o.inkFileId = String(o.inkFileId ?? ''); o.pngFileId = String(o.pngFileId ?? '');
        }
        out.push(o);
      }
    });
    return out;
  },
  async write(id) {
    const base = {};
    const data = Object.entries(COLS).map(([tab, cols]) => {
      const items = Object.values(state.items).filter(i => i.type === TYPE_OF[tab]).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      const rows = items.map(i => { base[i.id] = cellsOf(tab, c => i[c]); return cols.map(c => { const v = i[c]; return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : v; }); });
      return { range: `${tab}!A1`, values: [cols, ...rows] };
    });
    await G.req(`${SHEETS}/${id}/values:batchClear`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ranges: TABS.map(t => `${t}!A1:Z`) }) });
    await G.req(`${SHEETS}/${id}/values:batchUpdate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    await DB.set('sheetBase', { sheetId: id, rows: base });   // 다음 동기화 때 "시트에서 직접 고친 칸"을 알아보는 기준
  },
  async sync() {
    const id = await this.ensure();
    await this.ensureTabs(id);
    try { await this.ensureGuide(id); } catch (e) { console.warn('AI 안내 탭', e); }
    const remote = await this.read(id);
    const saved = await DB.get('sheetBase').catch(() => null);
    const base = saved?.sheetId === id ? saved.rows : {};
    // 기기에만 있는 손글씨 상태(기기에 받아 둔 시각, 손글씨 유무)는 유지
    const withInk = (R, L) => R.type === 'memo' ? { ...R, inkLocalAt: L?.inkLocalAt || 0, inkSyncedAt: L?.inkSyncedAt || 0, hasInk: L?.hasInk, pngName: L?.pngName || '' } : R;
    const CAL_KEYS = ['title', 'due', 'time', 'alarm', 'done', 'deleted', 'note', 'repeat', 'repeatStart', 'doneDates'];
    const seen = new Set(), tabsWithRows = new Set();
    // 1) 행 병합
    for (const R of remote) {
      const cells = R._cells; delete R._cells; delete R._added;
      seen.add(R.id); tabsWithRows.add(R.type);
      const L = state.items[R.id], B = base[R.id];
      if (!L) { state.items[R.id] = withInk(R); continue; }
      if (R.updatedAt > (L.updatedAt || 0)) {          // 다른 기기가 더 최근에 고침 → 통째로
        state.items[R.id] = withInk(R, L); continue;
      }
      if (B && cells) {                                // 시트에서 직접 고친 칸만 반영 (이 기기에서 고친 다른 칸은 유지)
        // 빈칸·FALSE·[] 처럼 표기만 다른 것은 바뀐 것으로 치지 않음 (기기마다 적는 방식이 조금 달라서)
        const same = (a, b) => { const n = v => { const s = cellStr(v); return s === 'false' || s === '[]' ? '' : s; }; return n(a) === n(b); };
        const changed = COLS[TAB_OF[R.type]].filter(c => c !== 'id' && c !== 'updatedAt' && cells[c] !== B[c] && !same(R[c], L[c]));
        if (changed.length) {
          const N = { ...L };
          for (const c of changed) N[c] = R[c];
          N.updatedAt = Date.now();
          if (N.type === 'task') {
            if (N.repeat?.freq && N.done) {            // 반복 루틴에 done=TRUE → 그 회차 완료 기록으로
              N.doneDates = [...new Set([...(N.doneDates || []), N.due || ymd(new Date())])].sort().slice(-500);
              N.done = false; N.lastDone = N.doneDates[N.doneDates.length - 1];
              N.due = nextOpenDay(N) || N.due;
            }
            if (changed.some(c => CAL_KEYS.includes(c)) && (N.gcalId || (N.alarm?.mode && N.alarm.mode !== 'off'))) N.calDirty = true;
          }
          state.items[R.id] = N; continue;
        }
      }
      if (R.type === 'memo' && !L.inkFileId && R.inkFileId) L.inkFileId = R.inkFileId;
    }
    // 시트에서 줄을 지운 항목 → 삭제 (이 기기에서 그 뒤로 고친 적이 없을 때만)
    for (const L of Object.values(state.items)) {
      const tab = TAB_OF[L.type], B = base[L.id];
      if (!tab || L.deleted || seen.has(L.id) || !B || !tabsWithRows.has(L.type)) continue;
      const now = cellsOf(tab, c => L[c]);
      if (COLS[tab].some(c => now[c] !== B[c])) continue;
      L.deleted = true; L.updatedAt = Date.now();
      if (L.type === 'task' && L.gcalId) L.calDirty = true;
    }
    migrateTasks();   // 다른 기기에서 온 예전 형식 루틴도 날짜별 완료 기록으로
    // 2) 손글씨: 이 기기에서 고친 것만 올림 (+ 불러온 사진·PDF 원본, 최신 PNG 1장 덮어쓰기).
    //    다른 기기에서 고친 손글씨는 여기서 내려받지 않고, 그 메모를 열 때 내려받음.
    const folder = settings.folderId;
    for (const m of Object.values(state.items)) {
      if (m.type !== 'memo') continue;
      if (m.deleted) {                                   // 지운 메모의 손글씨·이미지·불러온 원본은 Drive 휴지통으로
        if (!m.filesCleared) {
          let ink = await InkStore.get(m.id);
          if (!ink && m.inkFileId) { try { ink = await Drive.download(m.inkFileId); } catch (e) { if (e.status !== 404) throw e; } }
          for (const [aid, a] of Object.entries(ink?.assets || {})) { if (a.fileId) await Drive.trash(a.fileId); await Assets.del(aid); }
          if (m.inkFileId) await Drive.trash(m.inkFileId);
          if (m.pngFileId) await Drive.trash(m.pngFileId);
          await InkStore.del(m.id);
          m.inkFileId = ''; m.pngFileId = ''; m.filesCleared = true;
        }
        continue;
      }
      const localAt = m.inkLocalAt || 0, rowAt = m.inkUpdatedAt || 0;
      if (localAt < rowAt) continue;                     // 다른 기기 것이 더 최신 → 열 때 받음
      const inkDirty = localAt > (m.inkSyncedAt || 0);
      const needPng = !!m.hasInk && !m.pngFileId;        // 예전 메모: 이미지가 아직 없음
      if (!inkDirty && !needPng) {
        if (m.pngFileId && m.pngName !== memoPngName(m)) { await Drive.rename(m.pngFileId, memoPngName(m)); m.pngName = memoPngName(m); }
        continue;
      }
      const stored = await InkStore.get(m.id);
      if (!stored && m.inkFileId) continue;              // 기기에 손글씨가 없으면(정리됨 등) 올리지 않음
      const ink = normInk(stored, m.height);
      if (inkDirty) {
        // 불러온 사진·PDF 원본: 아직 안 올린 것만 한 번 올림 (바뀌지 않으므로 다시 올릴 일 없음)
        let added = false;
        for (const [aid, a] of Object.entries(ink.assets)) {
          if (a.fileId) continue;
          const blob = await Assets.get(aid); if (!blob) continue;
          a.fileId = await Drive.upload(`메모첨부 ${m.date || ''} ${fileSafe(a.name)}`.trim(), folder, blob, null); added = true;
        }
        // 지운 쪽의 원본 파일은 휴지통으로 (편집 중인 메모는 '나가기'로 되돌릴 수 있으니 닫은 뒤에)
        if (ink.trashFiles.length && !(Ink.open_ && Ink.memo?.id === m.id)) {
          for (const fid of ink.trashFiles) await Drive.trash(fid);
          ink.trashFiles = []; added = true;
        }
        if (added) await InkStore.put(m.id, ink);
        const blob = new Blob([JSON.stringify({ ...ink, trashFiles: undefined })], { type: 'application/json' });
        try { m.inkFileId = await Drive.upload(`ink-${m.id}.json`, folder, blob, m.inkFileId || null); }
        catch (e) { if (e.status !== 404) throw e; m.inkFileId = await Drive.upload(`ink-${m.id}.json`, folder, blob, null); }
        m.inkUpdatedAt = localAt; m.inkSyncedAt = localAt;
      }
      if (ink.strokes.length || inkHasBg(ink)) {         // 항상 같은 PNG 파일을 덮어씀 (쌓이지 않음)
        const png = await inkPngBlob(ink, 1), name = memoPngName(m);
        let reused = !!m.pngFileId;
        try { m.pngFileId = await Drive.upload(name, folder, png, m.pngFileId || null); }
        catch (e) { if (e.status !== 404) throw e; m.pngFileId = await Drive.upload(name, folder, png, null); reused = false; }
        if (reused && m.pngName !== name) await Drive.rename(m.pngFileId, name);   // 제목이 바뀌면 파일 이름도
        m.pngName = name;
      } else if (m.pngFileId) { await Drive.trash(m.pngFileId); m.pngFileId = ''; m.pngName = ''; }
      m.hasInk = ink.strokes.length > 0 || inkHasBg(ink);
    }
    // 3) 알람 켜진 할 일 → 캘린더 알림 반영
    await Cal.pushTasks();
    // 4) 30일 지난 삭제 기록 정리 후 시트에 쓰기
    const cutoff = Date.now() - 30 * 864e5;
    for (const [id, i] of Object.entries(state.items)) if (i.type !== 'event' && i.deleted && i.updatedAt < cutoff) delete state.items[id];
    await this.write(id);
  }
};

/* ---------- Google 캘린더 (일정) ---------- */
const Cal = {
  toG(e) {
    const end = e.endDate && e.endDate >= e.date ? e.endDate : e.date;
    const body = { summary: e.title, description: e.note || '', location: e.location || '' };
    // 완료 표시: 캘린더 일정 안의 숨은 칸(이 캘린더에서만 보이는 private 속성)에 저장 → 모든 기기에서 같게 보임
    body.extendedProperties = { private: { plannerDone: e.done ? '1' : '0' } };
    if (e.allDay || !e.time) {
      body.start = { date: e.date }; body.end = { date: addDays(end, 1) };
    } else {
      let endTime = e.endTime;
      if (!endTime || (end === e.date && endTime <= e.time)) { const d = new Date(`${e.date}T${e.time}`); d.setHours(d.getHours() + 1); endTime = hm(d); }
      body.start = { dateTime: `${e.date}T${e.time}:00`, timeZone: TZ };
      body.end = { dateTime: `${end}T${endTime}:00`, timeZone: TZ };
    }
    if (e.repeat?.freq) body.recurrence = [toRRule(e.repeat, e.allDay || !e.time)];
    if (e.alarm) body.reminders = e.alarm.mode === 'default' ? { useDefault: true }
      : { useDefault: false, overrides: e.alarm.mode === 'custom' ? e.alarm.minutes.slice(0, 5).map(m => ({ method: 'popup', minutes: m })) : [] };
    return body;
  },
  fromG(g, base = {}) {
    const e = { ...base, type: 'event', gcalId: g.id, title: g.summary || '(제목 없음)', note: g.description || '', location: g.location || '', link: g.htmlLink || '', recurring: !!g.recurringEventId, recurringId: g.recurringEventId || '', dirty: false, deleted: false };
    e.done = g.extendedProperties?.private?.plannerDone === '1';
    delete e.repeat; delete e.seriesOp; delete e.repeatTouched; delete e.doneOnly;
    const rm = g.reminders || { useDefault: true };
    e.alarm = rm.useDefault ? { mode: 'default', minutes: [] }
      : rm.overrides?.length ? { mode: 'custom', minutes: rm.overrides.map(o => o.minutes) } : { mode: 'off', minutes: [] };
    if (g.start.date) {
      e.allDay = true; e.date = g.start.date; e.endDate = addDays(g.end.date, -1); e.time = ''; e.endTime = '';
    } else {
      const s = new Date(g.start.dateTime), en = new Date(g.end.dateTime);
      e.allDay = false; e.date = ymd(s); e.time = hm(s); e.endDate = ymd(en); e.endTime = hm(en);
    }
    e.updatedAt = Date.parse(g.updated) || Date.now();
    if (!e.id) e.id = 'g_' + g.id;
    return e;
  },
  range() {
    const min = new Date(calCursor.getFullYear(), calCursor.getMonth() - 2, 1);
    const max = new Date(calCursor.getFullYear(), calCursor.getMonth() + 7, 1);
    return [min, max];
  },
  async push() {
    for (const e of Object.values(state.items)) {
      if (e.type !== 'event' || !e.dirty || !state.items[e.id]) continue;
      // 반복 일정 '전체' 수정/삭제 → 원본(마스터) 일정에 적용
      if (e.seriesOp && e.recurringId) {
        const url = `${CAL}/${encodeURIComponent(e.recurringId)}`;
        try {
          if (e.seriesOp === 'delete') await G.req(url, { method: 'DELETE' }, 'none');
          else {
            const m = await G.req(url);
            const ms = m.start.date || ymd(new Date(m.start.dateTime));   // 반복 시작일은 그대로 유지
            const body = this.toG({ ...e, repeat: null, date: ms, endDate: addDays(ms, daysBetween(e.date, e.endDate || e.date)) });
            delete body.extendedProperties;   // 완료 표시는 날짜별(각 회차)이라 반복 전체에는 넣지 않음
            if (e.repeatTouched) body.recurrence = e.repeat?.freq ? [toRRule(e.repeat, e.allDay || !e.time)] : [];
            await G.req(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          }
        } catch (err) { if (![404, 410].includes(err.status)) throw err; }
        for (const x of Object.values(state.items)) if (x.type === 'event' && x.recurringId === e.recurringId && (x === e || !x.dirty)) delete state.items[x.id];
        continue;   // 바로 뒤 pull 에서 새 반복 일정들을 다시 받아옴
      }
      if (e.deleted) {
        if (e.gcalId) { try { await G.req(`${CAL}/${encodeURIComponent(e.gcalId)}`, { method: 'DELETE' }, 'none'); } catch (err) { if (![404, 410].includes(err.status)) throw err; } }
        delete state.items[e.id]; continue;
      }
      const headers = { 'Content-Type': 'application/json' };
      // 완료 체크만 바꾼 경우: 완료 표시만 고침 (내가 만들지 않은 초대 일정도 체크 가능)
      if (e.doneOnly && e.gcalId) {
        try {
          const g = await G.req(`${CAL}/${encodeURIComponent(e.gcalId)}`, { method: 'PATCH', headers, body: JSON.stringify({ extendedProperties: { private: { plannerDone: e.done ? '1' : '0' } } }) });
          state.items[e.id] = this.fromG(g, { id: e.id });
        } catch (err) { if (![404, 410].includes(err.status)) throw err; delete state.items[e.id]; }
        continue;
      }
      const body = JSON.stringify(this.toG(e));
      let g;
      if (e.gcalId) {
        try { g = await G.req(`${CAL}/${encodeURIComponent(e.gcalId)}`, { method: 'PATCH', headers, body }); }
        catch (err) { if (![404, 410].includes(err.status)) throw err; g = await G.req(CAL, { method: 'POST', headers, body }); }
      } else {
        g = await G.req(CAL, { method: 'POST', headers, body });
      }
      if (g.recurrence?.length) delete state.items[e.id];   // 반복 일정은 pull 에서 날짜별로 받아옴
      else state.items[e.id] = this.fromG(g, { id: e.id });
    }
  },
  // 알람이 켜진 할 일 → Google 캘린더에 '✅ 제목' 항목을 만들어 알림을 받음
  async pushTasks() {
    const headers = { 'Content-Type': 'application/json' };
    for (const t of Object.values(state.items)) {
      if (t.type !== 'task' || !t.calDirty) continue;
      const want = !t.deleted && t.due && t.alarm && t.alarm.mode !== 'off' && !(t.done && !t.repeat?.freq);
      if (!want) {
        if (t.gcalId) { try { await G.req(`${CAL}/${encodeURIComponent(t.gcalId)}`, { method: 'DELETE' }, 'none'); } catch (err) { if (![404, 410].includes(err.status)) throw err; } }
        t.gcalId = '';
      } else {
        const body = this.toG({ title: '✅ ' + t.title, note: t.note || '', date: t.due, endDate: t.due, time: t.time || '', endTime: '', allDay: !t.time, repeat: t.repeat, alarm: t.alarm });
        if (t.time) { const d = new Date(`${t.due}T${t.time}`); d.setMinutes(d.getMinutes() + 30); body.end.dateTime = `${ymd(d)}T${hm(d)}:00`; }
        body.extendedProperties = { private: { plannerTask: t.id } };
        body.transparency = 'transparent';   // 바쁨으로 표시하지 않음
        let g;
        if (t.gcalId) {
          try { g = await G.req(`${CAL}/${encodeURIComponent(t.gcalId)}`, { method: 'PATCH', headers, body: JSON.stringify(body) }); }
          catch (err) { if (![404, 410].includes(err.status)) throw err; }
        }
        if (!g) g = await G.req(CAL, { method: 'POST', headers, body: JSON.stringify(body) });
        t.gcalId = g.id;
      }
      t.calDirty = false;
    }
  },
  async pull() {
    const [min, max] = this.range();
    const got = new Set(); let pageToken = '';
    do {
      const qs = new URLSearchParams({ timeMin: min.toISOString(), timeMax: max.toISOString(), singleEvents: 'true', maxResults: '2500', showDeleted: 'false' });
      if (pageToken) qs.set('pageToken', pageToken);
      const r = await G.req(`${CAL}?${qs}`);
      for (const g of r.items || []) {
        if (g.status === 'cancelled' || !g.start) continue;
        if (g.extendedProperties?.private?.plannerTask) continue;   // 할 일 알람용 항목은 할 일 탭에서 관리
        got.add(g.id);
        const local = Object.values(state.items).find(i => i.type === 'event' && i.gcalId === g.id);
        if (local?.dirty) continue;
        const e = this.fromG(g, local ? { id: local.id } : {});
        state.items[e.id] = e;
      }
      pageToken = r.nextPageToken || '';
    } while (pageToken);
    // 캘린더에서 지워진 일정은 로컬에서도 제거
    const minS = ymd(min), maxS = ymd(max);
    for (const e of Object.values(state.items)) {
      if (e.type === 'event' && e.gcalId && !e.dirty && !got.has(e.gcalId) && e.date >= minS && e.date < maxS) delete state.items[e.id];
    }
  }
};

/* ---------- 동기화 조정 ---------- */
let syncing = false, syncAgain = false, syncTimer;
function setStatus(kind, text) {
  $('#syncDot').className = 'dot ' + (kind || '');
  $('#syncText').textContent = text;
}
function idleStatus() {
  updateBanner();
  if (!settings.clientId) return setStatus('', '연결 안 됨');
  if (!G.valid()) return setStatus('err', '로그인 필요');
  setStatus('ok', settings.lastSync ? '동기화됨 ' + hm(new Date(settings.lastSync)) : '연결됨');
}
// 연결이 안 된 동안 화면 위에 큰 연결 배너 표시
function updateBanner() {
  const show = !!settings.clientId && !G.valid();
  $('#connectBanner').hidden = !show;
  if (!show) { $('#connectErr').hidden = true; return; }
  const again = localStorage.getItem('everConnected') === '1';
  $('#connectTitle').textContent = again ? 'Google 연결이 만료되었습니다' : 'Google 계정 연결';
  $('#connectDesc').textContent = again ? '보안상 1시간마다 만료됩니다. 눌러서 다시 연결하세요.' : '한 번 연결하면 PC와 같은 일정·할 일·메모가 보입니다.';
  $('#connectBtn').textContent = again ? '다시 연결' : '연결하기';
}
function scheduleSync(delay = 2500) {
  if (!settings.autoSync || !G.valid()) { idleStatus(); return; }
  setStatus('busy', '대기 중…');
  clearTimeout(syncTimer); syncTimer = setTimeout(syncAll, delay);
}
async function syncAll({ quiet = true } = {}) {
  if (syncing) { syncAgain = true; return; }
  if (!G.valid()) { idleStatus(); return; }
  syncing = true; setStatus('busy', '동기화 중…');
  try {
    await Cal.push();
    await Cal.pull();
    await Sheet.sync();
    settings.lastSync = Date.now(); saveSettings();
    if (dbReady) await DB.set('state', state);
    if (!quiet) toast('동기화 완료');
    idleStatus();
  } catch (e) {
    console.error(e);
    if (e instanceof AuthError) { setStatus('err', '로그인 필요'); if (!quiet) toast('Google 로그인이 필요합니다.'); }
    else { setStatus('err', '동기화 오류'); toast('동기화 실패: ' + e.message.slice(0, 120), 5000); }
  } finally {
    syncing = false;
    if (!Ink.open_) render(); else renderSettingsInfo();
    if (syncAgain) { syncAgain = false; scheduleSync(500); }
  }
}
async function loginAndSync() {
  $('#connectErr').hidden = true;
  try { if (!G.valid()) await G.login(); await syncAll({ quiet: false }); }
  catch (e) {
    toast(e.message, 4500); idleStatus();
    $('#connectErr').textContent = '⚠️ ' + e.message; $('#connectErr').hidden = false;
  }
}
$('#connectBtn').onclick = loginAndSync;
// 예전에 연결했던 기기는, 만료 후 화면을 처음 터치할 때 자동으로 다시 연결
document.addEventListener('pointerdown', e => {
  if (G.valid() || !settings.clientId || localStorage.getItem('everConnected') !== '1') return;
  if (e.target.closest('#connectBtn, #syncBtn, #loginBtn, #syncNowBtn, #logoutBtn, dialog, .editor')) return;
  if (Date.now() - (window._autoAuthAt || 0) < 60000) return;
  window._autoAuthAt = Date.now();
  loginAndSync();
}, true);

/* =========================================================
   화면
   ========================================================= */
let currentView = 'calendar';
const TITLES = { calendar: '캘린더', tasks: '할 일', gantt: '간트 차트', memos: '메모', timer: '타이머 · 시간 기록', settings: '설정' };
function showView(v) {
  currentView = v;
  $$('.nav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $('#viewTitle').textContent = TITLES[v];
  render();
}
function render() {
  if (currentView === 'calendar') renderCalendar();
  else if (currentView === 'tasks') renderTasks();
  else if (currentView === 'memos') renderMemos();
  else if (currentView === 'gantt') renderGantt();
  else if (currentView === 'timer') renderTimer();
  else renderSettingsInfo();
}

/* ---------- 캘린더 ---------- */
let calCursor = new Date(); calCursor.setDate(1);
let selectedDate = ymd(new Date());

function eventsOn(day) {
  return live('event').filter(e => e.repeat?.freq && !e.seriesOp
    ? occursOn(e.repeat, e.date, day)                       // 아직 캘린더에 안 올라간 반복 일정
    : e.date <= day && (e.endDate || e.date) >= day)
    .sort(byTime);
}
// 시간순 정렬: 종일 일정 → 시간 있는 일정·할 일(이른 시간부터) → 시간 없는 할 일, 같으면 중요도 높은 것 먼저
const timeKey = i => i.type === 'event' && (i.allDay || !i.time) ? '' : i.time ? String(i.time).padStart(5, '0') : '99';
const byTime = (a, b) => timeKey(a).localeCompare(timeKey(b)) || ((b.priority || 0) - (a.priority || 0));
// 해당 날짜의 할 일 (반복 할 일은 앞으로 돌아올 날짜에도 미리 표시)
function tasksOn(day) {
  return live('task').filter(t => t.repeat?.freq
    ? t.due === day || (day >= (t.repeatStart || t.due) && occursOn(t.repeat, t.repeatStart || t.due, day))
    : t.due === day).sort(byTime);
}
// 그 날짜에 완료했는지 (루틴은 날짜별로 기록, 캘린더 일정은 각 날짜(회차)마다 따로)
const isDoneOn = (t, day) => t.type === 'event' ? !!t.done : t.repeat?.freq ? (t.doneDates || []).includes(day) : !!t.done;
// 캘린더 일정 완료 체크 (이미 다른 수정이 대기 중이면 그 수정과 함께 올라감)
function toggleEvent(e, done) {
  upsert({ ...e, done, dirty: true, doneOnly: !e.dirty || !!e.doneOnly });
}
// 목록·간트의 루틴 체크박스가 가리키는 날짜: 오늘이 반복일이면 오늘, 아니면 다음 차례
const rowDay = t => { const today = ymd(new Date()); return t.repeat?.freq && occursOn(t.repeat, t.repeatStart || t.due, today) ? today : (t.due || today); };
// D-Day 표시: D-3 / D-Day / D+2
const ddayOf = t => t.ddayDate || t.due || '';
function ddayLabel(due) { const n = daysBetween(ymd(new Date()), due); return n === 0 ? 'D-Day' : n > 0 ? `D-${n}` : `D+${-n}`; }
function renderDdayStrip() {
  const list = live('task').filter(t => t.dday && ddayOf(t) && !t.done).sort((a, b) => ddayOf(a).localeCompare(ddayOf(b)));
  const el = $('#ddayStrip'); el.hidden = !list.length;
  const today = ymd(new Date());
  el.innerHTML = list.map(t => `<button data-task="${t.id}" class="${ddayOf(t) === today ? 'today' : ''}" title="D-Day: ${fmtDate(ddayOf(t))}"><b>${ddayLabel(ddayOf(t))}</b>${esc(t.title)}</button>`).join('');
}
$('#ddayStrip').addEventListener('click', e => { const b = e.target.closest('[data-task]'); if (b) openTask(state.items[b.dataset.task]); });

function renderCalendar() {
  const y = calCursor.getFullYear(), m = calCursor.getMonth();
  $('#monthLabel').textContent = `${y}년 ${m + 1}월`;
  const start = new Date(y, m, 1 - new Date(y, m, 1).getDay());
  const today = ymd(new Date());
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = ymd(d);
    const cls = ['day', d.getMonth() !== m && 'other', d.getDay() === 0 && 'sun', d.getDay() === 6 && 'sat', k === today && 'today', k === selectedDate && 'sel'].filter(Boolean).join(' ');
    // 칸에 다 안 들어가는 항목·긴 제목은 CSS 에서 자동으로 잘림
    html += `<div class="${cls}" data-date="${k}"><span class="num">${d.getDate()}</span>` +
      [...eventsOn(k), ...tasksOn(k)].sort(byTime).map(t => {
        if (t.type === 'event') return `<span class="pill ${t.done ? 'done' : ''}">${esc(t.title)}</span>`;
        const real = t.due === k;   // 반복 할 일의 '미리 보기' 날짜는 드래그 불가
        return `<span class="pill task ${isDoneOn(t, k) ? 'done' : ''}" ${real ? `data-tid="${t.id}"` : ''}>${t.dday && real && ddayOf(t) === k ? '🎯' : ''}${esc(t.title)}</span>`;
      }).join('') +
      live('task').filter(t => t.dday && t.ddayDate === k && t.ddayDate !== t.due).map(t => `<span class="pill dday">🎯 ${esc(t.title)}</span>`).join('') + `</div>`;
  }
  $('#calGrid').innerHTML = html;
  renderDdayStrip();
  renderAgenda();
}
function agendaTask(t, day) {
  const real = t.due === day;
  return `<div class="agenda-item" data-task="${t.id}" ${real ? `data-tid="${t.id}"` : ''}><input type="checkbox" class="tcheck" data-day="${day}" ${isDoneOn(t, day) ? 'checked' : ''} title="완료"><span class="bar task"></span><span class="time">${t.time ? esc(t.time) : t.repeat?.freq ? '루틴' : '할 일'}</span><span style="${isDoneOn(t, day) ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(t.title)}${t.dday && real && ddayOf(t) ? `<span class="dd">${ddayLabel(ddayOf(t))}</span>` : ''}${t.repeat?.freq ? `<span class="rep">🔁 ${esc(repeatLabel(t.repeat))}</span>` : ''}</span></div>`;
}
// 선택한 날부터 일주일치 목록 (일정·할 일을 섞어 시간순)
function renderAgenda() {
  const days = [...Array(7)].map((_, i) => addDays(selectedDate, i));
  const sd = parseYmd(days[6]);
  $('#agendaTitle').textContent = `${fmtDate(selectedDate)} ~ ${sd.getMonth() + 1}/${sd.getDate()}`;
  const today = ymd(new Date());
  $('#agendaList').innerHTML = days.map(day => {
    const items = [...eventsOn(day), ...tasksOn(day)].sort(byTime), memos = live('memo').filter(mm => mm.date === day);
    const logs = live('log').filter(l => l.date === day), logSec = logs.reduce((a, l) => a + (l.seconds || 0), 0);
    const body =
      items.map(e => e.type === 'event' ? `<div class="agenda-item ${e.done ? 'done' : ''}" data-event="${e.id}"><input type="checkbox" class="tcheck echeck" ${e.done ? 'checked' : ''} title="완료"><span class="bar"></span><span class="time">${e.allDay ? '종일' : esc(e.time) + (e.endTime ? '<br>~' + esc(e.endTime) : '')}</span><span>${esc(e.title)}${e.recurring || e.repeat?.freq ? ' <span class="rep">🔁</span>' : ''}${e.alarm?.mode === 'custom' ? ' <span class="rep">🔔</span>' : ''}${e.dirty ? ' <small class="muted">(동기화 대기)</small>' : ''}</span></div>` : agendaTask(e, day)).join('') +
      memos.map(mm => `<div class="agenda-item" data-memo="${mm.id}"><span class="bar memo"></span><span class="time">메모</span><span>${esc(mm.title || '제목 없는 메모')}</span></div>`).join('') +
      (logs.length ? `<div class="agenda-item" data-logday="${day}"><span class="bar log"></span><span class="time">⏱️ ${durLabel(logSec)}</span><span class="muted">${esc([...new Set(logs.map(l => l.title))].join(', '))}</span></div>` : '');
    const d = parseYmd(day);
    return `<div class="agenda-day"><div class="agenda-date ${day === today ? 'is-today' : ''}" data-date="${day}">${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${day === today ? ' · 오늘' : ''}</div>${body || '<div class="agenda-none">일정 없음</div>'}</div>`;
  }).join('');
}
let suppressClickUntil = 0;
$('#calGrid').addEventListener('click', e => {
  if (Date.now() < suppressClickUntil) return;
  const d = e.target.closest('.day'); if (!d) return;
  selectedDate = d.dataset.date;
  const dd = parseYmd(selectedDate);
  if (dd.getMonth() !== calCursor.getMonth()) { calCursor = new Date(dd.getFullYear(), dd.getMonth(), 1); }
  renderCalendar();
});
$('#calGrid').addEventListener('dblclick', e => { const d = e.target.closest('.day'); if (d) openTask(null, d.dataset.date); });
$('#agendaList').addEventListener('click', e => {
  if (Date.now() < suppressClickUntil) return;
  const dh = e.target.closest('.agenda-date');
  if (dh) { selectedDate = dh.dataset.date; const dd = parseYmd(selectedDate); calCursor = new Date(dd.getFullYear(), dd.getMonth(), 1); renderCalendar(); return; }
  if (e.target.classList.contains('echeck')) { const ev = state.items[e.target.closest('[data-event]').dataset.event]; if (ev) toggleEvent(ev, e.target.checked); return; }
  if (e.target.classList.contains('tcheck')) { const t = state.items[e.target.closest('[data-task]').dataset.task]; if (t) toggleTask(t, e.target.checked, e.target.dataset.day); return; }
  const it = e.target.closest('.agenda-item'); if (!it) return;
  if (it.dataset.event) openEvent(state.items[it.dataset.event]);
  else if (it.dataset.task) openTask(state.items[it.dataset.task]);
  else if (it.dataset.memo) Ink.openMemo(state.items[it.dataset.memo]);
  else if (it.dataset.logday) showView('timer');
});
let monthPullTimer;
function moveMonth(delta) {
  calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + delta, 1);
  renderCalendar();
  if (G.valid()) { clearTimeout(monthPullTimer); monthPullTimer = setTimeout(() => syncAll(), 700); }
}
$('#prevMonth').onclick = () => moveMonth(-1);
$('#nextMonth').onclick = () => moveMonth(1);
$('#todayBtn').onclick = () => { const t = new Date(); calCursor = new Date(t.getFullYear(), t.getMonth(), 1); selectedDate = ymd(t); renderCalendar(); };
$('#addHereBtn').onclick = () => openTask(null, selectedDate);
// 좌우 스와이프로 달 이동
(() => {
  let sx = 0, sy = 0;
  const g = $('#calGrid');
  g.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  g.addEventListener('touchend', e => {
    if (drag || Date.now() < suppressClickUntil) return;   // 드래그 중엔 달 넘기지 않음
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) moveMonth(dx < 0 ? 1 : -1);
  });
})();

/* ---------- 할 일 날짜 바꾸기 (드래그) ---------- */
// 마감일을 옮기면 시작일도 같은 만큼 함께 이동
function setTaskDates(t, start, due) {
  const n = { ...t, due, start: start && start <= due ? start : (start ? due : '') };
  if (n.repeat?.freq && due !== t.due) n.repeatStart = due;          // 루틴은 옮긴 날부터 다시 반복
  if (n.gcalId || (n.alarm && n.alarm.mode !== 'off')) n.calDirty = true;
  upsert(n);
}
function moveTask(id, newDue) {
  const t = state.items[id]; if (!t || !newDue || t.due === newDue) return;
  const delta = t.due ? daysBetween(t.due, newDue) : 0;
  setTaskDates(t, t.start ? addDays(t.start, delta) : '', newDue);
  toast(`📅 '${t.title}' → ${fmtDate(newDue)}`);
}

// 달력·일주일 목록에서 할 일을 끌어 다른 날짜에 놓기 (마우스: 바로 끌기 / 터치: 꾹 누른 뒤 끌기)
let drag = null;
function dropTarget(x, y) {
  const el = document.elementFromPoint(x, y);
  return el?.closest('.day[data-date], .agenda-date[data-date], .task-day[data-date], .task-none[data-date], .task-item[data-day]') || null;
}
function beginDrag(st) {
  st.active = true;
  st.ghost = document.createElement('div'); st.ghost.className = 'drag-ghost';
  st.ghost.textContent = '📅 ' + (state.items[st.id]?.title || '');
  document.body.appendChild(st.ghost); document.body.classList.add('dragging');
  navigator.vibrate?.(25);
  moveGhost(st.x, st.y);
}
function moveGhost(x, y) {
  drag.ghost.style.left = x + 'px'; drag.ghost.style.top = y + 'px';
  const t = dropTarget(x, y);
  if (t !== drag.target) { drag.target?.classList.remove('drop'); t?.classList.add('drop'); drag.target = t; }
}
function endDrag(apply) {
  const st = drag; drag = null; if (!st) return;
  clearTimeout(st.timer);
  if (!st.active) return;
  st.ghost.remove(); document.body.classList.remove('dragging'); st.target?.classList.remove('drop');
  suppressClickUntil = Date.now() + 400;
  if (apply && st.target) moveTask(st.id, st.target.dataset.date || st.target.dataset.day);
}
for (const box of [$('#calGrid'), $('#agendaList'), $('#taskList')]) {
  box.addEventListener('pointerdown', e => {
    if (e.target.closest('input, button, select')) return;
    const el = e.target.closest('[data-tid]'); if (!el || drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const st = drag = { id: el.dataset.tid, x: e.clientX, y: e.clientY, pid: e.pointerId, mouse: e.pointerType === 'mouse', active: false };
    if (!st.mouse) st.timer = setTimeout(() => { if (drag === st) beginDrag(st); }, 380);
  });
  box.addEventListener('contextmenu', e => { if (e.target.closest('[data-tid]')) e.preventDefault(); });
}
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pid) return;
  if (!drag.active) {
    const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    if (drag.mouse && dist > 6) beginDrag(drag);
    else if (!drag.mouse && dist > 10) { endDrag(false); return; }   // 꾹 누르기 전에 움직이면 그냥 스크롤
    if (!drag?.active) return;
  }
  e.preventDefault();
  moveGhost(e.clientX, e.clientY);
});
document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pid) endDrag(true); });
document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pid) endDrag(false); });
document.addEventListener('touchmove', e => { if (drag?.active) e.preventDefault(); }, { passive: false });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag) endDrag(false); });

/* ---------- 일정 다이얼로그 ---------- */
let editingEvent = null, seriesLoad = 0;
const evRepeat = repeatBox($('#eventRepeat'), () => $('#eventForm').date.value);
const evAlarm = alarmBox($('#eventAlarm'));
const evMode = modeSwitch($('.modes[data-for=event]'), dateOnly => {
  const f = $('#eventForm');
  f.allDay.checked = dateOnly; $('#eventDialog').classList.toggle('all-day', dateOnly);
  if (!dateOnly && !f.time.value) { const d = new Date(); d.setMinutes(0); d.setHours(d.getHours() + 1); f.time.value = hm(d); }
  evAlarm.setKind(dateOnly);
});
const isInstance = ev => !!ev?.recurringId;
function openEvent(ev, date) {
  editingEvent = ev;
  const f = $('#eventForm'), dlg = $('#eventDialog');
  const now = new Date(); now.setMinutes(0); now.setHours(now.getHours() + 1);
  const e = ev || { title: '', date, endDate: date, time: hm(now), endTime: '', allDay: false, note: '' };
  f.title.value = e.title; f.date.value = e.date; f.endDate.value = e.endDate || e.date;
  f.time.value = e.time || ''; f.endTime.value = e.endTime || ''; f.allDay.checked = !!e.allDay; f.note.value = e.note || '';
  f.location.value = e.location || ''; f.done.checked = !!e.done;
  $('#toTaskBtn').hidden = !!ev;   // 새로 만들 때만: 할 일로 바꿔 만들기
  dlg.classList.toggle('all-day', !!e.allDay);
  $('#eventDialogTitle').textContent = ev ? '일정 수정' : '새 일정';
  $('#eventDelete').hidden = !ev;
  // 반복 일정의 한 날짜를 연 경우: '이 날짜만 / 전체' 선택
  $('#scopeBox').hidden = !isInstance(ev);
  f.scope.value = 'one'; seriesLoad++;
  evRepeat.set(isInstance(ev) ? null : ev?.repeat);
  evMode.set(!!e.allDay);
  evAlarm.set(ev ? ev.alarm || { mode: 'default', minutes: [] } : { mode: 'custom', minutes: [DEFAULT_MIN.time] }, !!e.allDay);
  $('#eventRepeat').hidden = isInstance(ev);
  eventSourceNote();
  dlg.returnValue = '';
  dlg.showModal();
  if (!ev) f.title.focus();
}
function eventSourceNote(extra = '') {
  const ev = editingEvent;
  $('#eventSource').innerHTML = (ev?.gcalId
    ? `Google 캘린더 일정${ev.link ? ` · <a href="${esc(ev.link)}" target="_blank" rel="noopener">캘린더에서 열기</a>` : ''}`
    : (G.valid() ? '저장하면 Google 캘린더에 추가됩니다.' : 'Google 로그인 후 캘린더에 자동으로 올라갑니다.')) + extra;
}
$('#eventForm').addEventListener('change', e => {
  if (e.target.name !== 'scope' || !isInstance(editingEvent)) return;
  const all = e.target.value === 'all';
  $('#eventRepeat').hidden = !all;
  if (!all) { eventSourceNote(); return; }
  eventSourceNote('<br>전체 수정: 제목·시간·메모·반복 규칙이 모든 날짜에 적용됩니다 (시작일은 유지).');
  if (!G.valid()) { eventSourceNote('<br>⚠️ 오프라인이라 현재 반복 규칙을 불러오지 못했습니다. 반복을 바꾸려면 다시 선택하세요.'); return; }
  const token = ++seriesLoad;
  G.req(`${CAL}/${encodeURIComponent(editingEvent.recurringId)}`).then(m => {
    if (token !== seriesLoad) return;
    const r = fromRRule(m.recurrence);
    if (r?.unsupported) { $('#eventRepeat').hidden = true; eventSourceNote('<br>이 일정의 반복 규칙은 복잡해서 Google 캘린더에서만 바꿀 수 있습니다. (제목·시간은 여기서 수정 가능)'); }
    else evRepeat.set(r);
  }).catch(err => console.error(err));
});
$('#eventForm').date.onchange = e => { const f = $('#eventForm'); if (!f.endDate.value || f.endDate.value < e.target.value) f.endDate.value = e.target.value; };
$('#eventDialog').addEventListener('close', () => {
  if ($('#eventDialog').returnValue !== 'save') return;
  const f = $('#eventForm');
  const e = editingEvent ? { ...editingEvent } : { id: uid(), type: 'event' };
  Object.assign(e, {
    title: f.title.value.trim() || '(제목 없음)', date: f.date.value, endDate: f.endDate.value && f.endDate.value >= f.date.value ? f.endDate.value : f.date.value,
    allDay: f.allDay.checked, time: f.allDay.checked ? '' : f.time.value, endTime: f.allDay.checked ? '' : f.endTime.value, note: f.note.value,
    location: f.location.value.trim(), done: f.done.checked, dirty: true, deleted: false, doneOnly: false
  });
  if (!e.allDay && !e.time) e.allDay = true;
  e.alarm = evAlarm.get();
  if (isInstance(editingEvent)) {
    if (f.scope.value === 'all') { e.seriesOp = 'edit'; e.repeatTouched = evRepeat.touched && !$('#eventRepeat').hidden; e.repeat = evRepeat.get(); }
    else { delete e.seriesOp; delete e.repeat; }
  } else {
    e.repeat = evRepeat.get();
  }
  selectedDate = e.date;
  upsert(e);
  if (e.repeat?.freq && !e.seriesOp) toast('🔁 ' + repeatLabel(e.repeat) + ' 반복 일정으로 저장했습니다');
});
// 새로 만들던 내용을 그대로 할 일 창으로 / 일정 창으로 옮기기
$('#toTaskBtn').onclick = () => {
  const f = $('#eventForm'), timed = !f.allDay.checked && f.time.value;
  const draft = { title: f.title.value.trim(), due: f.date.value, time: timed ? f.time.value : '', note: f.note.value };
  $('#eventDialog').close('switch');
  openTask(null, draft.due, draft);
};
$('#eventDelete').onclick = () => {
  const ev = editingEvent; if (!ev) return;
  const all = isInstance(ev) && $('#eventForm').scope.value === 'all';
  if (!confirm((all ? '반복 일정 전체를 삭제할까요?' : isInstance(ev) ? '이 날짜의 일정만 삭제할까요?' : '이 일정을 삭제할까요?') + (ev.gcalId ? '\n(Google 캘린더에서도 삭제됩니다)' : ''))) return;
  if (all) {
    for (const x of live('event')) if (x.recurringId === ev.recurringId && x.id !== ev.id) x.deleted = true;   // 화면에서 바로 숨김
    upsert({ ...ev, seriesOp: 'delete', deleted: true, dirty: true });
  } else if (ev.gcalId) removeItem(ev.id);
  else { delete state.items[ev.id]; persist(); }
  $('#eventDialog').close('deleted');
};

/* ---------- 할 일 ---------- */
let taskFilter = 'week';
// 할 일 한 줄 (day: 그 날짜 기준으로 완료 체크 — 루틴은 날짜별)
function taskRow(t, day) {
  const today = ymd(new Date()), d = day || rowDay(t), done = isDoneOn(t, d);
  const due = day || t.due;
  return `
    <li class="task-item ${done ? 'done' : ''}" data-id="${t.id}" ${day ? `data-day="${day}"` : ''} ${!t.repeat?.freq || !day || day === t.due ? `data-tid="${t.id}"` : ''}>
      <input type="checkbox" ${done ? 'checked' : ''} title="${t.repeat?.freq ? fmtDate(d) + ' 완료' : '완료'}">
      <div class="body">
        <div class="title">${t.priority ? `<span class="prio">${'!'.repeat(t.priority)}</span>` : ''}${esc(t.title)}${t.dday && ddayOf(t) ? `<span class="dd" title="D-Day: ${fmtDate(ddayOf(t))}">${ddayLabel(ddayOf(t))}</span>` : ''}</div>
        ${!day && due ? `<span class="badge ${!done && due < today ? 'over' : ''}">${due === today ? '오늘' : fmtDate(due)}${!done && due < today ? ' · 지남' : ''}</span>` : ''}${t.time ? `<span class="badge"> ${esc(t.time)}</span>` : ''}${t.alarm?.mode && t.alarm.mode !== 'off' ? `<span class="rep">🔔 ${esc(alarmLabel(t.alarm, !t.time))}</span>` : ''}
        ${t.repeat?.freq ? `<span class="rep">🔁 ${esc(repeatLabel(t.repeat))}</span>` : ''}
        ${t.note ? `<div class="badge">${esc(t.note.slice(0, 80))}</div>` : ''}
      </div>
    </li>`;
}
// 할 일 목록 안의 캘린더 일정 한 줄 (체크하면 완료 표시, 누르면 일정 창)
function eventRow(e, day) {
  const t = e.allDay ? (e.endDate && e.endDate !== e.date ? `~${fmtDate(e.endDate)}` : '종일') : `${esc(e.time)}${e.endTime ? '~' + esc(e.endTime) : ''}`;
  return `
    <li class="task-item ev ${e.done ? 'done' : ''}" data-eid="${e.id}" data-day="${day}">
      <input type="checkbox" ${e.done ? 'checked' : ''} title="완료">
      <div class="body">
        <div class="title"><span class="ev-tag">📅</span>${esc(e.title)}</div>
        <span class="badge">${t}</span>${e.location ? `<span class="badge">📍 ${esc(e.location)}</span>` : ''}${e.recurring ? '<span class="rep">🔁</span>' : ''}
        ${e.note ? `<div class="badge">${esc(e.note.slice(0, 80))}</div>` : ''}
      </div>
    </li>`;
}
let showEvents = localStorage.getItem('showEvents') !== '0';
$('#showEvents').checked = showEvents;
$('#showEvents').onchange = e => { showEvents = e.target.checked; localStorage.setItem('showEvents', showEvents ? '1' : '0'); renderTasks(); };
// 기본 보기: 오늘부터 선택한 주(1~8주)만큼 날짜별 (위: 밀린 할 일 · 아래: 날짜 없는 할 일)
function renderTaskWeek() {
  const today = ymd(new Date()), days = 7 * (+$('#taskWeeks').value || 1);
  const head = (txt, cls = '', date = '') => `<li class="task-day ${cls}" ${date ? `data-date="${date}"` : ''}>${txt}</li>`;
  let html = '';
  const overdue = live('task').filter(t => !t.repeat?.freq && !t.done && t.due && t.due < today).sort((a, b) => a.due.localeCompare(b.due) || byTime(a, b));
  if (overdue.length) html += head(`⚠️ 밀린 할 일 ${overdue.length}개`, 'over') + overdue.map(t => taskRow(t)).join('');
  for (let i = 0; i < days; i++) {
    const day = addDays(today, i), d = parseYmd(day);
    if (i > 0 && d.getDay() === 1) html += '<li class="task-week"></li>';   // 주가 바뀌는 곳 구분선
    const evs = showEvents ? eventsOn(day) : [];
    const list = [...evs, ...tasksOn(day)].sort(byTime);
    html += head(`${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${i === 0 ? ' · 오늘' : i === 1 ? ' · 내일' : ''}`, i === 0 ? 'today' : '', day) +
      (list.length ? list.map(t => t.type === 'event' ? eventRow(t, day) : taskRow(t, day)).join('') : `<li class="task-none" data-date="${day}">${showEvents ? '할 일·일정 없음' : '할 일 없음'}</li>`);
  }
  const noDate = live('task').filter(t => !t.due && !t.repeat?.freq && !t.done).sort(byTime);
  if (noDate.length) html += head(`📌 날짜 없는 할 일 ${noDate.length}개`) + noDate.map(t => taskRow(t)).join('');
  $('#taskList').innerHTML = html;
}
function renderTasks() {
  if (taskFilter === 'week') return renderTaskWeek();
  const today = ymd(new Date());
  let list = live('task');
  if (taskFilter === 'active') list = list.filter(t => !t.done || t.lastDone === today);   // 오늘 완료한 건 남겨 둠
  if (taskFilter === 'done') list = list.filter(t => t.done);
  if (taskFilter === 'routine') list = list.filter(t => t.repeat?.freq);
  list.sort((a, b) => (a.done - b.done) || ((a.due || '9999').localeCompare(b.due || '9999')) || byTime(a, b) || (b.updatedAt - a.updatedAt));
  $('#taskList').innerHTML = list.length ? list.map(t => taskRow(t)).join('') : `<div class="empty">${taskFilter === 'done' ? '완료한 할 일이 없습니다' : '할 일이 없습니다 🎉'}</div>`;
}
$('#taskList').addEventListener('click', e => {
  if (Date.now() < suppressClickUntil) return;
  const li = e.target.closest('.task-item'); if (!li) return;
  if (li.dataset.eid) {   // 캘린더 일정 줄
    const ev = state.items[li.dataset.eid]; if (!ev) return;
    if (e.target.type === 'checkbox') toggleEvent(ev, e.target.checked); else openEvent(ev);
    return;
  }
  const t = state.items[li.dataset.id];
  if (e.target.type === 'checkbox') toggleTask(t, e.target.checked, li.dataset.day || rowDay(t));
  else openTask(t);
});
// 완료 체크: 체크 표시만 바뀌고 목록에서 사라지지 않음. 루틴은 그 날짜(day)만 완료로 기록
function toggleTask(t, done, day) {
  if (t.repeat?.freq) {
    const d = day || rowDay(t);
    const set = new Set(t.doneDates || []);
    if (done) set.add(d); else set.delete(d);
    const n = { ...t, done: false, doneDates: [...set].sort().slice(-500) };
    n.lastDone = n.doneDates.length ? n.doneDates[n.doneDates.length - 1] : '';
    n.due = nextOpenDay(n) || n.due;     // 다음에 할 회차 (알람·D-Day 기준)
    upsert(n); return;
  }
  upsert({ ...t, done, lastDone: done ? ymd(new Date()) : t.lastDone || '', calDirty: t.calDirty || !!t.gcalId || (!done && t.alarm?.mode && t.alarm.mode !== 'off') });
}
// 예전 버전 데이터 옮기기: 메모 안에 함께 들어 있던 손글씨 → 메모별 낱장 보관 (한 번만)
async function migrateInk() {
  let n = 0;
  for (const m of Object.values(state.items)) {
    if (m.type !== 'memo' || !Array.isArray(m.strokes)) continue;
    if (m.strokes.length) { const ink = { strokes: m.strokes, height: m.height || PAGE_H }; await DB.set('ink:' + m.id, ink); await InkStore.makeThumb(m.id, ink).catch(() => { }); }
    m.hasInk = m.strokes.length > 0; delete m.strokes; n++;
  }
  if (n) await DB.set('state', state);
  return n;
}
// 예전 버전 데이터 옮기기: 루틴을 완료하면 날짜만 넘어가던 방식 → 날짜별 완료 기록(doneDates)
// 예전에 완료한 회차(lastDone)를 체크된 상태로 살려서 다시 눌러 취소할 수 있게 함
function migrateTasks() {
  let changed = 0;
  for (const t of Object.values(state.items)) {
    if (t.type !== 'task' || t.deleted || !t.repeat?.freq || t.doneDates) continue;
    const start = t.repeatStart || t.due;
    t.doneDates = t.lastDone && t.lastDone >= start ? [t.lastDone] : [];
    t.done = false;
    t.due = nextOpenDay(t) || t.due;
    t.updatedAt = Date.now(); changed++;
  }
  if (changed) DB.set('state', state).catch(() => { });
  return changed;
}
// 루틴의 다음 할 회차: 오늘부터 아직 완료 안 한 첫 반복일
function nextOpenDay(t) {
  const start = t.repeatStart || t.due, today = ymd(new Date()), done = new Set(t.doneDates || []);
  let d = today < start ? start : today;
  for (let i = 0; i < 800; i++, d = addDays(d, 1)) {
    if (t.repeat.endType === 'until' && t.repeat.until && d > t.repeat.until) return '';
    if (occursOn(t.repeat, start, d) && !done.has(d)) return d;
  }
  return '';
}
$('#quickTask').addEventListener('submit', e => {
  e.preventDefault();
  const title = $('#quickTaskInput').value.trim(); if (!title) return;
  const dday = $('#quickDday').checked, gantt = $('#quickGantt').checked;
  upsert({ id: uid(), type: 'task', title, due: $('#quickTaskDue').value || (dday || gantt ? ymd(new Date()) : ''), done: false, priority: 0, note: '', dday, gantt });
  $('#quickTaskInput').value = ''; $('#quickTaskDue').value = ymd(new Date()); $('#quickTaskInput').focus();
});
$('#quickTaskDue').value = ymd(new Date());   // 날짜 기본값 = 오늘
// 볼 기간(주 단위) — 고른 값은 기억
try { const w = localStorage.getItem('taskWeeks'); if (w) $('#taskWeeks').value = w; } catch { }
$('#taskWeeks').onchange = e => {
  try { localStorage.setItem('taskWeeks', e.target.value); } catch { }
  taskFilter = 'week'; $$('.filters .chip').forEach(x => x.classList.toggle('active', x.dataset.filter === 'week'));
  renderTasks();
};
$$('.filters .chip').forEach(c => c.onclick = () => { taskFilter = c.dataset.filter; $$('.filters .chip').forEach(x => x.classList.toggle('active', x === c)); renderTasks(); });

let editingTask = null;
// 🎯 D-Day 표시를 켜면 D-Day 날짜 칸이 나옴 (비워 두면 마감일 기준)
function showDdayField() {
  const f = $('#taskForm');
  $('#ddayField').hidden = !f.dday.checked;
  f.ddayDate.placeholder = f.due.value || '';
}
$('#taskForm').dday.addEventListener('change', () => {
  const f = $('#taskForm');
  if (f.dday.checked && !f.ddayDate.value) f.ddayDate.value = f.due.value || ymd(new Date());
  showDdayField();
  if (f.dday.checked) f.ddayDate.focus();
});
const taskRepeat = repeatBox($('#taskRepeat'), () => $('#taskForm').due.value);
const taskAlarm = alarmBox($('#taskAlarm'));
const taskMode = modeSwitch($('.modes[data-for=task]'), dateOnly => {
  const f = $('#taskForm');
  $('#taskDialog').classList.toggle('date-only', dateOnly);
  if (!dateOnly && !f.time.value) f.time.value = '09:00';
  if (!f.due.value) f.due.value = ymd(new Date());
  taskAlarm.setKind(dateOnly);
});
function openTask(t, due = '', draft = null) {
  editingTask = t;
  const f = $('#taskForm');
  f.title.value = t?.title || draft?.title || ''; f.due.value = t ? t.due || '' : due; f.priority.value = String(t?.priority || 0); f.note.value = t?.note || draft?.note || '';
  $('#toEventBtn').hidden = !!t;   // 새로 만들 때만: 캘린더 일정으로 바꿔 만들기
  f.start.value = t?.start || ''; f.dday.checked = !!t?.dday; f.ddayDate.value = t?.ddayDate || ''; showDdayField(); f.gantt.checked = !!t?.gantt; f.done.checked = t ? isDoneOn(t, rowDay(t)) : false;
  taskRepeat.set(t?.repeat);
  const tm = t?.time || draft?.time || '';
  f.time.value = tm;
  taskMode.set(!tm); $('#taskDialog').classList.toggle('date-only', !tm);
  taskAlarm.set(t?.alarm, !tm);
  $('#taskDelete').hidden = !t;
  $('#taskDialog').returnValue = '';
  $('#taskDialog').showModal();
}
$('#taskDialog').addEventListener('close', () => {
  if ($('#taskDialog').returnValue !== 'save') return;
  const f = $('#taskForm');
  const t = editingTask ? { ...editingTask } : { id: uid(), type: 'task', done: false };
  Object.assign(t, { title: f.title.value.trim() || '(제목 없음)', due: f.due.value, priority: Number(f.priority.value), note: f.note.value });
  t.time = taskMode.dateOnly ? '' : f.time.value;
  t.dday = f.dday.checked; t.gantt = f.gantt.checked;
  t.ddayDate = t.dday ? (f.ddayDate.value || '') : '';
  if (t.dday && !t.ddayDate && !t.due) t.ddayDate = ymd(new Date());
  if ((t.gantt || f.start.value) && !t.due) t.due = f.start.value || ymd(new Date());
  t.start = f.start.value && f.start.value <= t.due ? f.start.value : '';
  t.alarm = taskAlarm.get();
  if (t.alarm.mode !== 'off' && !t.due) t.due = ymd(new Date());
  if (t.alarm.mode !== 'off' || t.gcalId) t.calDirty = true;
  const r = taskRepeat.get();
  if (r) {
    if (!t.due) t.due = ymd(new Date());
    if (taskRepeat.touched || !t.repeatStart || t.due !== editingTask?.due) {
      // 시작일이 규칙에 안 맞으면(예: 화요일인데 월·수·금 선택) 가장 가까운 날짜로 맞춤
      if (!occursOn(r, t.due, t.due)) t.due = nextOccurrence(r, t.due, t.due) || t.due;
      t.repeatStart = t.due;
    }
    t.repeat = r; t.done = false;
  } else { t.repeat = null; t.repeatStart = ''; }
  const wantDone = f.done.checked;
  if (t.repeat?.freq) {
    t.done = false;
    if (editingTask && wantDone !== isDoneOn(editingTask, rowDay(editingTask))) { toggleTask(t, wantDone, rowDay(editingTask)); return; }
    if (!editingTask && wantDone) { toggleTask(t, true, rowDay(t)); return; }
  } else if (wantDone !== !!editingTask?.done) { toggleTask(t, wantDone); return; }
  upsert(t);
  if (r) toast(`🔁 ${repeatLabel(r)} 루틴 · 다음: ${fmtDate(t.due)}`);
});
$('#toEventBtn').onclick = () => {
  const f = $('#taskForm'), title = f.title.value.trim(), date = f.due.value || selectedDate || ymd(new Date());
  const time = taskMode.dateOnly ? '' : f.time.value, note = f.note.value;
  $('#taskDialog').close('switch');
  openEvent(null, date);
  const g = $('#eventForm');
  g.title.value = title; g.note.value = note;
  if (time) { evMode.set(false); g.time.value = time; } else evMode.set(true);
  g.title.focus();
};
$('#taskDelete').onclick = () => { if (editingTask && confirm('이 할 일을 삭제할까요?')) { removeItem(editingTask.id); $('#taskDialog').close('deleted'); } };

/* ---------- 간트 차트 ---------- */
// 간트에는 '📊 간트 차트에 표시'를 켠 할 일만 나옴
let ganttStart = addDays(ymd(new Date()), -3);
const gDims = () => window.innerWidth < 600 ? { col: 28, name: 120 } : { col: 36, name: 220 };
// 반복 루틴의 전체 기간: 반복 시작일 ~ 종료일(없으면 계속 = null)
function routineSpan(t) {
  const r = t.repeat, s = t.repeatStart && t.repeatStart <= t.due ? t.repeatStart : t.due;
  if (r.endType === 'until' && r.until) return { s, e: r.until < s ? s : r.until };
  if (r.endType === 'count' && r.count) {
    let d = s, n = 0, last = s;
    for (let i = 0; i < 3660 && n < r.count; i++, d = addDays(d, 1)) if (occursOn(r, s, d)) { n++; last = d; }
    return { s, e: last };
  }
  return { s, e: null };
}
function ganttRows(withDone) {
  return live('task').filter(t => t.gantt && t.due && (withDone || !t.done)).map(t => {
    if (t.repeat?.freq) { const { s, e } = routineSpan(t); return { t, s, e, routine: true }; }
    return { t, s: t.start && t.start <= t.due ? t.start : t.due, e: t.due, routine: false };
  });
}
function renderGantt() {
  const span = +$('#ganttSpan').value, { col, name } = gDims();
  const days = [...Array(span)].map((_, i) => addDays(ganttStart, i)), end = days[span - 1];
  const today = ymd(new Date());
  const rows = ganttRows($('#ganttDone').checked)
    .filter(r => (r.e === null || r.e >= ganttStart) && r.s <= end)
    .sort((a, b) => a.s.localeCompare(b.s) || (a.e || '9').localeCompare(b.e || '9'));
  const W = span * col;
  let head = `<div class="g-row g-head"><div class="g-name" style="width:${name}px">할 일</div><div class="g-track" style="width:${W}px">`;
  days.forEach((d, i) => { if (i === 0 || d.endsWith('-01')) head += `<span class="g-month" style="left:${i * col + 4}px">${+d.slice(5, 7)}월</span>`; });
  head += `<div class="g-days" style="padding-top:16px">${days.map(d => {
    const dw = parseYmd(d).getDay();
    return `<div style="width:${col}px" class="${dw === 0 ? 'sun' : dw === 6 ? 'sat' : ''} ${d === today ? 'today' : ''}">${+d.slice(8)}<small>${DOW[dw]}</small></div>`;
  }).join('')}</div></div></div>`;
  let cols = '';
  days.forEach((d, i) => { const dw = parseYmd(d).getDay(); if (dw === 0 || dw === 6) cols += `<div class="g-col we" style="left:${name + i * col}px;width:${col}px"></div>`; });
  const ti = daysBetween(ganttStart, today);
  if (ti >= 0 && ti < span) cols += `<div class="g-col now" style="left:${name + ti * col + col / 2}px"></div>`;

  const body = rows.map(({ t, s, e, routine }) => {
    const eVis = e === null || e > end ? end : e;
    const si = Math.max(0, daysBetween(ganttStart, s)), ei = Math.min(span - 1, daysBetween(ganttStart, eVis));
    const bw = (ei - si + 1) * col - 4;
    const cls = ['gbar', routine ? 'routine' : (t.priority ? 'p' + t.priority : ''), t.done ? 'done' : '', s === e ? 'single' : '', s < ganttStart ? 'cut-l' : '', (e === null || e > end) ? 'cut-r' : ''].join(' ');
    const label = `${t.dday && ddayOf(t) ? ddayLabel(ddayOf(t)) + ' · ' : ''}${routine ? '🔁 ' + esc(repeatLabel(t.repeat)) + ' · ' : ''}${esc(t.title)}`;
    let inner;
    if (routine) {
      // 반복되는 날마다 점: 지난 회차 / 이번 차례(주황) / 앞으로
      let dots = '';
      for (let i = si; i <= ei; i++) {
        const d = days[i];
        if (!occursOn(t.repeat, s, d)) continue;
        const k = (t.doneDates || []).includes(d) ? 'past' : d === t.due ? 'next' : '';
        dots += `<span class="gdot ${k}" style="left:${(i - si) * col + col / 2 - 2}px"></span>`;
      }
      inner = `<span class="h h-l"></span>${dots}<span class="h h-r"></span>`;
    } else inner = `<span class="h h-l"></span>${bw < 100 ? '' : label}<span class="h h-r"></span>`;
    const outside = routine || bw < 100;   // 루틴·짧은 막대는 제목을 막대 오른쪽에
    const tip = routine ? `${s} ~ ${e || '계속'}` : (s === e ? e : `${s} ~ ${e}`);
    return `<div class="g-row"><div class="g-name" style="width:${name}px" data-open="${t.id}"><input type="checkbox" class="tcheck" data-done="${t.id}" ${isDoneOn(t, rowDay(t)) ? 'checked' : ''} title="${routine ? fmtDate(rowDay(t)) + ' 완료' : '완료'}"><span>${routine ? '🔁 ' : ''}${esc(t.title)}</span><button class="g-x" data-unpin="${t.id}" title="간트에서 빼기">✕</button></div>` +
      `<div class="g-track" style="width:${W}px"><div class="${cls}" data-gid="${t.id}" style="left:${si * col + 2}px;width:${bw}px" title="${esc(t.title)} (${tip})">${inner}</div>` +
      (outside && si * col + bw + 8 < W - 120 ? `<span class="glabel" style="left:${si * col + bw + 8}px">${label}</span>` : '') + `</div></div>`;
  }).join('');
  const picked = live('task').filter(t => t.gantt).length;
  const empty = picked
    ? '이 기간에 표시할 할 일이 없습니다. ‹ › 로 기간을 옮겨 보세요.'
    : '간트 차트에 표시할 할 일을 골라 주세요.<br><br><button type="button" class="primary" data-pick>☑ 할 일 선택</button>';
  $('#gantt').innerHTML = `<div class="g-inner" style="width:${name + W}px">${head}${cols}${body || `<div class="g-empty" style="width:${name + W}px">${empty}</div>`}</div>`;
  $('#ganttNote').textContent = '막대나 이름을 누르면 편집 창이 열립니다 · 날짜 이동은 캘린더·할 일 탭에서 끌어서 · ✕ 는 간트에서만 빼기';
}
$('#ganttPrev').onclick = () => { ganttStart = addDays(ganttStart, -7); renderGantt(); };
$('#ganttNext').onclick = () => { ganttStart = addDays(ganttStart, 7); renderGantt(); };
$('#ganttToday').onclick = () => { ganttStart = addDays(ymd(new Date()), -3); renderGantt(); };
$('#ganttSpan').onchange = $('#ganttDone').onchange = renderGantt;
$('#ganttAdd').onclick = () => { openTask(null, ymd(new Date())); $('#taskForm').gantt.checked = true; };
$('#gantt').addEventListener('click', e => {
  const x = e.target.closest('[data-unpin]');
  if (x) { e.stopPropagation(); const t = state.items[x.dataset.unpin]; upsert({ ...t, gantt: false }); toast(`'${t.title}' 을(를) 간트에서 뺐습니다 (할 일은 그대로)`); return; }
  if (e.target.matches('[data-done]')) { e.stopPropagation(); const t = state.items[e.target.dataset.done]; if (t) toggleTask(t, e.target.checked, rowDay(t)); return; }
  if (e.target.closest('[data-pick]')) return openPicker();
  const n = e.target.closest('[data-open], .gbar[data-gid]'); if (n) openTask(state.items[n.dataset.open || n.dataset.gid]);
});

// 간트에 표시할 할 일 고르기
function openPicker() {
  const list = live('task').filter(t => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  $('#pickList').innerHTML = list.length ? list.map(t => `<label><input type="checkbox" value="${t.id}" ${t.gantt ? 'checked' : ''}><span>${t.repeat?.freq ? '🔁 ' : ''}${esc(t.title)}</span><span class="meta">${t.due ? (t.start ? fmtDate(t.start) + ' ~ ' : '') + fmtDate(t.due) : '날짜 없음'}</span></label>`).join('')
    : '<div class="empty">진행 중인 할 일이 없습니다</div>';
  $('#pickDialog').returnValue = ''; $('#pickDialog').showModal();
}
$('#ganttPick').onclick = openPicker;
$('#pickAll').onclick = () => { const b = [...$$('#pickList input')]; const all = b.every(x => x.checked); b.forEach(x => x.checked = !all); };
$('#pickDialog').addEventListener('close', () => {
  if ($('#pickDialog').returnValue !== 'save') return;
  const today = ymd(new Date()); let changed = 0;
  for (const box of $$('#pickList input')) {
    const t = state.items[box.value]; if (!t || !!t.gantt === box.checked) continue;
    state.items[t.id] = { ...t, gantt: box.checked, due: t.due || (box.checked ? today : ''), updatedAt: Date.now() }; changed++;
  }
  if (changed) persist();
});

// 막대 드래그: 가운데 = 통째로 이동, 왼쪽 끝 = 시작일, 오른쪽 끝 = 마감일 (루틴은 반복 시작일/종료일)
const GANTT_DRAG = false;   // 간트에서는 날짜 이동 안 함 (막대를 누르면 편집 창)
$('#gantt').addEventListener('pointerdown', e => {
  if (!GANTT_DRAG) return;
  const bar = e.target.closest('.gbar'); if (!bar || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  const t = state.items[bar.dataset.gid]; if (!t) return;
  const mode = e.target.classList.contains('h-l') ? 'l' : e.target.classList.contains('h-r') ? 'r' : 'm';
  const { col } = gDims(), x0 = e.clientX, left0 = parseFloat(bar.style.left), w0 = parseFloat(bar.style.width);
  const routine = !!t.repeat?.freq;
  const span0 = routine ? routineSpan(t) : null;
  const s0 = routine ? span0.s : (t.start && t.start <= t.due ? t.start : t.due);
  const e0 = routine ? (span0.e || addDays(ganttStart, +$('#ganttSpan').value - 1)) : t.due;
  const len = daysBetween(s0, e0);
  try { bar.setPointerCapture(e.pointerId); } catch { }
  bar.classList.add('moving');
  let d = 0;
  const move = ev => {
    d = Math.round((ev.clientX - x0) / col);
    if (mode === 'm') bar.style.left = left0 + d * col + 'px';
    else if (mode === 'r') bar.style.width = Math.max(col - 4, w0 + Math.max(d, -len) * col) + 'px';
    else { const dd = Math.min(d, len); bar.style.left = left0 + dd * col + 'px'; bar.style.width = w0 - dd * col + 'px'; }
  };
  const up = ev => {
    bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up);
    bar.classList.remove('moving');
    if (ev.type === 'pointercancel') { renderGantt(); return; }
    if (Math.abs(ev.clientX - x0) < 4) { openTask(t); return; }          // 그냥 누르기 = 편집
    if (!d) { renderGantt(); return; }
    if (routine) moveRoutine(t, mode, d, s0, e0, len);
    else if (mode === 'm') setTaskDates(t, t.start ? addDays(t.start, d) : '', addDays(e0, d));
    else if (mode === 'r') { const ne = addDays(e0, Math.max(d, -len)); setTaskDates(t, ne === s0 ? (t.start ? s0 : '') : s0, ne); }
    else setTaskDates(t, addDays(s0, Math.min(d, len)), e0);
    const n = state.items[t.id];
    toast(routine ? `🔁 ${n.title}: ${repeatLabel(n.repeat)} · 다음 ${fmtDate(n.due)}`
      : `📊 ${n.title}: ${n.start ? fmtDate(n.start) + ' ~ ' : ''}${fmtDate(n.due)}`);
  };
  bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
});
// 루틴 막대 조정: 이동 = 반복 전체를 d일 이동, 오른쪽 끝 = 반복 종료일, 왼쪽 끝 = 반복 시작일
function moveRoutine(t, mode, d, s0, e0, len) {
  const r = { ...t.repeat }; let start = s0, due = t.due;
  if (mode === 'm') {
    start = addDays(s0, d); due = addDays(t.due, d);
    if (r.endType === 'until' && r.until) r.until = addDays(r.until, d);
  } else if (mode === 'r') {
    r.endType = 'until'; r.until = addDays(e0, Math.max(d, -len)); delete r.count;
  } else {
    start = addDays(s0, Math.min(d, len));
  }
  // 다음 차례(due)가 새 규칙에 맞는 날이 되도록 조정
  if (due < start || !occursOn(r, start, due)) due = nextOccurrence(r, start, addDays(due < start ? start : due, -1)) || start;
  const n = { ...t, repeat: r, repeatStart: start, due };
  if (n.gcalId || (n.alarm && n.alarm.mode !== 'off')) n.calDirty = true;
  upsert(n);
}
window.addEventListener('resize', () => currentView === 'gantt' && renderGantt());

/* ---------- 메모 목록 ---------- */
function renderMemos() {
  const q = $('#memoSearch').value.trim().toLowerCase();
  const list = live('memo').filter(m => !q || (m.title + ' ' + m.text).toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt);
  const grid = $('#memoGrid');
  if (!list.length) { grid.innerHTML = `<div class="empty">${q ? '검색 결과가 없습니다' : '메모가 없습니다. 손글씨로 첫 메모를 써 보세요!'}</div>`; return; }
  grid.innerHTML = list.map(m => `
    <div class="memo-card" data-id="${m.id}">
      <canvas width="400" height="300"></canvas>
      <div class="meta"><b>${esc(m.title || '제목 없는 메모')}</b>${(m.updatedAt || 0) > (settings.lastSync || 0) ? '<p style="color:var(--warn)">⏳ 동기화 대기</p>' : ''}<p>${esc(m.text || '')}</p><p>${fmtDate(m.date)}</p></div>
    </div>`).join('');
  list.forEach((m, i) => paintMemoCard(grid.children[i].querySelector('canvas'), m));
}
// 다른 기기에서 고친 손글씨를 아직 이 기기에 받지 않았는지
const inkStale = m => !!m.inkFileId && (m.inkLocalAt || 0) < (m.inkUpdatedAt || 0);
// 카드 미리보기: 저장해 둔 작은 이미지 사용 (손글씨 전체를 매번 다시 그리지 않음)
async function paintMemoCard(canvas, m) {
  let url = await InkStore.thumb(m.id);
  if (!url && m.hasInk && !inkStale(m)) { const ink = await InkStore.get(m.id); if (ink) url = await InkStore.makeThumb(m.id, ink).catch(() => null); }
  if (!canvas.isConnected) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const note = (t) => { ctx.fillStyle = '#9097a8'; ctx.font = '20px system-ui, sans-serif'; ctx.fillText(t, 16, canvas.height - 18); };
  if (url) {
    const img = new Image();
    img.onload = () => { if (!canvas.isConnected) return; ctx.drawImage(img, 0, 0); if (inkStale(m)) note('↻ 새로 고친 손글씨는 열면 불러옵니다'); };
    img.src = url; return;
  }
  if (m.text) {
    ctx.fillStyle = '#6b7083'; ctx.font = '22px system-ui, sans-serif';
    m.text.split('\n').slice(0, 8).forEach((l, i) => ctx.fillText(l.slice(0, 30), 16, 36 + i * 30));
  }
  if (inkStale(m)) note('✍️ 손글씨는 열면 불러옵니다');
}
$('#memoSearch').addEventListener('input', renderMemos);
$('#memoGrid').addEventListener('click', e => { const c = e.target.closest('.memo-card'); if (c) Ink.openMemo(state.items[c.dataset.id]); });
$('#newMemoBtn').onclick = () => Ink.openMemo(null);

/* =========================================================
   손글씨 엔진 (벡터 획 저장 → 어느 기기에서도 선명)
   ========================================================= */
const PAGE_W = 1000, PAGE_H = 1400, RES = 2;
const COLORS = ['#111827', '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#f59e0b'];
const HL_COLORS = ['#fde047', '#86efac', '#93c5fd', '#f9a8d4'];
const SLICE_H = PAGE_H * 2;      // 아주 긴 이미지(긴 스크린샷)는 이 높이씩 나눠 여러 쪽으로
const IMG_MAX_W = 1600;          // 불러온 사진은 가로 이 픽셀로 줄여 저장
const PNG_MAX_H = PAGE_H * 10;   // Drive 자동 PNG 는 앞쪽 약 10쪽까지

/* 펜 종류
   pen 만년필(누르는 힘에 따라 굵기 변화) · ballpen 볼펜(거의 일정) · pencil 연필(옅은 흑연 느낌)
   marker 마커(굵고 일정) · highlighter 형광펜(반투명) · eraser 지우개 */
const TOOL_MUL = { pen: 1, ballpen: 1, pencil: 1, marker: 2.5, highlighter: 5, eraser: 6 };
const TOOL_DEFAULTS = {
  pen: { w: 3, c: '#111827' }, ballpen: { w: 2, c: '#2563eb' }, pencil: { w: 2, c: '#111827' },
  marker: { w: 4, c: '#dc2626' }, highlighter: { w: 3, c: '#fde047' }, eraser: { w: 3 }
};
const _soft = new Map();
// 연필: 색을 흰색 쪽으로 35% 섞어 흑연처럼 옅게
function softColor(c) {
  if (!_soft.has(c)) {
    const n = parseInt(String(c).slice(1), 16);
    const mix = v => Math.round(v + (255 - v) * 0.35);
    _soft.set(c, /^#[0-9a-f]{6}$/i.test(c) ? `rgb(${mix(n >> 16 & 255)},${mix(n >> 8 & 255)},${mix(n & 255)})` : c);
  }
  return _soft.get(c);
}
function strokeStyle(ctx, s) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
  ctx.globalAlpha = s.tool === 'highlighter' ? 0.35 : 1;
  ctx.strokeStyle = ctx.fillStyle = s.tool === 'eraser' ? '#000' : s.tool === 'pencil' ? softColor(s.color) : s.color;
}
const baseWidth = s => s.width * (TOOL_MUL[s.tool] || 1);
const pw = (s, p) => {
  const b = baseWidth(s);
  if (s.tool === 'pen') return b * (0.35 + 1.3 * p);
  if (s.tool === 'pencil') return b * (0.6 + 0.8 * p);
  if (s.tool === 'ballpen') return b * (0.9 + 0.2 * p);
  return b;
};
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// 펜/지우개: i번째 점까지 구간을 이어 그림 (압력에 따라 굵기 변화)
function drawSeg(ctx, s, i) {
  const P = s.points, p0 = P[Math.max(0, i - 2)], p1 = P[i - 1], p2 = P[i];
  const a = mid(p0, p1), b = mid(p1, p2);
  ctx.beginPath(); ctx.lineWidth = pw(s, (p1[2] + p2[2]) / 2);
  ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(p1[0], p1[1], b[0], b[1]); ctx.stroke();
}
function drawTail(ctx, s) {
  const P = s.points, n = P.length;
  if (n === 1) { ctx.beginPath(); ctx.arc(P[0][0], P[0][1], pw(s, P[0][2]) / 2, 0, Math.PI * 2); ctx.fill(); return; }
  const a = mid(P[n - 2], P[n - 1]);
  ctx.beginPath(); ctx.lineWidth = pw(s, P[n - 1][2]); ctx.moveTo(a[0], a[1]); ctx.lineTo(P[n - 1][0], P[n - 1][1]); ctx.stroke();
}
function drawStroke(ctx, s) {
  ctx.save(); strokeStyle(ctx, s);
  const P = s.points;
  if (s.tool === 'highlighter') {
    ctx.lineWidth = baseWidth(s); ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]);
    if (P.length === 1) ctx.lineTo(P[0][0] + 0.1, P[0][1]);
    for (let i = 1; i < P.length; i++) { const m = mid(P[i - 1], P[i]); ctx.quadraticCurveTo(P[i - 1][0], P[i - 1][1], m[0], m[1]); }
    if (P.length > 1) ctx.lineTo(P[P.length - 1][0], P[P.length - 1][1]);
    ctx.stroke();
  } else {
    for (let i = 1; i < P.length; i++) drawSeg(ctx, s, i);
    drawTail(ctx, s);
  }
  ctx.restore();
}
// 획이 차지하는 세로 범위 (쪽마다 그릴 때 관계없는 획은 건너뜀)
const _yr = new WeakMap();
function strokeYRange(s) {
  let r = _yr.get(s);
  if (!r) {
    let lo = Infinity, hi = -Infinity;
    for (const p of s.points) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
    const m = baseWidth(s) * 2 + 2; r = [lo - m, hi + m]; _yr.set(s, r);
  }
  return r;
}
function renderStrokes(ctx, strokes, y0 = -Infinity, y1 = Infinity) {
  for (const s of strokes) {
    if (!s.points?.length) continue;
    const [lo, hi] = strokeYRange(s);
    if (hi < y0 || lo > y1) continue;
    drawStroke(ctx, s);
  }
}

/* ---------- 손글씨 데이터: 쪽(pages) + 불러온 배경(assets) + 획(strokes) ----------
   { v: 2, height, pages: [{ h, bg?: { a: 배경id, p?: PDF쪽번호 } }], assets: { 배경id: { type, name, fileId? } }, strokes } */
function normInk(ink, fallbackH) {
  const o = { v: 2, strokes: ink?.strokes || [], assets: ink?.assets || {}, pages: ink?.pages };
  if (!o.pages?.length) {
    const n = Math.max(1, Math.round((ink?.height || fallbackH || PAGE_H) / PAGE_H));
    o.pages = Array.from({ length: n }, () => ({ h: PAGE_H }));
  }
  o.height = o.pages.reduce((a, p) => a + p.h, 0);
  o.trashFiles = ink?.trashFiles || [];   // 쪽을 지워 더 이상 안 쓰는 원본 → 다음 동기화 때 Drive 휴지통으로
  return o;
}
const inkHasBg = ink => !!ink?.pages?.some(p => p.bg);

// PDF 읽기 도구(pdf.js)는 PDF 를 처음 쓸 때만 불러옴
let pdfjsP = null;
function loadPdfjs() {
  if (!pdfjsP) {
    pdfjsP = import('./vendor/pdfjs/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href; return m; });
    pdfjsP.catch(() => { pdfjsP = null; });
  }
  return pdfjsP;
}
async function openPdf(data) {
  const lib = await loadPdfjs(), base = new URL('vendor/pdfjs/', location.href).href;
  return lib.getDocument({ data, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/' }).promise;
}

// 불러온 사진·PDF 원본: 기기에는 'asset:<id>', Drive 에는 파일 하나씩
const Assets = {
  blobs: new Map(), pdfs: new Map(),
  async put(aid, blob) { InkStore._keep(this.blobs, aid, blob, 30); await DB.set('asset:' + aid, blob); },
  async get(aid) {
    if (this.blobs.has(aid)) return this.blobs.get(aid);
    const b = await DB.get('asset:' + aid).catch(() => null);
    if (b) InkStore._keep(this.blobs, aid, b, 30);
    return b || null;
  },
  async del(aid) {
    this.blobs.delete(aid);
    const p = this.pdfs.get(aid); if (p) { this.pdfs.delete(aid); p.then(d => d.destroy()).catch(() => { }); }
    await DB.del('asset:' + aid).catch(() => { });
  },
  pdf(aid) {
    if (!this.pdfs.has(aid)) {
      const p = this.get(aid).then(async b => { if (!b) throw new Error('PDF 원본이 기기에 없습니다'); return openPdf(new Uint8Array(await b.arrayBuffer())); });
      p.catch(() => this.pdfs.delete(aid));
      this.pdfs.set(aid, p);
      while (this.pdfs.size > 3) { const [k, v] = this.pdfs.entries().next().value; this.pdfs.delete(k); v.then(d => d.destroy()).catch(() => { }); }
    }
    return this.pdfs.get(aid);
  },
  // 다른 기기에서 불러온 배경: 기기에 없으면 Drive 에서 받아 옴
  async ensure(assets) {
    let n = 0;
    for (const [aid, a] of Object.entries(assets || {})) {
      if (!a.fileId || await this.get(aid)) continue;
      if (!n++) toast('불러온 사진·PDF 받는 중…');
      try { await this.put(aid, await G.req(`${DRIVE}/files/${a.fileId}?alt=media`, {}, 'blob')); }
      catch (e) { if (e.status !== 404) throw e; }
    }
  }
};

// 배경 한 쪽을 ctx 의 (0, y) 에 그림. k = 1단위당 픽셀
async function drawPageBg(ctx, y, page, assets, k) {
  const a = page.bg && assets[page.bg.a]; if (!a) return false;
  const W = Math.round(PAGE_W * k), H = Math.round(page.h * k);
  if (a.type === 'application/pdf') {
    const doc = await Assets.pdf(page.bg.a), pg = await doc.getPage(page.bg.p || 1);
    const vp = pg.getViewport({ scale: W / pg.getViewport({ scale: 1 }).width });
    const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = Math.max(1, Math.round(vp.height));
    await pg.render({ canvas: tmp, viewport: vp, background: '#ffffff' }).promise;
    ctx.drawImage(tmp, 0, y, W, H); tmp.width = tmp.height = 0; pg.cleanup();
  } else {
    const blob = await Assets.get(page.bg.a); if (!blob) return false;
    const bmp = await createImageBitmap(blob); ctx.drawImage(bmp, 0, y, W, H); bmp.close();
  }
  return true;
}
// 배경 + 손글씨를 한 장으로 (PNG·미리보기용). 손글씨는 따로 그려 합쳐야 지우개가 배경을 지우지 않음
async function composeInk(ink, { scale = 1, maxH = Infinity, white = true } = {}) {
  ink = normInk(ink);
  const list = []; let H = 0;
  for (const p of ink.pages) { if (list.length && H + p.h > maxH) break; list.push([p, H]); H += p.h; }
  const W = Math.round(PAGE_W * scale), HP = Math.max(1, Math.round(H * scale));
  const c = document.createElement('canvas'); c.width = W; c.height = HP;
  const ctx = c.getContext('2d');
  if (white) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, HP); }
  for (const [p, y] of list) { try { await drawPageBg(ctx, Math.round(y * scale), p, ink.assets, scale); } catch (e) { console.warn('배경 그리기', e); } }
  const ic = document.createElement('canvas'); ic.width = W; ic.height = HP;
  const ictx = ic.getContext('2d'); ictx.setTransform(scale, 0, 0, scale, 0, 0); renderStrokes(ictx, ink.strokes, 0, H);
  ctx.drawImage(ic, 0, 0); ic.width = ic.height = 0;
  return { canvas: c, shown: list.length, total: ink.pages.length };
}
// 손글씨 → PNG 이미지 (흰 배경). scale 1 = 가로 1000px
async function inkPngBlob(ink, scale = 1, maxH = PNG_MAX_H) {
  const { canvas } = await composeInk(ink, { scale, maxH });
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  canvas.width = canvas.height = 0;
  return blob;
}
// Drive 에 두는 메모 이미지 이름: "메모 2026-12-02 제목.png"
function memoPngName(m) {
  const t = (m.title || '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 40);
  return `메모 ${m.date || ''}${t ? ' ' + t : ''}.png`;
}
// maxH 안에 들어가는 앞쪽 쪽 수 (첫 쪽은 항상 포함)
function pagesWithin(pages, maxH) { let H = 0, n = 0; for (const p of pages) { if (n && H + p.h > maxH) break; H += p.h; n++; } return n; }
const fileSafe = s => String(s || '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 60);
const toBlobP = (c, type, q) => new Promise(r => c.toBlob(r, type, q));

const Ink = {
  open_: false, memo: null, strokes: [], pages: [], assets: {}, redoStack: [], cur: null, height: PAGE_H,
  tool: 'pen', penOnly: localStorage.getItem('penOnly') === '1',
  // 펜 종류마다 굵기·색을 따로 기억
  ts: (() => { let saved = {}; try { saved = JSON.parse(localStorage.getItem('inkTools') || '{}'); } catch { }
    return Object.fromEntries(Object.entries(TOOL_DEFAULTS).map(([k, v]) => [k, { ...v, ...(saved[k] || {}) }])); })(),
  get width() { return this.ts[this.tool].w; },
  saveTools() { localStorage.setItem('inkTools', JSON.stringify(this.ts)); },
  els: [], offs: [], mounted: new Map(),
  init() {
    const P = this.paper = $('#paper');
    // 지우개 테두리: 지우개를 쓸 때 펜 끝(마우스) 위치에 지워지는 범위를 원으로 보여 줌
    this.ring = document.createElement('div'); this.ring.id = 'eraserRing'; $('#memoEditor').append(this.ring);
    P.addEventListener('pointerdown', e => { this.updRing(e); this.down(e); });
    P.addEventListener('pointermove', e => { this.updRing(e); this.move(e); });
    P.addEventListener('pointerup', e => { this.up(e); if (e.pointerType === 'touch') this.hideRing(); });
    P.addEventListener('pointercancel', e => { this.up(e); this.hideRing(); });
    P.addEventListener('pointerleave', () => { if (!this.cur) this.hideRing(); });
    P.addEventListener('click', e => { const b = e.target.closest('.pg-del'); if (b) this.deletePage(+b.dataset.del); });
    P.addEventListener('contextmenu', e => e.preventDefault());
    // 화면 근처(위아래 한두 쪽)에 들어온 쪽만 그림판을 만들고, 멀어지면 없앰
    this.io = new IntersectionObserver(entries => {
      for (const en of entries) { const i = +en.target.dataset.i; en.isIntersecting ? this.mount(i) : this.unmount(i); }
    }, { root: $('#editorBody'), rootMargin: '120% 0px' });
    $$('.seg button').forEach(b => b.onclick = () => this.setTool(b.dataset.tool));
    $('#penWidth').oninput = e => { this.ts[this.tool].w = Number(e.target.value); $('#penWidthVal').textContent = e.target.value; this.saveTools(); if (this.tool === 'eraser') this.previewRing(); };
    $('#undoBtn').onclick = () => this.undo();
    $('#redoBtn').onclick = () => this.redo();
    $('#clearInk').onclick = () => { if (this.strokes.length && confirm('손글씨를 모두 지울까요?\n(불러온 사진·PDF는 그대로 둡니다)')) { this.strokes = []; this.redoStack = []; this.redraw(); this.dirtyInk(); } };
    $('#penOnly').checked = this.penOnly; P.classList.toggle('pen-only', this.penOnly);
    $('#penOnly').onchange = e => this.setPenOnly(e.target.checked);
    $('#addPage').onclick = () => { this.addPages([{ h: PAGE_H }]); this.dirtyInk(); };
    $('#memoImportBtn').onclick = () => $('#memoImport').click();
    $('#memoImport').onchange = async e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) await this.importFiles(files); };
    // ✓ 저장: 기기에 저장 → 바로 Drive 동기화 (연결이 끊겨 있으면 로그인 창을 띄워 연결부터)
    $('#memoBack').onclick = () => {
      if (this.busy) return toast('불러오는 중입니다. 잠시만 기다려 주세요');
      this.close();
      if (!settings.clientId) return;
      if (G.valid()) syncAll({ quiet: false });
      else { toast('Google 연결 후 Drive에 올립니다…'); loginAndSync(); }
    };
    $('#memoExit').onclick = () => { if (!this.busy) this.discard(); };
    // 핸드폰 '뒤로' 버튼 = 저장하고 닫기
    window.addEventListener('popstate', () => { if (this.open_) this.close(true); });
    $('#memoDelete').onclick = () => { if (confirm('이 메모를 삭제할까요?')) { const id = this.memo.id; this.teardown(); this.open_ = false; $('#memoEditor').classList.add('hidden'); if (state.items[id]) removeItem(id); else { this.dropAssets(Object.keys(this.assets)); render(); } } };
    $('#memoPng').onclick = () => this.savePng();
    $('#memoTitle').oninput = $('#memoText').oninput = () => { this.autoGrow(); this.dirtyMeta(); };
    let rt; window.addEventListener('resize', () => { if (!this.open_) return; this.fitLines(); clearTimeout(rt); rt = setTimeout(() => this.remountAll(), 250); });
    document.addEventListener('keydown', e => {
      if (!this.open_) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    });
    this.setTool(this.tool);
  },
  setTool(tool) {
    this.tool = tool;
    $$('.seg button').forEach(x => x.classList.toggle('active', x.dataset.tool === tool));
    $('#penWidth').value = this.width; $('#penWidthVal').textContent = this.width;
    this.renderColors(); this.syncEraserUi();
  },
  renderColors() {
    const list = this.tool === 'highlighter' ? HL_COLORS : COLORS;
    const cur = this.ts[this.tool].c;
    $('#colors').style.visibility = this.tool === 'eraser' ? 'hidden' : 'visible';
    $('#colors').innerHTML = list.map(c => `<button data-c="${c}" class="${c === cur ? 'active' : ''}" style="background:${c}" aria-label="색 ${c}"></button>`).join('');
    $$('#colors button').forEach(b => b.onclick = () => { if (this.tool === 'eraser') return; this.ts[this.tool].c = b.dataset.c; this.saveTools(); this.renderColors(); });
  },
  async openMemo(m) {
    if (this.opening || this.open_) return;
    let ink = null;
    if (m) {
      this.opening = true;
      try {
        ink = await this.loadInk(m);
        if (ink && G.valid()) await Assets.ensure(ink.assets).catch(e => { console.error(e); toast('불러온 사진·PDF 일부를 받지 못했습니다'); });
      } finally { this.opening = false; }
      if (ink === false) return;
      m = state.items[m.id] || m;
    } else {
      m = { id: uid(), type: 'memo', title: '', text: '', date: currentView === 'calendar' ? selectedDate : ymd(new Date()), height: PAGE_H, inkFileId: '', pngFileId: '', inkUpdatedAt: 0, inkLocalAt: 0, inkSyncedAt: 0, hasInk: false, isNew: true };
    }
    ink = normInk(ink, m.height);
    this.memo = m; this.redoStack = [];
    this.strokes = structuredClone(ink.strokes); this.pages = structuredClone(ink.pages); this.assets = structuredClone(ink.assets);
    this.origInk = structuredClone({ strokes: ink.strokes, pages: ink.pages, assets: ink.assets, trashFiles: ink.trashFiles });
    this.trashFiles = [...ink.trashFiles]; this.removedAids = new Set();
    this.changed = false; this.inkChanged = false;
    // '나가기(저장 안 함)'용: 열 때 상태를 기억
    this.orig = structuredClone(m); this.wasNew = !!m.isNew; this.savedOnce = false; this.inkTouched = false;
    history.pushState({ memo: true }, '');
    $('#memoTitle').value = m.title || ''; $('#memoText').value = m.text || '';
    $('#memoEditor').classList.remove('hidden'); this.open_ = true;
    $('#editorBody').scrollTop = 0;
    this.buildPages(); this.autoGrow(); this.syncEraserUi();
  },
  // 메모를 열 때 손글씨 불러오기: 기기에 있으면 바로, 다른 기기에서 고친 최신본이면 Drive 에서 받아 옴.
  // 불러오지 못해 열면 안 되는 경우 false
  async loadInk(m) {
    const local = await InkStore.get(m.id);
    if (!inkStale(m)) return local;
    if (!G.valid()) {
      if (local) { toast('Google 연결이 끊겨 기기에 있던 손글씨로 엽니다'); return local; }
      toast('손글씨를 불러오려면 Google 연결이 필요합니다'); return false;
    }
    toast('손글씨 불러오는 중…');
    try {
      const ink = normInk(await Drive.download(m.inkFileId), m.height);
      await InkStore.put(m.id, ink);
      const cur = state.items[m.id] || m;
      Object.assign(cur, { inkLocalAt: cur.inkUpdatedAt, inkSyncedAt: cur.inkUpdatedAt, hasInk: ink.strokes.length > 0 || inkHasBg(ink), height: ink.height });
      persist({ silent: true, sync: false });
      Assets.ensure(ink.assets).then(() => InkStore.makeThumb(m.id, ink)).catch(() => { });
      return ink;
    } catch (e) {
      console.error(e);
      if (e.status === 404) { const cur = state.items[m.id] || m; cur.inkLocalAt = cur.inkUpdatedAt; persist({ silent: true, sync: false }); return local || null; }
      if (local) { toast('최신 손글씨를 받지 못해 기기에 있던 것으로 엽니다'); return local; }
      toast('손글씨를 불러오지 못했습니다: ' + e.message); return false;
    }
  },
  autoGrow() { const t = $('#memoText'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 300) + 'px'; },

  /* ----- 쪽 만들기 / 그림판 붙이고 떼기 ----- */
  calcOffs() { let y = 0; this.offs = this.pages.map(p => { const o = y; y += p.h; return o; }); this.height = y; },
  pageEl(i) {
    const p = this.pages[i], d = document.createElement('div');
    d.className = 'page ' + (p.bg ? 'has-bg' : 'blank'); d.dataset.i = i;
    d.style.aspectRatio = `${PAGE_W} / ${p.h}`;
    d.innerHTML = this.pageChrome(i);
    return d;
  },
  // 쪽 번호와 '이 쪽 삭제' 버튼 (쪽이 여러 개이거나 불러온 사진·PDF 쪽일 때)
  pageChrome(i) {
    const many = this.pages.length > 1, bg = !!this.pages[i].bg;
    return (many ? `<span class="pg-no">${i + 1}</span>` : '') +
      (many || bg ? `<button type="button" class="pg-del" data-del="${i}" title="이 쪽 삭제 (이 쪽에 쓴 필기도 함께 지워짐)" aria-label="${i + 1}쪽 삭제">✕</button>` : '');
  },
  deletePage(i) {
    const p = this.pages[i]; if (!p) return;
    const what = p.bg ? (this.assets[p.bg.a]?.type === 'application/pdf' ? `PDF ${p.bg.p}쪽` : '이 사진') : '이 쪽';
    if (!confirm(`${what}을(를) 메모에서 삭제할까요?
이 쪽에 쓴 필기도 함께 지워집니다.`)) return;
    const off = this.offs[i], h = p.h;
    // 이 쪽에 있던 획은 지우고, 아래쪽 획은 지운 높이만큼 위로 올림
    const next = [];
    for (const s of this.strokes) {
      const [lo, hi] = strokeYRange(s), c = (lo + hi) / 2;
      if (c >= off && c < off + h) continue;
      next.push(c >= off + h ? { ...s, points: s.points.map(q => [q[0], Math.round((q[1] - h) * 10) / 10, q[2]]) } : s);
    }
    this.strokes = next; this.redoStack = [];
    this.pages.splice(i, 1);
    if (!this.pages.length) this.pages.push({ h: PAGE_H });
    const keep = Math.min(i, this.pages.length - 1);
    this.buildPages();
    this.dirtyInk();
    requestAnimationFrame(() => this.els[keep]?.scrollIntoView({ block: 'start' }));
    toast('삭제했습니다');
  },
  buildPages() {
    this.teardown();
    this.calcOffs();
    this.els = this.pages.map((_, i) => this.pageEl(i));
    this.paper.replaceChildren(...this.els);
    this.fitLines();
    this.els.forEach(el => this.io.observe(el));
  },
  addPages(newPages) {
    const start = this.pages.length;
    this.pages.push(...newPages); this.calcOffs();
    if (start === 1 && this.els[0] && !this.els[0].querySelector('.pg-no')) { this.els[0].querySelector('.pg-del')?.remove(); this.els[0].insertAdjacentHTML('beforeend', this.pageChrome(0)); }
    for (let i = start; i < this.pages.length; i++) { const el = this.pageEl(i); this.els.push(el); this.paper.append(el); this.io.observe(el); }
    return start;
  },
  teardown() { this.io?.disconnect(); for (const i of [...this.mounted.keys()]) this.unmount(i); this.els = []; },
  scale() { const w = this.paper.getBoundingClientRect().width || 400; return Math.min(2, Math.max(1, w * (devicePixelRatio || 1) / PAGE_W)); },
  mount(i) {
    if (this.mounted.has(i) || !this.els[i]) return;
    const p = this.pages[i], off = this.offs[i], k = this.scale();
    const W = Math.round(PAGE_W * k), H = Math.round(p.h * k);
    const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    const rec = { k, ink: mk(), live: mk(), bg: null };
    for (const c of [rec.ink, rec.live]) c.getContext('2d').setTransform(k, 0, 0, k, 0, -off * k);
    if (p.bg) {
      rec.bg = mk(); this.els[i].prepend(rec.bg);
      drawPageBg(rec.bg.getContext('2d'), 0, p, this.assets, k).catch(e => { console.warn('배경', e); });
    }
    this.els[i].append(rec.ink, rec.live);
    this.mounted.set(i, rec);
    this.drawPageInk(i);
  },
  unmount(i) {
    const rec = this.mounted.get(i); if (!rec) return;
    for (const c of [rec.bg, rec.ink, rec.live]) if (c) { c.remove(); c.width = c.height = 0; }
    this.mounted.delete(i);
  },
  remountAll() { for (const i of [...this.mounted.keys()]) { this.unmount(i); this.mount(i); } },
  drawPageInk(i) {
    const rec = this.mounted.get(i); if (!rec) return;
    const ctx = rec.ink.getContext('2d'), off = this.offs[i], h = this.pages[i].h;
    ctx.clearRect(0, off, PAGE_W, h);
    renderStrokes(ctx, this.strokes, off, off + h);
  },
  redraw() { for (const i of this.mounted.keys()) this.drawPageInk(i); },
  fitLines() { const w = this.paper.getBoundingClientRect().width || PAGE_W; this.paper.style.setProperty('--line-gap', `${w * 0.045}px`); },

  /* ----- 사진·PDF 불러오기 ----- */
  async importFiles(files) {
    if (this.busy) return;
    this.busy = true;
    // 아무것도 안 쓴 빈 메모면 첫 빈 쪽을 불러온 것으로 바꿈, 아니면 맨 뒤에 이어 붙임
    const replaceBlank = this.pages.length === 1 && !this.pages[0].bg && !this.strokes.length;
    const added = [];
    try {
      for (const f of files) {
        const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (isPdf) added.push(...await this.importPdf(f));
        else if (f.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|heic|heif)$/i.test(f.name)) added.push(...await this.importImage(f));
        else toast(`'${f.name}'은(는) 불러올 수 없는 형식입니다`);
      }
    } catch (e) { console.error(e); toast('불러오기 실패: ' + e.message); }
    finally { this.busy = false; }
    if (!added.length) return;
    let first;
    if (replaceBlank) { this.pages = added; this.buildPages(); first = 0; }
    else first = this.addPages(added);
    this.dirtyInk();
    requestAnimationFrame(() => this.els[first]?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    toast(`${added.length}쪽을 불러왔습니다`);
  },
  async importImage(f) {
    let bmp;
    try { bmp = await createImageBitmap(f); }
    catch { throw new Error(`'${f.name}' 이미지를 읽지 못했습니다 (HEIC는 JPG로 바꿔 주세요)`); }
    const s = Math.min(1, IMG_MAX_W / bmp.width), W = Math.round(bmp.width * s), Htot = Math.round(bmp.height * s);
    const sliceW = Math.round(SLICE_H * W / PAGE_W), n = Math.ceil(Htot / sliceW), pages = [];
    for (let j = 0; j < n; j++) {
      const sy = j * sliceW, hPx = Math.min(sliceW, Htot - sy);
      const c = document.createElement('canvas'); c.width = W; c.height = hPx;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, hPx);
      ctx.drawImage(bmp, 0, sy / s, bmp.width, hPx / s, 0, 0, W, hPx);
      const blob = await toBlobP(c, 'image/jpeg', 0.85); c.width = c.height = 0;
      const aid = uid();
      this.assets[aid] = { type: 'image/jpeg', name: n > 1 ? `${f.name} (${j + 1}-${n})` : f.name };
      await Assets.put(aid, blob);
      pages.push({ h: Math.max(1, Math.round(hPx * PAGE_W / W)), bg: { a: aid } });
    }
    bmp.close();
    return pages;
  },
  async importPdf(f) {
    toast('PDF 여는 중…');
    const doc = await openPdf(new Uint8Array(await f.arrayBuffer()));
    const n = doc.numPages;
    if (n > 200 && !confirm(`${n}쪽짜리 PDF입니다.\n불러오는 데 오래 걸리고 Drive 용량도 많이 씁니다. 계속할까요?`)) { doc.destroy(); return []; }
    const aid = uid(), pages = [];
    for (let p = 1; p <= n; p++) {
      const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 1 });
      pages.push({ h: Math.max(1, Math.round(PAGE_W * vp.height / vp.width)), bg: { a: aid, p } });
      pg.cleanup();
      if (n > 20 && p % 20 === 0) toast(`PDF ${p}/${n}쪽 확인 중…`);
    }
    this.assets[aid] = { type: 'application/pdf', name: f.name };
    await Assets.put(aid, f.slice(0, f.size, 'application/pdf'));
    Assets.pdfs.set(aid, Promise.resolve(doc));
    return pages;
  },
  dropAssets(ids) { for (const aid of ids) Assets.del(aid); },

  /* ----- 지우개 테두리 ----- */
  ringSize() { return baseWidth({ tool: 'eraser', width: this.ts.eraser.w }) * this.paper.getBoundingClientRect().width / PAGE_W; },
  updRing(e) {
    if (this.penOnly && e.pointerType === 'touch') return;
    const erasing = this.cur ? this.cur.tool === 'eraser' : (this.tool === 'eraser' || (e.pointerType === 'pen' && (e.buttons & 32)));
    if (!erasing) return this.hideRing();
    const d = Math.max(4, this.ringSize()), st = this.ring.style;
    st.width = st.height = d + 'px'; st.left = e.clientX + 'px'; st.top = e.clientY + 'px'; st.display = 'block';
  },
  hideRing() { if (this.ring) this.ring.style.display = 'none'; },
  // 굵기를 바꿀 때 종이 가운데에 잠깐 크기를 보여 줌
  previewRing() {
    const r = this.paper.getBoundingClientRect(), b = $('#editorBody').getBoundingClientRect();
    const d = Math.max(4, this.ringSize()), st = this.ring.style;
    st.width = st.height = d + 'px'; st.left = (r.left + r.width / 2) + 'px'; st.top = ((Math.max(r.top, b.top) + Math.min(r.bottom, b.bottom)) / 2) + 'px'; st.display = 'block';
    clearTimeout(this._rt); this._rt = setTimeout(() => { if (!this.cur) this.hideRing(); }, 900);
  },
  syncEraserUi() { this.paper.classList.toggle('erasing', this.tool === 'eraser'); if (this.tool !== 'eraser') this.hideRing(); },

  /* ----- 필기 ----- */
  pos(e) {
    const r = this.paper.getBoundingClientRect(), k = PAGE_W / r.width;
    const p = e.pointerType === 'mouse' || e.pressure === 0 ? 0.5 : e.pressure;
    return [Math.round((e.clientX - r.left) * k * 10) / 10, Math.round((e.clientY - r.top) * k * 10) / 10, Math.round(p * 100) / 100];
  },
  setPenOnly(on) {
    this.penOnly = on; localStorage.setItem('penOnly', on ? '1' : '0');
    $('#penOnly').checked = on; this.paper.classList.toggle('pen-only', on);
  },
  /* ----- 손가락으로 페이지 넘기기 -----
     펜으로만 쓰기: 손가락 한 개로 넘김 / 아니면: 손가락 한 개는 필기, 두 개로 넘김.
     스크롤은 앱이 직접 처리 (브라우저 스크롤에 맡기면 펜 획까지 스크롤로 바뀌는 기기가 있어서) */
  touches: new Map(), scr: null,
  startScroll() {
    cancelAnimationFrame(this._fling);
    const ys = [...this.touches.values()].map(t => t.y);
    this.scr = { y: ys.reduce((a, b) => a + b, 0) / ys.length, n: ys.length, v: 0, t: performance.now() };
  },
  moveScroll() {
    const ys = [...this.touches.values()].map(t => t.y), y = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sc = this.scr, now = performance.now();
    if (ys.length !== sc.n) { sc.y = y; sc.n = ys.length; sc.t = now; return; }   // 손가락 수가 바뀌면 기준만 다시 잡음
    const dy = y - sc.y, body = $('#editorBody');
    body.scrollTop -= dy;
    const dt = Math.max(8, now - sc.t), v = Math.max(-3, Math.min(3, dy / dt)); sc.v = 0.8 * v + 0.2 * sc.v; sc.y = y; sc.t = now;
  },
  endScroll() {   // 손을 떼면 관성으로 조금 더 미끄러짐
    const body = $('#editorBody'); let v = this.scr?.v || 0, t = performance.now();
    this.scr = null;
    if (Math.abs(v) < 0.05) return;
    const step = now => { const dt = now - t; t = now; body.scrollTop -= v * dt; v *= Math.pow(0.995, dt); if (Math.abs(v) > 0.02) this._fling = requestAnimationFrame(step); };
    this._fling = requestAnimationFrame(step);
  },
  // 필기 중이던 획을 취소 (두 번째 손가락이 닿아 넘기기로 바뀔 때)
  cancelStroke() { this.cur = null; for (const [i, rec] of this.mounted) rec.live.getContext('2d').clearRect(0, this.offs[i], PAGE_W, this.pages[i].h); this.redraw(); },
  down(e) {
    if (e.target.closest?.('.pg-del')) return;   // '이 쪽 삭제' 버튼은 필기로 치지 않음
    cancelAnimationFrame(this._fling);   // 미끄러지던 화면은 다시 닿으면 멈춤
    if (e.pointerType === 'pen') {
      this.lastPenAt = performance.now();
      // S펜·애플펜슬을 처음 쓰면 손가락은 자동으로 넘기기 전용으로 (한 번만, 이후엔 설정대로)
      if (!this.penOnly && !localStorage.getItem('penAutoSet')) { localStorage.setItem('penAutoSet', '1'); this.setPenOnly(true); toast('펜이 감지되어 손가락은 페이지 넘기기로 바꿨습니다 (펜으로만 쓰기)'); }
    }
    if (e.pointerType === 'touch') {
      e.preventDefault();
      if (this.cur && this.cur.pt === 'pen') return;                       // 펜으로 쓰는 중 닿은 손바닥 무시
      if (this.penOnly && performance.now() - (this.lastPenAt || 0) < 400) return;   // 펜 직후 손바닥
      this.touches.set(e.pointerId, { y: e.clientY });
      try { this.paper.setPointerCapture(e.pointerId); } catch { }
      if (this.penOnly || this.touches.size >= 2) {
        if (this.cur && this.cur.pt === 'touch') this.cancelStroke();
        this.startScroll(); return;
      }
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { this.paper.setPointerCapture(e.pointerId); } catch { }
    const tool = e.pointerType === 'pen' && (e.buttons & 32) ? 'eraser' : this.tool; // 펜 뒤쪽 지우개 버튼
    const t = this.ts[tool];
    this.cur = { tool, color: t.c || '#000', width: t.w, points: [this.pos(e)] };
    Object.defineProperty(this.cur, 'pt', { value: e.pointerType });   // 저장되지 않는 정보: 어떤 입력으로 쓰는지
    this.pid = e.pointerId;
  },
  move(e) {
    if (e.pointerType === 'pen') this.lastPenAt = performance.now();
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.get(e.pointerId).y = e.clientY;
      if (this.scr) { e.preventDefault(); this.moveScroll(); return; }
    }
    if (!this.cur || e.pointerId !== this.pid) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    const s = this.cur;
    for (const ev of (evs.length ? evs : [e])) {
      const p = this.pos(ev), last = s.points[s.points.length - 1];
      if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 0.6) continue;
      s.points.push(p);
      if (s.tool !== 'highlighter') for (const rec of this.mounted.values()) { const c = rec.ink.getContext('2d'); c.save(); strokeStyle(c, s); drawSeg(c, s, s.points.length - 1); c.restore(); }
    }
    if (s.tool === 'highlighter') for (const [i, rec] of this.mounted) { const c = rec.live.getContext('2d'); c.clearRect(0, this.offs[i], PAGE_W, this.pages[i].h); drawStroke(c, s); }
  },
  up(e) {
    if (e.pointerType === 'touch' && this.touches.delete(e.pointerId)) {
      if (this.scr) { if (!this.touches.size) this.endScroll(); return; }
    }
    if (!this.cur || e.pointerId !== this.pid) return;
    const s = this.cur; this.cur = null;
    for (const [i, rec] of this.mounted) {
      const c = rec.ink.getContext('2d');
      if (s.tool === 'highlighter') { rec.live.getContext('2d').clearRect(0, this.offs[i], PAGE_W, this.pages[i].h); drawStroke(c, s); }
      else { c.save(); strokeStyle(c, s); drawTail(c, s); c.restore(); }
    }
    this.strokes.push(s); this.redoStack = [];
    this.dirtyInk();
  },
  undo() { if (!this.strokes.length) return; this.redoStack.push(this.strokes.pop()); this.redraw(); this.dirtyInk(); },
  redo() { if (!this.redoStack.length) return; this.strokes.push(this.redoStack.pop()); this.redraw(); this.dirtyInk(); },
  dirtyInk() { this.inkChanged = true; this.inkTouched = true; this.dirtyMeta(); },
  dirtyMeta() { this.changed = true; clearTimeout(this._t); this._t = setTimeout(() => this.save(true), 1500); },
  curInk() { return { v: 2, height: this.height, pages: this.pages, assets: this.assets, strokes: this.strokes, trashFiles: this.trashFiles }; },
  // 어느 쪽에서도 쓰지 않게 된 원본(쪽을 지운 사진·PDF)은 목록에서 빼고, Drive 에 올린 것은 휴지통 예약
  pruneAssets() {
    const used = new Set(this.pages.filter(p => p.bg).map(p => p.bg.a));
    for (const [aid, a] of Object.entries(this.assets)) {
      if (used.has(aid)) continue;
      delete this.assets[aid]; this.removedAids.add(aid);
      if (a.fileId && !this.trashFiles.includes(a.fileId)) this.trashFiles.push(a.fileId);
    }
  },
  save(silent) {
    clearTimeout(this._t);
    if (!this.changed) return;
    const m = { ...this.memo, title: $('#memoTitle').value.trim(), text: $('#memoText').value, height: this.height };
    delete m.isNew; delete m.strokes;
    const hasBg = this.pages.some(p => p.bg);
    const empty = !m.title && !m.text && !this.strokes.length && !hasBg;
    if (empty && this.memo.isNew) return;   // 아무것도 안 쓴 새 메모는 저장 안 함
    if (this.inkChanged) {                  // 손글씨는 이 메모 낱장만 저장
      this.pruneAssets();
      const ink = structuredClone(this.curInk());
      InkStore.put(m.id, ink);
      InkStore.makeThumb(m.id, ink).then(() => { if (currentView === 'memos' && !this.open_) renderMemos(); });
      m.hasInk = this.strokes.length > 0 || hasBg; m.inkLocalAt = m.inkUpdatedAt = Date.now();
    }
    this.memo = m; this.changed = false; this.inkChanged = false; this.savedOnce = true;
    upsert(m, { silent });
  },
  close(fromBack) {
    this.save(true);
    if (this.savedOnce || !this.memo.isNew) this.dropAssets([...this.removedAids]);   // 지운 쪽의 원본은 기기에서도 정리
    this.hide(fromBack);
  },
  hide(fromBack) {
    clearTimeout(this._t);
    this.teardown(); this.hideRing();
    this.open_ = false; $('#memoEditor').classList.add('hidden');
    if (!fromBack && history.state?.memo) history.back();
    render();
  },
  // 저장하지 않고 나가기: 이번에 고친 내용을 버리고 열기 전 상태로 되돌림 (자동 저장된 것까지)
  discard() {
    clearTimeout(this._t);
    const touched = this.changed || this.savedOnce;
    if (touched && !confirm('저장하지 않고 나갈까요?\n이번에 쓰거나 고친 내용은 사라집니다.')) return;
    // 이번에 새로 불러온 사진·PDF 는 기기에서 지움
    this.dropAssets([...new Set([...Object.keys(this.assets), ...this.removedAids])].filter(a => !this.origInk.assets[a]));
    if (this.savedOnce) {
      const id = this.orig.id;
      if (this.wasNew) removeItem(id);                       // 새 메모였으면 없던 일로
      else {
        const o = { ...structuredClone(this.orig), updatedAt: Date.now() };
        if (this.inkTouched) {                                // 원래 손글씨로 되돌리고 다시 동기화
          const ink = normInk(structuredClone(this.origInk));
          InkStore.put(id, ink); InkStore.makeThumb(id, ink);
          o.inkLocalAt = o.inkUpdatedAt = Date.now(); o.hasInk = ink.strokes.length > 0 || inkHasBg(ink);
        }
        state.items[id] = o; persist();
      }
    }
    this.changed = false; this.inkChanged = false;
    this.hide();
    if (touched) toast('저장하지 않고 나왔습니다');
  },
  async savePng() {
    const ink = this.curInk();
    const blob = await inkPngBlob(ink, this.height <= PAGE_H * 2 ? RES : 1);
    const total = this.pages.length, shown = pagesWithin(this.pages, PNG_MAX_H);
    const name = `${($('#memoTitle').value.trim() || '메모').replace(/[\\/:*?"<>|]/g, '_')}-${ymd(new Date())}.png`;
    if (shown < total) toast(`앞 ${shown}쪽만 이미지로 저장합니다 (전체 ${total}쪽)`);
    if (G.valid()) {
      try { const folder = await Drive.ensureFolder(); await Drive.upload(name, folder, blob, null); toast(`Drive '${FOLDER_NAME}' 폴더에 이미지 저장됨`); return; }
      catch (e) { toast('Drive 저장 실패, 기기에 저장합니다'); }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
};

/* =========================================================
   ⏱️ 타이머 — 공부·업무 시간 측정 · 기록
   기록(log) = { id, type:'log', title, note, date, start:'HH:MM', end:'HH:MM', seconds, mode:'stopwatch'|'timer'|'manual' }
   측정 중인 상태는 localStorage 에 두어 앱을 닫았다 열어도 이어서 잼
   ========================================================= */
const durClock = sec => { sec = Math.max(0, Math.floor(sec)); return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec % 3600 / 60))}:${pad(sec % 60)}`; };
const durLabel = sec => {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec}초`;
  const m = Math.round(sec / 60), h = Math.floor(m / 60);
  return h ? `${h}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분`;
};
const weekStart = day => { const d = parseYmd(day); return addDays(day, -((d.getDay() + 6) % 7)); };   // 월요일 시작

const Timer = {
  // acc: 지금까지 잰 시간(ms, 일시정지 전까지) · runAt: 이번에 다시 시작한 시각(0 = 멈춤)
  // firstAt: 처음 시작한 시각 · lastAt: 마지막으로 멈춘 시각 · target: 타이머 목표(초)
  st: Object.assign({ mode: 'stopwatch', target: 1500, acc: 0, runAt: 0, firstAt: 0, lastAt: 0, done: false, title: '', note: '' },
    (() => { try { return JSON.parse(localStorage.getItem('timerState') || '{}'); } catch { return {}; } })()),
  save() { localStorage.setItem('timerState', JSON.stringify(this.st)); },
  elapsed() { return this.st.acc + (this.st.runAt ? Date.now() - this.st.runAt : 0); },
  get running() { return !!this.st.runAt; },
  get started() { return this.st.acc > 0 || this.running; },
  init() {
    $$('[data-tmode]').forEach(b => b.onclick = () => {
      if (this.started && b.dataset.tmode !== this.st.mode) return toast('초기화한 뒤에 바꿀 수 있습니다');
      this.st.mode = b.dataset.tmode; this.save(); this.paint();
    });
    $$('[data-min]').forEach(b => b.onclick = () => { if (this.started) return; this.setTarget(+b.dataset.min * 60); });
    $('#tmH').oninput = $('#tmM').oninput = () => {
      if (this.started) return;
      const h = Math.max(0, Math.min(23, parseInt($('#tmH').value) || 0)), m = Math.max(0, Math.min(59, parseInt($('#tmM').value) || 0));
      this.st.target = h * 3600 + m * 60; this.save(); this.paint(false);
    };
    $('#tmStart').onclick = () => this.running ? this.pause() : this.start();
    $('#tmReset').onclick = () => { if (!this.started || confirm('지금까지 잰 시간을 기록하지 않고 초기화할까요?')) this.reset(); };
    $('#tmSave').onclick = () => this.record();
    $('#tmTitle').value = this.st.title; $('#tmNote').value = this.st.note;
    $('#tmTitle').oninput = e => { this.st.title = e.target.value; this.save(); };
    $('#tmNote').oninput = e => { this.st.note = e.target.value; this.save(); };
    $('#tmAddLog').onclick = () => openLog(null);
    $('#tmLogs').addEventListener('click', e => {
      if (e.target.closest('#tmMore')) { this.limit += 60; renderTimer(); return; }
      const it = e.target.closest('[data-log]'); if (it) openLog(state.items[it.dataset.log]);
    });
    this.limit = 60;
    this.paint();
    if (this.running) this.loop();
  },
  setTarget(sec) { this.st.target = sec; this.save(); this.paint(); },
  start() {
    if (this.st.mode === 'timer' && (this.st.done || this.st.target <= 0)) return toast(this.st.done ? '끝난 타이머는 기록하거나 초기화하세요' : '시간을 정해 주세요');
    this.unlockSound();
    const now = Date.now();
    if (!this.st.firstAt) this.st.firstAt = now;
    this.st.runAt = now; this.save(); this.paint(); this.loop();
  },
  pause() {
    if (!this.running) return;
    this.st.acc = this.elapsed(); this.st.runAt = 0; this.st.lastAt = Date.now(); this.save(); this.paint();
  },
  reset() {
    Object.assign(this.st, { acc: 0, runAt: 0, firstAt: 0, lastAt: 0, done: false }); this.save(); this.paint();
  },
  loop() {
    clearInterval(this._iv);
    this._iv = setInterval(() => { if (!this.running) { clearInterval(this._iv); this.paint(); return; } this.check(); this.paintClock(); }, 250);
  },
  // 타이머가 다 되면 멈추고 알림 (앱을 닫아 둔 사이에 끝났으면 끝난 시각으로 기록)
  check() {
    if (this.st.mode !== 'timer' || !this.running) return;
    const goal = this.st.target * 1000;
    if (this.elapsed() < goal) return;
    const endAt = this.st.runAt + (goal - this.st.acc);
    Object.assign(this.st, { acc: goal, runAt: 0, lastAt: endAt, done: true }); this.save(); this.paint();
    const late = Date.now() - endAt > 60000;
    if (!late) { this.beep(); navigator.vibrate?.([300, 150, 300, 150, 300]); }
    toast(`⏰ 타이머 끝! (${durLabel(this.st.target)}) — 💾 기록을 눌러 저장하세요`, 6000);
  },
  record() {
    if (!this.started) return toast('먼저 ▶ 시작을 눌러 시간을 재 주세요');
    this.pause();
    const sec = Math.round(this.elapsed() / 1000);
    if (sec < 1) return this.reset();
    const st = this.st, first = new Date(st.firstAt), last = new Date(st.lastAt || Date.now());
    const log = { id: uid(), type: 'log', title: st.title.trim() || '(제목 없음)', note: st.note.trim(), date: ymd(first), start: hm(first), end: hm(last), seconds: sec, mode: st.mode };
    upsert(log);
    st.title = ''; st.note = ''; $('#tmTitle').value = ''; $('#tmNote').value = '';
    this.reset();
    toast(`💾 기록됨 · ${log.title} ${durLabel(sec)}`);
  },
  // 브라우저는 사용자가 누른 뒤에만 소리를 낼 수 있어서, 시작 버튼을 누를 때 미리 준비
  unlockSound() { try { this.ac ||= new (window.AudioContext || window.webkitAudioContext)(); if (this.ac.state === 'suspended') this.ac.resume(); } catch { } },
  beep() {
    try {
      this.unlockSound(); const ac = this.ac, t0 = ac.currentTime;
      for (let i = 0; i < 3; i++) {
        const o = ac.createOscillator(), g = ac.createGain(), t = t0 + i * 0.45;
        o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.start(t); o.stop(t + 0.36);
      }
    } catch { }
  },
  shown() {   // 화면에 보일 초: 스톱워치는 지난 시간, 타이머는 남은 시간
    const e = this.elapsed() / 1000;
    return this.st.mode === 'timer' ? Math.ceil(Math.max(0, this.st.target - e)) : Math.floor(e);
  },
  paintClock() {
    const txt = durClock(this.shown());
    $('#tmDisplay').textContent = txt;
    document.title = this.running ? `${this.st.mode === 'timer' ? '⏳' : '⏱️'} ${txt} · 내 플래너` : '내 플래너';
    $('.nav [data-view=timer] span').textContent = this.running ? txt.replace(/^00:/, '') : '타이머';
  },
  paint(syncInputs = true) {
    const st = this.st, timer = st.mode === 'timer';
    $$('[data-tmode]').forEach(b => b.classList.toggle('active', b.dataset.tmode === st.mode));
    $('#tmSet').hidden = !timer;
    $('#tmSet').classList.toggle('locked', this.started);
    $$('[data-min]').forEach(b => b.classList.toggle('active', +b.dataset.min * 60 === st.target));
    if (syncInputs) { $('#tmH').value = Math.floor(st.target / 3600); $('#tmM').value = Math.floor(st.target % 3600 / 60); }
    $('#tmH').disabled = $('#tmM').disabled = this.started;
    $('#timerCard').classList.toggle('running', this.running);
    $('#timerCard').classList.toggle('finished', !!st.done);
    $('#tmStart').textContent = this.running ? '⏸ 일시정지' : this.started && !st.done ? '▶ 이어서' : '▶ 시작';
    $('#tmStart').disabled = !!st.done;
    const bits = [];
    if (st.firstAt) bits.push(`${fmtDate(ymd(new Date(st.firstAt)))} ${hm(new Date(st.firstAt))} 시작`);
    if (timer) bits.push(st.done ? '✅ 완료' : `목표 ${durLabel(st.target)}`);
    if (timer && this.started) bits.push(`지난 시간 ${durClock(this.elapsed() / 1000)}`);
    if (this.started && !this.running && !st.done) bits.push('일시정지됨');
    $('#tmSub').textContent = bits.join(' · ') || '\u00a0';
    this.paintClock();
  }
};

function renderTimer() {
  const logs = live('log').sort((a, b) => (b.date + (b.start || '')).localeCompare(a.date + (a.start || '')));
  const today = ymd(new Date()), wk = weekStart(today), mon = today.slice(0, 7);
  const sum = list => list.reduce((a, l) => a + (l.seconds || 0), 0);
  const todayL = logs.filter(l => l.date === today);
  // 오늘 무엇에 시간을 썼는지 (제목별 합계)
  const byTitle = {};
  for (const l of todayL) byTitle[l.title] = (byTitle[l.title] || 0) + (l.seconds || 0);
  const top = Object.entries(byTitle).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('#tmStats').innerHTML = `
    <div class="tm-stat"><span>오늘</span><b>${durLabel(sum(todayL))}</b></div>
    <div class="tm-stat"><span>이번 주</span><b>${durLabel(sum(logs.filter(l => l.date >= wk && l.date <= today)))}</b></div>
    <div class="tm-stat"><span>이번 달</span><b>${durLabel(sum(logs.filter(l => l.date.startsWith(mon))))}</b></div>` +
    (top.length ? `<div class="tm-top">${top.map(([t, s]) => `<span>${esc(t)} <b>${durLabel(s)}</b></span>`).join('')}</div>` : '');
  // 제목 자동 완성 (최근에 쓴 제목)
  $('#tmTitles').innerHTML = [...new Set(logs.map(l => l.title).filter(t => t && t !== '(제목 없음)'))].slice(0, 20).map(t => `<option value="${esc(t)}">`).join('');
  if (!logs.length) { $('#tmLogs').innerHTML = '<div class="empty">아직 기록이 없습니다. ▶ 시작을 눌러 시간을 재 보세요!</div>'; return; }
  const shown = logs.slice(0, Timer.limit), days = new Map();
  for (const l of shown) { if (!days.has(l.date)) days.set(l.date, []); days.get(l.date).push(l); }
  $('#tmLogs').innerHTML = [...days].map(([day, list]) => `
    <div class="log-day"><div class="log-date ${day === today ? 'is-today' : ''}"><span>${fmtDate(day)}${day === today ? ' · 오늘' : ''}</span><b>${durLabel(sum(logs.filter(l => l.date === day)))}</b></div>
    ${list.map(l => `<div class="log-item" data-log="${l.id}">
      <span class="time">${esc(l.start || '')}${l.end ? `<br>~${esc(l.end)}` : ''}</span>
      <span class="body"><b>${{ timer: '⏳', stopwatch: '⏱️' }[l.mode] || '✍️'} ${esc(l.title)}</b>${l.note ? `<small>${esc(l.note)}</small>` : ''}</span>
      <span class="dur">${durLabel(l.seconds)}</span></div>`).join('')}</div>`).join('') +
    (logs.length > shown.length ? `<button id="tmMore" class="ghost wide">더 보기 (${logs.length - shown.length}개 더)</button>` : '');
}

// 기록 고치기 · 직접 추가
let editingLog = null, logOrig = null;
function openLog(l) {
  editingLog = l;
  const f = $('#logForm');
  f.title.value = l?.title || ''; f.note.value = l?.note || '';
  f.date.value = l?.date || ymd(new Date()); f.start.value = l?.start || ''; f.end.value = l?.end || '';
  f.minutes.value = l ? Math.round((l.seconds || 0) / 60) : '';
  logOrig = { minutes: f.minutes.value, start: f.start.value, end: f.end.value };
  $('#logDialogTitle').textContent = l ? '시간 기록' : '시간 기록 직접 추가';
  $('#logInfo').textContent = l ? `측정: ${durClock(l.seconds || 0)} · ${{ timer: '타이머', stopwatch: '스톱워치' }[l.mode] || '직접 입력'}` : '걸린 시간을 적거나, 시작·끝 시간을 적으면 자동으로 계산됩니다.';
  $('#logDelete').hidden = !l;
  $('#logDialog').returnValue = '';
  $('#logDialog').showModal();
}
$('#logDialog').addEventListener('close', () => {
  if ($('#logDialog').returnValue !== 'save') return;
  const f = $('#logForm');
  const toMin = v => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
  const span = f.start.value && f.end.value ? ((toMin(f.end.value) - toMin(f.start.value) + 1440) % 1440) * 60 : null;   // 자정을 넘겨도 계산
  let sec;
  if (f.minutes.value !== logOrig.minutes && f.minutes.value !== '') sec = Math.max(0, Math.round(+f.minutes.value * 60));
  else if ((f.start.value !== logOrig.start || f.end.value !== logOrig.end) && span !== null) sec = span;
  else sec = editingLog ? editingLog.seconds || 0 : span ?? 0;
  if (!editingLog && !sec) return toast('걸린 시간(분)이나 시작·끝 시간을 적어 주세요');
  const l = editingLog ? { ...editingLog } : { id: uid(), type: 'log', mode: 'manual' };
  Object.assign(l, { title: f.title.value.trim() || '(제목 없음)', note: f.note.value.trim(), date: f.date.value || ymd(new Date()), start: f.start.value, end: f.end.value, seconds: sec });
  upsert(l);
});
$('#logDelete').onclick = () => { if (editingLog && confirm('이 기록을 삭제할까요?')) { removeItem(editingLog.id); $('#logDialog').close('deleted'); } };

/* =========================================================
   설정
   ========================================================= */
function renderSettingsInfo() {
  $('#clientIdInput').value = settings.clientId;
  $('#autoSyncChk').checked = settings.autoSync;
  const info = [];
  if (!settings.clientId) info.push('먼저 README.md 의 안내대로 Google Cloud 에서 클라이언트 ID를 만들어 붙여넣으세요.');
  else info.push(G.valid() ? '✅ Google 계정 연결됨' : '⚠️ 로그인이 필요합니다');
  if (settings.lastSync) info.push('마지막 동기화: ' + new Date(settings.lastSync).toLocaleString('ko-KR'));
  if (settings.sheetId) info.push(`<a href="https://docs.google.com/spreadsheets/d/${esc(settings.sheetId)}" target="_blank" rel="noopener">📊 스프레드시트(DB) 열기</a>`);
  if (settings.folderId) info.push(`<a href="https://drive.google.com/drive/folders/${esc(settings.folderId)}" target="_blank" rel="noopener">📁 Drive 폴더 열기</a>`);
  info.push('<a href="https://calendar.google.com" target="_blank" rel="noopener">📅 Google 캘린더 열기</a>');
  $('#driveInfo').innerHTML = info.join('<br>');
  idleStatus();
}
$('#saveClientId').onclick = () => {
  settings.clientId = $('#clientIdInput').value.trim(); saveSettings(); G.client = null; renderSettingsInfo(); toast('저장됨');
};
$('#loginBtn').onclick = () => { if ($('#clientIdInput').value.trim() !== settings.clientId) $('#saveClientId').click(); loginAndSync(); };
$('#logoutBtn').onclick = () => { G.logout(); renderSettingsInfo(); toast('로그아웃됨 (기기 데이터는 유지됩니다)'); };
$('#syncNowBtn').onclick = loginAndSync;
$('#syncBtn').onclick = () => { if (!settings.clientId) { showView('settings'); toast('클라이언트 ID를 먼저 설정하세요'); } else loginAndSync(); };
$('#autoSyncChk').onchange = e => { settings.autoSync = e.target.checked; saveSettings(); };
$('#exportBtn').onclick = async () => {
  const inks = {};   // 손글씨는 메모별로 따로 보관 중이라 모아서 함께 내보냄
  for (const m of Object.values(state.items)) if (m.type === 'memo' && !m.deleted) { const ink = await InkStore.get(m.id); if (ink) inks[m.id] = ink; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...state, inks })], { type: 'application/json' }));
  a.download = `planner-backup-${ymd(new Date())}.json`; a.click();
};
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.items) throw new Error('형식이 올바르지 않습니다');
    for (const [id, it] of Object.entries(data.items)) {
      if (state.items[id] && (it.updatedAt || 0) <= (state.items[id].updatedAt || 0)) continue;
      if (it.type === 'memo') {   // 새 백업(inks)과 예전 백업(메모 안의 strokes) 모두 지원
        const ink = data.inks?.[id] || (Array.isArray(it.strokes) ? { strokes: it.strokes, height: it.height || PAGE_H } : null);
        delete it.strokes;
        if (ink) { await InkStore.put(id, ink); InkStore.makeThumb(id, ink).catch(() => { }); it.hasInk = ink.strokes.length > 0 || inkHasBg(ink); it.inkLocalAt = Math.max(it.inkLocalAt || 0, it.inkUpdatedAt || 0); }
      }
      state.items[id] = it;
    }
    persist(); toast('가져오기 완료');
  } catch (err) { toast('가져오기 실패: ' + err.message); }
  e.target.value = '';
};
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; };

/* =========================================================
   시작
   ========================================================= */
$$('.nav button').forEach(b => b.onclick = () => showView(b.dataset.view));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && G.valid() && Date.now() - settings.lastSync > 60000) syncAll();
  if (document.visibilityState === 'hidden' && Ink.open_) Ink.save(true);
});
window.addEventListener('online', () => G.valid() && syncAll());

(async function start() {
  Ink.init(); Timer.init();
  render(); renderSettingsInfo();   // 화면 먼저 그리고
  try {                              // 저장된 데이터 불러와서 다시 그림
    const s = await Promise.race([DB.get('state'), new Promise((_, rej) => setTimeout(() => rej(new Error('IndexedDB 응답 없음')), 5000))]);
    if (s?.items) { for (const [id, it] of Object.entries(state.items)) if (!s.items[id]) s.items[id] = it; state = s; await migrateInk(); migrateTasks(); render(); }
    dbReady = true;
  } catch (e) { console.error(e); toast('기기 저장소를 열지 못했습니다: ' + e.message); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { });
  if (G.valid() && dbReady) syncAll();
  setInterval(() => {
    if (syncing) return;
    // 화면이 켜져 있으면 5분마다 동기화 (AI·다른 사람이 시트/캘린더를 고친 것도 가져오도록)
    if (settings.autoSync && document.visibilityState === 'visible' && G.valid() && dbReady && Date.now() - settings.lastSync > 5 * 60000) syncAll();
    else idleStatus();
  }, 60000);
})();
