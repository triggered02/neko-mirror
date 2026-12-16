/* Tizen 6 / Chromium 76 does not support flex gap. Detect it and add fallback spacing. */
(function(){
  try {
    var f = document.createElement('div');
    f.style.display = 'flex'; f.style.gap = '1px';
    f.appendChild(document.createElement('div'));
    document.body.appendChild(f);
    var ok = getComputedStyle(f).gap === '1px';
    f.parentNode.removeChild(f);
    if (!ok) document.documentElement.classList.add('no-flex-gap');
  } catch (e) {
    document.documentElement.classList.add('no-flex-gap');
  }
})();

/* Neko Mirror Tizen app */
let backArmed = false;
const state = {
  screen: 'home', params: {}, stack: [],
  home: null, categories: null, currentPost: null, currentEpisodes: [],
  latestPage: 1, categoryPage: 1, searchPage: 1, searchQuery: '', episodeLimit: 60, lastDetailId: null,
  detailSeasonId: null, currentSeasonId: null, provider: 'nf'
};

function updateProviderChip(){ const el = $('#providerChip'); if (el) el.textContent = ottName(); }

function setProxyStatus(ok){
  const d = $('#proxyDot'); if (!d) return;
  d.classList.remove('ok','bad','unknown');
  d.classList.add(ok ? 'ok' : 'bad');
  document.body.classList.toggle('proxy-off', !ok);
  const s = $('#proxyStatus');
  if (s) s.textContent = ok ? '' : 'Mirror relay offline';
}

function setScreen(html, after) {
  const screen = $('#screen');
  screen.innerHTML = html;
  screen.classList.remove('screen-enter');
  void screen.offsetWidth;
  screen.classList.add('screen-enter');
  Nav.invalidate();
  screen.scrollTop = 0;
  observeCards();
  requestAnimationFrame(function(){
    const restore = state.restoreScroll;
    state.restoreScroll = 0;
    if (restore) $('#screen').scrollTop = restore;
    const focusId = state.restoreFocus;
    state.restoreFocus = '';
    let restored = null;
    if (focusId) {
      const all = $$('#screen [data-id], #screen [data-resume]');
      for (let i=0;i<all.length;i++) {
        const v = all[i].getAttribute('data-id') || all[i].getAttribute('data-resume');
        if (v === focusId) { restored = all[i]; break; }
      }
    }
    if (restored) Nav.focus(restored, true); else Nav.first();
    positionFocusRing();
    if (after) after();
  });
}

function setActiveNav(name) {
  $$('#nav button').forEach(function(b){ b.classList.toggle('active', b.getAttribute('data-nav') === name); });
}

function go(screen, params, push) {
  if (push !== false) {
    state.stack.push({
      screen: state.screen,
      params: state.params,
      scroll: $('#screen').scrollTop,
      focus: Nav.current ? (Nav.current.getAttribute('data-id') || Nav.current.getAttribute('data-resume') || '') : ''
    });
  }
  state.screen = screen; state.params = params || {};
  if (screen !== 'detail') setBackdrop(null);
  setActiveNav(screen === 'category' ? 'genres' : screen);
  render();
}

function back() {
  if (!$('#modal').classList.contains('hidden')) { closeModal(); return; }
  if (Player.active) { Player.close(); return; }
  const prev = state.stack.pop();
  if (prev) {
    state.restoreScroll = prev.scroll;
    state.restoreFocus = prev.focus;
    state.screen = prev.screen; state.params = prev.params;
    if (state.screen !== 'detail') setBackdrop(null);
    setActiveNav(state.screen === 'category' ? 'genres' : state.screen);
    render();
  } else {
    if (backArmed) { try { tizen.application.getCurrentApplication().exit(); } catch(e) { toast('Exit'); } return; }
    backArmed = true; setTimeout(function(){ backArmed = false; }, 2200);
    toast('Press Back again to exit');
  }
}

function render() {
  const s = state.screen;
  try {
    if (s !== 'home' && window.Hero) Hero.stop();
    if (s === 'home') renderHome();
    else if (s === 'genres') renderGenres();
    else if (s === 'category') renderCategory();
    else if (s === 'search') renderSearch();
    else if (s === 'mylist') renderMyList();
    else if (s === 'detail') renderDetail(state.params.id);
    else if (s === 'settings') renderSettings();
    else if (s === 'otp') renderOtp();
    else renderHome();
  } catch (e) {
    log('error', 'render ' + s + ': ' + e);
    setScreen('<div class="error"><h2>We lost the signal</h2><p>Check that the Neko Mirror relay is running and that the relay address in Settings is correct.</p><button class="btn primary" data-focusable data-action="home">Retry</button><details><summary>Details</summary><p>' + esc(e.message || e) + '</p></details></div>');
  }
}

/* ---------------- Home / hero ---------------- */
const Hero = {
  items: [], index: 0, timer: null, paused: false,
  start: function(){
    this.stop();
    if (this.items.length < 2) return;
    const self = this;
    this.timer = setInterval(function(){ if (!self.paused) self.next(); }, 8000);
  },
  stop: function(){ clearInterval(this.timer); this.timer = null; },
  pause: function(){ this.paused = true; },
  resume: function(){ this.paused = false; },
  next: function(){ if (this.items.length < 2) return; this.set((this.index + 1) % this.items.length); },
  set: function(i){
    if (!this.items.length) return;
    this.index = Math.max(0, Math.min(this.items.length - 1, i));
    const item = this.items[this.index];
    const bg = $('#heroBg'), poster = $('#heroPoster'), title = $('#heroTitle');
    if (bg) bg.style.backgroundImage = 'url("' + String(img(item.poster)).replace(/"/g,'%22') + '")';
    if (poster) poster.src = img(item.poster);
    if (title) title.textContent = item.title || 'Neko';
    const meta = $('#heroMeta');
    if (meta) meta.innerHTML = heroMetaHTML(item);
    const ov = $('#heroOverview');
    if (ov) ov.textContent = item.overview || item.genres || '';
    const actions = $('#heroActions');
    if (actions) actions.innerHTML = heroActionsHTML(item);
    $$('#heroDots button').forEach(function(b, n){ b.classList.toggle('on', n === this.index); }, this);
    if (window.Nav) Nav.invalidate();
    positionFocusRing();
  },
  renderDots: function(){
    const box = $('#heroDots');
    if (!box) return;
    if (this.items.length < 2) { box.innerHTML = ''; return; }
    let html = '';
    for (let i=0;i<this.items.length;i++) {
      html += '<button data-focusable data-hero-dot="' + i + '" aria-label="Featured ' + (i+1) + '"><span></span></button>';
    }
    box.innerHTML = html;
    if (window.Nav) Nav.invalidate();
    $$('#heroDots button').forEach(function(b, n){
      b.classList.toggle('on', n === this.index);
    }, this);
  }
};

function heroMetaHTML(item) {
  return (item.type ? '<span class="pill">' + esc(item.type) + '</span>' : '') +
    (item.year ? '<span>' + esc(item.year) + '</span>' : '') +
    (item.score ? '<span class="pill">★ ' + esc(item.score) + '</span>' : '') +
    (item.age ? '<span class="pill age">' + esc(item.age) + '</span>' : '') +
    (item.runtime ? '<span>' + esc(item.runtime) + '</span>' : '') +
    (item.premiered ? '<span>' + esc(item.premiered) + '</span>' : '');
}

function heroActionsHTML(item) {
  const recents = state.recents || [];
  let html = '<button class="btn primary" data-focusable data-autofocus data-play="' + item.id + '">▶  Watch now</button>' +
    '<button class="btn ghost" data-focusable data-list="' + item.id + '">' + (inList(item.id) ? '✓ In My List' : '+ My List') + '</button>';
  if (recents.length && recents.length < 3) {
    html += '<button class="btn ghost" data-focusable data-resume="' + esc(recents[0].postId) + '">▶  Continue ' + esc(recents[0].title) + '</button>';
  }
  return html;
}

function heroHTML(item) {
  return '<section class="hero">' +
    '<div id="heroBg" class="hero-bg" style="background-image:url(\'' + esc(img(item.backdrop || item.poster)) + '\')"></div>' +
    '<div class="hero-grad"></div>' +
    '<div class="hero-inner">' +
    '<div class="hero-poster"><img id="heroPoster" src="' + esc(img(item.poster)) + '" width="160" height="240" alt=""></div>' +
    '<div class="hero-copy">' +
    '<div class="hero-kicker"><span class="dot"></span> Featured on Neko</div>' +
    '<h1 id="heroTitle">' + esc(item.title || 'Neko') + '</h1>' +
    '<div id="heroMeta" class="hero-meta">' + heroMetaHTML(item) + '</div>' +
    '<p id="heroOverview">' + esc(item.overview || item.genres || '') + '</p>' +
    '<div id="heroActions" class="hero-actions">' + heroActionsHTML(item) + '</div>' +
    '</div></div>' +
    '<div id="heroDots" class="hero-dots"></div>' +
    '</section>';
}

async function renderHome() {
  if (!token()) { go('otp', {}, false); return; }
  if (state.home) { renderHomeFrom(state.home); return; }
  setScreen('<div class="home-skeleton"><div class="skeleton hero-skeleton"></div><div class="skeleton rail-skeleton"></div><div class="skeleton rail-skeleton"></div></div>');
  const home = await Data.home();
  if (home.status === 'otp') { setToken(''); state.home = null; go('otp', {}, false); return; }
  state.home = home;
  renderHomeFrom(home);
}

function renderHomeFrom(home) {
  let f = home.featured || {};
  const prog = progressAll();
  const recents = Object.keys(prog).map(function(k){return prog[k];}).filter(function(p){ return p && p.postId; }).sort(function(a,b){return b.updated-a.updated;}).slice(0,12);
  state.recents = recents;
  const hero = (home.hero && home.hero.length) ? home.hero : [{
    id:f.id, title:f.title, poster:f.poster, backdrop:f.backdrop, age:f.age,
    type:f.type, overview:f.overview, genres:f.genres, year:f.year, runtime:f.runtime
  }];
  Hero.items = hero;
  Hero.index = 0;
  Hero.stop();
  if (hero[0]) setBackdrop(hero[0].backdrop || hero[0].poster);
  let html = heroHTML(hero[0] || f);

  if (recents.length >= 3) {
    html += '<section class="rail"><div class="rail-head"><h2>Continue Watching</h2><span class="sub">Pick up where you left off</span><div class="rail-focus"></div></div><div class="rail-scroll"><div class="rail-track">';
    recents.slice(0,10).forEach(function(p, i){
      html += progressCardHTML({id:p.postId, title:p.title, poster:p.poster, time:p.time, duration:p.duration, episodeName:p.episodeName, badge:i===0}, {});
    });
    html += '</div></div></section>';
  }

  const sections = home.sections || [];
  let railCount = 0;
  for (let i=0;i<sections.length && railCount<8;i++) {
    const posts = (sections[i].posts || []).filter(function(p){ return p && p.id; });
    if (posts.length) {
      html += railHTML(sections[i].name, posts, {});
      railCount++;
    }
  }
  if (!railCount) html += '<div class="empty">No rails available right now.</div>';
  setScreen(html);
  Hero.renderDots();
  Hero.start();
  updateProviderChip();
}

function skeletonGrid(n){
  let h = '<div class="grid grid-skeleton">';
  for (let i=0;i<(n||12);i++) h += '<div class="skeleton card-skeleton"></div>';
  return h + '</div>';
}

/* ---------------- Genres ---------------- */
async function renderGenres() {
  setScreen(skeletonGrid(8));
  if (!state.home) state.home = await Data.home();
  const sections = (state.home && state.home.sections) || [];
  let html = '<div class="screen-head"><h1>Browse</h1><span class="sub">' + esc(ottName()) + ' collections</span></div><div class="chips">';
  sections.forEach(function(s, i){
    html += '<button class="chip" data-focusable data-cat="' + i + '">' + esc(s.name) + '</button>';
  });
  html += '</div>';
  setScreen(html);
}

async function renderCategory() {
  setScreen(skeletonGrid(12));
  if (!state.home) state.home = await Data.home();
  const idx = parseInt(state.params.id, 10) || 0;
  const group = ((state.home && state.home.sections) || [])[idx];
  const name = (group && group.name) || state.params.name || 'Browse';
  const posts = (group && group.posts) || [];
  let html = '<div class="screen-head"><h1>' + esc(name) + '</h1><span class="sub">' + posts.length + ' titles</span></div>';
  html += '<div class="grid">' + posts.map(function(p){return cardHTML(p,{});}).join('') + '</div>';
  setScreen(html);
}

/* ---------------- Search ---------------- */
function recentSearches(){
  try { const a = JSON.parse(localStorage.getItem(LS.searches) || '[]'); return Array.isArray(a) ? a : []; } catch(e){ return []; }
}
function saveSearch(q){
  q = (q || '').trim(); if (!q) return;
  const a = recentSearches().filter(function(x){ return x.toLowerCase() !== q.toLowerCase(); });
  a.unshift(q);
  try { localStorage.setItem(LS.searches, JSON.stringify(a.slice(0,8))); } catch(e) {}
}
function searchSuggestionsHTML(){
  const recents = recentSearches();
  const popular = ['Stranger Things','Wednesday','Squid Game','One Piece','Dhurandhar','The Boys'];
  let html = '<div class="suggest-block"><div class="suggest-title">Recent searches</div><div class="chips">';
  if (recents.length) {
    recents.forEach(function(q){ html += '<button class="chip" data-focusable data-search-chip="' + esc(q) + '">' + esc(q) + '</button>'; });
  } else {
    html += '<div class="suggest-empty">Nothing yet — try a title.</div>';
  }
  html += '</div></div><div class="suggest-block"><div class="suggest-title">Popular now</div><div class="chips">';
  popular.forEach(function(q){ html += '<button class="chip" data-focusable data-search-chip="' + esc(q) + '">' + esc(q) + '</button>'; });
  html += '</div></div>';
  return html;
}
function renderSearch() {
  let html = '<div class="screen-head"><h1>Search</h1><span class="sub">Search the ' + esc(ottName()) + ' catalogue</span></div>' +
    '<div class="searchbar"><input id="searchInput" type="text" placeholder="Type a movie or show…" value="' + esc(state.searchQuery) + '">' +
    '<button class="btn primary" data-focusable data-search="1">Search</button></div>' +
    '<div id="searchSuggestions">' + (state.searchQuery ? '' : searchSuggestionsHTML()) + '</div><div id="searchResults"></div>';
  setScreen(html, function(){
    const inp = $('#searchInput');
    if (inp) {
      inp.focus();
      let t = null;
      inp.addEventListener('input', function(){
        clearTimeout(t);
        const q = inp.value.trim();
        if (!q) { $('#searchSuggestions').innerHTML = searchSuggestionsHTML(); $('#searchResults').innerHTML = ''; return; }
        t = setTimeout(function(){ doSearch(q, 1, false); }, 350);
      });
      inp.addEventListener('keydown', function(e){
        if (e.keyCode === 40) { e.preventDefault(); const first = $('#searchResults .card'); if (first) Nav.focus(first, true); }
      });
    }
    if (state.searchQuery) doSearch(state.searchQuery, state.searchPage);
  });
}

async function doSearch(q, page, append) {
  q = (q || '').trim();
  if (!q) return;
  state.searchQuery = q; state.searchPage = page || 1;
  saveSearch(q);
  const sug = $('#searchSuggestions'); if (sug) sug.innerHTML = '';
  const box = $('#searchResults');
  if (!box) return;
  box.innerHTML = skeletonGrid(6);
  try {
    const data = await Data.search(q);
    const posts = data.posts || [];
    const cards = posts.map(function(p){return cardHTML(p,{});}).join('');
    box.innerHTML = posts.length ? '<div class="grid">' + cards + '</div>' : '<div class="empty">No results for “' + esc(q) + '”.</div>';
    observeCards();
    Nav.invalidate();
    if (!(document.activeElement && document.activeElement.tagName === 'INPUT')) Nav.refresh();
  } catch (e) {
    box.innerHTML = '<div class="error">Search failed: ' + esc(e.message || e) + '</div>';
  }
}

/* ---------------- My List ---------------- */
async function renderMyList() {
  const ids = myList();
  if (!ids.length) { setScreen('<div class="screen-head"><h1>My List</h1></div><div class="empty">Your list is empty.<br>Press “+ My List” on any title.</div>'); return; }
  setScreen(skeletonGrid(12));
  const results = await Promise.all(ids.map(function(id){ return Data.post(id).catch(function(){ return null; }); }));
  const posts = results.filter(function(p){ return p && p.id; });
  let html = '<div class="screen-head"><h1>My List</h1><span class="sub">' + posts.length + ' saved</span></div>';
  html += '<div class="grid">' + posts.map(function(p){return cardHTML(p,{});}).join('') + '</div>';
  setScreen(html);
}

/* ---------------- Detail ---------------- */
async function renderDetail(id, seasonId) {
  setScreen('<div class="detail"><div class="detail-inner"><div class="skeleton" style="width:260px;height:390px;border-radius:var(--r-md)"></div><div style="flex:1;margin-left:24px"><div class="skeleton" style="height:54px;width:60%;margin-bottom:18px"></div><div class="skeleton" style="height:24px;width:40%;margin-bottom:24px"></div><div class="skeleton" style="height:100px;width:90%"></div></div></div></div>');
  let post;
  try { post = await Data.post(id); } catch (e) {
    log('error', 'detail: ' + e);
    setScreen('<div class="error"><h2>Could not load this title</h2><p>Check that the Neko Mirror relay is online.</p><button class="btn primary" data-focusable data-action="home">Retry</button><details><summary>Details</summary><p>' + esc(e.message || e) + '</p></details></div>');
    return;
  }
  if (state.lastDetailId !== String(post.id)) {
    state.lastDetailId = String(post.id);
    state.currentSeasonId = post.selectedSeasonId || null;
  }
  if (seasonId && (!post.seasons.length || post.seasons.some(function(s){ return String(s.id) === String(seasonId); }))) {
    state.currentSeasonId = String(seasonId);
  }
  const selectedSeasonId = state.currentSeasonId || post.selectedSeasonId || null;
  let episodes = post.episodes || [];
  if (post.type === 't' && post.seasons.length && selectedSeasonId && String(selectedSeasonId) !== String(post.selectedSeasonId)) {
    try { const data = await Data.episodes(selectedSeasonId); episodes = data.list || []; }
    catch (e) { log('warn', 'season episodes: ' + e); episodes = []; }
  }
  state.currentPost = post;
  state.currentEpisodes = episodes || [];
  state.currentSeasonId = selectedSeasonId;
  const prog = getProgress(post.id);
  const typeLabel = post.type === 't' ? 'Series' : 'Movie';
  const genres = (post.moredetails || []).filter(function(x){ return /^genre$/i.test(x.k || ''); }).map(function(x){ return x.v; }).join(' · ');
  const hasProgress = prog && prog.time > 5000;
  let html = '<div class="detail">' +
    '<div class="detail-bg" style="background-image:url(\'' + esc(img(post.backdrop || post.poster)) + '\')"></div><div class="detail-grad"></div>' +
    '<div class="detail-inner">' +
    '<img class="detail-poster" src="' + esc(img(post.poster)) + '" alt="">' +
    '<div class="detail-main">' +
      '<div class="hero-kicker"><span class="dot"></span> NEKO MIRROR · ' + esc(ottName()) + '</div>' +
      '<h1>' + esc(post.title) + '</h1>' +
      '<div class="detail-meta">' +
        '<span class="pill">' + esc(typeLabel) + '</span>' +
        (post.year ? '<span class="pill">' + esc(post.year) + '</span>' : '') +
        (post.hdsd ? '<span class="pill">' + esc(post.hdsd) + '</span>' : '') +
        (post.age ? '<span class="pill age">' + esc(post.age) + '</span>' : '') +
        (post.runtime ? '<span>' + esc(post.runtime) + '</span>' : '') +
      '</div>' +
      (genres ? '<div class="detail-genres">' + esc(genres) + '</div>' : '') +
      '<p class="detail-overview">' + esc(post.overview) + '</p>' +
      '<div class="detail-actions">' +
        '<button class="btn primary" data-focusable data-autofocus data-play="' + esc(post.id) + '">' + (hasProgress ? '▶ Continue' : (post.type === 'm' ? '▶ Play movie' : '▶ Start watching')) + '</button>' +
        '<button class="btn ghost" data-focusable data-list="' + esc(post.id) + '">' + (inList(post.id) ? '✓ In My List' : '+ My List') + '</button>' +
        '<button class="btn ghost" data-focusable data-back="1">← Back</button>' +
      '</div>' +
    '</div>' +
    '</div>';

  if (post.type === 't' && post.seasons.length) {
    let chips = '';
    post.seasons.forEach(function(s){
      chips += '<button class="chip' + (String(s.id) === String(selectedSeasonId) ? ' active' : '') + '" data-focusable data-detail-season="' + esc(s.id) + '">' + esc(s.title) + '</button>';
    });
    html += '<div class="section-title">Seasons</div><div class="detail-seasons">' + chips + '</div>';
  }

  if (post.type === 't') {
    if (episodes && episodes.length) {
      let seasonLabel = post.selectedSeasonTitle || 'Season';
      for (let i=0;i<post.seasons.length;i++) if (String(post.seasons[i].id) === String(selectedSeasonId)) seasonLabel = post.seasons[i].title || seasonLabel;
      html += '<section class="rail"><div class="rail-head"><h2>Episodes</h2><span class="sub">' + esc(seasonLabel) + ' · ' + episodes.length + ' episodes</span><div class="rail-focus"></div></div><div class="rail-scroll"><div class="rail-track">';
      episodes.forEach(function(ep){
        const pct = (prog && String(prog.episodeId) === String(ep.id) && prog.duration) ? Math.min(100, prog.time / prog.duration * 100) : 0;
        html += '<button class="rail-item ep-tile" data-focusable data-ep="' + esc(ep.id) + '" data-title="' + esc(ep.name) + '">' +
          '<div class="num">Episode ' + esc(ep.number) + '</div><div class="name">' + esc(ep.name) + '</div>' +
          (ep.watched ? '<div class="ep-watched">Watched</div>' : '') +
          '<div class="bar"><span style="width:' + pct + '%"></span></div></button>';
      });
      html += '</div></div></section>';
    } else {
      html += '<div class="empty">No episodes were returned for this season.</div>';
    }
  }

  if ((post.moredetails || []).length) {
    html += '<div class="section-title">More details</div><div class="nm-details">';
    post.moredetails.forEach(function(x){
      if (!x || !x.k) return;
      html += '<div class="nm-detail-row"><span class="k">' + esc(x.k) + '</span><span class="v">' + esc(x.v) + '</span></div>';
    });
    html += '</div>';
  }

  if (post.suggest && post.suggest.length) {
    const pattern = post.portraitPattern || 'https://imgcdn.kim/poster/v/------------------.jpg';
    const more = post.suggest.slice(0, 20).map(function(sid){
      return { id: String(sid), poster: pattern.replace('------------------', String(sid)), age: null, title: null };
    });
    html += railHTML('More Like This', more, {});
  }
  html += '</div>';
  setBackdrop(post.backdrop || post.poster);
  setScreen(html);
}

async function playEpisode(post, ep) {
  try {
    if (!ep) { toast('No episode selected'); return; }
    toast('Starting stream…', 4000);
    const stream = await Data.stream(post, ep);
    if (stream.status === 'otp') {
      setToken('');
      state.home = null;
      go('otp', {}, false);
      return;
    }
    const prog = getProgress(post.id);
    const startTime = (prog && String(prog.episodeId) === String(ep.id)) ? prog.time : 0;
    const eps = post.type === 't' ? (state.currentEpisodes || []) : [];
    let idx = -1;
    for (let i=0;i<eps.length;i++) if (String(eps[i].id) === String(ep.id)) { idx = i; break; }
    const nextEp = idx >= 0 ? (eps[idx + 1] || null) : null;
    let playPost = post;
    if (post.type === 't' && state.currentSeasonId) {
      let st = post.selectedSeasonTitle || '';
      for (let i=0;i<post.seasons.length;i++) if (String(post.seasons[i].id) === String(state.currentSeasonId)) st = post.seasons[i].title || st;
      playPost = Object.assign({}, post, {selectedSeasonId: String(state.currentSeasonId), selectedSeasonTitle: st});
    }
    if (post.type !== 't') state.currentEpisodes = [];
    Player.open({
      post: playPost, episode: ep, server: {id:'mirror', name:'HLS'}, stream: stream, startTime: startTime, next: nextEp,
      episodes: eps,
      onNext: function(){ Player.playNext(); },
      onExit: function(){ Nav.refresh(); }
    });
  } catch (e) {
    toast('Playback failed: ' + e.message, 5000);
    log('error', 'stream: ' + e);
  }
}

function nextEpisode() {
  Player.playNext();
}

async function watch(postId) {
  try {
    let post = state.currentPost && String(state.currentPost.id) === String(postId) ? state.currentPost : await Data.post(postId);
    let eps = [];
    let ep = null;
    if (post.type === 't') {
      const prog = getProgress(post.id);
      let seasonId = state.currentSeasonId || post.selectedSeasonId || null;
      if (prog && prog.seasonId) seasonId = prog.seasonId;
      if (state.currentPost && String(state.currentPost.id) === String(postId) && state.currentEpisodes && state.currentEpisodes.length && String(state.currentSeasonId) === String(seasonId)) {
        eps = state.currentEpisodes;
      } else if (!eps.length) {
        if (String(seasonId) === String(post.selectedSeasonId)) eps = post.episodes || [];
        else { const data = await Data.episodes(seasonId); eps = data.list || []; }
      }
      if (!eps.length) { toast('No episodes available'); return; }
      state.currentSeasonId = seasonId;
      ep = eps[0];
      if (prog) for (let i=0;i<eps.length;i++) if (String(eps[i].id) === String(prog.episodeId)) { ep = eps[i]; break; }
    } else {
      ep = { id: post.id, number: '1', name: post.title, poster: post.poster, info: [] };
      eps = [];
      state.currentEpisodes = [];
    }
    state.currentPost = post;
    state.currentEpisodes = eps;
    await playEpisode(post, ep);
  } catch (e) {
    toast('Could not start: ' + e.message);
    log('error', 'watch: ' + e);
  }
}

/* ---------------- OTP gate ---------------- */
function renderOtp() {
  const html = '<div class="otp-screen"><div class="otp-card">' +
    '<div class="otp-brand"><span class="brand-mark">NEKO</span><span class="brand-sub">MIRROR</span></div>' +
    '<h1>Enter access code</h1>' +
    '<p class="otp-copy">NetMirror asks for a 6-digit code on this TV. Enter the code to unlock ' + esc(ottName()) + '.</p>' +
    '<input id="otpInput" class="settings-input otp-input" data-focusable type="text" inputmode="numeric" maxlength="6" placeholder="6-digit code" autocomplete="one-time-code">' +
    '<button class="btn primary otp-submit" data-focusable data-otp-submit="1">Unlock</button>' +
    '<p class="otp-hint">The code is stored only on this TV. Provider and relay settings are available after unlocking.</p>' +
    '</div></div>';
  setScreen(html, function(){ const i = $('#otpInput'); if (i) i.focus(); });
}

/* ---------------- Settings ---------------- */
function renderSettings() {
  updateProviderChip();
  const quality = localStorage.getItem('neko.quality') || '1080';
  const subsize = localStorage.getItem('neko.subsize') || '36';
  const currentOtt = ott();
  function opt(list, active, attr) {
    return list.map(function(q){
      return '<button class="btn ' + (active === q ? 'primary' : 'ghost') + '" data-focusable data-' + attr + '="' + q + '">' + (q === 'auto' ? 'Auto' : q + (attr === 'subsize' ? ' px' : 'p')) + '</button>';
    }).join('');
  }
  const providers = [['nf','Netflix'],['pv','Prime Video'],['hs','Hotstar']].map(function(p){
    return '<button class="btn ' + (currentOtt === p[0] ? 'primary' : 'ghost') + '" data-focusable data-provider="' + p[0] + '">' + p[1] + '</button>';
  }).join('');
  let html = '<div class="screen-head"><h1>Settings</h1><span class="sub">Neko Mirror for Samsung Tizen</span></div>' +
    '<div class="settings">' +
    '<div class="settings-row"><div class="settings-label">Relay address<span class="hint">Neko Mirror relay that adds NetMirror headers and rewrites HLS. Press ↓ for Save; Back leaves the field.</span></div>' +
    '<div class="settings-actions"><input id="proxyInput" class="settings-input" data-focusable type="text" value="' + esc(proxyBase()) + '" placeholder="http://192.168.1.100:8791">' +
    '<button class="btn primary" data-focusable data-proxy-save="1">Save</button><button class="btn ghost" data-focusable data-proxy-test="1">Test</button></div></div>' +
    '<div class="settings-row"><div class="settings-label">Provider<span class="hint">Catalogue to browse. Changing provider reloads Home.</span></div>' +
    '<div class="settings-actions">' + providers + '</div></div>' +
    '<div class="settings-row"><div class="settings-label">Access code (optional)<span class="hint">Six-digit NetMirror code, if you have one. Stored only on this TV.</span></div>' +
    '<div class="settings-actions"><input id="otpInput" class="settings-input" data-focusable type="text" inputmode="numeric" maxlength="6" placeholder="6-digit code" value=""><button class="btn primary" data-focusable data-otp-submit="1">Submit</button></div></div>' +
    '<div class="settings-row"><div class="settings-label">Quality<span class="hint">HTML5 picks the highest level up to this resolution.</span></div>' +
    '<div class="settings-actions">' + opt(['1080','720','480','auto'], quality, 'quality') + '</div></div>' +
    '<div class="settings-row"><div class="settings-label">Subtitle size<span class="hint">Applied to the next playback.</span></div>' +
    '<div class="settings-actions">' + opt(['28','36','44'], subsize, 'subsize') + '</div></div>' +
    '<div class="settings-row"><div class="settings-label">Local data<span class="hint">My List, resume positions, recent searches, cached home and any access token.</span></div>' +
    '<div class="settings-actions"><button class="btn ghost" data-focusable data-clear="1">Clear data</button></div></div>' +
    '<div class="settings-row"><div class="settings-label">Status<span class="hint">Relay health is shown by the dot in the top bar.</span></div>' +
    '<div class="settings-value">' + (document.body.classList.contains('proxy-off') ? 'Mirror relay offline' : 'Mirror relay online') + '</div></div>' +
    '<div class="settings-foot"><button class="btn ghost" data-focusable data-back="1">← Back</button></div>' +
    '<p style="color:var(--text-2);font-size:16px;margin-top:30px">Neko Mirror 1.0 · data by NetMirror · unofficial port</p>' +
    '</div>';
  setScreen(html, function(){ const i = $('#proxyInput'); if (i) i.focus(); });
}

/* ---------------- Modal ---------------- */
function showModal(html) {
  $('#modalCard').innerHTML = html;
  $('#modal').classList.remove('hidden');
  Nav.invalidate();
  requestAnimationFrame(function(){ Nav.refresh(); });
}
function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modalCard').innerHTML = '';
  Nav.invalidate();
  requestAnimationFrame(function(){ Nav.refresh(); });
}


document.addEventListener('focusin', function(e){
  if (e.target && e.target.tagName === 'INPUT') {
    const ring = $('#focusRing'); if (ring) ring.classList.remove('show');
  }
});
document.addEventListener('focusout', function(e){
  if (e.target && e.target.tagName === 'INPUT') setTimeout(positionFocusRing, 0);
});

/* Screen scroll + focus ring updates */
const screenEl = $('#screen');
screenEl.addEventListener('scroll', function(){
  document.body.classList.toggle('scrolled', screenEl.scrollTop > 40);
  positionFocusRing();
}, {passive:true});
window.addEventListener('resize', positionFocusRing);

/* Repeat acceleration for directional keys */
let repeatDelay = null, repeatTimer = null, repeatDir = null;
function stopRepeat(){ clearTimeout(repeatDelay); clearInterval(repeatTimer); repeatDelay = null; repeatTimer = null; repeatDir = null; }

/* ---------------- Events ---------------- */
document.addEventListener('click', function(e) {
  const t = e.target.closest ? e.target.closest('[data-provider],[data-otp-submit],[data-detail-season],[data-subsize],[data-search-chip],[data-hero-dot],[data-quality],[data-engine],[data-more-eps],[data-resume],[data-card],[data-nav],[data-play],[data-list],[data-back],[data-cat],[data-ep],[data-server],[data-page],[data-search],[data-proxy-save],[data-proxy-test],[data-clear],[data-action],[data-paction]') : null;
  if (!t) return;
  if (t.hasAttribute('data-detail-season')) { renderDetail(state.params.id, t.getAttribute('data-detail-season')); return; }
  if (t.hasAttribute('data-provider')) {
    setOtt(t.getAttribute('data-provider'));
    state.home = null; state.currentPost = null; state.lastDetailId = null;
    updateProviderChip();
    toast('Provider: ' + ottName());
    renderSettings();
    return;
  }
  if (t.hasAttribute('data-otp-submit')) {
    const i = $('#otpInput'); const code = i ? i.value.trim() : '';
    if (!code) { toast('Enter the 6-digit code'); return; }
    Data.submitOtp(code).then(function(r){
      if (r && r.usertoken) {
        toast('Access code accepted');
        state.home = null;
        if (state.screen === 'otp') go('home', {}, false); else renderSettings();
      } else {
        toast((r && r.error_msg) || 'Code not accepted', 5000);
      }
    }).catch(function(e){ toast('Code failed: ' + e.message, 5000); });
    return;
  }
  if (t.hasAttribute('data-subsize')) { localStorage.setItem('neko.subsize', t.getAttribute('data-subsize')); toast('Subtitle size: ' + t.getAttribute('data-subsize') + ' px'); renderSettings(); return; }
  if (t.hasAttribute('data-search-chip')) { const q = t.getAttribute('data-search-chip'); const i = $('#searchInput'); if (i) i.value = q; doSearch(q, 1, false); return; }
  if (t.hasAttribute('data-hero-dot')) { Hero.set(parseInt(t.getAttribute('data-hero-dot'), 10) || 0); return; }
  if (t.hasAttribute('data-quality')) { localStorage.setItem('neko.quality', t.getAttribute('data-quality')); toast('Quality: ' + (t.getAttribute('data-quality') === 'auto' ? 'Auto' : t.getAttribute('data-quality') + 'p')); renderSettings(); return; }
  if (t.hasAttribute('data-engine')) { localStorage.setItem('neko.engine', t.getAttribute('data-engine')); toast('Player engine: ' + t.getAttribute('data-engine')); renderSettings(); return; }
  if (t.hasAttribute('data-more-eps')) { state.episodeLimit = (state.episodeLimit || 60) + 60; renderDetail(state.params.id); return; }
  if (t.hasAttribute('data-resume')) { watch(t.getAttribute('data-resume')); return; }
  if (t.hasAttribute('data-card')) { go('detail', {id: t.getAttribute('data-id')}); return; }
  if (t.hasAttribute('data-nav')) { go(t.getAttribute('data-nav'), {}); return; }
  if (t.hasAttribute('data-action') && t.getAttribute('data-action') === 'settings') { go('settings', {}); return; }
  if (t.hasAttribute('data-action') && t.getAttribute('data-action') === 'home') { go('home', {}); return; }
  if (t.hasAttribute('data-play')) { watch(t.getAttribute('data-play')); return; }
  if (t.hasAttribute('data-list')) {
    const id = t.getAttribute('data-list'); const added = toggleList(id);
    t.textContent = added ? '✓ In My List' : '+ My List';
    toast(added ? 'Added to My List' : 'Removed from My List');
    return;
  }
  if (t.hasAttribute('data-back')) { back(); return; }
  if (t.hasAttribute('data-cat')) { state.categoryPage = 1; go('category', {id: t.getAttribute('data-cat'), name: t.textContent}, true); return; }
  if (t.hasAttribute('data-ep')) {
    const epId = t.getAttribute('data-ep');
    const ep = (state.currentEpisodes || []).filter(function(x){return String(x.id) === String(epId);})[0];
    if (ep && state.currentPost) playEpisode(state.currentPost, ep);
    return;
  }

  if (t.hasAttribute('data-page')) {
    const kind = t.getAttribute('data-page');
    if (kind === 'category') { state.categoryPage++; renderCategory(); }
    if (kind === 'search') { state.searchPage++; doSearch(state.searchQuery, state.searchPage, true); }
    return;
  }
  if (t.hasAttribute('data-search')) { const i = $('#searchInput'); doSearch(i ? i.value : ''); return; }
  if (t.hasAttribute('data-proxy-save')) {
    const i = $('#proxyInput'); if (i && i.value.trim()) { setProxy(i.value.trim()); toast('Relay saved'); renderSettings(); }
    return;
  }
  if (t.hasAttribute('data-proxy-test')) {
    Data.health().then(function(){ setProxyStatus(true); toast('Mirror relay OK'); }).catch(function(e){ setProxyStatus(false); toast('Mirror relay failed: ' + e.message, 5000); });
    return;
  }
  if (t.hasAttribute('data-clear')) {
    localStorage.removeItem(LS.list); localStorage.removeItem(LS.progress); localStorage.removeItem(LS.searches); localStorage.removeItem(LS.home); localStorage.removeItem(LS.home + ':nf'); localStorage.removeItem(LS.home + ':pv'); localStorage.removeItem(LS.home + ':hs'); setToken("");
    state.home = null; state.currentPost = null; state.currentEpisodes = []; state.lastDetailId = null;
    _cache.clear();
    toast('Cleared local data'); renderSettings(); return;
  }
  if (t.hasAttribute('data-paction')) { playerAction(t.getAttribute('data-paction')); return; }
});

function playerAction(a) {
  if (a === 'back') Player.close();
  else if (a === 'toggle') Player.toggle();
  else if (a === 'rew') Player.seekBy(-10000);
  else if (a === 'ff') Player.seekBy(10000);
  else if (a === 'sub') Player.openSubtitleMenu();
  else if (a === 'episodes') Player.openDrawer();
  else if (a === 'audio') Player.openAudioMenu();
  else if (a === 'quality') Player.openQualityMenu();
  else if (a === 'timeline') Player.focusTimeline();
  else if (a === 'next') Player.playNext();
  else if (a === 'cancel-next') Player.cancelUpNext();
  else if (a === 'cancel') Player.close();
  else if (a === 'switch-server') Player.openAudioMenu();
  else if (a === 'skip-intro') Player.skipIntro();
}

document.addEventListener('keydown', function(e) {
  const k = e.keyCode;
  if (Player.active) { Player.handleKey(e); return; }
  const modalOpen = !$('#modal').classList.contains('hidden');
  const inInput = e.target && e.target.tagName === 'INPUT';
  if (inInput) {
    if (k === 10009 || e.key === 'GoBack' || k === 8) {
      e.preventDefault();
      e.target.blur();
      if (e.target.id === 'proxyInput') {
        const save = $('[data-proxy-save]'); if (save) Nav.focus(save, true);
      } else if (e.target.id === 'otpInput') {
        const btn = $('[data-otp-submit]'); if (btn) Nav.focus(btn, true);
      } else {
        Nav.first();
      }
      return;
    }
    if (e.target.id === 'proxyInput' && k === 40) {
      e.preventDefault(); e.target.blur();
      const save = $('[data-proxy-save]'); if (save) Nav.focus(save, true);
      return;
    }
    if (e.target.id === 'proxyInput' && k === 38) {
      e.preventDefault(); e.target.blur();
      const backBtn = $('[data-back]'); if (backBtn) Nav.focus(backBtn, true);
      return;
    }
    if (e.target.id === 'otpInput' && k === 40) {
      e.preventDefault(); e.target.blur();
      const btn = $('[data-otp-submit]'); if (btn) Nav.focus(btn, true);
      return;
    }
    if (e.target.id === 'otpInput' && k === 38) {
      e.preventDefault(); e.target.blur();
      const p = $('#providerChip'); if (p) Nav.focus(p, true);
      return;
    }
    if (e.target.id === 'proxyInput' && k === 13) {
      e.preventDefault(); e.target.blur();
      const save = $('[data-proxy-save]'); if (save) Nav.focus(save, true);
      return;
    }
    if (e.target.id === 'otpInput' && k === 13) {
      e.preventDefault(); e.target.blur();
      const btn = $('[data-otp-submit]'); if (btn) btn.click();
      return;
    }
    return;
  }
  if (k === 10009 || e.key === 'GoBack' || k === 8) {
    e.preventDefault(); back(); return;
  }
  if (k === 37 || k === 39 || k === 38 || k === 40) {
    e.preventDefault();
    if (k === 38 && Nav.current && Nav.current.hasAttribute('data-proxy-save')) {
      const pi = $('#proxyInput'); if (pi) { Nav.focus(pi, true); return; }
    }
    if (e.repeat) return;
    const dir = k === 37 ? 'left' : k === 39 ? 'right' : k === 38 ? 'up' : 'down';
    Nav.move(dir);
    stopRepeat();
    repeatDir = dir;
    repeatDelay = setTimeout(function(){
      repeatTimer = setInterval(function(){ if (Nav.current) Nav.move(dir); }, 100);
    }, 420);
  } else if (k === 13) {
    e.preventDefault();
    stopRepeat();
    if (Nav.current) Nav.current.click();
  }
});

document.addEventListener('keydown', function(e) {
  if (e.keyCode === 13 && e.target && e.target.id === 'searchInput') {
    e.preventDefault(); doSearch(e.target.value);
  }
});

document.addEventListener('keyup', function(e){
  if (e.keyCode === 37 || e.keyCode === 39 || e.keyCode === 38 || e.keyCode === 40) stopRepeat();
});
window.addEventListener('blur', stopRepeat);

/* Tizen media keys */
try {
  if (window.tizen && tizen.tvinputdevice) {
    ['MediaPlayPause','MediaRewind','MediaFastForward','MediaStop','ColorF0Red','ColorF1Green','ColorF2Yellow','ColorF3Blue'].forEach(function(k){ try { tizen.tvinputdevice.registerKey(k); } catch(e){} });
  }
} catch(e) {}

/* Clock */
function tickClock() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2,'0'), mm = String(d.getMinutes()).padStart(2,'0');
  const el = $('#clock'); if (el) el.textContent = hh + ':' + mm;
}
setInterval(tickClock, 10000); tickClock();

/* Boot */
(async function boot(){
  updateProviderChip();
  if (!token()) go('otp', {}, false); else go('home', {}, false);
  try {
    const h = await Data.health();
    setProxyStatus(true);
    log('info', 'proxy ok ' + JSON.stringify(h));
  } catch (e) {
    setProxyStatus(false);
    log('warn', 'proxy health failed: ' + e.message);
    toast('Mirror relay offline — check Settings', 6000);
  }
})();
