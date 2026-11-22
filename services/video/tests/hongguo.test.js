import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoQuery } from '../query.js';
import { hongguoPage, normalizeVideo } from '../core.js';

const site = 'https://hongguoduanju.com';
const id = '7706404415887903806';
const catalog = '<a href="/detail?series_id=' + id + '"><picture><source srcSet="https://cdn.example/poster.webp"><img alt=""></picture><p>全88集</p><p class="pc-title-abc">测试短剧</p></a><a href="/category/real-drama?page=34">34</a>';
const detail = '<script type="application/ld+json">' + JSON.stringify({ '@graph': [{
  '@type': 'TVSeason', url: hongguoPage(id), name: '测试短剧', numberOfEpisodes: 88,
  episode: [{ episodeNumber: 1, url: site + '/player/' + id }],
}] }) + '</script>';

test('redfruit catalog keeps string IDs and reads the actual public page on each requested channel', async () => {
  const upstreams = [];
  const query = createVideoQuery({ fetchImpl: async url => { upstreams.push(url.href); return new Response(catalog); } });
  for (const [type, channel, label] of [[46, 'real-drama', '真人短剧'], [52, 'comic-drama', '漫剧'], [53, 'ai-drama', 'AI剧']]) {
    const response = await query(new Request('https://local.test/api/vod?source=hongguo&mode=browse&category=short&page=2&type=' + type));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(upstreams.at(-1), site + '/category/' + channel + '?page=2');
    assert.equal(data.pagecount, type === 46 ? 34 : 2);
    assert.deepEqual(data.list, [{ vod_id: id, vod_name: '测试短剧', vod_pic: 'https://cdn.example/poster.webp', vod_remarks: '全88集', type_name: label }]);
    assert.equal(normalizeVideo(data.list[0], 'hongguo').id, id);
    assert.equal(normalizeVideo({ ...data.list[0], vod_id: Number(id) }, 'hongguo'), null);
  }
  assert.equal((await query(new Request('https://local.test/api/vod?source=hongguo&q=test'))).status, 400);
  assert.equal(upstreams.length, 3);
});

test('redfruit detail and normalization keep catalog data separate from playable media', async () => {
  const paths = [];
  const query = createVideoQuery({ fetchImpl: async url => {
    paths.push(url.href);
    assert.equal(url.origin, site);
    if (url.pathname === '/detail') return new Response(detail);
    assert.fail('Unexpected upstream ' + url);
  } });
  const response = await query(new Request('https://local.test/api/vod?source=hongguo&id=' + id));
  const raw = (await response.json()).list[0];
  assert.equal(raw.vod_lines, undefined);
  const item = normalizeVideo({ ...raw, vod_play_url: '第1集$https://cdn.example/preview.mp4' }, 'hongguo');
  assert.deepEqual(item.lines, []);
  assert.match(item.remarks, /共88集/);
  assert.equal((await query(new Request('https://local.test/api/play?source=hongguo&id=' + id + '&ref=first&name=1'))).status, 400);
  assert.deepEqual(paths, [hongguoPage(id)]);
});
