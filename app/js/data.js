/* Data layer for Neko Mirror: talks to the LAN mirror relay. */
const DEFAULT_PROXY = 'http://192.168.1.100:8791';
const DEFAULT_OTT = 'nf';
const LS = {
  proxy: 'neko.proxy',
  list: 'neko.mylist',
  progress: 'neko.progress',
  searches: 'neko.searches',
  home: 'neko.home',
  ott: 'mirror.ott',
  token: 'mirror.token'
};
const OTT_NAMES = { nf: 'Netflix', pv: 'Prime Video', hs: 'Hotstar' };

function proxyBase() {
  let p = localStorage.getItem(LS.proxy) || DEFAULT_PROXY;
  return p.replace(/\/+$/, '');
}
function setProxy(p) { localStorage.setItem(LS.proxy, p.replace(/\/+$/, '')); }
function ott() { return localStorage.getItem(LS.ott) || DEFAULT_OTT; }
function setOtt(v) { localStorage.setItem(LS.ott, v); }
function token() { return localStorage.getItem(LS.token) || ''; }
function setToken(t) { if (t) localStorage.setItem(LS.token, t); else localStorage.removeItem(LS.token); }
function ottName(v) { return OTT_NAMES[v || ott()] || (v || ott()).toUpperCase(); }

function log(level, msg) {
  try { console.log('[mirror]', level, msg); } catch (e) {}
  try {
    fetch(proxyBase() + '/log', {method:'POST', headers:{'Content-Type':'text/plain'}, body: JSON.stringify({level, msg:String(msg)})}).catch(function(){});
  } catch (e) {}
}

const _cache = new Map();
function cacheGet(k, ttl) {
  const v = _cache.get(k);
  if (v && Date.now() - v.t < ttl) return v.v;
  return null;
}
function cacheSet(k, v) { _cache.set(k, {t:Date.now(), v:v}); }

async function fetchJSON(url, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(function(){ ctrl.abort(); }, timeout || 30000);
  try {
    const r = await fetch(url, {signal: ctrl.signal, headers:{'Accept':'application/json'}});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

function qs(params) {
  const parts = [];
  for (const k in params) {
    if (params[k] === undefined || params[k] === null || params[k] === '') continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
  }
  return parts.join('&');
}

async function nm(path, params, ttl) {
  const opts = Object.assign({}, params || {});
  if (path !== 'otp' && token() && opts.token === undefined) opts.token = token();
  const key = 'nm:' + path + '?' + qs(opts);
  const c = cacheGet(key, ttl || 0);
  if (c) return c;
  const data = await fetchJSON(proxyBase() + '/nm/' + path + '?' + qs(opts), 45000);
  cacheSet(key, data);
  return data;
}

function trimTitle(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function posterFrom(pattern, id) {
  if (!pattern) return '';
  return String(pattern).replace('------------------', String(id));
}
function portraitFrom(pattern, id) {
  const p = String(pattern || '');
  if (!p) return '';
  if (p.indexOf('/poster/341/') >= 0) return posterFrom(p.replace('/poster/341/', '/poster/v/'), id);
  if (p.indexOf('/poster/h/') >= 0) return posterFrom(p.replace('/poster/h/', '/poster/v/'), id);
  return posterFrom(p, id);
}
function defaultPortrait(id) { return 'https://imgcdn.kim/poster/v/' + encodeURIComponent(String(id)) + '.jpg'; }

function normalizeEpisode(ep, post) {
  if (!ep || !ep.id) return null;
  const pattern = (post && post.epPosterPattern) || 'https://imgcdn.kim/epimg/150/------------------.jpg';
  return {
    id: String(ep.id),
    number: ep.ep || ep.number || '',
    name: trimTitle(ep.t || ep.name || ('Episode ' + (ep.ep || ep.number || ''))),
    desc: ep.ep_desc || '',
    info: ep.info || [],
    poster: posterFrom(pattern, ep.id),
    watched: String(ep.complate) === '1',
    raw: ep
  };
}

function normalizePost(raw, fallbackId) {
  if (!raw) return null;
  const id = String(raw.main_id || fallbackId || raw.id || '');
  const portraitPattern = raw.imgcdn_v || (raw.main_poster || '').replace('/poster/h/', '/poster/v/') || defaultPortrait(id);
  const backdrop = raw.main_poster ? posterFrom(raw.main_poster, id) : '';
  const epPosterPattern = raw.ep_poster || 'https://imgcdn.kim/epimg/150/------------------.jpg';
  const seasons = (raw.season || []).map(function(s, i){
    return { id: String(s.id), title: trimTitle(s.s || ('Season ' + (i + 1))), selected: !!s.selected };
  });
  let selectedSeason = null;
  for (let i=0;i<seasons.length;i++) if (seasons[i].selected) { selectedSeason = seasons[i]; break; }
  if (!selectedSeason && seasons.length) {
    for (let i=0;i<seasons.length;i++) if (String(seasons[i].id) === String(raw.nextPageSeason)) { selectedSeason = seasons[i]; break; }
    if (!selectedSeason) selectedSeason = seasons[seasons.length - 1];
  }
  const post = {
    id: id,
    title: trimTitle(raw.title || raw.name || ''),
    poster: posterFrom(portraitPattern, id) || defaultPortrait(id),
    backdrop: backdrop,
    overview: raw.desc || raw.overview || '',
    age: raw.ua || raw.age || '',
    year: raw.year || '',
    runtime: raw.runtime || '',
    hdsd: raw.hdsd || '',
    type: raw.type || 'm',
    provider: raw.ott || '',
    seasons: seasons,
    selectedSeasonId: selectedSeason ? selectedSeason.id : null,
    selectedSeasonTitle: selectedSeason ? selectedSeason.title : '',
    episodes: [],
    moredetails: raw.moredetails || [],
    suggest: (raw.suggest || []).map(function(s){ return String(s.id || s); }).filter(Boolean),
    epPosterPattern: epPosterPattern,
    portraitPattern: portraitPattern,
    img_referer: raw.img_referer || '',
    raw: raw
  };
  post.episodes = (raw.episodes || []).filter(Boolean).map(function(ep){ return normalizeEpisode(ep, post); }).filter(Boolean);
  return post;
}

const Data = {
  home: async function(){
    const key = LS.home + ':' + ott();
    try {
      const packed = JSON.parse(localStorage.getItem(key) || 'null');
      if (packed && packed.savedAt && packed.data && (Date.now() - packed.savedAt) < 300000) return packed.data;
    } catch (err) {}
    let raw;
    try {
      raw = await nm('main', {ott: ott()}, 300000);
    } catch (e) {
      try {
        const cached = JSON.parse(localStorage.getItem(key) || 'null');
        if (cached && cached.data) return cached.data;
        if (cached && cached.featured) return cached;
      } catch (err) {}
      throw e;
    }
    const heroRaw = (raw.slider || []).slice(0, 4);
    const portraitPattern = raw.imgcdn_v || 'https://imgcdn.kim/poster/v/------------------.jpg';
    const hero = await Promise.all(heroRaw.map(async function(s){
      let p = null;
      try { p = await nm('post', {id: s.id, ott: ott()}, 600000); } catch (e) {}
      const title = trimTitle((p && p.title) || s.title || '');
      const image = (p && p.main_poster) ? posterFrom(p.main_poster, s.id) : s.img;
      return {
        id: String(s.id),
        title: title || 'Featured',
        poster: posterFrom(portraitPattern, s.id),
        backdrop: image || '',
        overview: (p && p.desc) || s.desc || '',
        age: (p && p.ua) || s.ua || '',
        type: p ? (p.type === 't' ? 'Series' : 'Movie') : '',
        year: (p && p.year) || '',
        runtime: (p && p.runtime) || '',
        genres: ''
      };
    }));
    const sections = (raw.post || []).map(function(g){
      const posts = String(g.ids || '').split(',').filter(Boolean).map(function(id){
        return { id: id, poster: posterFrom(portraitPattern, id), age: null, title: null };
      });
      return { name: g.cate || 'More', posts: posts };
    }).filter(function(s){ return s.posts.length; });
    const featured = hero[0] || { id: '', title: 'Featured', poster: '', backdrop: '', overview: '', age: '' };
    const data = { featured: featured, hero: hero, sections: sections, raw: raw, ott: ott(), provider: ottName(), status: raw.status || '' };
    try { localStorage.setItem(key, JSON.stringify({savedAt: Date.now(), data: data})); } catch (err) {}
    return data;
  },

  post: function(id){ return nm('post', {id: id, ott: ott()}, 600000).then(function(r){ return normalizePost(r, id); }); },

  episodes: function(id){
    return nm('episodes', {id: id, ott: ott()}, 300000).then(function(r){
      const ctx = { epPosterPattern: 'https://imgcdn.kim/epimg/150/------------------.jpg' };
      return { list: (r.episodes || []).filter(Boolean).map(function(ep){ return normalizeEpisode(ep, ctx); }).filter(Boolean), raw: r };
    });
  },

  search: function(q){
    return nm('search', {s: q, ott: ott()}, 120000).then(function(r){
      const pattern = r.imgcdn || 'https://imgcdn.kim/poster/341/------------------.jpg';
      const posts = (r.searchResult || []).filter(function(x){ return x && x.id; }).map(function(x){
        return { id: String(x.id), title: trimTitle(x.t || x.title || ''), poster: portraitFrom(pattern, x.id), age: null };
      });
      return { posts: posts, raw: r };
    });
  },

  ottList: function(){ return nm('ott', {}, 3600000); },

  submitOtp: function(code){
    return nm('otp', {otp: code, ott: ott()}, 0).then(function(r){
      if (r && r.usertoken) { setToken(r.usertoken); }
      return r;
    });
  },

  stream: function(post, episode){
    const id = (post && post.type === 't' && episode && episode.id) ? episode.id : (post && post.id);
    return nm('stream', {id: id, ott: ott(), token: token()}, 60000).then(function(r){
      if (!r || !r.video_link) throw new Error('No stream link');
      const subs = (r.subtitles || []).map(function(s){
        return { file: s.file || s.url, label: s.label || s.lang || 'Subtitle', lang: s.lang || '', format: s.format || 'vtt' };
      });
      return {
        link: r.link || (proxyBase() + '/nm/hls?url=' + encodeURIComponent(r.video_link)),
        referer: r.referer || 'https://net89.cc',
        audio: r.audio || [],
        subtitles: subs,
        title: r.title || post.title,
        ep_title: r.ep_title || '',
        status: r.status || ''
      };
    });
  },

  hlsURL: function(url){ return url; },
  subtitleURL: function(url){ return proxyBase() + '/nm/subtitle?url=' + encodeURIComponent(url); },
  health: function(){ return fetchJSON(proxyBase() + '/health', 5000); }
};

function img(url) {
  if (!url) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="100%" height="100%" fill="#151822"/><text x="50%" y="50%" fill="#394052" font-family="sans-serif" font-size="22" text-anchor="middle">NO IMAGE</text></svg>');
  return url;
}
function fmtTime(ms) {
  if (!isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms/1000), h = Math.floor(s/3600), m = Math.floor((s%3600)/60), ss = s%60;
  return (h ? h + ':' + String(m).padStart(2,'0') : m) + ':' + String(ss).padStart(2,'0');
}
function titleCase(s){ return (s||'').replace(/\b\w/g, function(c){return c.toUpperCase();}); }

function myList() { try { return JSON.parse(localStorage.getItem(LS.list) || '[]'); } catch(e){ return []; } }
function setMyList(a) { localStorage.setItem(LS.list, JSON.stringify(a)); }
function inList(id) { return myList().indexOf(String(id)) >= 0; }
function toggleList(id) {
  const a = myList(); const s = String(id); const i = a.indexOf(s);
  if (i >= 0) a.splice(i,1); else a.unshift(s);
  setMyList(a); return i < 0;
}
function progressAll() { try { return JSON.parse(localStorage.getItem(LS.progress) || '{}'); } catch(e){ return {}; } }
function saveProgress(post, ep, server, time, duration) {
  const p = progressAll();
  p[String(post.id)] = {postId:String(post.id), title:post.title, poster:post.poster, episodeId:ep.id, episodeName:ep.name || ('Episode ' + ep.number), seasonId: (post.selectedSeasonId || ''), server:(server && server.id) || 'mirror', time:time, duration:duration, updated:Date.now()};
  const keys = Object.keys(p).sort(function(a,b){return p[b].updated-p[a].updated;}).slice(0,30);
  const out = {}; keys.forEach(function(k){out[k]=p[k];});
  localStorage.setItem(LS.progress, JSON.stringify(out));
}
function getProgress(id) { return progressAll()[String(id)] || null; }
