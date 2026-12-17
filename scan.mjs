// D:\11_영화\.재정리 폴더를 훑어 movies.json 생성 (IMDb 평점/러닝타임/포스터 보강)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';

const ROOT = import.meta.dirname;
const SOURCE = process.env.MOVIE_SOURCE || 'D:\\11_영화\\.재정리';
const OUT = path.join(ROOT, 'movies.json');
const MEDIA = new Set(['.mkv', '.mp4', '.avi']);
const UA = { 'user-agent': 'Mozilla/5.0' };

export function parseFolder(name) {
  const m = name.match(/^\[(\d{4})(?:-\d{2})?\]\s*(.+)$/);
  if (!m) return null;
  const year = +m[1];
  const rest = m[2];
  const p = rest.match(/^(.+?)\s*\(([^()]+)\)\s*(?:-\s*(.+))?$/);
  if (p) return { year, title: p[1].trim(), titleEn: p[2].trim(), director: (p[3] || '').trim() };
  const d = rest.lastIndexOf(' - ');
  if (d > 0) return { year, title: rest.slice(0, d).trim(), titleEn: '', director: rest.slice(d + 3).trim() };
  return { year, title: rest.trim(), titleEn: '', director: '' };
}

function scanDir(dir, top, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const media = entries.filter((e) => e.isFile() && MEDIA.has(path.extname(e.name).toLowerCase()));
  const rel = path.relative(SOURCE, dir).split(path.sep).join('/');
  const parsed = parseFolder(path.basename(dir));
  if (parsed && media.length) {
    out.push({
      folder: rel,
      collection: top && top !== path.basename(dir) ? (parseFolder(top)?.title || top) : null,
      ...parsed,
      size: media.reduce((s, e) => s + fs.statSync(path.join(dir, e.name)).size, 0),
      files: media.map((e) => ({ name: e.name, size: fs.statSync(path.join(dir, e.name)).size })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  // 최상위 폴더의 직계 자식은 각자 컬렉션 이름이 되고, 컬렉션 안쪽은 최상위 이름을 그대로 물려받는다
  const isRoot = path.resolve(dir) === path.resolve(SOURCE);
  for (const e of entries) {
    if (e.isDirectory()) scanDir(path.join(dir, e.name), isRoot ? e.name : top || path.basename(dir), out);
  }
}

const norm = (s) =>
  String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\uac00-\ud7a3]+/g, ' ').trim();

const KINDS = { movie: 10, tvMovie: 7, short: 5, tvShort: 5, video: 2, tvSpecial: 2 };

export function pickCandidate(list, query, year) {
  const target = norm(query);
  let best = null;
  let bestScore = -Infinity;
  for (const c of list || []) {
    if (!/^tt\d+$/.test(c.id || '') || !(c.qid in KINDS)) continue;
    const y = c.y ?? (c.tl ? parseInt(c.tl, 10) : NaN);
    if (Number.isNaN(y) || Math.abs(y - year) > 1) continue;
    const name = norm(c.l || '');
    let score = KINDS[c.qid] + (y === year ? 15 : 10);
    if (name === target) score += 15;
    else if (name.startsWith(target) || target.startsWith(name)) score += 6;
    if (c.i?.imageUrl) score += 3;
    // 유명 작품(rank 낮음)을 우선해 동명이작·연도±1 오매칭을 줄인다
    score += 8 * Math.max(0, 1 - Math.log10((c.rank || 1e6) + 1) / 6);
    if (score > bestScore) [best, bestScore] = [c, score];
  }
  return best;
}

async function suggest(query) {
  const url = `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(query)}.json?includeVideos=0`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`suggestion ${res.status}`);
  return (await res.json()).d || [];
}

async function resolve(m, prev) {
  if (prev && prev.imdb && prev.title === m.title && prev.year === m.year && prev.titleEn === m.titleEn) {
    const { imdb, imdbTitle, rating, votes, runtime, genres, poster } = prev;
    return { imdb, imdbTitle, rating, votes, runtime, genres, poster };
  }
  const queries = [...new Set([m.titleEn, m.title, `${m.titleEn || m.title} ${m.year}`.trim()].filter(Boolean))];
  for (const q of queries) {
    const hit = pickCandidate(await suggest(q), q, m.year);
    if (hit) {
      const poster = hit.i?.imageUrl ? hit.i.imageUrl.replace(/\._V1_.*$/, '') : null;
      // rating/runtime/genres 는 undefined = "데이터셋에서 아직 안 채움", null = "채웠는데 없음"
      return { imdb: hit.id, imdbTitle: hit.l, rating: undefined, votes: undefined, runtime: undefined, genres: undefined, poster };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { imdb: null, imdbTitle: null, rating: null, votes: null, runtime: null, genres: [], poster: null };
}

async function scanTsv(url, onRow) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const rl = createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let header = true;
  for await (const line of rl) {
    if (header) { header = false; continue; }
    onRow(line.split('\t'));
  }
}

async function fillFromDatasets(items) {
  const want = new Set(items.filter((x) => x.imdb).map((x) => x.imdb));
  const ratings = new Map();
  const basics = new Map();
  console.log(`IMDb ratings 데이터셋 확인 (${want.size}편)...`);
  await scanTsv('https://datasets.imdbws.com/title.ratings.tsv.gz', ([id, rating, votes]) => {
    if (want.has(id)) ratings.set(id, { rating: +rating, votes: +votes });
  });
  const needBasics = items.filter((x) => x.runtime === undefined || x.genres === undefined);
  if (needBasics.length) {
    console.log(`IMDb basics 데이터셋 다운로드 중 (약 220MB, ${needBasics.length}편 러닝타임/장르 보강)...`);
    await scanTsv('https://datasets.imdbws.com/title.basics.tsv.gz', (c) => {
      if (want.has(c[0])) basics.set(c[0], { runtime: c[7] === '\\N' ? null : +c[7], genres: c[8] === '\\N' ? [] : c[8].split(',') });
    });
  }
  for (const x of items) {
    if (!x.imdb) continue;
    const r = ratings.get(x.imdb) || { rating: null, votes: null };
    if (x.rating === undefined) Object.assign(x, r);
    const b = basics.get(x.imdb) || { runtime: null, genres: [] };
    if (x.runtime === undefined) Object.assign(x, b);
  }
}

async function main() {
  const scanned = [];
  scanDir(SOURCE, null, scanned);
  scanned.sort((a, b) => a.folder.localeCompare(b.folder, 'ko'));
  const prevItems = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).items || [] : [];
  const prev = new Map(prevItems.map((x) => [x.folder, x]));

  const items = [];
  let done = 0;
  for (const m of scanned) {
    const meta = await resolve(m, prev.get(m.folder));
    items.push({ ...m, ...meta });
    if (++done % 25 === 0) console.log(`매칭 ${done}/${scanned.length}`);
  }
  const needData = items.filter((x) => x.imdb && (x.rating === undefined || x.runtime === undefined || x.genres === undefined));
  if (needData.length) await fillFromDatasets(needData);

  fs.writeFileSync(OUT, JSON.stringify({ source: SOURCE, updated: new Date().toLocaleDateString('sv'), items }, null, 1));
  const matched = items.filter((x) => x.imdb);
  const collected = items.filter((x) => x.collection).length;
  console.log(`movies.json 생성: ${items.length}편 (IMDb 매칭 ${matched.length}, 컬렉션 소속 ${collected})`);
  console.log(`평점 없음: ${items.filter((x) => x.rating == null).length}, 포스터 없음: ${items.filter((x) => !x.poster).length}`);
  for (const x of items.filter((y) => !y.imdb || y.rating == null)) console.log(`  ! ${x.folder} -> ${x.imdb || 'NO MATCH'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await main();
