# Movie List

`D:\11_영화\.재정리` 폴더 구조를 읽어 IMDb 평점·러닝타임·포스터를 붙인 정적 영화 목록 페이지.

- 사이트: https://juno-personal.github.io/MovieList/
- 데이터: `movies.json` (스캔 결과물, 커밋됨)

## 기능

- 포스터 그리드/리스트 보기, 검색, 정렬(IMDb 평점·투표수·연도·제목), 50편씩 더 보기
- 필터: 연도(10년 단위) · 본 영화 여부 · 컬렉션 · 장르
- **본 영화 체크**: 포스터 우상단 ✓ 버튼(또는 상세 모달). 체크하면 카드에 파란 테두리
- **내 평점**: 카드/상세 모달의 별 1~5개 (같은 별을 다시 누르면 취소)
- **내 메모**: 상세 모달의 메모 입력란(자동 저장), 카드에는 한 줄 미리보기
- **기기 간 동기화**: 내 Google 스프레드시트 + Apps Script 웹 앱(`gas/Code.gs`) · **공개 모드**라 로그인/토큰/키 없이 아무 기기에서 열면 자동 동기화

## 동기화 (Google 스프레드시트 · 공개 모드)

### 1. 내 Google 스프레드시트에 스크립트 배포 (한 번만, 약 5분)
1. https://sheets.new 에서 새 스프레드시트 생성
2. 메뉴: 확장 프로그램 → Apps Script
3. `gas/Code.gs` 내용 전체를 붙여넣고 저장
4. 배포 → 새 배포 → 유형 **웹 앱**, 다음 사용자로 실행 **나**, 액세스 권한이 있는 사용자 **모든 사용자** → 배포 → 액세스 승인
5. 웹 앱 URL(`https://script.google.com/macros/s/…/exec`) 복사

### 2. 사이트에 URL 반영
- 모든 방문자가 설정 없이 자동 동기화되게 하려면 `app.js`의 `SYNC_DEFAULT_URL`에 URL을 넣고 커밋·푸시:
  ```js
  const SYNC_DEFAULT_URL = 'https://script.google.com/macros/s/…/exec';
  ```
- 넣기 전에도 ↻ 창에 URL을 붙여넣으면 그 브라우저에 한해 바로 쓸 수 있음(테스트용).
- 데이터는 스프레드시트의 `sync` 시트에 `폴더명 | 본영화 | 내평점 | 메모 | 변경시각` 행으로 저장되어 시트 앱에서 직접 볼 수 있음.
- 서버(스크립트)에서도 영화별 마지막 변경 시각 기준으로 병합하고, 동시 쓰기는 잠금으로 처리.
- 브라우저 통신은 CORS 미지원 때문에 읽기 JSONP / 쓰기 `no-cors` POST(text/plain).
- **공개 모드 주의:** 페이지/웹 앱 URL을 아는 사람은 누구나 같은 시트를 읽고 수정할 수 있음 → 민감한 메모 금지. 필요하면 스크립트 재배포(새 URL)로 기존 접근을 끊을 수 있음.
- 참고: 예전 GitHub 토큰 방식의 `MovieList-Data` 비공개 저장소는 이제 쓰지 않음.

## 갱신

영화를 추가/이동한 뒤:

```powershell
npm run scan
git add -A; git commit -m "Update movies"; git push
```

- 폴더명 규칙: `[연도] 한글제목 (English Title) - 감독` (컬렉션은 상위 폴더, 하위 폴더가 영화 한 편)
- 이미 받아둔 영화는 `movies.json`의 IMDb 정보를 재사용하므로 새 폴더만 네트워크 조회함
- 다른 경로를 스캔하려면: `$env:MOVIE_SOURCE='E:\...'; npm run scan`

## 로컬 미리보기

```powershell
npx --yes serve -l 4173 .
# http://localhost:4173
```

## 테스트

```powershell
npm test
```
