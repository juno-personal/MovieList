/**
 * MovieList 기기 간 동기화용 Google Apps Script — ID 하나로 잠그는 1인 모드
 *
 * 설치 (한 번만):
 *  1. https://sheets.new 에서 새 스프레드시트 생성 (이름 예: MovieList Sync)
 *  2. 메뉴: 확장 프로그램 → Apps Script
 *  3. 기본 Code.gs 내용을 모두 지우고 이 파일 전체를 붙여넣는다
 *  4. 아래 LOGIN_ID 를 원하는 ID로 바꾼다 (비밀번호 없음 → ID가 곧 열쇠. 길고 추측 어려운 값 권장, 12자 이상)
 *  5. 저장(Ctrl+S)
 *  6. 배포 → 새 배포 (이미 배포한 적 있으면: 배포 → 배포 관리 → ✏️ 수정 → 버전: 새 버전 → 배포)
 *       - 유형: 웹 앱 / 다음 사용자로 실행: 나 (Me) / 액세스 권한이 있는 사용자: 모든 사용자 (Anyone)
 *     → 액세스 승인 → 웹 앱 URL(…/exec) 복사 (수정 배포면 URL 그대로)
 *  7. 사이트 첫 방문 시 ID 입력 → 그 브라우저에는 쿠키로 기억됨
 *
 * 데이터는 이 스프레드시트의 'sync' 시트에 영화별 한 줄로 저장됩니다.
 * 요청에는 ID 원문이 아니라 SHA-256 해시(k)가 오고, 스크립트가 LOGIN_ID 해시와 비교합니다.
 * 주의: 액세스가 '모든 사용자'라 URL 자체는 공개지만, ID 해시가 맞지 않으면 읽기/쓰기 모두 거부됩니다.
 */

const LOGIN_ID = 'CHANGE_ME_TO_A_LONG_SECRET_ID';
const SHEET_NAME = 'sync';
const HEADERS = ['folder', 'watched', 'rating', 'note', 'at'];

function doGet(e) {
  try {
    if (!checkAuth(e && e.parameter && e.parameter.k)) return out({ error: 'auth' }, e);
    return out({ v: 1, a: 1, m: readAll() }, e);
  } catch (err) {
    return out({ error: String(err) }, e);
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!checkAuth(body.k)) return out({ error: 'auth' });
    if (!lock.tryLock(10000)) return out({ error: 'busy' });
    const merged = mergeRemote(readAll(), body.m || {});
    writeAll(merged);
    return out({ ok: true, a: 1, count: Object.keys(merged).length });
  } catch (err) {
    return out({ error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

// 브라우저에서 보낸 SHA-256 해시(k)가 LOGIN_ID 의 해시와 같은지 확인
function checkAuth(k) {
  if (typeof k !== 'string' || !k || LOGIN_ID === 'CHANGE_ME_TO_A_LONG_SECRET_ID') return false;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, LOGIN_ID, Utilities.Charset.UTF_8);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
  return k === hex;
}

// GET 은 브라우저에서 JSONP(<script>)로 읽으므로 callback 파라미터가 있으면 감싸서 JS로 반환
function out(obj, e) {
  const body = JSON.stringify(obj);
  const cb = e && e.parameter && e.parameter.callback;
  if (typeof cb === 'string' && /^[A-Za-z_$][\w$]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + body + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readAll() {
  const sh = getSheet();
  const values = sh.getDataRange().getValues();
  const m = {};
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const folder = String(row[0] == null ? '' : row[0]);
    if (!folder) continue;
    const entry = { at: Number(row[4]) || 0 };
    const w = row[1];
    if (w === true || String(w).toUpperCase() === 'TRUE') entry.w = true;
    const r = Number(row[2]) || 0;
    if (r > 0) entry.r = Math.min(5, Math.round(r));
    if (row[3] !== '' && row[3] != null) entry.n = String(row[3]);
    m[folder] = entry;
  }
  return m;
}

function writeAll(m) {
  const sh = getSheet();
  const rows = Object.keys(m).map(function (k) {
    const x = m[k] || {};
    return [k, x.w ? 'TRUE' : '', x.r || '', x.n || '', Number(x.at) || 0];
  });
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 5).clearContent();
  if (!rows.length) return;
  const rng = sh.getRange(2, 1, rows.length, 5);
  rng.setNumberFormat('@'); // 메모가 '='로 시작해도 수식으로 해석되지 않게 텍스트 서식
  rng.setValues(rows);
}

// 항목별 at(마지막 변경 시각)이 큰 쪽이 이긴다 (사이트의 merge 와 동일한 규칙)
function mergeRemote(a, b) {
  const out = {};
  const keys = Object.keys(a).concat(Object.keys(b));
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (Object.prototype.hasOwnProperty.call(out, k)) continue;
    const x = a[k];
    const y = b[k];
    if (!x) out[k] = y;
    else if (!y) out[k] = x;
    else out[k] = (Number(y.at) || 0) > (Number(x.at) || 0) ? y : x;
  }
  return out;
}
