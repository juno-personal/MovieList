# Movie List

`D:\11_영화\.재정리` 폴더 구조를 읽어 IMDb 평점·러닝타임·포스터를 붙인 정적 영화 목록 페이지.

- 사이트: https://juno-personal.github.io/MovieList/
- 데이터: `movies.json` (스캔 결과물, 커밋됨)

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
