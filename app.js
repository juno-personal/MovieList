const PAGE = 50;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 기기 간 동기화: 로그인·토큰 없이 kvdb.io 버킷의 state 키에 JSON 저장 → 어느 기기에서 열어도 자동 연동
// shortcut: 버킷 주소가 app.js에 공개돼 있어 소스를 보면 누구나 읽고 쓸 수 있음 — 민감한 메모는 적지 말 것
const SYNC_URL = 'https://kvdb.io/295QDMJudnQHPtRyJ6pmQW/state';
const LS_USER = 'movielist.user';

const state = { items: [], source: '', updated: '', view: 'grid', sort: 'rating', dir: 'desc', query: '', year: '', collection: '', genre: '', watch: '', shown: PAGE, list: [] };

const normUser = (u) => ({ m: u && typeof u.m === 'object' && u.m ? u.m : {} });
function loadUser() {
  try { return normUser(JSON.parse(localStorage.getItem(LS_USER) || '{}')); } catch { return { m: {} }; }
}
let user = loadUser();
let syncState = 'saving';
let syncError = '';
let syncTimer = null;
let pushing = false;
let dirty = false;
let lastPull = 0;
try {
  localStorage.removeItem('movielist.token'); // 예전 GitHub 토큰 방식 잔여물 정리
  localStorage.removeItem('movielist.sha');
} catch { /* ignore */ }

const entry = (key) => user.m[key] || {};
const saveUser = () => { try { localStorage.setItem(LS_USER, JSON.stringify(user)); } catch { /* 저장 공간 부족/차단 시 무시 */ } };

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

async function pullRemote() {
  const r = await fetch(`${SYNC_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (r.status === 429) throw new Error('요청 한도 초과 (429)');
  if (!r.ok) throw new Error(`동기화 서버 오류 ${r.status}`);
  const t = (await r.text()).trim();
  lastPull = Date.now();
  return normUser(t ? JSON.parse(t) : {});
}

async function pushRemote() {
  const r = await fetch(SYNC_URL, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ v: 1, m: user.m }) });
  if (r.status === 429) throw new Error('요청 한도 초과 (429)');
  if (!r.ok) throw new Error(`동기화 서버 오류 ${r.status}`);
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
  if (pushing) { dirty = true; return; }
  pushing = true;
  syncState = 'saving';
  paintSync();
  try {
    // shortcut: CAS가 없는 저장소라 다른 기기 변경을 덮지 않도록 올리기 직전에 최신 원격과 합친다 (동시 수정 ms 경합은 드물어 허용)
    if (Date.now() - lastPull > 5000) mergeRemote(await pullRemote());
    await pushRemote();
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
  syncState = 'saving';
  paintSync();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(push, 800);
}

async function pullAndSync() {
  if (pushing) return;
  pushing = true;
  syncState = 'saving';
  paintSync();
  try {
    const remoteBehind = mergeRemote(await pullRemote());
    if (remoteBehind) {
      syncState = 'saving';
      paintSync();
      await pushRemote();
    }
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

const SYNC_TEXT = { saving: '동기화 중…', synced: '동기화됨', error: '동기화 오류' };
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
      saving: '동기화 중…',
      synced: '동기화됨 · 본 영화·내 평점·메모가 모든 기기와 자동으로 공유됩니다.',
      error: `동기화 실패: ${syncError || '알 수 없는 오류'} — 네트워크를 확인하고 '지금 동기화'를 눌러 보세요.`,
    }[syncState];
  }
  const btn2 = $('#syncRefresh');
  if (btn2) btn2.disabled = syncState === 'saving';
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
  $('#syncRefresh').addEventListener('click', pullAndSync);
  // 다른 기기에서 바꾼 내용은 탭으로 돌아올 때(5분 이상 지났으면) 자동으로 다시 불러온다
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.items.length && Date.now() - lastPull > 5 * 60 * 1000) pullAndSync();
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
    refresh();
    $('#foot').textContent = `IMDb 평점·러닝타임 기준 · ${state.items.length}편 · 업데이트 ${state.updated}`;
    pullAndSync();
  })
  .catch(() => {
    $('#count').textContent = 'movies.json을 불러오지 못했습니다';
    $('#empty').hidden = false;
    $('#empty').textContent = '프로젝트 폴더에서 npm run scan 을 먼저 실행해 주세요.';
  });
