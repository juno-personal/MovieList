import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFolder, pickCandidate } from './scan.mjs';

test('parseFolder: 일반 폴더명', () => {
  assert.deepEqual(parseFolder('[1994] 쇼생크 탈출 (Shawshank Redemption) - 프랭크 다라본트'), {
    year: 1994, title: '쇼생크 탈출', titleEn: 'Shawshank Redemption', director: '프랭크 다라본트',
  });
  assert.deepEqual(parseFolder('[2015] 매드맥스 - 분노의 도로 (Mad Max - Fury Road) - 조지 밀러'), {
    year: 2015, title: '매드맥스 - 분노의 도로', titleEn: 'Mad Max - Fury Road', director: '조지 밀러',
  });
});

test('parseFolder: 감독/영문명 없는 폴더명과 컬렉션 연도 범위', () => {
  assert.deepEqual(parseFolder('[1999] 그녀와 그녀의 고양이 (Kanojyo to Kanojyo no Neko)'), {
    year: 1999, title: '그녀와 그녀의 고양이', titleEn: 'Kanojyo to Kanojyo no Neko', director: '',
  });
  assert.deepEqual(parseFolder('[2007-14] 300 - 잭 스나이더, 노암 머로'), {
    year: 2007, title: '300', titleEn: '', director: '잭 스나이더, 노암 머로',
  });
  assert.equal(parseFolder('Featurettes'), null);
});

test('pickCandidate: 연도로 리메이크를 구분한다', () => {
  const list = [
    { id: 'tt0083929', l: 'Fame', y: 1980, qid: 'movie', rank: 5000, i: { imageUrl: 'a' } },
    { id: 'tt1016075', l: 'Fame', y: 2009, qid: 'movie', rank: 9000, i: { imageUrl: 'b' } },
    { id: 'tt9999999', l: 'Fame', y: 2009, qid: 'tvSeries', rank: 1 },
  ];
  assert.equal(pickCandidate(list, 'Fame', 2009).id, 'tt1016075');
  assert.equal(pickCandidate(list, 'Fame', 2008).id, 'tt1016075');
  assert.equal(pickCandidate(list, 'Fame', 1980).id, 'tt0083929');
});

test('pickCandidate: 영화를 TV/게임보다 우선하고, 2년 이상 차이면 버린다', () => {
  const list = [
    { id: 'tt0000001', l: 'Some Film', y: 2001, qid: 'videoGame', rank: 10 },
    { id: 'tt0000002', l: 'Some Film', y: 2001, qid: 'movie', rank: 50000 },
    { id: 'tt0000003', l: 'Some Film', y: 1990, qid: 'movie', rank: 10 },
  ];
  assert.equal(pickCandidate(list, 'Some Film', 2001).id, 'tt0000002');
  assert.equal(pickCandidate(list, 'Some Film', 2005), null);
  assert.equal(pickCandidate([], 'Nothing', 2000), null);
});
