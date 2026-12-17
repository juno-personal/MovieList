const PAGE = 50;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { items: [], source: '', updated: '', view: 'grid', sort: 'rating', dir: 'desc', query: '', year: '', collection: '', genre: '', shown: PAGE, list: [] };

const fmtVotes = (n) => (n == null ? '' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n));
const fmtRuntime = (m) => (!m ? '' : m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);
const fmtSize = (b) => (b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + ' GB' : Math.round(b / (1 << 20)) + ' MB');
const posterUrl = (it, width = 400) => `${it.poster}._V1_SX${width}_.jpg`;
const imdbUrl = (it) => `https://www.imdb.com/title/${it.imdb}/`;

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
    .filter((it) => !state.collection || it.collection === state.collection)
    .filter((it) => !state.genre || it.genres?.includes(state.genre))
    .filter((it) => !q || [it.title, it.titleEn, it.imdbTitle, it.director, it.collection, it.year, ...(it.genres || [])].join(' ').toLowerCase().includes(q))
    .sort(sorting);
  state.shown = PAGE;
}

function cardHtml(it, rank) {
  const rating = it.rating != null
    ? `<span class="star">★</span><b>${it.rating.toFixed(1)}</b><span class="votes">(${fmtVotes(it.votes)})</span>`
    : `<span class="star">☆</span><span class="votes">평점 없음</span>`;
  const rate = it.imdb ? `<a class="rate" href="${imdbUrl(it)}" target="_blank" rel="noopener" title="IMDb에서 보기">☆ Rate</a>` : '';
  const poster = it.poster
    ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(posterUrl(it))}" alt="${esc(it.title)} 포스터" onerror="this.remove()" />`
    : '';
  const ph = it.poster ? '' : `<span class="ph">${esc(it.title)}</span>`;
  const runtime = fmtRuntime(it.runtime);
  return `<article class="card">
    <button class="poster" data-open="${it._i}" aria-label="${esc(it.title)} 상세 보기"><span class="plus">+</span>${poster}${ph}</button>
    <div class="body">
      <div class="rating">${rating}${rate}</div>
      <button class="title" data-open="${it._i}" title="${esc(it.title)}">${rank}. ${esc(it.title)}</button>
      <p class="meta"><span>${it.year}</span>${runtime ? `<span>${runtime}</span>` : ''}</p>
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

function openDetail(idx) {
  const it = state.items[idx];
  if (!it) return;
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
  if (it.files?.length) facts.push(['파일', it.files.map((f) => `${esc(f.name)} <span style="color:#5b6470">(${fmtSize(f.size)})</span>`).join('<br>')]);
  facts.push(['폴더', esc(it.folder)]);
  if (it.imdb) facts.push(['IMDb', `<a href="${imdbUrl(it)}" target="_blank" rel="noopener">${it.imdb} ↗</a>`]);
  $('#detailBody').innerHTML = `
    <div class="detail-poster">${it.poster ? `<img referrerpolicy="no-referrer" src="${esc(posterUrl(it, 500))}" alt="${esc(it.title)} 포스터" />` : `<span class="ph">${esc(it.title)}</span>`}</div>
    <div class="detail-info">
      <h2 class="d-title">${esc(it.title)}${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</h2>
      <p class="d-sub">${parts.join('<span class="sep">·</span>')}</p>
      ${it.genres?.length ? `<div class="chips">${it.genres.map((g) => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
      <dl class="d-facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>`;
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
    const btn = e.target.closest('[data-open]');
    if (btn) openDetail(+btn.dataset.open);
  });
  const dialog = $('#detail');
  dialog.querySelector('.detail-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !dialog.open) {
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
  })
  .catch(() => {
    $('#count').textContent = 'movies.json을 불러오지 못했습니다';
    $('#empty').hidden = false;
    $('#empty').textContent = '프로젝트 폴더에서 npm run scan 을 먼저 실행해 주세요.';
  });
