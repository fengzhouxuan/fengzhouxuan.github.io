import { hongguoPage, plainText, safeURL } from './core.js';

const site = 'https://hongguoduanju.com';
const channels = { 46: ['real-drama', '真人短剧'], 52: ['comic-drama', '漫剧'], 53: ['ai-drama', 'AI剧'] };
const detailPath = /^\/detail\?series_id=([0-9]{19})$/;

function attribute(tag, name) {
  return tag.match(new RegExp('\\s' + name + '=["\\x27]([^"\\x27]*)["\\x27]', 'i'))?.[1] || '';
}

export function buildHongguoRequest(id, page, type) {
  if (id) return { source: 'hongguo', id, url: new URL(hongguoPage(id)) };
  const channel = channels[type];
  if (!channel) throw new Error('红果官网目前仅支持短剧分类浏览');
  const url = new URL('/category/' + channel[0], site);
  if (page > 1) url.searchParams.set('page', String(page));
  return { source: 'hongguo', category: channel[1], url };
}

export function parseHongguoCatalog(html, { category, url }) {
  const shows = new Map();
  let pagecount = Number(url.searchParams.get('page') || 1);
  for (const [, tag, body] of html.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/gi)) {
    const href = plainText(attribute(tag, 'href'));
    const match = href.match(detailPath);
    if (match) {
      const image = body.match(/<img\b[^>]*>/i)?.[0] || '';
      const title = plainText(body.match(/<p\b[^>]*class=["'][^"']*\bpc-title-[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || attribute(image, 'alt'));
      const picture = body.match(/<source\b[^>]*>/i)?.[0] || '';
      const poster = attribute(picture, 'srcset').split(/\s/)[0] || attribute(image, 'src');
      if (title && !shows.has(match[1])) {
        shows.set(match[1], { vod_id: match[1], vod_name: title, vod_pic: safeURL(plainText(poster)),
          vod_remarks: plainText(body).match(/(?:全|更新至)\s*\d+\s*集/)?.[0] || '', type_name: category });
      }
    } else if (href.startsWith(url.pathname + '?')) {
      const params = new URL(href, site).searchParams;
      const page = Number(params.get('page'));
      if ([...params.keys()].every(key => key === 'page') && Number.isSafeInteger(page) && page > pagecount) pagecount = page;
    }
  }
  if (!shows.size) throw new Error('红果分类暂时无法读取');
  return { list: [...shows.values()], pagecount };
}

export function parseHongguoDetail(html, id) {
  const metadata = [...html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(([, raw]) => {
    try { const value = JSON.parse(raw); return Array.isArray(value?.['@graph']) ? value['@graph'] : []; } catch { return []; }
  });
  const season = metadata.find(item => item?.['@type'] === 'TVSeason' && item.url === hongguoPage(id));
  if (!season || !plainText(season.name)) throw new Error('红果影片信息不匹配');
  const total = Number(season.numberOfEpisodes);
  const poster = Array.isArray(season.image) ? season.image[0] : season.image;
  return { list: [{ vod_id: id, vod_name: plainText(season.name), vod_pic: safeURL(poster), type_name: '短剧',
    vod_remarks: total > 0 && Number.isSafeInteger(total) ? '共' + total + '集 · 以官网实际开放为准' : '',
    vod_content: plainText(season.description),
    vod_actor: (Array.isArray(season.actor) ? season.actor : []).map(actor => plainText(actor?.name)).filter(Boolean).join('、') }], pagecount: 1 };
}
