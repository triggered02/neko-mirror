/* UI helpers + TV spatial navigation for Tizen 6 / Chromium 76. */
const $ = function(s, r){ return (r||document).querySelector(s); };
const $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }

let toastTimer = null;
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(function(){ t.classList.remove('show'); }, ms || 2600);
}

const CARD_W = 270;
const CARD_GAP = 24;

const Nav = {
  current: null,
  _list: null,
  _scope: null,
  _lastFocusId: null,
  _titleTimer: null,
  _ringRaf: null,
  _scrollRaf: null,
  lastIndex: {},
  railMeta: {},

  invalidate: function(){ this._list = null; this._scope = null; },

  scope: function(){
    if (!$('#modal').classList.contains('hidden')) return $('#modal');
    if (!$('#player').classList.contains('hidden')) return $('#player');
    return document;
  },

  items: function(){
    const scope = this.scope();
    if (this._list && this._scope === scope) return this._list;
    let list;
    if (scope === document) list = $$('#topbar [data-focusable], #screen [data-focusable]');
    else list = $$('[data-focusable]', scope);
    list = list.filter(function(e){
      return !e.disabled && e.offsetWidth > 2 && e.offsetHeight > 2;
    });
    this._list = list;
    this._scope = scope;
    return list;
  },

  railOf: function(el){ return el ? el.closest('.rail') : null; },
  railId: function(rail){
    if (!rail) return '';
    if (!rail.dataset.railId) rail.dataset.railId = 'r' + Math.random().toString(36).slice(2,8);
    return rail.dataset.railId;
  },
  cardsOf: function(rail){ return rail ? $$('.rail-item', rail) : []; },
  indexOfCard: function(rail, el){ return this.cardsOf(rail).indexOf(el); },

  selectCard: function(rail, index, noScroll){
    const cards = this.cardsOf(rail);
    if (!cards.length) return null;
    const i = Math.max(0, Math.min(cards.length - 1, index));
    const card = cards[i];
    if (!noScroll) this.scrollRailTo(rail, i);
    this.focus(card, true);
    this.ensureVisible(card);
    if (!noScroll) this.trackFocusRing(230);
    return card;
  },

  ensureVisible: function(el){
    const r = el.getBoundingClientRect();
    const sr = $('#screen').getBoundingClientRect();
    if (r.top < sr.top + 120 || r.bottom > sr.bottom - 30) {
      const top = $('#screen').scrollTop + (r.top - sr.top) - 150;
      this.scrollScreenTo(Math.max(0, top), 180);
    }
  },

  scrollScreenTo: function(target, ms){
    const screen = $('#screen');
    const start = screen.scrollTop;
    const delta = target - start;
    if (Math.abs(delta) < 2) { positionFocusRing(); return; }
    const self = this;
    const t0 = Date.now();
    const dur = ms || 180;
    if (this._scrollRaf) cancelAnimationFrame(this._scrollRaf);
    function step(){
      const p = Math.min(1, (Date.now() - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      screen.scrollTop = start + delta * e;
      positionFocusRing();
      if (p < 1) self._scrollRaf = requestAnimationFrame(step);
      else { self._scrollRaf = null; self.trackFocusRing(80); }
    }
    this.trackFocusRing(dur + 40);
    step();
  },

  scrollRailTo: function(rail, index){
    const scroll = rail.querySelector('.rail-scroll');
    if (!scroll) return;
    const viewport = scroll.offsetWidth;
    const item = this.cardsOf(rail)[index];
    const left = item ? item.offsetLeft : 0;
    let x = left - Math.round(viewport * 0.35);
    x = Math.max(0, Math.min(x, Math.max(0, (scroll.scrollWidth || 0) - viewport + CARD_GAP)));
    rail.dataset.offset = String(x);
    const track = rail.querySelector('.rail-track');
    if (track) track.style.transform = 'translate3d(' + (-x) + 'px,0,0)';
  },

  trackFocusRing: function(ms){
    const self = this;
    const ring = $('#focusRing');
    if (ring) ring.classList.add('tracking');
    const end = Date.now() + (ms || 220);
    if (this._ringRaf) cancelAnimationFrame(this._ringRaf);
    function step(){
      positionFocusRing();
      if (Date.now() < end) self._ringRaf = requestAnimationFrame(step);
      else { if (ring) ring.classList.remove('tracking'); self._ringRaf = null; }
    }
    step();
  },

  setRailLabel: function(rail, text){
    const label = rail ? rail.querySelector('.rail-focus') : null;
    if (!label) return;
    if (text) {
      label.textContent = text;
      label.classList.add('show');
    } else {
      label.classList.remove('show');
    }
  },

  focus: function(el, noScroll){
    if (!el) return;
    if (this.current && this.current !== el) this.current.classList.remove('focused');
    this.current = el;
    el.classList.add('focused');
    if (el.tagName === 'INPUT') { try { el.focus(); } catch(e) {} }

    if (window.Hero) {
      if (el.closest && el.closest('.hero')) Hero.pause(); else Hero.resume();
    }
    const rail = this.railOf(el);
    if (rail) {
      const i = this.indexOfCard(rail, el);
      if (i >= 0) this.lastIndex[this.railId(rail)] = i;
      if (!noScroll) { this.scrollRailTo(rail, i); this.trackFocusRing(230); }
      this.updateRailLabel(rail, el);
    }

    if (!noScroll && !rail) {
      if (el.closest && el.closest('#screen')) {
        this.ensureVisible(el);
      } else {
        const r = el.getBoundingClientRect();
        const sr = $('#screen').getBoundingClientRect();
        const off = r.top < sr.top + 6 || r.bottom > sr.bottom - 6;
        if (off) { try { el.scrollIntoView({block:'nearest'}); } catch(e) {} }
      }
    }

    positionFocusRing();
  },

  updateRailLabel: function(rail, card){
    const title = card ? (card.getAttribute('data-title') || card.title || '') : '';
    this.setRailLabel(rail, title);
  },

  first: function(){
    const list = this.items();
    if (!list.length) { const ring = $('#focusRing'); if (ring) ring.classList.remove('show'); return; }
    const screenAuto = $$('#screen [data-autofocus]');
    const screenFirst = $$('#screen [data-focusable]');
    const auto = list.filter(function(e){ return e.hasAttribute('data-autofocus'); });
    this.focus(screenAuto[0] || screenFirst[0] || auto[0] || list[0], true);
  },

  refresh: function(){
    const list = this.items();
    if (!list.length) { this.current = null; const ring = $('#focusRing'); if (ring) ring.classList.remove('show'); return; }
    if (!this.current || list.indexOf(this.current) < 0) this.first();
  },

  geometryMove: function(dir, list){
    const cur = this.current;
    if (!cur) return;
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width/2, ay = a.top + a.height/2;
    let best = null, bestScore = Infinity;
    for (let i=0;i<list.length;i++) {
      const el = list[i]; if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width/2, by = b.top + b.height/2;
      let primary = 0, secondary = 0;
      if (dir === 'left') { if (bx >= ax - 2) continue; primary = ax - bx; secondary = Math.abs(ay - by); }
      if (dir === 'right') { if (bx <= ax + 2) continue; primary = bx - ax; secondary = Math.abs(ay - by); }
      if (dir === 'up') { if (by >= ay - 2) continue; primary = ay - by; secondary = Math.abs(ax - bx); }
      if (dir === 'down') { if (by <= ay + 2) continue; primary = by - ay; secondary = Math.abs(ax - bx); }
      const overlap = (dir === 'left' || dir === 'right')
        ? Math.max(0, Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top))
        : Math.max(0, Math.min(a.right,b.right) - Math.max(a.left,b.left));
      const score = primary + secondary * 1.7 - overlap * 0.8;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) this.focus(best);
  },

  move: function(dir){
    const cur = this.current;
    if (!cur) { this.refresh(); return; }
    const rail = this.railOf(cur);
    if (rail && cur.classList.contains('rail-item')) {
      const i = this.indexOfCard(rail, cur);
      if (dir === 'left') {
        if (i > 0) this.selectCard(rail, i - 1);
        return;
      }
      if (dir === 'right') {
        const cards = this.cardsOf(rail);
        if (i < cards.length - 1) this.selectCard(rail, i + 1);
        return;
      }
      const rails = $$('#screen .rail');
      const idx = rails.indexOf(rail);
      const target = dir === 'down' ? rails[idx+1] : rails[idx-1];
      if (!target) { this.geometryMove(dir, this.items()); return; }
      if (target) {
        this.selectCard(target, i);
        return;
      }
      return;
    }
    const list = this.items();
    if (dir === 'left' || dir === 'right') this.geometryMove(dir, list);
    else this.geometryMove(dir, list);
  }
};

function positionFocusRing(){
  const el = Nav.current;
  const ring = $('#focusRing');
  if (!el || !ring) return;
  const r = el.getBoundingClientRect();
  ring.style.width = r.width + 'px';
  ring.style.height = r.height + 'px';
  ring.style.transform = 'translate3d(' + r.left + 'px,' + r.top + 'px,0)';
  ring.classList.add('show');
  const compact = !el.classList.contains('card') && !el.classList.contains('server');
  ring.classList.toggle('compact', compact);
}

let cardObserver = null;
function observeCards(){
  if (!('IntersectionObserver' in window)) {
    $$('img[data-src]').forEach(function(img){ const src = img.getAttribute('data-src'); if (src) { img.src = src; img.removeAttribute('data-src'); } });
    return;
  }
  if (!cardObserver) {
    cardObserver = new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        const img = entry.target;
        if (entry.isIntersecting) {
          const src = img.getAttribute('data-src');
          if (src) { img.src = src; img.removeAttribute('data-src'); }
        } else {
          const r = entry.boundingClientRect;
          const far = r.top > window.innerHeight * 3 || r.bottom < -window.innerHeight * 2;
          if (far && img.src && !img.getAttribute('data-src')) {
            img.setAttribute('data-src', img.src);
            img.removeAttribute('src');
          }
        }
      });
    }, {rootMargin:'300px 600px', threshold:.01});
  }
  $$('img[data-src]').forEach(function(img){ cardObserver.observe(img); });
}

function cardHTML(post, opts) {
  opts = opts || {};
  const id = post.id;
  const title = post.title || post.name || '';
  return '<button class="rail-item card ' + (opts.cls||'') + '" data-focusable data-id="' + id + '" data-card="1" ' +
    (opts.autofocus ? 'data-autofocus ' : '') + (title ? 'data-title="' + esc(title) + '" ' : '') + 'title="' + esc(title) + '" aria-label="' + esc(title || 'Title') + '">' +
    '<img width="270" height="405" data-src="' + esc(img(post.poster)) + '" alt="' + esc(title || 'Poster') + '">' +
    '<div class="shade"></div>' +
    (post.age ? '<div class="c-age">' + esc(post.age) + '</div>' : '') +
    '</button>';
}

function progressCardHTML(item, opts) {
  opts = opts || {};
  let extra = '';
  const pct = item.duration ? Math.min(100, Math.max(0, item.time / item.duration * 100)) : 0;
  const left = item.duration && item.time ? Math.max(0, Math.round((item.duration - item.time) / 60000)) : 0;
  extra += '<div class="progress"><span style="width:' + pct + '%"></span></div>';
  extra += '<div class="resume-meta">' + esc(item.episodeName || 'Resume') + '<div class="ep">' + (left ? left + ' min left' : 'Continue') + '</div></div>';
  if (item.badge) extra += '<div class="play-badge">▶</div>';
  return '<button class="rail-item card ' + (opts.cls||'') + '" data-focusable data-resume="' + item.id + '" ' +
    (opts.autofocus ? 'data-autofocus ' : '') + 'data-title="' + esc(item.title || '') + '" title="' + esc(item.title || '') + '" aria-label="' + esc(item.title || 'Resume') + '">' +
    '<img width="270" height="405" data-src="' + esc(img(item.poster)) + '" alt="' + esc(item.title || 'Resume') + '">' +
    '<div class="shade"></div>' + extra + '</button>';
}

function railHTML(title, posts, opts) {
  if (!posts || !posts.length) return '';
  opts = opts || {};
  let cards = '';
  for (let i=0;i<posts.length;i++) {
    cards += cardHTML(posts[i], {cls: opts.wide ? 'wide' : '', autofocus: opts.autofocus && i===0});
  }
  return '<section class="rail"><div class="rail-head"><h2>' + esc(title) + '</h2>' +
    (opts.sub ? '<span class="sub">' + esc(opts.sub) + '</span>' : '') +
    '<div class="rail-focus" aria-live="polite"></div></div>' +
    '<div class="rail-scroll"><div class="rail-track">' + cards + '</div></div></section>';
}

function setBackdrop(url) {
  const bg = $('#bg');
  if (!url) { bg.style.backgroundImage = 'none'; return; }
  bg.style.backgroundImage = 'url("' + String(url).replace(/"/g,'%22') + '")';
}
