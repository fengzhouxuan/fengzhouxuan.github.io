import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as core from '../../source/video/core.js';
import * as playback from '../../source/video/playback.js';
import { createHomeLoader } from '../../source/video/home.js';
import { catalogSummary } from '../../source/video/catalog.js';
import { appHarness } from './fixtures/app-harness.cjs';

const source = await readFile(new URL('../../source/video/app.js', import.meta.url), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const episode = number => ({ name: '第' + number + '集', url: 'https://example.com/' + number + '.mp4' });
const film = { uid: 'liangzi:12', source: 'liangzi', id: '12', title: '测试剧', year: '2026', category: '国产剧', lines: [{ name: '完整线', episodes: [1, 2, 3].map(episode) }, { name: '缺第2集', episodes: [1, 3].map(episode) }] };

test('resume labels distinguish a fresh start from elapsed minutes without repeating episode or status text', () => {
  const harness = appHarness(source, {});
  harness.include('minuteLabel', 'filmRoute');
  for (const position of [undefined, -10, 'bad', 0, 59]) {
    assert.equal(harness.run(`continueLabel({episode:'第1集',position:${JSON.stringify(position)}})`), '第1集 · 刚刚开始');
  }
  assert.equal(harness.run("continueLabel({episode:'第1集',playbackLabel:'第01集',position:685})"), '第01集 · 已看 11 分钟');
  assert.equal(harness.run('continueLabel({position:120})'), '已看 2 分钟');
});

test('player click-to-play hint uses its own position and clears that presentation state for every other message', () => {
  const notice = { dataset: {} };
  const harness = appHarness(source, { $: () => notice });
  harness.include('screenMessage', 'fallbackMessage');
  harness.run("screenMessage('请点击播放器开始观看。')");
  assert.equal(notice.dataset.kind, 'play'); assert.equal(notice.hidden, false);
  harness.run("screenMessage('正在恢复观看位置…')");
  assert.equal(notice.dataset.kind, ''); assert.equal(notice.textContent, '正在恢复观看位置…');
  harness.run("screenMessage('')"); assert.equal(notice.dataset.kind, ''); assert.equal(notice.hidden, true);
});

test('home and watch ambience use any films source poster with no title-specific artwork or unsafe URLs', () => {
  let assignments = 0, src = '';
  const backdrop = { dataset: {}, hidden: true, getAttribute: () => src, removeAttribute: () => { src = ''; },
    set src(value) { assignments++; src = value; } };
  const requested = []; const harness = appHarness(source, { $: id => { requested.push(id); return backdrop; }, safeURL: core.safeURL });
  harness.include('renderBackdrop', 'renderHeroArtwork');
  harness.include('renderHeroArtwork', 'renderHero');
  harness.run('renderHeroArtwork(null)'); assert.equal(backdrop.hidden, true); assert.equal(assignments, 0);
  for (const poster of ['', 'javascript:alert(1)', 'data:image/png;base64,eA==', 'http://example.com/p.jpg', 'https://secret@example.com/p.jpg']) {
    harness.run('renderHeroArtwork(' + JSON.stringify({ title: '星际穿越', poster }) + ')'); assert.equal(backdrop.hidden, true); assert.equal(assignments, 0);
  }
  harness.run("renderHeroArtwork({title:'任何影片',poster:'https://example.com/source-poster.jpg'})");
  assert.equal(backdrop.hidden, false); assert.equal(src, 'https://example.com/source-poster.jpg'); assert.equal(assignments, 1);
  harness.run("renderHeroArtwork({title:'其他标题',poster:'https://example.com/source-poster.jpg'})"); assert.equal(assignments, 1);
  assert.ok(requested.every(id => id === 'hero-backdrop'));
  harness.run("renderBackdrop('watch-backdrop',{poster:'https://example.com/watch.jpg'})");
  assert.equal(requested.at(-1), 'watch-backdrop'); assert.equal(src, 'https://example.com/watch.jpg');
  harness.run("renderBackdrop('watch-backdrop',null)"); assert.equal(backdrop.hidden, true); assert.equal(src, '');
});

test('cinema starts from a matching curated film while respecting an explicitly selected film and empty results', () => {
  const picks = [{ source: 'a', id: '1', title: '琅琊榜' }, { source: 'a', id: '2', title: '星际穿越' }];
  const state = { home: { picks }, hero: '' };
  const harness = appHarness(source, { state, groupVideos: items => items, videoKey: item => item.source + ':' + item.id });
  harness.include('heroVideo', 'renderHeroArtwork'); assert.equal(harness.run('heroVideo().title'), '星际穿越');
  state.home.picks = [picks[0]]; assert.equal(harness.run('heroVideo().title'), '琅琊榜');
  state.home.picks.push(picks[1]); assert.equal(harness.run('heroVideo().title'), '星际穿越');
  state.hero = 'a:1'; assert.equal(harness.run('heroVideo().title'), '琅琊榜');
  state.home.picks = [picks[0]]; state.hero = 'missing'; assert.equal(harness.run('heroVideo().title'), '琅琊榜');
  state.home.picks = []; assert.equal(harness.run('heroVideo()'), undefined);
});

test('failed ambience does not retry every render and a stale image failure cannot hide a newly selected poster', () => {
  let assignments = 0, src = '';
  const backdrop = { dataset: {}, getAttribute: () => src, removeAttribute: () => { src = ''; }, set src(value) { assignments++; src = value; } };
  const harness = appHarness(source, { $: () => backdrop, safeURL: core.safeURL }); harness.include('renderBackdrop', 'renderHeroArtwork');
  harness.run("renderBackdrop('hero-backdrop',{poster:'https://example.com/a.jpg'})"); const oldFailure = backdrop.onerror;
  harness.run("renderBackdrop('hero-backdrop',{poster:'https://example.com/b.jpg'})"); oldFailure(); assert.equal(backdrop.hidden, false);
  backdrop.onerror(); assert.equal(backdrop.hidden, true);
  harness.run("renderBackdrop('hero-backdrop',{poster:'https://example.com/b.jpg'})"); assert.equal(assignments, 2); assert.equal(backdrop.hidden, true);
  harness.run("renderBackdrop('hero-backdrop',{poster:'https://example.com/c.jpg'})"); assert.equal(backdrop.hidden, false); assert.equal(assignments, 3);
});

test('progressive home results never pin an automatic hero, while explicit choice and favorite state remain stable', () => {
  class Node {
    constructor(className = '') { this.className = className; this.children = []; this.dataset = {}; this.attributes = {}; this.classList = { toggle() {} }; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    contains() { return false; }
    querySelector(selector) { return this.children.find(child => '.' + child.className === selector); }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; if (name === 'href') delete this.href; }
    insertBefore(node) { this.children.push(node); }
    closest() { return { open: false }; }
  }
  const nodes = new Map(); const $ = id => { if (!nodes.has(id)) nodes.set(id, new Node()); return nodes.get(id); };
  const first = { uid: 'a:1', title: '先返回的影片' }, featured = { uid: 'a:2', title: '星际穿越' };
  const state = { home: { picks: [first], sections: { picks: {} } }, hero: '' }; const saved = new Set();
  const harness = appHarness(source, { $, state, groupVideos: items => items, videoKey: item => item.uid,
    favoriteFor: item => saved.has(item.uid), renderHeroArtwork() {}, safeURL: () => '', addPoster() {}, heroPoster: null,
    filmRoute: (view, item) => '#' + view + '/' + item.uid,
    document: { activeElement: null }, el: (_tag, className, textContent) => Object.assign(new Node(className), { textContent }),
    button: (_label, _className, onclick) => Object.assign(new Node(), { onclick }),
  });
  harness.include('heroVideo', 'renderHeroArtwork'); harness.include('renderHero', 'renderHome');
  harness.run('renderHero()'); assert.equal(state.hero, ''); assert.equal($('hero-title').textContent, first.title);
  state.home.picks.push(featured); harness.run('renderHero()'); assert.equal($('hero-title').textContent, featured.title);
  saved.add(featured.uid); harness.run('renderHero()'); assert.equal($('hero-favorite').attributes['aria-pressed'], 'true');
  assert.equal($('hero-favorite-label').textContent, '已收藏');
  $('hero-picks').children[0].onclick(); assert.equal(state.hero, first.uid); assert.equal($('hero-title').textContent, first.title);
  assert.equal($('hero-cover-link').href, '#detail/' + first.uid);
  assert.equal($('hero-picks').children[0].attributes['aria-pressed'], 'true');
  assert.equal($('hero-picks').children[1].attributes['aria-pressed'], 'false');
  assert.equal($('hero-favorite').attributes['aria-pressed'], 'false');
  state.home.picks = []; harness.run('renderHero()'); assert.equal($('hero-title').textContent, '私人放映室');
  assert.equal($('hero-play').disabled, true); assert.equal($('hero-art').children.length, 0);
  assert.equal($('hero-cover-link').href, undefined); assert.equal($('hero-picks').children.length, 0);
});

test('poster and optional blurred backing only reuse the safe source URL and fall back to readable text without retries', () => {
  const images = []; const fallback = {};
  const harness = appHarness(source, {
    el: () => fallback, safeURL: core.safeURL,
    document: { createElement() { const image = { handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; }, remove() { this.removed = true; } }; images.push(image); return image; } },
    container: { replaceChildren() {}, append() {} },
  });
  harness.include('addPoster', 'renderCard');
  harness.run("addPoster(container,{title:'星际穿越',poster:'javascript:alert(1)'},'lazy',true)"); assert.equal(images.length, 0);
  harness.run("addPoster(container,{title:'星际穿越',poster:'https://example.com/poster.jpg'},'lazy',true)");
  assert.equal(images.length, 2);
  for (const image of images) { assert.equal(image.src, 'https://example.com/poster.jpg'); assert.equal(image.loading, 'lazy'); assert.equal(image.referrerPolicy, 'no-referrer'); }
  assert.equal(images[0].className, 'poster-atmosphere'); images[1].handlers.error();
  assert.ok(images.every(image => image.removed));
  assert.notEqual(fallback.hidden, true);
});

test('quality rendering forwards genuine levels and current-frame information to the enhanced player', () => {
  for (const count of [0, 1, 3]) {
    const nodes = new Map(); const $ = id => {
      if (!nodes.has(id)) nodes.set(id, { dataset: {}, replaceChildren(...options) { this.options = options; } });
      return nodes.get(id);
    };
    const levels = [{ width: 640, height: 360 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 }].slice(0, count);
    let summary;
    const harness = appHarness(source, { $, el: (_tag, _class, textContent) => ({ textContent }),
      state: { playbackPhase: count === 0 ? 'failed' : 'playing', hls: { levels, autoLevelEnabled: true, currentLevel: 0 } }, video: { videoWidth: 640, videoHeight: 360, paused: true },
      qualityReady: count > 0, qualityNative: false, qualitySelection: -1, playbackQuality: playback.playbackQuality, document: {},
      playerEnhancement: { refreshQuality: value => summary = value } });
    harness.include('renderQuality', 'screenMessage'); harness.run('renderQuality()');
    assert.equal(summary.selectable, count > 1); assert.equal(summary.displayLabel, '360p'); assert.equal(summary.selected, -1);
    assert.equal($('quality-select').options.length, count > 1 ? 4 : 0); assert.equal($('quality-source').hidden, count !== 1);
    assert.equal(summary.choices.length, count);
    if (!count) assert.equal(summary.note, '播放恢复后可查看清晰度。');
  }
});

test('quality selection keeps nextLevel switching and safely handles invalid choices and failures', () => {
  for (const mode of ['manual', 'auto', 'invalid', 'failure']) {
    let handler, rendered = 0, errors = 0, changed;
    const selected = mode === 'auto' ? -1 : mode === 'invalid' ? 9 : 1;
    const hls = { levels: [{ width: 640, height: 360 }, { width: 1280, height: 720 }], set nextLevel(value) { if (mode === 'failure') throw Error('private stream'); changed = value; } };
    const harness = appHarness(source, { state: { hls }, qualityReady: true, qualitySelection: -1, playbackQuality: playback.playbackQuality,
      $: () => ({ value: String(selected), addEventListener: (_type, fn) => handler = fn }), currentEpisode: () => film.lines[0].episodes[0], renderQuality: () => rendered++, toast: () => errors++ });
    const start = source.indexOf("$('quality-select').addEventListener"); const end = source.indexOf("$('quality-source').addEventListener", start);
    harness.run(source.slice(start, end)); handler();
    assert.equal(rendered, 1); assert.equal(changed, ['manual', 'auto'].includes(mode) ? selected : undefined);
    assert.equal(errors, Number(mode === 'failure')); assert.equal(harness.run('qualitySelection'), mode === 'manual' ? 1 : -1);
  }
});

test('ended delegates to the cancellable player countdown while retaining legacy and disabled behavior', () => {
  for (const enhanced of [true, false]) for (const enabled of [true, false]) {
    let handler, saved = 0, checked = 0, finished = 0, next = 0;
    const harness = appHarness(source, { video: { addEventListener: (_type, fn) => handler = fn },
      $: () => ({ checked: enabled }), saveProgress: () => saved++, checkPlayback: () => checked++,
      playerEnhancement: enhanced ? { finish: () => finished++ } : null, playNext: () => next++ });
    const start = source.indexOf("video.addEventListener('ended'"); const end = source.indexOf('\n});', start) + 4;
    harness.run(source.slice(start, end)); handler();
    assert.equal(saved, 1); assert.equal(checked, 1); assert.equal(finished, Number(enhanced && enabled)); assert.equal(next, Number(!enhanced && enabled));
  }
});

test('watch-page arrow keys delegate once to the player without doubling the seek', () => {
  let moves = 0;
  const video = { currentTime: 20, duration: 120, addEventListener() {} };
  const harness = appHarness(source, { state: { route: { view: 'watch' } }, video,
    playerEnhancement: { seekBy(delta) { moves++; video.currentTime += delta; return true; } }, document: { addEventListener() {} } });
  const start = source.indexOf('function handlePlaybackKey('); const end = source.indexOf("document.querySelectorAll('[data-blog-link]')", start);
  harness.run(source.slice(start, end));
  harness.run("handlePlaybackKey({ code:'ArrowRight', target:{tagName:'DIV'}, preventDefault(){} })");
  assert.equal(video.currentTime, 30); assert.equal(moves, 1);
});

test('Space delegates to the guarded enhancement and stale legacy play failures cannot interrupt a new action or film', async () => {
  let enhanced = 0;
  const delegate = appHarness(source, { playerEnhancement: { togglePlay: () => enhanced++ } });
  delegate.include('toggleUserPlayback', 'handlePlaybackKey'); await delegate.run('toggleUserPlayback()'); assert.equal(enhanced, 1);
  for (const action of ['pause', 'film', 'source', 'route', 'AbortError', 'current']) {
    let reject, errors = 0;
    const state = { route: { view: 'watch' }, playbackVersion: 1 };
    const video = { paused: true, src: 'first.mp4', play() { this.paused = false; return new Promise((_resolve, fail) => reject = fail); }, pause() { this.paused = true; } };
    const p = appHarness(source, { state, video, playerEnhancement: null, manualPlayToken: 0, toast: () => errors++ });
    p.include('toggleUserPlayback', 'handlePlaybackKey'); const pending = p.run('toggleUserPlayback()');
    if (action === 'pause') await p.run('toggleUserPlayback()');
    else if (action === 'film') state.playbackVersion++;
    else if (action === 'source') video.src = 'next.mp4';
    else if (action === 'route') state.route.view = 'library';
    reject(Object.assign(Error('private play error'), { name: action === 'AbortError' ? 'AbortError' : 'NotSupportedError' })); await pending;
    assert.equal(errors, Number(action === 'current'));
  }
});

test('rewinding after completion restarts monitoring with the actual pause state without replaying media', () => {
  for (const switching of [true, false]) for (const ended of [true, false]) for (const paused of [true, false]) {
    let handler, checked = 0; const restarted = [];
    const state = { switching, resumeSeekTarget: 50, userPaused: false };
    const video = { ended, paused, currentTime: 50, addEventListener: (_type, fn) => handler = fn };
    const harness = appHarness(source, { state, video, playbackMonitor: { state: { phase: 'ended', recovered: true } },
      checkPlayback: () => checked++, monitorPlayback: (...args) => restarted.push(args) });
    const start = source.indexOf("video.addEventListener('seeked'"); const end = source.indexOf("video.addEventListener('playing'", start);
    harness.run(source.slice(start, end)); handler();
    assert.equal(restarted.length, Number(!switching && !ended)); assert.equal(checked, Number(!switching && ended));
    if (!switching && !ended) { assert.deepEqual(restarted[0], [50, true]); assert.equal(state.userPaused, paused); }
    assert.equal(state.resumeSeekTarget, switching ? 50 : null); assert.equal(video.currentTime, 50); assert.equal(video.paused, paused);
  }
});

test('screen choices adapt layout without changing playback or focus, including unloaded media', () => {
  const video = { videoWidth: 1080, videoHeight: 1920, currentTime: 125, paused: true };
  let selected = { value: 'auto' }; let portrait; let ratio;
  const focused = {}; const document = { activeElement: focused };
  const nodes = {
    'screen-mode': { querySelector(selector) { assert.equal(selector, 'input:checked'); return selected; } },
    'watch-layout': {
      classList: { toggle(name, value) { assert.equal(name, 'portrait'); portrait = value; } },
      style: { setProperty(name, value) { assert.equal(name, '--screen-ratio'); ratio = value; } },
    },
  };
  const harness = appHarness(source, { video, document, $: id => nodes[id], screenPresentation: playback.screenPresentation });
  harness.include('adaptScreen', 'restoreFullscreenFocus');
  for (const dimensions of [[1080, 1920], [1920, 1080], [0, 0]]) for (const value of ['auto', 'portrait', 'wide', 'unknown', null]) {
    [video.videoWidth, video.videoHeight] = dimensions; selected = value === null ? null : { value };
    harness.run('adaptScreen()');
    const expected = playback.screenPresentation(...dimensions, value || 'auto');
    assert.equal(portrait, expected.portrait); assert.equal(ratio, String(expected.ratio));
    assert.equal(video.currentTime, 125); assert.equal(video.paused, true); assert.equal(document.activeElement, focused);
  }
});

test('selected playback speed becomes the media default so changing episodes does not reset it', () => {
  let listener; const video = { playbackRate: 1.5, defaultPlaybackRate: 1, addEventListener: (_event, fn) => { listener = fn; } };
  const speed = {}; let refreshes = 0;
  const harness = appHarness(source, { video, $: () => speed, speedPicker: { refresh() { refreshes++; } } });
  const start = source.indexOf("video.addEventListener('ratechange'"); const end = source.indexOf("$('quality-select').addEventListener", start);
  assert.ok(start >= 0 && end > start); harness.run(source.slice(start, end)); listener();
  assert.equal(video.defaultPlaybackRate, 1.5); assert.equal(speed.value, '1.5'); assert.equal(refreshes, 1);
  video.playbackRate = video.defaultPlaybackRate; listener(); assert.equal(speed.value, '1.5');
});

function episodeScrollHarness({ onStart, onSave } = {}) {
  const document = { activeElement: null }; const nodes = new Map(); const focus = [];
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { id, dataset: {}, children: [], hidden: false, scrollTop: 0, clientTop: 0, clientHeight: 180, listeners: new Map(),
      replaceChildren(...children) { if (this.children.includes(document.activeElement)) document.activeElement = null; this.children = children; children.forEach(child => { child.parentElement = this; }); },
      getBoundingClientRect: () => ({ top: 300 }),
      setAttribute() {}, focus(options) { document.activeElement = this; focus.push(clone(options)); },
      addEventListener(type, handler) { this.listeners.set(type, handler); },
    });
    return nodes.get(id);
  };
  const state = { current: { ...film, lines: [{ name: '完整线', episodes: Array.from({ length: 100 }, (_, index) => episode(index + 1)) }] }, line: 0, episode: 0, range: 0, reverse: false };
  const harness = appHarness(source, { ...core, ...playback, state, document, $: node, sourceName: () => '测试来源', renderContentNotice() {},
    saveProgress: onSave || (() => { assert.fail('Browsing a group must not save playback progress'); }), startEpisode: onStart || (() => { assert.fail('Browsing a group must not switch playback'); }),
    button: (textContent, _className, click) => ({ textContent, dataset: {}, click, setAttribute() {},
      focus(options) { document.activeElement = this; focus.push(clone(options)); },
      getClientRects() { return this.hidden ? [] : [{}]; },
      getBoundingClientRect() { const top = 300 + Math.floor(this.parentElement.children.indexOf(this) / 3) * 46 - this.parentElement.scrollTop; return { top, bottom: top + 38 }; },
      scrollIntoView() { assert.fail('Revealing an episode must not scroll the outer page'); },
    }),
  });
  harness.include('renderEpisodes', 'destroyPlayback');
  return { harness, state, document, node, focus };
}

test('reselecting a pending episode is ignored while another episode and ready replay remain available', () => {
  const starts = []; let saves = 0;
  const p = episodeScrollHarness({ onStart: index => starts.push(index), onSave: () => saves++ });
  p.state.switching = true; p.state.resolveController = {}; p.harness.run('renderEpisodes()');
  p.node('episodes').children[0].click(); p.node('episodes').children[0].click(); assert.equal(starts.length, 0); assert.equal(saves, 0);
  p.node('episodes').children[1].click(); assert.deepEqual(starts, [1]);
  p.state.resolveController = null; p.node('episodes').children[0].click(); assert.deepEqual(starts, [1, 0]); assert.equal(saves, 2);
});

test('manual episode group and order changes reset only the episode list and retain group focus without switching playback', () => {
  const { harness, state, document, node, focus } = episodeScrollHarness();
  harness.run('renderEpisodes()'); node('episodes').scrollTop = 190;
  document.activeElement = node('episode-ranges').children[1]; document.activeElement.click();
  assert.equal(state.range, 1); assert.equal(state.episode, 0); assert.equal(node('episodes').scrollTop, 0);
  assert.equal(node('episodes').children[0].textContent, '第31集'); assert.equal(document.activeElement.dataset.index, '1');
  assert.equal(document.activeElement.parentElement.id, 'episode-ranges');
  const start = source.indexOf("$('reverse-episodes').addEventListener('click'"); const end = source.indexOf("$('next-episode').addEventListener", start);
  assert.ok(start >= 0 && end > start); harness.run(source.slice(start, end));
  node('episodes').scrollTop = 190; document.activeElement = node('reverse-episodes');
  node('reverse-episodes').listeners.get('click')();
  assert.equal(state.reverse, true); assert.equal(node('episodes').scrollTop, 0); assert.equal(node('episodes').children[0].textContent, '第60集');
  assert.equal(state.episode, 0); assert.equal(document.activeElement, node('reverse-episodes'));
  assert.equal(focus.every(options => options.preventScroll === true), true);
});

test('ordinary episode renders preserve list scroll and keyboard focus while explicit playback reveals only the current button', () => {
  const { harness, state, document, node, focus } = episodeScrollHarness();
  harness.run('renderEpisodes()'); node('episodes').scrollTop = 190; document.activeElement = node('episodes').children[20];
  harness.run('renderEpisodes()'); assert.equal(node('episodes').scrollTop, 190); assert.equal(document.activeElement.dataset.index, '20');
  assert.equal(focus.at(-1).preventScroll, true);
  const outside = { dataset: {} }; document.activeElement = outside; state.episode = 26;
  harness.run('renderEpisodes({revealCurrent:true})'); assert.equal(node('episodes').scrollTop, 226); assert.equal(document.activeElement, outside);
  state.episode = 0; harness.run('renderEpisodes({revealCurrent:true})'); assert.equal(node('episodes').scrollTop, 0);
  node('episodes').scrollTop = 50; state.episode = 11;
  harness.run('renderEpisodes({revealCurrent:true})'); assert.equal(node('episodes').scrollTop, 50); assert.equal(document.activeElement, outside);
});

test('episode reveal tolerates missing, hidden and collapsed choices and accounts for the list border', () => {
  const { harness, state, node } = episodeScrollHarness();
  harness.run('renderEpisodes()'); const group = node('episodes'); group.scrollTop = 60;
  state.episode = -1; harness.run('revealCurrentEpisode()'); assert.equal(group.scrollTop, 60);
  state.episode = 0; group.clientHeight = 0; harness.run('revealCurrentEpisode()'); assert.equal(group.scrollTop, 60);
  group.clientHeight = 180; group.children[0].hidden = true; harness.run('revealCurrentEpisode()'); assert.equal(group.scrollTop, 60);
  group.children[0].hidden = false; group.clientTop = 2; state.episode = 26;
  harness.run('revealCurrentEpisode()'); assert.equal(group.scrollTop, 224);
});

function typeChoiceHarness() {
  const document = { activeElement: null }; const navigation = []; const focus = [];
  const group = { dataset: {}, children: [], hidden: false, scrollLeft: 50,
    contains: node => group.children.includes(node),
    parentElement: { classList: { toggle(name, value) { group[name] = value; } } },
    insertBefore(node, before) {
      if (group.children.includes(node)) node.remove();
      const index = before ? group.children.indexOf(before) : group.children.length;
      group.children.splice(index, 0, node);
    },
  };
  const fallback = { focus(options) { document.activeElement = this; focus.push(clone(options)); } };
  const state = { route: { view: 'browse', category: 'anime', type: 0 } };
  const harness = appHarness(source, { state, document, $: id => id === 'type-picks' ? group : fallback, navigate: hash => navigation.push(hash),
    button: (_text, _className, click) => {
      const classes = new Set(); const attributes = new Map();
      return { dataset: {}, attributes, click, tabIndex: 0,
        classList: { toggle(name, value) { if (value) classes.add(name); else classes.delete(name); }, contains: name => classes.has(name) },
        setAttribute: (name, value) => attributes.set(name, value),
        remove() { group.children.splice(group.children.indexOf(this), 1); if (document.activeElement === this) document.activeElement = null; },
        focus(options) { document.activeElement = this; focus.push(clone(options)); },
      };
    },
  });
  harness.include('renderTypes', 'renderCatalog');
  return { harness, state, document, group, fallback, focus, navigation };
}

test('progressive directory renders retain category button identity, keyboard focus and scroll without selecting a new type', () => {
  const { harness, state, document, group, focus, navigation } = typeChoiceHarness();
  const category = { id: 'anime', types: [[0, '全部'], [29, '国漫'], [30, '日漫']] };
  harness.run('renderTypes(' + JSON.stringify(category) + ')');
  const buttons = [...group.children]; const focused = buttons[2]; document.activeElement = focused;
  for (let batch = 0; batch < 4; batch++) harness.run('renderTypes(' + JSON.stringify(category) + ')');
  assert.deepEqual(group.children, buttons); assert.equal(document.activeElement, focused); assert.equal(group.scrollLeft, 50);
  assert.equal(state.route.type, 0); assert.equal(navigation.length, 0);
  assert.equal(group.children.filter(option => option.tabIndex === 0).length, 1); assert.equal(focused.tabIndex, 0);
  assert.equal(focused.attributes.get('aria-pressed'), 'false'); assert.equal(buttons[0].attributes.get('aria-pressed'), 'true');
  assert.equal(focus.every(options => options.preventScroll === true), true);
  state.route.type = 30; document.activeElement = null; harness.run('renderTypes(' + JSON.stringify(category) + ')');
  assert.equal(group.children[2].classList.contains('active'), true); assert.equal(document.activeElement, null);
});

test('category changes refresh retained button destinations and safely handle removed, reordered and hidden focused types', () => {
  const { harness, state, document, group, fallback, navigation } = typeChoiceHarness();
  harness.run('renderTypes({id:"anime",types:[[0,"全部"],[29,"国漫"],[30,"日漫"]]})');
  const all = group.children[0]; const retained = group.children[2]; document.activeElement = retained;
  harness.run('renderTypes({id:"anime",types:[[30,"日漫更新"],[0,"全部"],[29,"国漫"]]})');
  assert.equal(group.children[0], retained); assert.equal(document.activeElement, retained); assert.equal(retained.textContent, '日漫更新');
  state.route.category = 'tv'; state.route.type = 13;
  harness.run('renderTypes({id:"tv",types:[[0,"全部"],[13,"国产剧"]]})');
  assert.equal(group.children[0], all); assert.equal(group.children.length, 2); assert.equal(document.activeElement, group.children[1]);
  all.click(); assert.equal(navigation.at(-1), '#browse?category=tv&type=0');
  group.children[1].click(); assert.equal(navigation.at(-1), '#browse?category=tv&type=13');
  state.route.view = 'search'; harness.run('renderTypes({id:"tv",types:[[0,"全部"],[13,"国产剧"]]})');
  assert.equal(group.hidden, true); assert.equal(group['search-filters'], true); assert.equal(document.activeElement, fallback);
  const outside = {}; document.activeElement = outside;
  harness.run('renderTypes({id:"tv",types:[[0,"全部"],[13,"国产剧"]]})'); assert.equal(document.activeElement, outside);
  state.route.view = 'browse'; state.route.type = 999;
  harness.run('renderTypes({id:"tv",types:[[0,"全部"],[13,"国产剧"]]})');
  assert.equal(group.hidden, false); assert.equal(group.children[0].tabIndex, 0); assert.equal(document.activeElement, outside);
  document.activeElement = group.children[0]; harness.run('renderTypes({id:"tv",types:[]})');
  assert.equal(group.children.length, 0); assert.equal(document.activeElement, fallback);
});

test('episode arrows follow the rendered rows across responsive layouts and descending order without playing', () => {
  for (const columns of [3, 4, 6]) for (const reverse of [false, true]) {
    let focused; let prevented = 0;
    const children = Array.from({ length: columns * 2 + 2 }, (_, index) => ({
      number: reverse ? columns * 2 + 2 - index : index + 1, tabIndex: -1,
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top: Math.floor(index / columns) * 46, left: index % columns * 50, width: 42 }),
      focus() { focused = this; }, click() { assert.fail('Moving focus must not play an episode'); },
    }));
    const group = { id: 'episodes', children };
    const event = { key: 'ArrowDown', currentTarget: group, target: children[columns - 1], preventDefault() { prevented++; } };
    const harness = appHarness(source, { event }); harness.include('handleChoiceKey', 'handleAccountFocusOut');
    harness.run('handleChoiceKey(event)'); assert.equal(focused, children[columns * 2 - 1]);
    assert.equal(children.filter(item => item.tabIndex === 0).length, 1);
    event.target = focused; harness.run('handleChoiceKey(event)'); assert.equal(focused, children.at(-1));
    event.target = focused; harness.run('handleChoiceKey(event)'); assert.equal(focused, children.at(-1));
    event.key = 'ArrowUp'; event.target = focused; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[columns + 1]);
    event.target = focused; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[1]);
    event.target = focused; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[1]);
    assert.equal(prevented, 6);
  }
});

test('choice navigation skips hidden and disabled choices and preserves native keys and handled events', () => {
  let focused; let prevented = 0;
  const children = Array.from({ length: 7 }, (_, index) => ({
    disabled: index === 4, tabIndex: -1,
    getClientRects: () => index === 3 ? [] : [{}],
    getBoundingClientRect: () => ({ top: Math.floor(index / 3) * 46, left: index % 3 * 50, width: 42 }),
    focus() { focused = this; },
  }));
  const group = { id: 'episodes', children };
  const event = { key: 'ArrowDown', currentTarget: group, target: children[1], preventDefault() { prevented++; } };
  const harness = appHarness(source, { event }); harness.include('handleChoiceKey', 'handleAccountFocusOut');
  harness.run('handleChoiceKey(event)'); assert.equal(focused, children[5]);
  event.target = children[0]; event.key = 'ArrowLeft'; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[6]);
  event.target = children[2]; event.key = 'ArrowRight'; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[5]);
  event.target = focused; event.key = 'Home'; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[0]);
  event.target = focused; event.key = 'End'; harness.run('handleChoiceKey(event)'); assert.equal(focused, children[6]);
  assert.equal(prevented, 5);
  for (const flag of ['defaultPrevented', 'isComposing', 'altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
    event.key = 'ArrowLeft'; event[flag] = true; harness.run('handleChoiceKey(event)'); event[flag] = false;
  }
  for (const key of ['Tab', 'Enter', ' ', 'Escape', 'PageDown']) { event.key = key; harness.run('handleChoiceKey(event)'); }
  event.key = 'ArrowDown'; group.id = 'year-filter'; harness.run('handleChoiceKey(event)');
  event.key = 'ArrowRight'; event.target = {}; harness.run('handleChoiceKey(event)');
  assert.equal(prevented, 5); assert.equal(focused, children[6]);
});

test('Escape closes only the nearest disclosure and returns focus without scrolling', () => {
  const outer = { open: true }; const account = { open: false }; const focus = [];
  let nearest; let prevented;
  const event = { key: 'Escape', target: { closest: selector => { assert.equal(selector, 'details[open]'); return nearest; } }, preventDefault: () => { prevented = true; } };
  const harness = appHarness(source, { $: () => account, event }); harness.include('handlePanelEscape', 'handlePlaybackKey');
  for (const name of ['filter', 'source-picker', 'source-card', 'source-status', 'account', 'settings']) {
    const summary = { focus: options => focus.push([name, clone(options)]) };
    nearest = { open: true, querySelector: selector => { assert.equal(selector, ':scope > summary'); return summary; } };
    prevented = false; harness.run('handlePanelEscape(event)');
    assert.equal(nearest.open, false); assert.equal(outer.open, true); assert.equal(prevented, true);
    assert.deepEqual(focus.at(-1), [name, { preventScroll: true }]);
  }
});

test('Escape preserves handled events, composition, native selects and ordinary keys and dismisses an unfocused account menu safely', () => {
  let focused = 0; let prevented = 0; let nearest = null;
  const account = { open: true, querySelector: () => ({ focus: () => { focused++; } }) };
  const event = { key: 'Escape', target: { closest: () => nearest }, preventDefault: () => { prevented++; } };
  const harness = appHarness(source, { $: () => account, event }); harness.include('handlePanelEscape', 'handlePlaybackKey');
  for (const flag of ['defaultPrevented', 'isComposing']) {
    event[flag] = true; harness.run('handlePanelEscape(event)'); assert.equal(account.open, true); event[flag] = false;
  }
  event.key = 'Tab'; harness.run('handlePanelEscape(event)'); assert.equal(account.open, true);
  event.key = 'Escape'; event.target.tagName = 'SELECT'; harness.run('handlePanelEscape(event)'); assert.equal(account.open, true);
  event.target.tagName = 'BUTTON'; harness.run('handlePanelEscape(event)'); assert.equal(account.open, false); assert.equal(focused, 1); assert.equal(prevented, 1);
  harness.run('handlePanelEscape(event)'); assert.equal(prevented, 1);
  nearest = { open: true, querySelector: () => null }; harness.run('handlePanelEscape(event)'); assert.equal(nearest.open, false); assert.equal(prevented, 2);
});

test('tabbing outside the account menu closes it without stealing focus or closing on window blur', () => {
  const inside = {}; const outside = {};
  const panel = { open: true, contains: target => target === inside };
  const event = { relatedTarget: inside };
  const harness = appHarness(source, { $: () => panel, event }); harness.include('handleAccountFocusOut', 'handlePanelEscape');
  harness.run('handleAccountFocusOut(event)'); assert.equal(panel.open, true);
  event.relatedTarget = null; harness.run('handleAccountFocusOut(event)'); assert.equal(panel.open, true);
  event.relatedTarget = outside; harness.run('handleAccountFocusOut(event)'); assert.equal(panel.open, false);
  harness.run('handleAccountFocusOut(event)'); assert.equal(panel.open, false);
});

test('year choices merge premiere-year ranges, retain loaded films and clear malformed restored filters', () => {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { id, children: [], replaceChildren(...children) { this.children = children; } });
    return nodes.get(id);
  };
  const films = [{ year: '2024' }, { year: '2024–' }, { year: '2024–2026' }, { year: '20024' }, { year: '' }, { year: '2015' }];
  const state = { catalog: { filters: { year: '2024–', area: '', status: '' }, items: films } };
  const harness = appHarness(source, { ...core, state, $: node, document: { activeElement: null }, Date: class { getFullYear() { return 2026; } },
    button: (textContent, className) => ({ textContent, className, dataset: {}, attributes: new Map(), setAttribute(key, value) { this.attributes.set(key, value); } }) });
  harness.include('renderFilters', 'renderCatalog'); harness.run('renderFilters()');
  const years = node('year-filter').children.map(chip => chip.dataset.value);
  assert.equal(state.catalog.filters.year, '2024');
  assert.equal(years.filter(year => year === '2024').length, 1);
  assert.equal(years.includes('2024–'), false); assert.equal(years.includes('20024'), false); assert.equal(years.includes('2015'), true);
  assert.equal(node('year-filter').children.find(chip => chip.dataset.value === '2024').attributes.get('aria-pressed'), 'true');
  assert.equal(node('selected-filters').children[0].textContent, '2024 ×'); assert.equal(state.catalog.items, films);
  state.catalog.filters.year = '20024'; harness.run('renderFilters()');
  assert.equal(state.catalog.filters.year, ''); assert.equal(node('filter-summary').hidden, true);
  assert.equal(node('year-filter').children[0].attributes.get('aria-pressed'), 'true'); assert.equal(state.catalog.items.length, 6);
});

test('source status refresh preserves expanded cards, focus and scroll while updating query details', () => {
  function node(tag, className = '', textContent = '') {
    const classes = new Set(className.split(' ').filter(Boolean));
    const item = { tag, className, textContent, dataset: {}, children: [], open: false, parent: null,
      classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }, contains: name => classes.has(name) },
      append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } },
      replaceChildren(...children) { this.children = []; this.append(...children); },
      querySelector(selector) { for (const child of this.children) { if (child.classList.contains(selector.slice(1))) return child; const match = child.querySelector(selector); if (match) return match; } return null; },
      remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
      insertBefore(child, before) { if (child.parent) child.remove(); child.parent = this; const index = before ? this.children.indexOf(before) : this.children.length; this.children.splice(index, 0, child); },
    };
    return item;
  }
  const grid = node('div'); grid.scrollTop = 125;
  const sources = [{ id: 'liangzi', name: '量子资源' }, { id: 'auete', name: 'Auete', search: false }, { id: 'zip0', name: 'ZIP0', browseTypes: [] }];
  const health = new Map(); const profiles = new Map();
  const harness = appHarness(source, { ...core, catalogSources: sources, $: () => grid, el: node, state: { health },
    sourceHealth: { profile: (id, operation) => profiles.get(id + ':' + operation) || {} }, sourceSearchNotice: () => '搜索要求验证' });
  const start = source.indexOf('function renderSources('); const end = source.indexOf('\nasync function request(', start);
  assert.ok(start >= 0 && end > start); harness.run(source.slice(start, end)); harness.run('renderSources()');
  assert.equal(grid.children.length, 3);
  const card = grid.children[0]; card.open = true; const focused = card.children[0];
  assert.equal(card.querySelector('.source-health-status').textContent, '本次尚未查询');
  health.set('liangzi', '目录查询失败，可切换其他来源');
  profiles.set('liangzi:search', { observed: true, cooldownMs: 120000 });
  profiles.set('liangzi:browse', { observed: true, failures: 1 });
  harness.run('renderSources()');
  assert.equal(grid.children[0], card); assert.equal(card.children[0], focused); assert.equal(card.open, true); assert.equal(grid.scrollTop, 125);
  assert.equal(card.querySelector('.source-health-status').classList.contains('error'), true);
  const detail = card.querySelector('.source-health-detail');
  assert.match(detail.children[2].textContent, /2 分钟/); assert.match(detail.children[3].textContent, /最近连接失败/);
  health.set('liangzi', '目录查询成功 · 0.6 秒'); profiles.set('liangzi:search', { observed: true, latencyMs: 600 });
  harness.run('renderSources()');
  assert.equal(card.querySelector('.source-health-status').classList.contains('error'), false);
  assert.match(detail.children[2].textContent, /0.6 秒/);
  assert.match(grid.children[1].querySelector('.source-health-detail').children[0].textContent, /搜索要求验证/);
  assert.match(grid.children[2].querySelector('.source-health-detail').children[0].textContent, /聚合结果按上游去重/);
});

test('quality alternative reveals source choices before focusing and scrolling without restarting playback', () => {
  for (const reducedMotion of [false, true]) for (const alreadyOpen of [false, true]) {
    let click; const actions = []; const picker = { open: alreadyOpen };
    const video = { paused: true, currentTime: 120 }; const state = { episode: 1 };
    const target = {
      scrollIntoView(options) { assert.equal(picker.open, true); actions.push(['scroll', clone(options)]); },
      focus(options) { assert.equal(picker.open, true); actions.push(['focus', clone(options)]); },
    };
    const nodes = { 'quality-source': { addEventListener: (_type, handler) => { click = handler; } }, 'watch-sources': picker, 'watch-sources-toggle': target };
    const harness = appHarness(source, { $: id => nodes[id], video, state, window: { matchMedia: () => ({ matches: reducedMotion }) } });
    harness.include('focusPlayerArea', 'automaticPlaybackAllowed');
    const start = source.indexOf("$('quality-source').addEventListener"); const end = source.indexOf("$('screen-mode').addEventListener", start);
    assert.ok(start >= 0 && end > start); harness.run(source.slice(start, end)); click();
    assert.deepEqual(actions, [['scroll', { block: 'start', behavior: reducedMotion ? 'instant' : 'smooth' }], ['focus', { preventScroll: true }]]);
    assert.deepEqual(video, { paused: true, currentTime: 120 }); assert.equal(state.episode, 1);
  }
});

test('focused native video seeks exactly ten seconds and keeps control navigation and modified keys intact', () => {
  let capture; let bubble; let plays = 0; let pauses = 0; let next = 0; let fullscreen = 0;
  const state = { route: { view: 'watch' }, detailLoading: false };
  const video = { tagName: 'VIDEO', currentTime: 120, duration: 8640, paused: true,
    addEventListener(type, handler, options) { assert.equal(type, 'keydown'); assert.equal(options.capture, true); capture = handler; },
    play() { plays++; this.paused = false; return Promise.resolve(); }, pause() { pauses++; this.paused = true; } };
  const harness = appHarness(source, { state, video, manualPlayToken: 0, playerEnhancement: null, document: { addEventListener: (type, handler) => { assert.equal(type, 'keydown'); bubble = handler; } }, playNext: () => next++, toggleFullscreen: () => fullscreen++, toast() {} });
  harness.include('toggleUserPlayback', 'handlePlaybackKey');
  const start = source.indexOf('function handlePlaybackKey('); const end = source.indexOf("document.querySelectorAll('[data-blog-link]')", start);
  assert.ok(start >= 0 && end > start); harness.run(source.slice(start, end));
  function dispatch(code, target = video, extra = {}) {
    const event = { code, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    if (target === video) {
      capture(event);
      // Native controls seek by a percentage before a document bubble handler.
      if (!event.defaultPrevented && code === 'ArrowRight') video.currentTime += video.duration / 100;
      if (!event.defaultPrevented && code === 'ArrowLeft') video.currentTime -= video.duration / 100;
    }
    bubble(event); return event;
  }
  assert.equal(dispatch('ArrowRight').defaultPrevented, true); assert.equal(video.currentTime, 130);
  dispatch('ArrowLeft'); assert.equal(video.currentTime, 120);
  video.currentTime = 3; dispatch('ArrowLeft'); assert.equal(video.currentTime, 0);
  video.currentTime = 8635; dispatch('ArrowRight'); assert.equal(video.currentTime, 8640);
  video.currentTime = 120; dispatch('ArrowRight', { tagName: 'DIV' }); assert.equal(video.currentTime, 130);
  for (const tagName of ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A', 'SUMMARY']) {
    assert.equal(dispatch('ArrowRight', { tagName }).defaultPrevented, false); assert.equal(video.currentTime, 130);
  }
  assert.equal(dispatch('ArrowLeft', { tagName: 'DIV', isContentEditable: true }).defaultPrevented, false);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) assert.equal(dispatch('ArrowLeft', { tagName: 'DIV' }, { [modifier]: true }).defaultPrevented, false);
  assert.equal(dispatch('Space').defaultPrevented, false); assert.equal(plays, 0); assert.equal(pauses, 0);
  dispatch('Space', { tagName: 'DIV' }); assert.equal(plays, 1);
  dispatch('Space', { tagName: 'DIV' }); assert.equal(pauses, 1);
  dispatch('KeyN'); dispatch('KeyF'); assert.equal(next, 1); assert.equal(fullscreen, 1);
  for (const code of ['Space', 'KeyN', 'KeyF']) assert.equal(dispatch(code, { tagName: 'DIV' }, { repeat: true }).defaultPrevented, true);
  assert.equal(plays, 1); assert.equal(pauses, 1); assert.equal(next, 1); assert.equal(fullscreen, 1);
  assert.equal(dispatch('Space', { tagName: 'DIV' }, { isComposing: true }).defaultPrevented, false);
  assert.equal(dispatch('Space', { tagName: 'BUTTON' }, { repeat: true }).defaultPrevented, false);
  assert.equal(dispatch('ArrowUp').defaultPrevented, false);
  for (const context of ['.source-settings', '.account-panel']) for (const code of ['Space', 'ArrowRight', 'KeyN', 'KeyF']) {
    const before = { time: video.currentTime, plays, pauses, next, fullscreen };
    assert.equal(dispatch(code, { tagName: 'DIV', closest: selector => selector.split(',').some(value => value.trim() === context) ? {} : null }).defaultPrevented, false);
    assert.deepEqual({ time: video.currentTime, plays, pauses, next, fullscreen }, before);
  }
  dispatch('ArrowRight', { tagName: 'DIV' }, { defaultPrevented: true }); assert.equal(video.currentTime, 130);
  state.detailLoading = true; assert.equal(dispatch('ArrowRight', { tagName: 'DIV' }).defaultPrevented, false);
  state.detailLoading = false; state.route.view = 'home'; assert.equal(dispatch('ArrowRight', { tagName: 'DIV' }).defaultPrevented, false);
  state.route.view = 'watch'; video.duration = Infinity; assert.equal(dispatch('ArrowRight', { tagName: 'DIV' }).defaultPrevented, false);
});

test('source capability notices distinguish validation from an unavailable public search', () => {
  const harness = appHarness(source, {}); harness.include('sourceSearchNotice', 'renderServiceStatus');
  assert.equal(harness.run('sourceSearchNotice({id:"auete"})'), '搜索要求验证');
  assert.equal(harness.run('sourceSearchNotice({id:"diyi"})'), '源站未开放搜索');
});

test('content notice updates when changing episode or source and never blocks playback controls', () => {
  const node = { hidden: true, textContent: '', classList: { toggle: (name, value) => { node[name] = value; } } };
  const harness = appHarness(source, { ...core, $: () => node }); harness.include('renderContentNotice', 'renderDetail');
  harness.run('renderContentNotice("notice", { source: "diyi", id: "104" }, "第02集")');
  assert.equal(node.hidden, false); assert.match(node.textContent, /^已发现博彩推广/); assert.equal(node['has-promotion'], true);
  harness.run('renderContentNotice("notice", { source: "diyi", id: "104" }, "第01集")');
  assert.match(node.textContent, /^来源有推广记录/); assert.match(node.textContent, /当前视频未逐一检查/);
  harness.run('renderContentNotice("notice", { source: "liangzi", id: "12" })');
  assert.match(node.textContent, /^来源有推广记录/); assert.equal(node['has-promotion'], true);
  harness.run('renderContentNotice("notice", { source: "shandian", id: "12" })');
  assert.match(node.textContent, /^推广情况未核验/); assert.equal(node['has-promotion'], false);
});

test('top search continuation preserves results and keyboard focus through loading, pause and completion', () => {
  const nodes = new Map(); const document = { activeElement: null, querySelectorAll: () => [] };
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { id, hidden: false, disabled: false, classList: { toggle() {} }, parentElement: { classList: { toggle() {} } }, setAttribute() {}, replaceChildren() {}, focus() { document.activeElement = this; } });
    return nodes.get(id);
  };
  const state = { route: { view: 'search', category: 'anime', query: '凡人' }, catalog: { items: [film], filters: {}, loading: false, feeds: [{ source: 'liangzi', page: 1, pages: 1 }, { source: 'ruyi', page: 0, pages: 1 }] } };
  const rendered = [];
  const harness = appHarness(source, { ...core, catalogSummary, state, document, $: node, sourceName: name => name, renderTypes() {}, renderFilters() {}, renderGrid: (_id, items) => rendered.push(items), skeletonCards: () => [], button: () => ({ setAttribute() {} }) });
  harness.include('renderCatalog', 'visibleCardAnchor');
  harness.run('renderCatalog()');
  assert.equal(node('continue-search').hidden, false); assert.equal(node('continue-search').disabled, false);
  assert.match(node('catalog-scope').textContent, /1 个来源尚未查询/); assert.deepEqual(rendered.at(-1), [film]);
  document.activeElement = node('continue-search'); state.catalog.loading = true; harness.run('renderCatalog()');
  assert.equal(node('continue-search').hidden, true); assert.equal(node('continue-search').disabled, true); assert.equal(document.activeElement.id, 'pause-catalog');
  assert.deepEqual(rendered.at(-1), [film]);
  state.catalog.loading = false; state.catalog.stopped = true; harness.run('renderCatalog()');
  assert.equal(document.activeElement.id, 'continue-search'); assert.equal(node('continue-search').disabled, false);
  state.catalog.feeds[1].page = 1; harness.run('renderCatalog()');
  assert.equal(node('continue-search').hidden, true); assert.equal(document.activeElement.id, 'filter-toggle');
  state.catalog.feeds[1].failed = true; state.catalog.feeds[0].failed = true; state.catalog.feeds[0].page = 0; state.catalog.feeds[1].page = 0;
  harness.run('renderCatalog()'); assert.equal(node('continue-search').textContent, '重试搜索'); assert.equal(node('continue-search').hidden, false);
  state.route.view = 'browse'; harness.run('renderCatalog()'); assert.equal(node('continue-search').hidden, true); assert.equal(node('load-more').hidden, false);
});

test('both continuation controls invoke the same existing catalog action once per click', () => {
  const handlers = new Map(); const calls = [];
  const harness = appHarness(source, { $: id => ({ addEventListener: (_type, handler) => handlers.set(id, handler) }), loadCatalog: options => calls.push(clone(options)) });
  const start = source.indexOf("$('load-more').addEventListener");
  const end = source.indexOf("$('reload-catalog').addEventListener", start);
  harness.run(source.slice(start, end));
  handlers.get('continue-search')(); handlers.get('load-more')();
  assert.deepEqual(calls, [{ more: true }, { more: true }]);
});

test('reviewed aliases share favorite state and progress and unfavoriting removes all legacy copies', () => {
  const alias = { ...film, title: '凡人修仙传2020', year: '2020', category: '国漫' };
  const current = { ...alias, title: '凡人修仙传', uid: 'ruyi:13', source: 'ruyi', id: '13' };
  const state = { favorites: [alias, current], history: [{ ...alias, episode: '第12集', position: 90 }], route: { view: 'search' } };
  const nodes = new Map();
  const harness = appHarness(source, { ...core, state, current, $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); }, syncSavedRecords() {}, save() {}, toast() {}, renderCatalog() {}, updateFavoriteButtons() {} });
  harness.include('favoriteFor', 'renderAccount'); harness.include('progressFor', 'minuteLabel'); harness.include('toggleFavorite', 'updateCounts');
  harness.include('updateCounts', 'updateFavoriteButtons'); harness.run('updateCounts()');
  assert.equal(nodes.get('favorite-count').textContent, '1'); assert.equal(nodes.get('history-count').textContent, '1');
  assert.equal(harness.run('favoriteFor(current)'), true); assert.equal(harness.run('progressFor(current).position'), 90);
  harness.run('toggleFavorite(current)'); assert.equal(state.favorites.length, 0); assert.equal(nodes.get('favorite-count').textContent, '0');
});

test('page navigation cancels home requests and returning home opens a fresh queue', async () => {
  const requests = []; const nodes = new Map(); const location = { hash: '#library' };
  const homeLoader = createHomeLoader({ request: options => new Promise((resolve, reject) => {
    requests.push(options);
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }) });
  const state = { route: { view: 'home' }, detailVersion: 0, watchlist: { loading: false }, catalog: { loading: false } };
  const harness = appHarness(source, {
    ...core, state, location, homeLoader, submittedSearchHash: '', filterTimer: null, clearTimeout() {},
    document: { activeElement: null, querySelectorAll: () => [], body: { classList: { toggle() {} } } },
    window: { scrollY: 0, scrollTo() {} },
    $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
    syncSavedRecords() {}, rememberCatalogPosition() {}, rememberHomePosition() {}, cancelFallback() {}, renderLibrary() {}, renderHome() {},
    playbackIntent: { clear() {} }, variantDiscovery: { stop() {} },
    listNavigation: { catalog: () => null, home: () => null, remember: hash => hash },
  });
  harness.include('handleRoute', 'applyPendingResume');
  const pending = homeLoader.open(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 4);
  harness.run('handleRoute()'); await pending;
  assert.equal(state.route.view, 'library'); assert.equal(homeLoader.state.loading, false);
  assert.ok(requests.every(options => options.signal.aborted)); assert.equal(requests.length, 4);
  location.hash = '#home'; harness.run('handleRoute()'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.route.view, 'home'); assert.equal(requests.length, 8);
  assert.ok(requests.slice(4).every(options => !options.signal.aborted));
  const fresh = homeLoader.open(); homeLoader.stop(); await fresh;
});

function page(current = film, { saved = null, route = {}, override = null, intent = playback.createPlaybackIntent(), requestImpl = async () => ({ videos: [current] }) } = {}) {
  const nodes = new Map(); const started = []; const messages = []; const failures = [];
  const state = { detailVersion: 0, lastList: '#library?tab=history', favoritesDirty: false, watchlist: { loading: false }, restorePlaybackIntent: true, resumeOverride: override };
  const bindings = {
    ...core, ...playback, state, AbortController, document: { hidden: false }, navigator: { onLine: true },
    $: id => { if (!nodes.has(id)) nodes.set(id, { checked: true, replaceChildren() {} }); return nodes.get(id); },
    cancelFallback() {}, destroyPlayback() {}, renderPlaybackExperience() {}, updateFavoriteButtons() {}, updateTrackedFavorite() {}, renderDetail() {}, renderWatch() {}, renderEpisodes() {}, fallbackMessage() {}, save() {},
    variantDiscovery: { stop() {}, open() {} }, playbackExperience: { open() {}, observe() {}, finish() {}, priority: () => 0 },
    playbackIntent: intent, playbackFallback: { begin() {} }, allKnownVideos: () => [current], request: requestImpl, progressFor: () => saved,
    screenMessage: message => messages.push(message), reportPlaybackFailure: message => failures.push(message),
    startEpisode: (index, position, _automatic, _recovered, paused) => started.push({ name: current.lines[state.line].episodes[index].name, position, paused }),
    route: { view: 'watch', source: current.source, id: current.id, episode: null, ...route },
  };
  const harness = appHarness(source, bindings); harness.include('filmRoute', 'navigate'); harness.include('prepareVideo', 'switchVariant');
  return { state, nodes, messages, started, failures, harness, open: () => harness.run('prepareVideo(route)') };
}

test('rapid source reads abort superseded work and old completion cannot replace the last choice or clear its controller', async () => {
  const requests = [];
  const p = page(film, { requestImpl: (_source, options) => new Promise(resolve => requests.push({ ...options, resolve })) });
  const old = p.open(); const newest = p.harness.run('prepareVideo({...route,id:"13"})');
  assert.equal(requests[0].signal.aborted, true); assert.equal(requests[1].signal.aborted, false);
  const controller = p.state.detailController;
  requests[0].resolve({ videos: [film] }); await old;
  assert.equal(p.state.current, null); assert.equal(p.state.detailController, controller); assert.equal(p.started.length, 0);
  requests[1].resolve({ videos: [{ ...film, id: '13', uid: 'liangzi:13' }] }); await newest;
  assert.equal(p.state.current.id, '13'); assert.equal(p.state.detailController, null); assert.equal(p.started.length, 1);
});

test('lazy playback service failures explain quota or outage without starting an automatic source loop', async () => {
  for (const phase of ['limited', 'unavailable']) {
    const nodes = new Map(), messages = [];
    const p = appHarness(source, { state: { route: { view: 'watch' }, playbackVersion: 1 }, backendTransport: { state: { phase } },
      currentEpisode: () => ({ ref: '1-1' }), playbackExperience: { fail() {} }, renderPlaybackExperience() {},
      $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); }, screenMessage: text => messages.push(text) });
    p.include('playbackError', 'renderVariantDiscovery'); await p.run('playbackError("address failed",1)');
    assert.match(messages.at(-1), phase === 'limited' ? /额度已用完/ : /查询服务暂时不可用/);
    assert.match(nodes.get('play-status').textContent, /观看位置已保留/);
    assert.equal(nodes.get('playback-feedback').hidden, false);
  }
});

test('offline feedback updates when buffered playback runs out without waiting for a different phase', () => {
  const nodes = new Map(); const state = { playbackPhase: '', current: film }; const video = { readyState: 4 };
  const $ = id => { if (!nodes.has(id)) nodes.set(id, { textContent: '', classList: { toggle() {} } }); return nodes.get(id); };
  const p = appHarness(source, { ...core, state, video, $, document: {}, renderQuality() {}, screenMessage: text => $('screen-message').textContent = text });
  p.include('renderPlaybackState', 'monitorPlayback');
  p.run('renderPlaybackState({phase:"offline",waitMs:0})'); assert.match($('play-status').textContent, /已缓冲的画面/); assert.equal($('screen-message').textContent, '');
  video.readyState = 2; p.run('renderPlaybackState({phase:"offline",waitMs:0})');
  assert.match($('play-status').textContent, /暂时无法继续加载/); assert.match($('screen-message').textContent, /观看位置已保留/);
  video.readyState = 4; p.run('renderPlaybackState({phase:"offline",waitMs:0})'); assert.match($('play-status').textContent, /已缓冲的画面/); assert.equal($('screen-message').textContent, '');
});

test('page resume preserves a missing saved episode and position without starting a neighboring episode', async () => {
  const current = { ...film, lines: [{ episodes: [1, 2].map(episode) }] };
  const view = page(current, { saved: { episode: '第3集', position: 60 } }); await view.open();
  assert.equal(view.started.length, 0); assert.equal(view.state.pendingResume, 60);
  assert.equal(view.state.resumeOverride.episode, '第3集'); assert.match(view.messages.at(-1), /暂无 第3集/);
  assert.equal(view.nodes.get('episode-caption').textContent, '原观看集数：第3集');
});

test('page refresh and legacy pause intent restore the same episode after a line index changes', async () => {
  for (const route of [{ episode: 1, episodeName: '第3集' }, { episode: 1 }]) {
    const intent = playback.createPlaybackIntent(); intent.remember(film, 1, true, '第3集');
    const view = page(film, { saved: { episode: '第3集', position: 60 }, route, intent }); await view.open();
    assert.deepEqual(clone(view.started), [{ name: '第3集', position: 60, paused: true }]);
  }
  const view = page(film, { saved: { episode: '第3集', position: 60 }, route: { episode: 1, episodeName: '第2集' } }); await view.open();
  assert.deepEqual(clone(view.started), [{ name: '第2集', position: 0, paused: false }]);
});

test('page history can find an episode only available on another line without discarding its progress', async () => {
  const current = { ...film, lines: [{ episodes: [1, 2].map(episode) }, { episodes: [1, 3].map(episode) }] };
  const view = page(current, { saved: { episode: '第3集', position: 60 } }); await view.open();
  assert.equal(view.state.line, 1); assert.deepEqual(clone(view.started), [{ name: '第3集', position: 60, paused: false }]);
  const empty = page({ ...film, lines: [] }, { saved: { episode: '第3集', position: 60 } }); await empty.open();
  assert.deepEqual(empty.started, []); assert.deepEqual(empty.failures, ['来源没有可播放的剧集']);
});

test('page episode start writes the actual name into its route and sends the stable reference to the resolver', async () => {
  const current = { ...film, source: 'pianku', uid: 'pianku:12', lines: [{ name: '备用线', episodes: [{ name: '第1集', ref: '2-1' }, { name: '第3集', ref: '2-3' }] }] };
  const state = { current, line: 0, route: { view: 'watch' }, playbackVersion: 0, initialPlayback: false }; const nodes = new Map(); const calls = []; const routes = []; const displayed = []; let finish;
  const harness = appHarness(source, {
    ...core, state, config: {}, backendTransport: { fetch }, AbortController, window: { history: { replaceState: (_state, _title, url) => routes.push(url) } },
    $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
    cancelFallback() {}, playbackFallback: { begin() {} }, fallbackMessage() {}, destroyPlayback: () => { state.playbackVersion++; },
    playbackIntent: playback.createPlaybackIntent(), playbackExperience: { begin() {} }, renderPlaybackExperience() {}, renderEpisodes: options => displayed.push({ episode: state.episode, ...clone(options) }), screenMessage() {}, monitorPlayback() {},
    requestEpisode: (...args) => { calls.push(args); return new Promise(resolve => { finish = resolve; }); },
  });
  harness.include('filmRoute', 'navigate'); harness.include('startEpisode', 'renderVariantDiscovery');
  const pending = harness.run('startEpisode(1,60,false,false,true)');
  assert.deepEqual(calls[0].slice(0, 4), ['pianku', '12', '2-3', '第3集']);
  assert.equal(core.parseRoute(routes[0]).episodeName, '第3集'); assert.equal(core.parseRoute(routes[0]).episode, 1);
  assert.deepEqual(displayed, [{ episode: 1, revealCurrent: true }]);
  const finishOld = finish;
  const newest = harness.run('startEpisode(0,0,false,false,true)'), controller = state.resolveController, finishNew = finish;
  finishOld('https://example.com/3.mp4'); await pending; assert.equal(state.resolveController, controller, 'old resolver completion must not clear the new request');
  state.playbackVersion++; finishNew('https://example.com/1.mp4'); await newest; assert.equal(state.resolveController, null);
});

test('same-episode HLS retry restores the selected rendition, while new episodes and stale manifest events cannot apply it', async () => {
  for (const action of ['retry', 'next', 'stale', 'missing', 'failure']) {
    const current = clone(film); current.lines[0].episodes.forEach(ep => ep.url = ep.url.replace('.mp4', '.m3u8'));
    const levels = [{ width: 640, height: 360 }, { width: 1280, height: 720 }]; const callbacks = new Map(); let selected, played = 0;
    class Hls {
      static isSupported() { return true; }
      static Events = { MANIFEST_PARSED: 'manifest', LEVEL_SWITCHED: 'level', LEVELS_UPDATED: 'levels', ERROR: 'error' };
      constructor() { this.levels = action === 'missing' ? levels.slice(0, 1) : levels; }
      loadSource() {} attachMedia() {} on(type, fn) { callbacks.set(type, fn); }
      set nextLevel(value) { if (action === 'failure') throw Error('private'); selected = value; }
    }
    const state = { current, line: 0, route: { view: 'watch' }, playbackVersion: 0, qualityPreference: { episode: current.lines[0].episodes[0], ...levels[1] } }; const nodes = new Map();
    const p = appHarness(source, { ...core, ...playback, state, window: { Hls, history: { replaceState() {} } }, video: { play: () => { played++; return Promise.resolve(); } },
      qualitySelection: -1, $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
      cancelFallback() {}, playbackFallback: { begin() {} }, fallbackMessage() {}, destroyPlayback: () => { state.playbackVersion++; },
      playbackIntent: playback.createPlaybackIntent(), playbackExperience: { begin() {} }, renderPlaybackExperience() {}, renderEpisodes() {}, screenMessage() {}, monitorPlayback() {}, captureFirstFrame() {}, renderQuality() {} });
    p.include('filmRoute', 'navigate'); p.include('startEpisode', 'renderVariantDiscovery');
    await p.run(`startEpisode(${action === 'next' ? 1 : 0},20,false,true,true)`);
    if (action === 'stale') state.playbackVersion++;
    callbacks.get('manifest')();
    assert.equal(selected, action === 'retry' ? 1 : undefined); assert.equal(played, 0, 'paused recovery must not call play');
    if (['next', 'missing', 'failure'].includes(action)) assert.equal(state.qualityPreference, null);
  }
});

test('an old autoplay rejection after a manual pause cannot replace the current paused state', async () => {
  for (const paused of [true, false]) {
    let reject; const state = { current: film, line: 0, route: { view: 'watch' }, playbackVersion: 0 }; const nodes = new Map();
    const p = appHarness(source, { ...core, state, window: { history: { replaceState() {} } },
      video: { play: () => new Promise((_yes, no) => reject = no) },
      $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); }, cancelFallback() {}, playbackFallback: { begin() {} }, fallbackMessage() {},
      destroyPlayback: () => { state.playbackVersion++; }, playbackIntent: playback.createPlaybackIntent(), playbackExperience: { begin() {} },
      renderPlaybackExperience() {}, renderEpisodes() {}, screenMessage() {}, monitorPlayback() {}, captureFirstFrame() {}, renderQuality() {}, checkPlayback() {} });
    p.include('filmRoute', 'navigate'); p.include('startEpisode', 'renderVariantDiscovery'); await p.run('startEpisode(0)');
    state.userPaused = paused; reject(Object.assign(Error('autoplay'), { name: 'NotAllowedError' })); await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.autoplayBlocked, !paused); assert.equal(state.userPaused, paused);
  }
});

function saving(storage, initial = [], account = null) {
  const state = { favorites: clone(initial), history: [], account }; const messages = []; const synced = [];
  const baseline = { 'video-favorites': clone(initial), 'video-history': [] };
  const harness = appHarness(source, { ...core, state, storage, favoriteStorageKey: user => user ? 'video-favorites:' + user.id : 'video-favorites', accountClient: { changed: items => synced.push(clone(items)) }, savedBaselines: baseline, toast: message => messages.push(message) });
  harness.include('save', 'syncSavedRecords'); harness.include('syncSavedRecords', 'renderSavedRecords');
  return { state, baseline, messages, synced, save: () => harness.run('save("video-favorites",state.favorites)'), sync: () => harness.run('syncSavedRecords()') };
}
const savedFilm = () => { const { lines, ...item } = film; return item; };

test('page saves and cross-tab merges use the active account without changing guest or another account collection', () => {
  const item = savedFilm(); const guest = { ...item, uid: 'ruyi:13', source: 'ruyi', id: '13', title: '本机影片' };
  const values = new Map([['video-favorites', JSON.stringify([guest])], ['video-favorites:13', JSON.stringify([guest])]]);
  const view = saving({ getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }, [], { id: '12' });
  view.state.favorites.push(item); view.save(); assert.deepEqual(JSON.parse(values.get('video-favorites:12')), [item]);
  assert.deepEqual(JSON.parse(values.get('video-favorites')), [guest]); assert.deepEqual(JSON.parse(values.get('video-favorites:13')), [guest]);
  values.set('video-favorites:12', '[]'); view.sync(); assert.deepEqual(view.state.favorites, []); assert.deepEqual(view.synced.at(-1), []);
});

test('failed page saves preserve additions, changes and removals across navigation and recover when storage becomes writable', () => {
  const values = new Map(); let writable = false;
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { if (!writable) throw new Error('quota'); values.set(key, value); } };
  const view = saving(storage); view.state.favorites.push(savedFilm()); view.save();
  for (let index = 0; index < 3; index++) view.sync();
  assert.equal(view.state.favorites.length, 1); assert.equal(view.baseline['video-favorites'].length, 0); assert.equal(view.messages.length, 1);
  const other = { ...savedFilm(), uid: 'ruyi:13', source: 'ruyi', id: '13', title: '另一部' };
  values.set('video-favorites', JSON.stringify([other])); view.sync(); assert.equal(view.state.favorites.length, 2);
  writable = true; view.save(); assert.equal(JSON.parse(values.get('video-favorites')).length, 2);
  writable = false; view.state.favorites[0].remarks = '更新至9集'; view.save(); view.sync(); assert.equal(view.state.favorites[0].remarks, '更新至9集');
  view.state.favorites = []; view.save(); view.sync(); assert.equal(view.state.favorites.length, 0);
  writable = true; view.save(); assert.deepEqual(JSON.parse(values.get('video-favorites')), []);
});

test('failed save merges still honor external deletions and retain current-tab data with unavailable storage', () => {
  const item = savedFilm(); const values = new Map([['video-favorites', JSON.stringify([item])]]);
  const view = saving({ getItem: key => values.get(key) ?? null, setItem() { throw new Error('quota'); } }, [item]);
  view.state.favorites[0].remarks = '更新至9集'; view.save(); values.delete('video-favorites'); view.sync(); assert.equal(view.state.favorites.length, 0);
  for (const storage of [null, { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }]) {
    const blocked = saving(storage); blocked.state.favorites.push(item); blocked.save(); blocked.sync(); assert.equal(blocked.state.favorites.length, 1);
  }
});

function loginPage() {
  const nodes = new Map(); const handlers = new Map(); const calls = []; const destinations = []; let resolve; let reject;
  const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
  const accountClient = {
    state: { enabled: true, user: null, phase: 'guest' }, localCount: () => 0,
    login(...args) { calls.push(args); harness.run('renderAccount()'); return pending; },
  };
  const harness = appHarness(source, {
    accountClient, location: { origin: 'https://site.example', pathname: '/video/', hash: '#library', assign: url => destinations.push(url) },
    $: id => {
      if (!nodes.has(id)) nodes.set(id, { classList: { toggle() {}, add() {} }, addEventListener: (type, handler) => handlers.set(id + ':' + type, handler) });
      return nodes.get(id);
    },
  });
  const declaration = source.match(/^let loggingIn = false;$/m); assert.ok(declaration, 'Missing login state initialization'); harness.run(declaration[0]);
  harness.include('renderAccount', 'renderServiceStatus');
  const start = source.indexOf("$('account-login').addEventListener('click',");
  const end = source.indexOf("$('account-sync').addEventListener(", start);
  assert.ok(start >= 0 && end > start, 'Missing account login event boundary'); harness.run(source.slice(start, end));
  harness.run('renderAccount()');
  return { nodes, calls, destinations, accountClient, resolve, reject, render: () => harness.run('renderAccount()'), click: () => handlers.get('account-login:click')() };
}

test('page login remains disabled during account onChange and duplicate clicks start only one login', async () => {
  const view = loginPage(); assert.equal(view.nodes.get('account-login').disabled, false);
  const pending = view.click(); assert.equal(view.calls.length, 1); assert.equal(view.nodes.get('account-login').disabled, true);
  view.render(); assert.equal(view.nodes.get('account-login').disabled, true);
  await view.click(); assert.equal(view.calls.length, 1);
  assert.deepEqual(view.calls[0], ['https://site.example/video/', '#library']);
  view.resolve('https://github.com/login/oauth/authorize'); await pending;
  assert.deepEqual(view.destinations, ['https://github.com/login/oauth/authorize']);
  assert.equal(view.nodes.get('account-login').disabled, true);
});

test('failed page login restores retry controls and retains its error while unavailable login stays disabled', async () => {
  const view = loginPage(); const pending = view.click();
  view.reject(new Error('登录服务暂时不可用')); await pending;
  assert.equal(view.nodes.get('account-login').disabled, false); assert.equal(view.nodes.get('account-status').textContent, '登录服务暂时不可用');
  assert.deepEqual(view.destinations, []);
  await view.click(); assert.equal(view.calls.length, 2); assert.equal(view.nodes.get('account-login').disabled, false);
  view.accountClient.state.enabled = false; view.render(); assert.equal(view.nodes.get('account-login').disabled, true);
  await view.click(); assert.equal(view.calls.length, 2);
});
