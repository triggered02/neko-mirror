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
  _scrollTarget: null,
  lastIndex: {},
  railMeta: {},

  invalidate: function(){ this._list = null; this._scope = null; if (this._scrollRaf) { cancelAnimationFrame(this._scrollRaf); this._scrollRaf = null; } if (window.FocusRing) FocusRing.cancel(); },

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

  focusTargetRect: function(el){
    const r = el.getBoundingClientRect();
    let x = r.left, y = r.top, w = r.width, h = r.height;
    const rail = this.railOf(el);
    if (rail && el.classList.contains('rail-item')) {
      const track = rail.querySelector('.rail-track');
      const target = parseFloat(rail.dataset.offset || '0') || 0;
      const current = track ? -focusTrackX(track) : 0;
      x -= (target - current);
    }
    if (this._scrollRaf) {
      const screen = $('#screen');
      const targetY = (this._scrollTarget != null) ? this._scrollTarget : screen.scrollTop;
      y -= (targetY - screen.scrollTop);
    }
    return { left: x, top: y, width: w, height: h };
  },

  selectCard: function(rail, index, noScroll){
    const cards = this.cardsOf(rail);
    if (!cards.length) return null;
    const i = Math.max(0, Math.min(cards.length - 1, index));
    const card = cards[i];
    const prev = this.current;
    let desiredCenter = null;
    let onlyIfNeeded = false;
    if (prev && this.railOf(prev)) {
      const pr = prev.getBoundingClientRect();
      desiredCenter = pr.left + pr.width / 2;
      onlyIfNeeded = this.railOf(prev) === rail;
    }
    if (!noScroll) this.scrollRailTo(rail, i, desiredCenter, onlyIfNeeded);
    this.ensureVisible(card);
    this.focus(card, true);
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
    this._scrollTarget = target;
    if (this._scrollRaf) { cancelAnimationFrame(this._scrollRaf); this._scrollRaf = null; }
    if (Math.abs(delta) < 2) { positionFocusRing(); return; }
    const self = this;
    const t0 = Date.now();
    const dur = ms || 180;
    function step(){
      const p = Math.min(1, (Date.now() - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      screen.scrollTop = start + delta * e;
      positionFocusRing();
      if (p < 1) self._scrollRaf = requestAnimationFrame(step);
      else { self._scrollRaf = null; }
    }
    step();
  },

  scrollRailTo: function(rail, index, desiredCenter, onlyIfNeeded){
    const scroll = rail.querySelector('.rail-scroll');
    if (!scroll) return;
    const track = rail.querySelector('.rail-track');
    const item = this.cardsOf(rail)[index];
    if (!item) return;
    const current = track ? -focusTrackX(track) : 0;
    const pendingTarget = parseFloat(rail.dataset.offset || '0') || 0;
    const pending = Math.abs(pendingTarget - current) > 0.5;
    const sr = scroll.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    const pad = 20;
    if (onlyIfNeeded && !pending && ir.left >= sr.left + pad && ir.right <= sr.right - pad) return;
    // A transformed rail track can report a shrinking scrollWidth in
    // Chromium, so derive the content edge from the last card instead.
    const allCards = this.cardsOf(rail);
    const lastCard = allCards.length ? allCards[allCards.length - 1] : null;
    const contentRight = lastCard ? (lastCard.offsetLeft + lastCard.offsetWidth) : 0;
    const viewport = Math.max(1, scroll.clientWidth - 40);
    const scrollMax = Math.max(0, contentRight - viewport);
    const baseLeft = sr.left + 20 + item.offsetLeft;
    const minVisibleX = Math.max(0, baseLeft + item.offsetWidth - (sr.right - 20));
    const maxVisibleX = Math.min(scrollMax, baseLeft - (sr.left + 20));
    let x;
    if (desiredCenter != null) {
      const baseCenter = baseLeft + item.offsetWidth / 2;
      x = baseCenter - desiredCenter;
    } else {
      x = item.offsetLeft - Math.round(viewport * 0.35);
    }
    x = Math.max(0, Math.min(x, scrollMax));
    if (minVisibleX <= maxVisibleX) x = Math.max(minVisibleX, Math.min(x, maxVisibleX));
    rail.dataset.offset = String(x);
    if (track) track.style.transform = 'translate3d(' + (-x) + 'px,0,0)';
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
    const prev = this.current;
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
      if (!noScroll) {
        let desiredCenter = null;
        if (prev && this.railOf(prev)) {
          const pr = prev.getBoundingClientRect();
          desiredCenter = pr.left + pr.width / 2;
        }
        this.scrollRailTo(rail, i, desiredCenter, true);
      }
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
    if (!list.length) { this.current = null; const ring = $('#focusRing'); if (ring) ring.classList.remove('show'); if (window.FocusRing) FocusRing.cancel(); return; }
    if (!this.current || list.indexOf(this.current) < 0) this.first();
  },

  nearestVisibleCard: function(rail, prevCard){
    const cards = this.cardsOf(rail);
    if (!cards.length) return -1;
    const scroll = rail.querySelector('.rail-scroll');
    const sr = scroll ? scroll.getBoundingClientRect() : null;
    const pr = prevCard.getBoundingClientRect();
    const cx = pr.left + pr.width / 2;
    let full = -1, fullDist = Infinity;
    let centered = -1, centeredDist = Infinity;
    let any = -1, anyDist = Infinity;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      const center = r.left + r.width / 2;
      const dist = Math.abs(center - cx);
      if (dist < anyDist) { anyDist = dist; any = i; }
      if (sr) {
        const fully = r.left >= sr.left - 1 && r.right <= sr.right + 1;
        const centerVisible = center >= sr.left && center <= sr.right;
        if (fully && dist < fullDist) { fullDist = dist; full = i; }
        if (centerVisible && dist < centeredDist) { centeredDist = dist; centered = i; }
      }
    }
    if (!sr) return any;
    if (full >= 0) return full;
    if (centered >= 0) return centered;
    return any;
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
        const best = this.nearestVisibleCard(target, cur);
        this.selectCard(target, best >= 0 ? best : i, true);
        return;
      }
      return;
    }
    const list = this.items();
    if (dir === 'left' || dir === 'right') this.geometryMove(dir, list);
    else this.geometryMove(dir, list);
  }
};

function focusTrackX(track){
  const t = getComputedStyle(track).transform;
  if (!t || t === 'none') return 0;
  if (t.indexOf('matrix3d(') === 0) {
    const p = t.slice(9, -1).split(',');
    return parseFloat(p[12]) || 0;
  }
  if (t.indexOf('matrix(') === 0) {
    const p = t.slice(7, -1).split(',');
    return parseFloat(p[4]) || 0;
  }
  return 0;
}

const FocusRing = {
  raf: 0,
  last: 0,
  has: false,
  x: 0, y: 0, w: 0, h: 0,
  vx: 0, vy: 0, vw: 0, vh: 0,
  tx: 0, ty: 0, tw: 0, th: 0,
  stiffness: 800,
  damping: 56.6,

  cancel: function(){
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
  },

  apply: function(){
    const ring = $('#focusRing');
    if (!ring) return;
    ring.style.width = this.w.toFixed(2) + 'px';
    ring.style.height = this.h.toFixed(2) + 'px';
    ring.style.transform = 'translate3d(' + this.x.toFixed(2) + 'px,' + this.y.toFixed(2) + 'px,0)';
  },

  snap: function(el){
    const ring = $('#focusRing');
    const r = Nav.focusTargetRect(el);
    if (!ring || r.width <= 0 || r.height <= 0) return;
    this.x = this.tx = r.left;
    this.y = this.ty = r.top;
    this.w = this.tw = r.width;
    this.h = this.th = r.height;
    this.vx = this.vy = this.vw = this.vh = 0;
    this.has = true;
    this.apply();
    this.cancel();
  },

  to: function(el, immediate){
    const ring = $('#focusRing');
    if (!ring || !el) return;
    const r = Nav.focusTargetRect(el);
    if (r.width <= 0 || r.height <= 0) return;
    const wasShown = ring.classList.contains('show');
    ring.classList.add('show');
    const compact = !el.classList.contains('card') && !el.classList.contains('server');
    ring.classList.toggle('compact', compact);
    if (immediate || !wasShown || !this.has) {
      this.snap(el);
      return;
    }
    this.tx = r.left; this.ty = r.top; this.tw = r.width; this.th = r.height;
    if (!this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(FocusRing.step);
    }
  },

  step: function(now){
    const ring = $('#focusRing');
    const el = Nav.current;
    if (!ring || !el) { FocusRing.cancel(); return; }
    const r = Nav.focusTargetRect(el);
    if (r.width <= 0 || r.height <= 0) { FocusRing.cancel(); return; }
    if (!FocusRing.last) FocusRing.last = now;
    let dt = (now - FocusRing.last) / 1000;
    FocusRing.last = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.05) dt = 0.05;
    FocusRing.tx = r.left; FocusRing.ty = r.top;
    FocusRing.tw = r.width; FocusRing.th = r.height;
    const k = FocusRing.stiffness, c = FocusRing.damping;
    // Substep the spring integrator. A single large step is unstable at the
    // TV's lower frame rates and can make the ring oscillate wildly.
    let x = FocusRing.x, y = FocusRing.y, w = FocusRing.w, h = FocusRing.h;
    let vx = FocusRing.vx, vy = FocusRing.vy, vw = FocusRing.vw, vh = FocusRing.vh;
    let rem = dt;
    while (rem > 0) {
      const step = rem > 0.004 ? 0.004 : rem;
      vx += (k * (FocusRing.tx - x) - c * vx) * step;
      vy += (k * (FocusRing.ty - y) - c * vy) * step;
      vw += (k * (FocusRing.tw - w) - c * vw) * step;
      vh += (k * (FocusRing.th - h) - c * vh) * step;
      x += vx * step;
      y += vy * step;
      w += vw * step;
      h += vh * step;
      rem -= step;
    }
    FocusRing.x = x; FocusRing.y = y; FocusRing.w = w; FocusRing.h = h;
    FocusRing.vx = vx; FocusRing.vy = vy; FocusRing.vw = vw; FocusRing.vh = vh;
    FocusRing.apply();
    const settled = Math.abs(FocusRing.tx - FocusRing.x) < 0.2 &&
      Math.abs(FocusRing.ty - FocusRing.y) < 0.2 &&
      Math.abs(FocusRing.tw - FocusRing.w) < 0.2 &&
      Math.abs(FocusRing.th - FocusRing.h) < 0.2 &&
      Math.abs(FocusRing.vx) < 0.5 && Math.abs(FocusRing.vy) < 0.5 &&
      Math.abs(FocusRing.vw) < 0.5 && Math.abs(FocusRing.vh) < 0.5;
    if (settled) {
      FocusRing.x = FocusRing.tx; FocusRing.y = FocusRing.ty;
      FocusRing.w = FocusRing.tw; FocusRing.h = FocusRing.th;
      FocusRing.vx = FocusRing.vy = FocusRing.vw = FocusRing.vh = 0;
      FocusRing.apply();
      FocusRing.raf = 0;
      FocusRing.last = 0;
      return;
    }
    FocusRing.raf = requestAnimationFrame(FocusRing.step);
  }
};

function positionFocusRing(immediate){
  const el = Nav.current;
  if (!el) { FocusRing.cancel(); return; }
  FocusRing.to(el, immediate === true);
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
