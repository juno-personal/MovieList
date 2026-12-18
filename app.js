const PAGE = 50;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 기기 간 동기화: 내 Google 스프레드시트에 붙인 Apps Script 웹 앱(gas/Code.gs)과 통신 (1인 ID 로그인 · 비밀번호 없음)
// ID 원문은 어디에도 저장하지 않고 SHA-256 해시만 서버(GAS)와 통신/쿠키에 쓴다. 스크립트가 LOGIN_ID 해시와 대조.
const SYNC_DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbyQXFWJ1or1XtPUg9GfT7RxPxdSuFIoaanQ1N3ODsHtOduHGFuKTKwKsP-pGzrpaJXc/exec';
const LS = { user: 'movielist.user', syncUrl: 'movielist.syncUrl' };
const AUTH_COOKIE = 'movielist_id';
const AUTH_DAYS = 400;

function getCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function setCookie(name, val) {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(val)}; max-age=${AUTH_DAYS * 86400}; path=/; SameSite=Lax${secure}`;
}
function clearCookie(name) { document.cookie = `${name}=; max-age=0; path=/`; }
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const state = { items: [], source: '', updated: '', view: 'grid', sort: 'rating', dir: 'desc', query: '', year: '', collection: '', genre: '', watch: '', shown: PAGE, list: [] };

const normUser = (u) => ({ m: u && typeof u.m === 'object' && u.m ? u.m : {} });
function loadUser() {
  try { return normUser(JSON.parse(localStorage.getItem(LS.user) || '{}')); } catch { return { m: {} }; }
}
let user = loadUser();
let authKey = getCookie(AUTH_COOKIE);
function loadSyncUrl() {
  if (SYNC_DEFAULT_URL) return SYNC_DEFAULT_URL;
  try { return localStorage.getItem(LS.syncUrl) || ''; } catch { return ''; }
}
let syncUrl = loadSyncUrl();
let syncState = syncUrl ? 'saving' : 'unconfigured';
let syncError = '';
let syncTimer = null;
let pushing = false;
let dirty = false;
let pendingSince = 0;
let lastPull = 0;
try {
  localStorage.removeItem('movielist.token'); // 예전 GitHub 토큰 방식 잔여물 정리
  localStorage.removeItem('movielist.sha');
} catch { /* ignore */ }

const entry = (key) => user.m[key] || {};
const saveUser = () => { try { localStorage.setItem(LS.user, JSON.stringify(user)); } catch { /* 저장 공간 부족/차단 시 무시 */ } };

// 항목별 at(마지막 변경 시각)이 큰 쪽이 이긴다 → 여러 기기에서 수정해도 최신 변경이 남는다
function merge(a, b) {
  const m = {};
  for (const k of new Set([...Object.keys(a.m), ...Object.keys(b.m)])) {
    const x = a.m[k];
    const y = b.m[k];
    m[k] = !x ? y : !y ? x : (y.at || 0) > (x.at || 0) ? y : x;
  }
  return { m };
}
const stable = (u) => JSON.stringify(Object.keys(u.m).sort().map((k) => [k, u.m[k].w ? 1 : 0, u.m[k].r || 0, u.m[k].n || '', u.m[k].at || 0]));

// Apps Script 웹 앱은 CORS를 지원하지 않아 읽기는 JSONP(<script>), 쓰기는 no-cors POST(text/plain)로 호출한다
let jsonpSeq = 0;
function jsonp(url, params) {
  return new Promise((resolve, reject) => {
    const cb = `__mlJsonp${++jsonpSeq}`;
    let u;
    try { u = new URL(url); } catch { reject(new Error('웹 앱 URL 형식이 올바르지 않아요')); return; }
    for (const [k, v] of Object.entries({ ...params, callback: cb })) u.searchParams.set(k, v);
    const s = document.createElement('script');
    const done = (fn, arg) => { clearTimeout(timer); delete window[cb]; s.remove(); fn(arg); };
    const timer = setTimeout(() => done(reject, new Error('응답 시간 초과 — 배포 액세스가 "모든 사용자"인지 확인해 주세요')), 20000);
    window[cb] = (data) => done(resolve, data);
    s.onerror = () => done(reject, new Error('웹 앱에 연결하지 못했어요 (URL·배포 상태 확인)'));
    s.src = u.toString();
    document.head.appendChild(s);
  });
}

async function pullRemote() {
  const data = await jsonp(syncUrl, { k: authKey, t: Date.now() });
  if (data && data.error === 'auth') {
    const err = new Error('ID가 올바르지 않아요');
    err.auth = true;
    throw err;
  }
  if (data && data.error) throw new Error(`시트 스크립트 오류: ${data.error}`);
  if (!data || typeof data !== 'object') throw new Error('시트에서 응답을 받지 못했어요');
  if (data.a !== 1) throw new Error('시트 스크립트를 새 버전(gas/Code.gs)으로 업데이트해 주세요');
  lastPull = Date.now();
  return normUser(data);
}

async function pushRemote() {
  await fetch(syncUrl, {
    method: 'POST', mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ k: authKey, m: user.m }),
  });
}

// 원격과 합친다. 반환값이 true면 원격이 뒤처진 것 → 다시 올려야 함
function mergeRemote(remote) {
  const merged = merge(user, remote);
  const localChanged = stable(merged) !== stable(user);
  const remoteBehind = stable(merged) !== stable(remote);
  user = merged;
  saveUser();
  if (localChanged) refresh();
  return remoteBehind;
}

async function push() {
  if (!syncUrl) { syncState = 'unconfigured'; paintSync(); return; }
  if (pushing) { dirty = true; return; }
  pushing = true;
  syncState = 'saving';
  paintSync();
  const snap = pendingSince;
  try {
    // 시트 스크립트가 서버 쪽에서 최신 상태와 at 기준으로 병합하므로 여기선 그대로 올리기만 한다
    await pushRemote();
    if (pendingSince === snap) pendingSince = 0;
    syncState = 'synced';
    syncError = '';
  } catch (e) {
    syncState = 'error';
    syncError = e.message || String(e);
  } finally {
    pushing = false;
    paintSync();
    if (dirty) { dirty = false; schedulePush(); }
  }
}

function schedulePush() {
  if (!syncUrl) { syncState = 'unconfigured'; paintSync(); return; }
  pendingSince = Date.now();
  syncState = 'saving';
  paintSync();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(push, 800);
}

async function pullAndSync() {
  if (!syncUrl) { syncState = 'unconfigured'; paintSync(); return; }
  if (pushing) return;
  pushing = true;
  syncState = 'saving';
  paintSync();
  const started = Date.now();
  try {
    const remoteBehind = mergeRemote(await pullRemote());
    if (remoteBehind) await pushRemote();
    if (pendingSince && pendingSince <= started) pendingSince = 0;
    syncState = 'synced';
    syncError = '';
  } catch (e) {
    if (e.auth) { onAuthLost(); return; }
    syncState = 'error';
    syncError = e.message || String(e);
  } finally {
    pushing = false;
    paintSync();
    if (dirty) { dirty = false; schedulePush(); }
  }
}

// 로그인 게이트
function showGate(msg) {
  const gate = $('#gate');
  if (!gate) return;
  gate.hidden = false;
  const m = $('#loginMsg');
  if (m) { m.hidden = !msg; m.textContent = msg || ''; }
  const inp = $('#loginId');
  if (inp) { if (!msg) inp.value = ''; setTimeout(() => inp.focus(), 50); }
}
function hideGate() { const gate = $('#gate'); if (gate) gate.hidden = true; }

function onAuthLost() {
  clearCookie(AUTH_COOKIE);
  authKey = '';
  clearTimeout(syncTimer);
  pendingSince = 0;
  syncState = 'unconfigured';
  syncError = '';
  paintSync();
  showGate('ID가 바뀌었어요. 다시 로그인해 주세요.');
}

// 해시로 GAS에 접근해 보고 성공하면 목록 표시 + (요청 시) 쿠키 저장
async function unlockSite(hash, opts = {}) {
  authKey = hash;
  const remote = await pullRemote();
  if (opts.saveCookie) setCookie(AUTH_COOKIE, hash);
  const remoteBehind = mergeRemote(remote);
  refresh();
  hideGate();
  syncState = remoteBehind ? 'saving' : 'synced';
  syncError = '';
  paintSync();
  if (remoteBehind) {
    try {
      await pushRemote();
      syncState = 'synced';
      pendingSince = 0;
    } catch (e) {
      syncState = 'error';
      syncError = e.message || String(e);
    }
    paintSync();
  }
}

async function initAuth() {
  if (!syncUrl) { refresh(); hideGate(); paintSync(); return; }
  if (!authKey) { syncState = 'unconfigured'; paintSync(); showGate(''); return; }
  try {
    await unlockSite(authKey, {});
  } catch (e) {
    if (e.auth) {
      clearCookie(AUTH_COOKIE);
      authKey = '';
      syncState = 'unconfigured';
      paintSync();
      showGate('ID가 바뀌었어요. 다시 로그인해 주세요.');
    } else {
      // 오프라인 등 네트워크 오류: 로컬 기록으로 일단 보여주고 오류 상태 표시
      refresh();
      hideGate();
      syncState = 'error';
      syncError = e.message || String(e);
      paintSync();
    }
  }
}

async function onLogin(e) {
  e.preventDefault();
  const inp = $('#loginId');
  const raw = inp.value.trim();
  if (!raw) { showGate('ID를 입력해 주세요.'); return; }
  if (!window.crypto || !crypto.subtle) { showGate('HTTPS 주소에서만 로그인할 수 있어요.'); return; }
  const btn = $('#loginBtn');
  btn.disabled = true;
  try {
    const hash = await sha256Hex(raw);
    await unlockSite(hash, { saveCookie: true });
    inp.value = '';
    const m = $('#loginMsg');
    if (m) m.hidden = true;
  } catch (err) {
    authKey = '';
    showGate(err.auth ? 'ID가 올바르지 않아요.' : `연결 실패: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

function logout() {
  clearTimeout(syncTimer);
  pendingSince = 0;
  clearCookie(AUTH_COOKIE);
  authKey = '';
  syncState = 'unconfigured';
  syncError = '';
  paintSync();
  const dlg = $('#sync');
  if (dlg && dlg.open) dlg.close();
  showGate('');
}

const SYNC_TEXT = { unconfigured: '로그인 전', saving: '동기화 중…', synced: '동기화됨', error: '동기화 오류' };
function paintSync() {
  const btn = $('#syncBtn');
  if (btn) {
    btn.dataset.sync = syncState;
    btn.title = `기기 간 동기화: ${SYNC_TEXT[syncState] || syncState}${syncState === 'error' && syncError ? ` (${syncError})` : ''}`;
  }
  const st = $('#syncStatus');
  if (st) {
    st.className = `sync-status${syncState === 'synced' ? ' ok' : syncState === 'error' ? ' err' : ''}`;
    st.textContent = {
      unconfigured: '로그인 전입니다. 아래에 ID를 넣고 들어가면 시트와 동기화됩니다.',
      saving: '동기화 중…',
      synced: '동기화됨 · 본 영화·내 평점·메모가 시트에 저장되고 ID로 로그인한 기기와 공유됩니다.',
      error: `동기화 실패: ${syncError || '알 수 없는 오류'} — 잠시 후 다시 시도하거나 웹 앱 배포(액세스: 모든 사용자)를 확인해 주세요.`,
    }[syncState];
  }
  const setup = $('#syncSetup');
  if (setup) setup.hidden = !!SYNC_DEFAULT_URL;
  const save = $('#syncSave');
  if (save) save.hidden = !!SYNC_DEFAULT_URL;
  const refresh = $('#syncRefresh');
  if (refresh) refresh.hidden = !syncUrl;
  const off = $('#syncOff');
  if (off) off.hidden = !!SYNC_DEFAULT_URL || !syncUrl;
}

function setSyncMsg(text, err) {
  const st = $('#syncStatus');
  if (!st) return;
  st.className = `sync-status${err ? ' err' : ''}`;
  st.textContent = text;
}

// SYNC_DEFAULT_URL 이 비어 있을 때만 쓰는 임시 연결 (이 브라우저 localStorage에 URL 저장)
async function onConnect() {
  const input = $('#syncUrlInput');
  const url = input.value.trim();
  if (!/^(https:\/\/script\.google\.com\/macros\/s\/[^/]+|http:\/\/localhost:\d+\/macros\/s\/[^/]+)\/exec$/.test(url)) {
    setSyncMsg('웹 앱 URL(https://script.google.com/macros/s/…/exec)을 입력해 주세요.', true);
    return;
  }
  const btn = $('#syncSave');
  btn.disabled = true;
  const prev = syncUrl;
  const started = Date.now();
  syncUrl = url;
  try {
    const remote = await pullRemote();
    try { localStorage.setItem(LS.syncUrl, url); } catch { /* ignore */ }
    input.value = '';
    const merged = merge(user, remote);
    const localChanged = stable(merged) !== stable(user);
    const remoteBehind = stable(merged) !== stable(remote);
    user = merged;
    saveUser();
    if (localChanged) refresh();
    if (remoteBehind) await pushRemote();
    if (pendingSince && pendingSince <= started) pendingSince = 0;
    syncState = 'synced';
    syncError = '';
  } catch (e) {
    syncUrl = prev;
    syncState = 'error';
    syncError = e.message || String(e);
  } finally {
    btn.disabled = false;
    paintSync();
  }
}

function onDisconnect() {
  syncUrl = '';
  clearTimeout(syncTimer);
  try { localStorage.removeItem(LS.syncUrl); } catch { /* ignore */ }
  syncState = 'unconfigured';
  syncError = '';
  paintSync();
}

const fmtVotes = (n) => (n == null ? '' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n));
const fmtRuntime = (m) => (!m ? '' : m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);
const posterUrl = (it, width = 400) => `${it.poster}._V1_SX${width}_.jpg`;
const imdbUrl = (it) => `https://www.imdb.com/title/${it.imdb}/`;

function starsHtml(key, extra = '') {
  const r = entry(key).r || 0;
  const stars = [1, 2, 3, 4, 5]
    .map((n) => `<button type="button" data-rate="${esc(key)}" data-v="${n}" class="${n <= r ? 'on' : ''}" aria-label="내 평점 ${n}점" title="${n}점">★</button>`)
    .join('');
  return `<span class="mystars${extra ? ' ' + extra : ''}" data-stars="${esc(key)}" role="group" aria-label="내 평점">${stars}</span>`;
}

function sorting(a, b) {
  const d = state.dir === 'asc' ? 1 : -1;
  const key = state.sort;
  if (key === 'title') return a.title.localeCompare(b.title, 'ko') * d;
  const av = a[key] ?? -Infinity;
  const bv = b[key] ?? -Infinity;
  if (av !== bv) return (av < bv ? -1 : 1) * d;
  return (b.votes ?? 0) - (a.votes ?? 0);
}

function applyFilters() {
  const q = state.query.trim().toLowerCase();
  state.list = state.items
    .filter((it) => !state.year || Math.floor(it.year / 10) * 10 === +state.year)
    .filter((it) => !state.watch || (state.watch === 'watched') === !!entry(it.folder).w)
    .filter((it) => !state.collection || it.collection === state.collection)
    .filter((it) => !state.genre || it.genres?.includes(state.genre))
    .filter((it) => !q || [it.title, it.titleEn, it.imdbTitle, it.director, it.collection, it.year, ...(it.genres || [])].join(' ').toLowerCase().includes(q))
    .sort(sorting);
  state.shown = PAGE;
}

function cardHtml(it, rank) {
  const key = it.folder;
  const e = entry(key);
  const rating = it.rating != null
    ? `<span class="star">★</span><b>${it.rating.toFixed(1)}</b><span class="votes">(${fmtVotes(it.votes)})</span>`
    : `<span class="star">☆</span><span class="votes">평점 없음</span>`;
  const rate = it.imdb ? `<a class="rate" href="${imdbUrl(it)}" target="_blank" rel="noopener" title="IMDb에서 보기">☆ Rate</a>` : '';
  const poster = it.poster
    ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(posterUrl(it))}" alt="${esc(it.title)} 포스터" onerror="this.remove()" />`
    : '';
  const ph = it.poster ? '' : `<span class="ph">${esc(it.title)}</span>`;
  const runtime = fmtRuntime(it.runtime);
  const note = e.n || '';
  const watchLabel = e.w ? '본 영화 해제' : '본 영화로 표시';
  return `<article class="card${e.w ? ' watched' : ''}" data-key="${esc(key)}">
    <button class="poster" data-open="${it._i}" aria-label="${esc(it.title)} 상세 보기"><span class="plus">+</span>${poster}${ph}</button>
    <button type="button" class="watch${e.w ? ' on' : ''}" data-watch="${esc(key)}" aria-pressed="${!!e.w}" aria-label="${watchLabel}" title="${watchLabel}">✓</button>
    <div class="body">
      <div class="rating">${rating}${rate}</div>
      <button class="title" data-open="${it._i}" title="${esc(it.title)}">${rank}. ${esc(it.title)}</button>
      <p class="meta"><span>${it.year}</span>${runtime ? `<span>${runtime}</span>` : ''}</p>
      <div class="mine">${starsHtml(key)}<button type="button" class="mynote${note ? '' : ' no-note'}" data-open="${it._i}" title="${note ? esc(note) : '메모 추가'}">${note ? esc(note) : '＋ 메모'}</button></div>
      <button class="details" data-open="${it._i}">Details</button>
    </div>
  </article>`;
}

function render() {
  const total = state.list.length;
  const visible = state.list.slice(0, state.shown);
  $('#grid').className = `grid${state.view === 'list' ? ' list' : ''}`;
  $('#grid').innerHTML = visible.map((it, i) => cardHtml(it, i + 1)).join('');
  $('#empty').hidden = total > 0;
  const count = $('#count');
  if (!state.items.length) count.textContent = '0편';
  else if (!total) count.textContent = `0 of ${state.items.length}`;
  else count.textContent = `1–${visible.length} of ${total}${total !== state.items.length ? ` (전체 ${state.items.length}편)` : ''}`;
  $('#more').hidden = state.shown >= total;
}

function refresh() {
  applyFilters();
  render();
}

// 모달 안의 시청 버튼·별점만 제자리에서 갱신 (메모 입력 중 포커스 유지)
function syncDialog(key) {
  const e = entry(key);
  document.querySelectorAll('#detail [data-watch]').forEach((el) => {
    if (el.dataset.watch !== key) return;
    el.classList.toggle('on', !!e.w);
    el.setAttribute('aria-pressed', String(!!e.w));
    el.textContent = e.w ? '✓ 본 영화' : '본 영화로 표시';
  });
  document.querySelectorAll('#detail .mystars').forEach((el) => {
    if (el.dataset.stars !== key) return;
    el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.v <= (e.r || 0)));
  });
}

// rerender=false 는 메모 타이핑용: 그리드는 모달을 닫을 때 한 번만 다시 그린다
function change(key, patch, rerender = true) {
  const next = { ...(user.m[key] || {}), ...patch, at: Date.now() };
  for (const f of ['w', 'r', 'n']) if (!next[f]) delete next[f];
  user.m[key] = next;
  saveUser();
  if (rerender) render();
  syncDialog(key);
  schedulePush();
}

function toggleWatched(key) {
  change(key, { w: !entry(key).w });
}

function setRating(key, v) {
  change(key, { r: entry(key).r === v ? 0 : v });
}

function openDetail(idx) {
  const it = state.items[idx];
  if (!it) return;
  const key = it.folder;
  const e = entry(key);
  const subtitle = it.titleEn && it.titleEn !== it.title ? it.titleEn : (it.imdbTitle && it.imdbTitle !== it.title ? it.imdbTitle : '');
  const rating = it.rating != null
    ? `<span class="star">★</span><b>${it.rating.toFixed(1)}</b><span class="votes">(${fmtVotes(it.votes)}표)</span>`
    : `<span class="votes">평점 없음</span>`;
  const parts = [rating, `<span>${it.year}</span>`];
  const runtime = fmtRuntime(it.runtime);
  if (runtime) parts.push(`<span>${runtime}</span>`);
  const facts = [];
  if (it.director) facts.push(['감독', esc(it.director)]);
  if (it.collection) facts.push(['컬렉션', esc(it.collection)]);
  if (it.imdb) facts.push(['IMDb', `<a href="${imdbUrl(it)}" target="_blank" rel="noopener">${it.imdb} ↗</a>`]);
  $('#detailBody').innerHTML = `
    <div class="detail-poster">${it.poster ? `<img referrerpolicy="no-referrer" src="${esc(posterUrl(it, 500))}" alt="${esc(it.title)} 포스터" />` : `<span class="ph">${esc(it.title)}</span>`}</div>
    <div class="detail-info">
      <h2 class="d-title">${esc(it.title)}${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</h2>
      <p class="d-sub">${parts.join('<span class="sep">·</span>')}</p>
      ${it.genres?.length ? `<div class="chips">${it.genres.map((g) => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
      <div class="d-mine">
        <div class="d-row">
          <button type="button" class="d-watch${e.w ? ' on' : ''}" data-watch="${esc(key)}" aria-pressed="${!!e.w}">${e.w ? '✓ 본 영화' : '본 영화로 표시'}</button>
          <span class="d-label">내 평점</span>${starsHtml(key, 'big')}<span class="d-hint">같은 별을 다시 누르면 취소</span>
        </div>
        <textarea class="d-note" data-key="${esc(key)}" rows="3" maxlength="2000" placeholder="메모를 적어주세요 (자동 저장)"></textarea>
      </div>
      <dl class="d-facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>`;
  $('#detailBody .d-note').value = e.n || '';
  $('#detail').showModal();
}

function setupFilters() {
  const years = [...new Set(state.items.map((x) => Math.floor(x.year / 10) * 10))].sort((a, b) => b - a);
  const collections = [...new Set(state.items.map((x) => x.collection).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const genres = [...new Set(state.items.flatMap((x) => x.genres || []))].sort();
  $('#year').insertAdjacentHTML('beforeend', years.map((y) => `<option value="${y}">${y}–${y + 9}년</option>`).join(''));
  $('#collection').insertAdjacentHTML('beforeend', collections.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join(''));
  $('#genre').insertAdjacentHTML('beforeend', genres.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join(''));
}

function bind() {
  $('#search').addEventListener('input', (e) => { state.query = e.target.value; refresh(); });
  $('#sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    state.dir = state.sort === 'title' ? 'asc' : 'desc';
    $('#dir').textContent = state.dir === 'asc' ? '↑' : '↓';
    refresh();
  });
  $('#dir').addEventListener('click', () => {
    state.dir = state.dir === 'desc' ? 'asc' : 'desc';
    $('#dir').textContent = state.dir === 'asc' ? '↑' : '↓';
    refresh();
  });
  $('#filterToggle').addEventListener('click', (e) => {
    const panel = $('#filters');
    panel.hidden = !panel.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
  });
  $('#year').addEventListener('change', (e) => { state.year = e.target.value; refresh(); });
  $('#watch').addEventListener('change', (e) => { state.watch = e.target.value; refresh(); });
  $('#collection').addEventListener('change', (e) => { state.collection = e.target.value; refresh(); });
  $('#genre').addEventListener('change', (e) => { state.genre = e.target.value; refresh(); });
  $('#more').addEventListener('click', () => { state.shown += PAGE; render(); });
  const setView = (view) => {
    state.view = view;
    $('#viewList').classList.toggle('active', view === 'list');
    $('#viewGrid').classList.toggle('active', view === 'grid');
    render();
  };
  $('#viewList').addEventListener('click', () => setView('list'));
  $('#viewGrid').addEventListener('click', () => setView('grid'));
  $('#grid').addEventListener('click', (e) => {
    const watch = e.target.closest('[data-watch]');
    if (watch) { toggleWatched(watch.dataset.watch); return; }
    const star = e.target.closest('[data-rate]');
    if (star) { setRating(star.dataset.rate, +star.dataset.v); return; }
    const open = e.target.closest('[data-open]');
    if (open) openDetail(+open.dataset.open);
  });

  const dialog = $('#detail');
  dialog.querySelector('.detail-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('click', (e) => {
    const watch = e.target.closest('[data-watch]');
    if (watch) { toggleWatched(watch.dataset.watch); return; }
    const star = e.target.closest('[data-rate]');
    if (star) setRating(star.dataset.rate, +star.dataset.v);
  });
  dialog.addEventListener('input', (e) => {
    if (!e.target.matches('.d-note')) return;
    change(e.target.dataset.key, { n: e.target.value.slice(0, 2000) }, false);
  });
  dialog.addEventListener('close', () => render());

  const sync = $('#sync');
  $('#syncBtn').addEventListener('click', () => { sync.showModal(); paintSync(); });
  sync.querySelector('.detail-close').addEventListener('click', () => sync.close());
  sync.addEventListener('click', (e) => { if (e.target === sync) sync.close(); });
  $('#syncSave').addEventListener('click', onConnect);
  $('#syncOff').addEventListener('click', onDisconnect);
  $('#syncRefresh').addEventListener('click', pullAndSync);
  $('#syncUrlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') onConnect(); });
  $('#loginForm').addEventListener('submit', onLogin);
  $('#logoutBtn').addEventListener('click', logout);

  // 탭을 닫거나 숨길 때 아직 안 올라간 변경이 있으면 sendBeacon 으로 확실히 전송 (자동 저장 대기 중 유실 방지)
  const flushBeacon = () => {
    if (!syncUrl || !authKey || !pendingSince) return;
    clearTimeout(syncTimer);
    syncTimer = null;
    try {
      navigator.sendBeacon(syncUrl, new Blob([JSON.stringify({ k: authKey, m: user.m })], { type: 'text/plain' }));
      pendingSince = 0;
    } catch { /* ignore */ }
  };
  document.addEventListener('pagehide', flushBeacon);
  document.addEventListener('visibilitychange', () => {
    // 다른 기기에서 바꾼 내용은 탭으로 돌아올 때(5분 이상 지났으면) 자동으로 다시 불러온다
    if (document.visibilityState === 'hidden') flushBeacon();
    else if (state.items.length && syncUrl && authKey && Date.now() - lastPull > 5 * 60 * 1000) pullAndSync();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      $('#search').focus();
    }
  });
}

fetch('movies.json')
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((data) => {
    state.items = (data.items || []).map((it, i) => ({ ...it, _i: i }));
    state.source = data.source;
    state.updated = data.updated;
    setupFilters();
    bind();
    $('#foot').textContent = `IMDb 평점·러닝타임 기준 · ${state.items.length}편 · 업데이트 ${state.updated}`;
    initAuth();
  })
  .catch(() => {
    $('#count').textContent = 'movies.json을 불러오지 못했습니다';
    $('#empty').hidden = false;
    $('#empty').textContent = '프로젝트 폴더에서 npm run scan 을 먼저 실행해 주세요.';
  });
