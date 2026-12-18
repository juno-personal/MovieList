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
- **기기 간 동기화**: 위 내용을 비공개 저장소 `juno-personal/MovieList-Data`의 `data.json`에 자동 저장

## 동기화 설정 (기기마다 한 번)

1. 상단 동기화 아이콘(↻) 클릭
2. Fine-grained token 생성: https://github.com/settings/personal-access-tokens/new
   - Repository access → Only select repositories → `juno-personal/MovieList-Data`
   - Permissions → Contents: Read and write
3. 토큰(`github_pat_…`)을 붙여넣고 **저장하고 연결**

- 토큰은 그 브라우저의 `localStorage`에만 저장되며 사이트/저장소에 올라가지 않습니다.
- 토큰 없이도 이 브라우저에만 저장되며, 나중에 연결하면 기존 로컬 기록과 합쳐집니다.
- 여러 기기에서 수정하면 영화별 마지막 변경 시각이 더 최신인 쪽이 남습니다.
- 동기화를 끊으려면 같은 창의 **연결 해제** (로컬 데이터는 유지).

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
