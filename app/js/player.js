/* Neko media player: HTML5/hls.js + AVPlay, 10-foot TV controls. */
function assTime(s){
  const m = String(s||'').trim().match(/^(\d+):(\d\d):(\d\d)[.,](\d{2,3})$/);
  if (!m) return null;
  return (+m[1])*3600 + (+m[2])*60 + (+m[3]) + (+m[4]) / Math.pow(10, m[4].length);
}
function fmtClock(ms){
  if (!isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms/1000), h = Math.floor(s/3600), m = Math.floor((s%3600)/60), ss = s%60;
  return (h ? h + ':' + String(m).padStart(2,'0') : m) + ':' + String(ss).padStart(2,'0');
}
function playSVG(){
  return '<svg id="pToggleIcon" viewBox="0 0 30 30" aria-hidden="true"><path d="M11 7l13 8-13 8z" fill="currentColor"/></svg>';
}
function pauseSVG(){
  return '<svg id="pToggleIcon" viewBox="0 0 30 30" aria-hidden="true"><rect x="9" y="7" width="4" height="16" rx="1" fill="currentColor"/><rect x="17" y="7" width="4" height="16" rx="1" fill="currentColor"/></svg>';
}

const Player = {
  post: null, episode: null, server: null, stream: null, startTime: 0,
  av: null, video: null, hls: null, lastOpts: null,
  active: false, playing: false, duration: 0, current: 0,
  tickTimer: null, saveTimer: null, hideTimer: null, loadTimer: null, bufferTimer: null,
  subs: [], subTracks: [], subIndex: -1, subOn: true, subSync: 0, subBg: true, subSize: 36,
  episodes: [], seasonList: [], seasonId: null, seasonTitle: '',
  onNext: null, onExit: null, next: null,
  mode: 'hidden', controlEl: null, timelineScrub: 0,
  drawerMode: 'rows', drawerRow: null, drawerChip: null,
  modalItems: [], modalIndex: 0, modalReturn: 'controls',
  upNextShown: false, upNextCancelled: false, upNextDeadline: 0, upNextTimer: null, upNextIndex: 0, intro: null, outro: null, introSkipped: false,
  stillTimer: null, stillExitTimer: null, feedbackTimer: null,
  holdDir: null, holdCount: 0, holdTarget: 0, holdTimer: null,
  lastPaint: 0,

  open: function(opts) {
    if (this.active) this.stopEngines();
    this.lastOpts = opts;
    this.post = opts.post; this.episode = opts.episode; this.server = opts.server; this.stream = opts.stream;
    this.episodes = opts.episodes || this.episodes || [];
    this.onNext = opts.onNext || this.onNext || null;
    this.onExit = opts.onExit || this.onExit || null;
    this.active = true; this.playing = false; this.duration = 0;
    this.startTime = opts.startTime || 0; this.current = this.startTime;
    this.subTracks = (this.stream && this.stream.subtitles) ? this.stream.subtitles.slice() : [];
    this.subIndex = -1; this.subOn = true; this.subSync = 0;
    this.subSize = parseInt(localStorage.getItem('neko.subsize') || '36', 10) || 36;
    this.subBg = localStorage.getItem('neko.subbg') !== '0';
    this.upNextShown = false; this.upNextCancelled = false; this.upNextDeadline = 0; this.upNextIndex = 0;
    this.intro = (this.stream && this.stream.intro) ? this.stream.intro : null;
    this.outro = (this.stream && this.stream.outro) ? this.stream.outro : null;
    this.introSkipped = false;
    const sk = $('#pSkipBtn'); if (sk) sk.classList.add('hidden');
    this.mode = 'controls'; this.controlEl = null; this.timelineScrub = this.current;
    this.holdDir = null; this.holdCount = 0;
    this.seasonId = this.post.selectedSeasonId || this.post.id;
    this.seasonTitle = this.post.selectedSeasonTitle || ((this.post.type === 't') ? 'Season' : (this.post.title || ''));
    this.seasonList = (this.post.seasons || []).slice();

    $('#player').classList.remove('hidden');
    $('#player').classList.remove('paused');
    $('#epDrawer').classList.add('hidden');
    $('#pModal').classList.add('hidden');
    $('#upNext').classList.add('hidden');
    const un = $('#unRing'); if (un) un.classList.remove('done');

    $('#pTitle').textContent = this.post.title || '';
    this.updateSubLine();
    this.updateChips();
    const st = $('#subtitle'); if (st) st.style.fontSize = this.subSize + 'px';
    this.showControls(2);
    this.loading(true, 'Starting stream…');
    this.setupSubtitles();
    this.startStream();
    this.startStillWatch();
  },

  updateSubLine: function(){
    const ep = this.episode || {};
    const s = this.server || {};
    const epName = ep.name || ('Episode ' + (ep.number || '?'));
    const season = this.seasonTitle || this.post.title || '';
    const audio = this.audioLabel();
    const line = (season && season !== this.post.title ? season + ' · ' : '') + epName + '  ·  ' + audio;
    const el = $('#pSub'); if (el) el.textContent = line;
  },

  audioLabel: function(){
    try {
      if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length) {
        const idx = this.hls.audioTrack >= 0 ? this.hls.audioTrack : 0;
        const t = this.hls.audioTracks[idx];
        if (t) return String(t.name || t.lang || 'Audio').replace(/^\d+\.\s*/, '');
      }
    } catch(e) {}
    return 'Audio';
  },

  updateChips: function(){
    const q = $('#pQuality');
    if (q) q.textContent = this.hls ? (this.qualityLabel || 'Auto') : 'Auto';
    const a = $('#pAudio'); if (a) a.textContent = this.audioLabel();
  },

  startStream: function(){
    const url = Data.hlsURL(this.stream.link);
    log('info', 'play ' + url);
    const saved = localStorage.getItem('neko.engine');
    const isTizen6 = /Tizen 6\.0/.test(navigator.userAgent);
    const useHTML = saved === 'html5' || (!saved && isTizen6) || !(window.webapis && webapis.avplay);
    log('info', 'player engine=' + (useHTML ? 'html5' : 'avplay'));
    if (useHTML) this.startHTML(url); else this.startAV(url);
  },

  startHTML: function(url){
    const self = this;
    document.body.classList.remove('avplay');
    const wrap = $('#videoWrap');
    wrap.innerHTML = '';
    const v = document.createElement('video');
    v.playsInline = true; v.autoplay = true; v.controls = false;
    wrap.appendChild(v);
    this.video = v;
    v.addEventListener('loadedmetadata', function(){
      if (self.video !== v) return;
      self.duration = (v.duration || 0) * 1000;
      if (self.startTime > 5000) { try { v.currentTime = self.startTime / 1000; } catch(e) {} }
      self.paint(true);
    });
    v.addEventListener('timeupdate', function(){ if (self.video !== v) return; self.current = (v.currentTime || 0) * 1000; self.paint(); });
    v.addEventListener('play', function(){ if (self.video !== v) return; self.playing = true; self.updatePlayState(); self.loading(false); self.startStillWatch(); });
    v.addEventListener('pause', function(){ if (self.video !== v) return; self.playing = false; self.updatePlayState(); self.startStillWatch(); });
    v.addEventListener('waiting', function(){ if (self.video !== v) return; self.loading(true, 'Buffering…'); self.startBufferWatch(); });
    v.addEventListener('playing', function(){ if (self.video !== v) return; self.loading(false); self.playing = true; self.updatePlayState(); });
    v.addEventListener('ended', function(){ if (self.video !== v) return; self.finished(); });
    v.addEventListener('error', function(){ if (self.video !== v) return; self.fail('Video error'); });
    if (window.Hls && Hls.isSupported()) {
      const q = parseInt(localStorage.getItem('neko.quality') || '1080', 10);
      const hls = new Hls({maxBufferLength: 30, maxMaxBufferLength: 60, enableWorker: false, subtitleDisplay: false});
      this.hls = hls;
      hls.loadSource(url); hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, function(){
        if (self.hls !== hls) return;
        if (q > 0 && self.hls.levels && self.hls.levels.length) {
          let idx = -1;
          for (let i=0;i<self.hls.levels.length;i++) {
            const h = self.hls.levels[i].height || 0;
            if (h <= q && (idx < 0 || h > (self.hls.levels[idx].height || 0))) idx = i;
          }
          if (idx >= 0) { try { self.hls.currentLevel = idx; } catch(e) {} }
        }
        self.updateChips();
        v.play().catch(function(){});
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, function(){ if (self.hls !== hls) return; self.updateChips(); self.updateSubLine(); });
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, function(){ if (self.hls !== hls) return; self.updateChips(); self.updateSubLine(); });
      hls.on(Hls.Events.LEVEL_SWITCHED, function(ev, data){
        if (self.hls !== hls) return;
        try {
          const lv = self.hls.levels[data.level];
          if (lv && lv.height) { self.qualityLabel = lv.height + 'p'; self.updateChips(); }
        } catch(e) {}
      });
      hls.on(Hls.Events.ERROR, function(ev, data){ if (self.hls !== hls) return; if (data && data.fatal) self.fail('HLS error: ' + data.type); });
    } else {
      v.src = url; v.play().catch(function(){});
    }
    this.playing = true;
    this.startTicks();
    this.updatePlayState();
  },

  startAV: function(url){
    const self = this;
    try {
      document.body.classList.add('avplay');
      this.av = webapis.avplay;
      try { this.av.stop(); } catch(e) {}
      try { this.av.close(); } catch(e) {}
      this.av.open(url);
      this.av.setDisplayRect(0, 0, 1920, 1080);
      this.av.setListener({
        onbufferingstart: function(){ self.loading(true, 'Buffering…'); self.startBufferWatch(); },
        onbufferingprogress: function(p){ const t = $('#pLoadingText'); if (t) t.textContent = 'Buffering ' + p + '%'; },
        onbufferingcomplete: function(){ self.loading(false); },
        oncurrentplaytime: function(ms){ self.current = ms; self.paint(); },
        onstreamcompleted: function(){ self.finished(); },
        onerror: function(e){ self.fail('Playback error: ' + e); }
      });
      this.av.prepareAsync(function(){
        try {
          if (self.startTime > 5000) { try { self.av.seekTo(self.startTime); } catch(e) {} }
          self.av.play();
          self.playing = true;
          self.duration = self.av.getTotalTime ? self.av.getTotalTime() : 0;
          self.loading(false);
          self.startTicks();
          self.updatePlayState();
        } catch(e) { self.fail('AVPlay play failed: ' + e); }
      }, function(e){ self.fail('AVPlay prepare failed: ' + e); });
    } catch (e) { this.fail('AVPlay setup failed: ' + e); }
  },

  stopEngines: function(){
    clearInterval(this.tickTimer); clearInterval(this.saveTimer);
    clearTimeout(this.hideTimer); clearTimeout(this.loadTimer); clearTimeout(this.bufferTimer);
    clearInterval(this.upNextTimer); clearTimeout(this.stillTimer); clearTimeout(this.stillExitTimer);
    clearTimeout(this.feedbackTimer); clearTimeout(this.holdTimer);
    const oldAv = this.av; this.av = null;
    if (oldAv) { try { oldAv.stop(); } catch(e) {} try { oldAv.close(); } catch(e) {} }
    const oldHls = this.hls; this.hls = null;
    if (oldHls) { try { oldHls.destroy(); } catch(e) {} }
    const oldVideo = this.video; this.video = null;
    if (oldVideo) { try { oldVideo.pause(); oldVideo.removeAttribute('src'); oldVideo.load(); } catch(e) {} }
    $('#videoWrap').innerHTML = '';
    document.body.classList.remove('avplay');
  },

  startTicks: function(){
    const self = this;
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(function(){ self.tick(); }, 250);
    clearInterval(this.saveTimer);
    this.saveTimer = setInterval(function(){ self.persist(); }, 5000);
  },

  tick: function(){
    if (!this.active) return;
    if (this.av && this.av.getCurrentTime) {
      try { this.current = this.av.getCurrentTime() || this.current; } catch(e) {}
      try { this.duration = this.av.getTotalTime() || this.duration; } catch(e) {}
    }
    this.paint();
    this.paintSubs();
    this.updateSkip();
    this.checkUpNext();
    this.paintUpNext();
  },

  paint: function(force){
    const now = Date.now();
    if (!force && now - this.lastPaint < 250) return;
    this.lastPaint = now;
    const d = this.duration || 0;
    const c = (this.mode === 'timeline') ? this.timelineScrub : (this.current || 0);
    const pct = d > 0 ? Math.min(100, c / d * 100) : 0;
    const fill = $('#pFill'); if (fill) fill.style.width = pct + '%';
    const knob = $('#pKnob'); if (knob) knob.style.left = pct + '%';
    const cur = $('#pCur'); if (cur) cur.textContent = fmtClock(c);
    const rem = $('#pRemain'); if (rem) rem.textContent = '−' + fmtClock(Math.max(0, d - c));
    const buf = $('#pBuffer');
    if (buf) {
      let b = 0;
      try { if (this.video && this.video.buffered && this.video.buffered.length && d > 0) b = this.video.buffered.end(this.video.buffered.length - 1) * 1000; } catch(e) {}
      buf.style.width = (b > 0 ? Math.min(100, b / d * 100) : 0) + '%';
    }
    const resume = $('#pResume');
    if (resume && this.post) {
      const p = getProgress(this.post.id);
      if (p && p.time > 5000 && d > 0 && Math.abs(p.time - this.current) > 15000) {
        resume.style.display = 'block';
        resume.style.left = Math.min(100, p.time / d * 100) + '%';
      } else {
        resume.style.display = 'none';
      }
    }
  },

  paintSubs: function(){
    const el = $('#subtitle'); if (!el) return;
    if (!this.subs.length || !this.subOn || this.subIndex < 0) { el.textContent = ''; return; }
    const t = (this.current / 1000) + this.subSync;
    let s = '';
    for (let i=0;i<this.subs.length;i++) {
      if (t >= this.subs[i].start && t <= this.subs[i].end) { s = this.subs[i].text; break; }
    }
    el.textContent = s;
    el.classList.toggle('bg', !!this.subBg);
  },

  updateSkip: function(){
    const b = $('#pSkipBtn');
    if (!b) return;
    const intro = this.intro;
    const show = intro && this.current >= intro.start * 1000 && this.current < (intro.end - 1) * 1000 && !this.introSkipped;
    b.classList.toggle('hidden', !show);
    if (!show && this.controlEl === b) this.focusControl(2);
  },

  skipIntro: function(){
    if (!this.intro) return;
    this.introSkipped = true;
    this.seekTo(this.intro.end * 1000 + 300);
    this.updateSkip();
    toast('Skipped intro');
    if (this.mode === 'controls') this.showControls(2);
  },

  updatePlayState: function(){
    const paused = this.av ? !this.playing : (this.video ? this.video.paused : true);
    $('#player').classList.toggle('paused', paused);
    const icon = $('#pToggleIcon');
    if (icon) icon.outerHTML = paused ? playSVG() : pauseSVG();
  },

  toggle: function(){
    if (this.av) {
      try {
        if (this.playing) { this.av.pause(); this.playing = false; }
        else { this.av.play(); this.playing = true; }
      } catch(e) {}
    } else if (this.video) {
      if (this.video.paused) { this.video.play(); this.playing = true; }
      else { this.video.pause(); this.playing = false; }
    }
    this.updatePlayState();
    this.showControls(2);
    this.startStillWatch();
  },

  seekTo: function(t){
    t = Math.max(0, Math.min(this.duration ? this.duration - 1000 : t, t));
    if (this.av && this.av.seekTo) { try { this.av.seekTo(t); } catch(e) {} }
    else if (this.video) { try { this.video.currentTime = t / 1000; } catch(e) {} }
    this.current = t; this.paint(true); this.updateSkip();
  },

  seekBy: function(delta){
    const t = Math.max(0, Math.min(this.duration ? this.duration - 1000 : this.current + delta, this.current + delta));
    this.seekTo(t);
    this.feedback(delta, t);
    if (this.mode === 'controls') this.showControls(2);
  },

  feedback: function(delta, t){
    const el = $('#pFeedback'); if (!el) return;
    const main = delta < 0 ? '« ' + Math.abs(delta/1000) + 's' : Math.abs(delta/1000) + 's »';
    el.innerHTML = '<div class="fb-main">' + esc(main) + '</div><div class="fb-time">' + esc(fmtClock(t) + ' / ' + fmtClock(this.duration)) + '</div>';
    el.classList.add('show');
    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(function(){ el.classList.remove('show'); }, 700);
  },

  handleKey: function(e){
    const k = e.keyCode;
    if (k === 10009 || k === 8 || e.key === 'GoBack') {
      e.preventDefault();
      if (this.mode === 'drawer') { this.closeDrawer(); return; }
      if (this.mode === 'modal') { this.closePModal(); return; }
      this.close(); return;
    }
    if (k === 415 || k === 19 || k === 179) { e.preventDefault(); this.toggle(); return; }
    if (k === 412 || e.key === 'MediaRewind') { e.preventDefault(); this.seekBy(-10000); return; }
    if (k === 413 || e.key === 'MediaFastForward') { e.preventDefault(); this.seekBy(10000); return; }
    if (k === 403) { e.preventDefault(); this.toggleSubs(); return; }
    if (k === 404) { e.preventDefault(); this.playNext(); return; }
    if (e.key === 'ChannelUp' || k === 427) { e.preventDefault(); this.playNext(); return; }
    if (e.key === 'ChannelDown' || k === 428) { e.preventDefault(); this.playPrev(); return; }
    if (e.key === 'Info' || k === 457) { e.preventDefault(); this.openInfo(); return; }
    if (this.upNextShown) {
      if (k === 13) { e.preventDefault(); this.activateUpNext(); return; }
      if (k === 37 || k === 39) { e.preventDefault(); this.focusUpNext(k === 37 ? -1 : 1); this.pauseUpNext(5); return; }
      if (k === 38 || k === 40) { e.preventDefault(); this.focusUpNext(0); this.pauseUpNext(5); return; }
      this.pauseUpNext(5);
      return;
    }

    if (this.mode === 'drawer') { this.drawerKey(k, e); return; }
    if (this.mode === 'modal') { this.modalKey(k, e); return; }

    if (this.mode === 'timeline') {
      if (k === 37) { e.preventDefault(); this.scrubTimeline(-1); return; }
      if (k === 39) { e.preventDefault(); this.scrubTimeline(1); return; }
      if (k === 13) { e.preventDefault(); this.commitTimeline(); return; }
      if (k === 38 || k === 40) { e.preventDefault(); this.showControls(2); return; }
      return;
    }

    if (this.mode === 'controls') {
      if (k === 37) { e.preventDefault(); this.moveControl(-1); return; }
      if (k === 39) { e.preventDefault(); this.moveControl(1); return; }
      if (k === 13) { e.preventDefault(); this.activateControl(); return; }
      if (k === 38) { e.preventDefault(); this.focusTimeline(); return; }
      if (k === 40) { e.preventDefault(); this.hideControls(); return; }
      return;
    }

    if (k === 37 || k === 39) { e.preventDefault(); this.queueSeek(k === 37 ? -1 : 1); return; }
    if (k === 38 || k === 40) { e.preventDefault(); this.showControls(2); return; }
    if (k === 13) { e.preventDefault(); this.toggle(); return; }
    this.showControls(2);
  },

  handleKeyUp: function(e){
    if (e.keyCode === 37 || e.keyCode === 39) this.commitSeek();
  },

  queueSeek: function(dir){
    if (this.holdDir !== dir) { this.holdDir = dir; this.holdCount = 0; this.holdTarget = this.current; }
    this.holdCount++;
    let step = 10000;
    if (this.holdCount >= 6) step = 60000;
    else if (this.holdCount >= 3) step = 30000;
    this.holdTarget = Math.max(0, Math.min(this.duration ? this.duration - 1000 : this.holdTarget + dir*step, this.holdTarget + dir*step));
    this.feedback(dir*step, this.holdTarget);
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(this.commitSeek.bind(this), 650);
  },

  commitSeek: function(){
    clearTimeout(this.holdTimer); this.holdTimer = null;
    if (this.holdDir !== null) { this.seekTo(this.holdTarget); this.holdDir = null; }
  },

  showControls: function(index){
    this.mode = 'controls';
    $('#playerUI').classList.add('show');
    $('#player').classList.add('ui-visible');
    $('#pTimeline').classList.remove('focused');
    this.focusControl(index == null ? 2 : index);
    this.resetHide();
  },

  hideControls: function(){
    this.mode = 'hidden';
    $('#playerUI').classList.remove('show');
    $('#player').classList.remove('ui-visible');
    this.clearControlFocus();
    $('#pTimeline').classList.remove('focused');
    clearTimeout(this.hideTimer);
  },

  resetHide: function(){
    const self = this;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(function(){ if (self.active && self.playing && self.mode === 'controls') self.hideControls(); }, 4000);
  },

  controlButtons: function(){
    return $$('.p-control').filter(function(b){ return !b.classList.contains('hidden') && b.offsetWidth > 0; });
  },

  focusControl: function(index){
    const list = this.controlButtons();
    if (!list.length) return;
    this.clearControlFocus();
    const i = Math.max(0, Math.min(list.length - 1, index));
    this.controlEl = list[i];
    this.controlEl.classList.add('focused');
  },

  clearControlFocus: function(){
    if (this.controlEl) this.controlEl.classList.remove('focused');
    this.controlEl = null;
  },

  moveControl: function(dir){
    const list = this.controlButtons();
    if (!list.length) return;
    let i = list.indexOf(this.controlEl);
    if (i < 0) i = 0;
    this.focusControl(i + dir);
  },

  activateControl: function(){
    if (!this.controlEl) { this.showControls(2); return; }
    this.controlEl.click();
  },

  focusTimeline: function(){
    this.mode = 'timeline';
    this.showControls(2);
    this.mode = 'timeline';
    this.clearControlFocus();
    this.timelineScrub = this.current;
    $('#pTimeline').classList.add('focused');
    this.paint(true);
    this.resetHide();
  },

  scrubTimeline: function(dir){
    const step = 10000;
    this.timelineScrub = Math.max(0, Math.min(this.duration ? this.duration - 1000 : this.timelineScrub + dir*step, this.timelineScrub + dir*step));
    this.feedback(dir*step, this.timelineScrub);
    this.paint(true);
    this.resetHide();
  },

  commitTimeline: function(){
    this.seekTo(this.timelineScrub);
    $('#pTimeline').classList.remove('focused');
    this.showControls(2);
  },

  openDrawer: function(){
    if (!this.episodes.length) { toast('No episodes available'); return; }
    this.mode = 'drawer';
    this.hideControls();
    this.mode = 'drawer';
    $('#epDrawer').classList.remove('hidden');
    this.renderDrawer();
  },

  closeDrawer: function(){
    $('#epDrawer').classList.add('hidden');
    this.drawerRow = null; this.drawerChip = null;
    this.showControls(2);
  },

  renderDrawer: function(){
    const self = this;
    const title = $('#epDrawerTitle');
    if (title) title.textContent = this.post.title || 'Episodes';
    const sub = $('#epDrawerSub');
    let seasonLabel = this.seasonTitle || '';
    for (let i=0;i<this.seasonList.length;i++) if (String(this.seasonList[i].id) === String(this.seasonId)) seasonLabel = this.seasonList[i].title || seasonLabel;
    if (!seasonLabel) seasonLabel = 'Season';
    if (sub) sub.textContent = seasonLabel + ' · ' + this.episodes.length + ' episodes';
    const chips = $('#epSeasons');
    if (chips) {
      let h = '';
      const list = this.seasonList.length ? this.seasonList : [{id:this.post.id, title:this.post.title || 'Season'}];
      for (let i=0;i<list.length;i++) {
        const s = list[i];
        h += '<button class="ep-season ' + (String(s.id) === String(this.seasonId) ? 'active' : '') + '" data-focusable data-season="' + esc(s.id) + '">' + esc(s.title || ('Season ' + (s.number || i+1))) + '</button>';
      }
      chips.innerHTML = h;
    }
    const rows = $('#epRows');
    if (rows) {
      const prog = getProgress(this.post.id);
      let h = '';
      for (let i=0;i<this.episodes.length;i++) {
        const ep = this.episodes[i];
        const cur = this.episode && String(ep.id) === String(this.episode.id);
        let pct = 0, meta = 'Not started';
        if (prog && String(prog.episodeId) === String(ep.id)) {
          pct = prog.duration ? Math.min(100, prog.time / prog.duration * 100) : 0;
          if (pct >= 90) meta = 'Watched';
          else if (pct > 0) meta = Math.round(pct) + '% · ' + Math.max(0, Math.round((prog.duration - prog.time)/60000)) + ' min left';
        }
        if (cur) meta = 'now playing';
        h += '<button class="ep-row ' + (cur ? 'current' : '') + '" data-focusable data-ep-row="' + i + '">' +
          '<span class="num">' + esc(ep.number || (i+1)) + '</span>' +
          '<span class="thumb"><img src="' + esc(img(ep.poster || this.post.poster)) + '" alt=""><span class="bar"><span style="width:' + pct + '%"></span></span></span>' +
          '<span class="copy"><span class="name">' + esc(ep.name || ('Episode ' + (ep.number || i+1))) + '</span><span class="meta">' + esc(meta) + '</span></span>' +
          '<span class="dur">' + esc(ep.info && ep.info.length ? ep.info[ep.info.length-1] : (this.post.runtime || '')) + '</span></button>';
      }
      rows.innerHTML = h;
    }
    const list = $$('.ep-row', $('#epRows'));
    let idx = 0;
    for (let i=0;i<list.length;i++) if (list[i].classList.contains('current')) { idx = i; break; }
    this.drawerMode = 'rows';
    this.focusDrawerRow(idx);
  },

  focusDrawerRow: function(index){
    const list = $$('.ep-row', $('#epRows'));
    if (!list.length) return;
    if (this.drawerRow) this.drawerRow.classList.remove('focused');
    const i = Math.max(0, Math.min(list.length - 1, index));
    this.drawerRow = list[i];
    this.drawerRow.classList.add('focused');
    try { this.drawerRow.scrollIntoView({block:'nearest'}); } catch(e) {}
  },

  focusDrawerChip: function(index){
    const list = $$('.ep-season', $('#epSeasons'));
    if (!list.length) return;
    if (this.drawerChip) this.drawerChip.classList.remove('focused');
    const i = Math.max(0, Math.min(list.length - 1, index));
    this.drawerChip = list[i];
    this.drawerChip.classList.add('focused');
    this.drawerMode = 'chips';
  },

  drawerKey: function(k, e){
    if (this.drawerMode === 'chips') {
      if (k === 37 || k === 39) {
        e.preventDefault();
        const list = $$('.ep-season', $('#epSeasons'));
        const i = list.indexOf(this.drawerChip);
        this.focusDrawerChip(i + (k === 37 ? -1 : 1));
        return;
      }
      if (k === 13) {
        e.preventDefault();
        if (this.drawerChip) this.selectSeason(this.drawerChip.getAttribute('data-season'));
        return;
      }
      if (k === 40) {
        e.preventDefault();
        this.drawerMode = 'rows';
        if (this.drawerChip) this.drawerChip.classList.remove('focused');
        this.focusDrawerRow(0);
        return;
      }
      return;
    }
    if (k === 38) {
      e.preventDefault();
      const list = $$('.ep-row', $('#epRows'));
      const i = list.indexOf(this.drawerRow);
      if (i <= 0) this.focusDrawerChip(0); else this.focusDrawerRow(i - 1);
      return;
    }
    if (k === 40) {
      e.preventDefault();
      const list = $$('.ep-row', $('#epRows'));
      this.focusDrawerRow(list.indexOf(this.drawerRow) + 1);
      return;
    }
    if (k === 13) {
      e.preventDefault();
      const list = $$('.ep-row', $('#epRows'));
      const i = list.indexOf(this.drawerRow);
      if (i >= 0) this.switchEpisode(this.episodes[i]);
      return;
    }
  },

  selectSeason: function(id){
    const self = this;
    if (String(id) === String(this.seasonId)) return;
    const chips = $$('.ep-season', $('#epSeasons'));
    for (let i=0;i<chips.length;i++) if (String(chips[i].getAttribute('data-season')) === String(id)) {
      for (let j=0;j<chips.length;j++) chips[j].classList.remove('active');
      chips[i].classList.add('active');
      break;
    }
    this.seasonId = id;
    for (let i=0;i<this.seasonList.length;i++) if (String(this.seasonList[i].id) === String(id)) this.seasonTitle = this.seasonList[i].title || this.seasonTitle;
    this.updateSubLine();
    Data.episodes(id).then(function(data){
      self.episodes = (data && data.list) ? data.list : [];
      self.renderDrawer();
    }).catch(function(e){ toast('Could not load season: ' + e.message); });
  },

  switchEpisode: function(ep){
    if (!ep) return;
    const self = this;
    this.closeDrawer();
    this.loading(true, 'Starting episode…');
    const server = {id:'mirror', name:'HLS'};
    Data.stream(this.post, ep).then(function(stream){
      self.open({post:self.post, episode:ep, server:server, stream:stream, startTime:0, episodes:self.episodes, onNext:self.onNext, onExit:self.onExit});
    }).catch(function(e){ self.fail('Could not switch episode: ' + e.message); });
  },

  playNext: function(){
    this.hideUpNext();
    const eps = this.episodes || [];
    let idx = -1;
    for (let i=0;i<eps.length;i++) if (this.episode && String(eps[i].id) === String(this.episode.id)) { idx = i; break; }
    if (idx >= 0 && idx < eps.length - 1) this.switchEpisode(eps[idx + 1]);
    else this.showEndCard();
  },

  playPrev: function(){
    this.hideUpNext();
    const eps = this.episodes || [];
    let idx = -1;
    for (let i=0;i<eps.length;i++) if (this.episode && String(eps[i].id) === String(this.episode.id)) { idx = i; break; }
    if (idx > 0) this.switchEpisode(eps[idx - 1]);
  },

  showEndCard: function(){
    this.openPModal('<h2>End of season</h2><p class="m-sub">You reached the last episode in this season.</p><div class="p-modal-actions"><button class="btn primary" data-pmenu="back-details">Back to details</button><button class="btn ghost" data-pmenu="close">Close</button></div>');
  },

  checkUpNext: function(){
    if (this.upNextShown || this.upNextCancelled || !this.duration || this.mode === 'drawer' || this.mode === 'modal') return;
    if (this.duration - this.current <= 30000) this.showUpNext();
  },

  showUpNext: function(){
    const eps = this.episodes || [];
    let idx = -1;
    for (let i=0;i<eps.length;i++) if (this.episode && String(eps[i].id) === String(this.episode.id)) { idx = i; break; }
    const next = idx >= 0 ? eps[idx + 1] : null;
    this.next = next;
    this.upNextShown = true;
    this.upNextDeadline = Date.now() + 10000;
    const card = $('#upNext');
    if (card) card.classList.remove('hidden');
    const p = $('#unPoster'); if (p) p.src = img((next && next.poster) || this.post.poster);
    const t = $('#unTitle'); if (t) t.textContent = next ? (next.name || ('Episode ' + next.number)) : 'End of season';
    const c = $('#unCount'); if (c) c.textContent = next ? 'Playing in 10 seconds' : 'Last episode in this season';
    const sec = $('#unSeconds'); if (sec) sec.textContent = '10';
    const self = this;
    this.mode = 'upnext';
    this.clearControlFocus();
    this.focusUpNext(0);
    clearInterval(this.upNextTimer);
    this.upNextTimer = setInterval(function(){ self.tickUpNext(); }, 1000);
  },

  tickUpNext: function(){
    if (!this.upNextShown) return;
    const left = Math.max(0, Math.ceil((this.upNextDeadline - Date.now()) / 1000));
    const sec = $('#unSeconds'); if (sec) sec.textContent = String(left);
    const c = $('#unCount');
    if (c) c.textContent = left > 0 ? ('Playing in ' + left + ' second' + (left === 1 ? '' : 's')) : 'Starting next…';
    if (left <= 0) this.playNext();
  },

  upNextButtons: function(){
    return $$('#upNext [data-paction]').filter(function(b){ return b.offsetWidth > 0; });
  },

  focusUpNext: function(index){
    const list = this.upNextButtons();
    if (!list.length) return;
    for (let i=0;i<list.length;i++) list[i].classList.remove('focused');
    this.upNextIndex = Math.max(0, Math.min(list.length - 1, index));
    list[this.upNextIndex].classList.add('focused');
  },

  activateUpNext: function(){
    const list = this.upNextButtons();
    if (!list.length) { this.playNext(); return; }
    const b = list[Math.max(0, Math.min(list.length - 1, this.upNextIndex))];
    b.click();
  },

  pauseUpNext: function(seconds){
    if (!this.upNextShown) return;
    this.upNextDeadline += seconds * 1000;
    const c = $('#unCount'); if (c) c.textContent = 'Paused for ' + seconds + 's';
  },

  hideUpNext: function(){
    this.upNextShown = false;
    clearInterval(this.upNextTimer);
    const card = $('#upNext'); if (card) card.classList.add('hidden');
    $$('#upNext [data-paction]').forEach(function(b){ b.classList.remove('focused'); });
    if (this.mode === 'upnext') this.mode = 'controls';
  },

  cancelUpNext: function(){
    this.upNextCancelled = true;
    this.hideUpNext();
    this.showControls(2);
  },

  openAudioMenu: function(){
    let tracks = [];
    try { tracks = (this.hls && this.hls.audioTracks) ? this.hls.audioTracks : []; } catch(e) {}
    let h = '<h2>Audio</h2><p class="m-sub">Choose the audio language for this stream.</p>';
    if (!tracks.length) h += '<div class="subs-empty">No audio tracks reported by the stream.</div>';
    for (let i=0;i<tracks.length;i++) {
      const t = tracks[i];
      const active = this.hls && this.hls.audioTrack === i;
      h += '<div class="p-menu-row" data-focusable data-pmenu="audio:' + i + '"><span>' + esc(t.name || t.lang || ('Audio ' + (i+1))) + '</span><span class="val">' + (active ? '<span class="chk">●</span>' : '') + '</span></div>';
    }
    h += '<div class="p-modal-actions"><button class="btn ghost" data-focusable data-pmenu="close">Close</button></div>';
    this.openPModal(h);
  },

  openSubtitleMenu: function(){
    let tracks = '';
    tracks += '<div class="p-menu-row" data-focusable data-pmenu="subtitle:off"><span>Off</span><span class="val">' + (this.subIndex < 0 ? '<span class="chk">●</span>' : '') + '</span></div>';
    for (let i=0;i<this.subTracks.length;i++) {
      const t = this.subTracks[i];
      const label = t.label || t.lang || ('Track ' + (i+1));
      const code = t.lang ? String(t.lang).toUpperCase() : '';
      tracks += '<div class="p-menu-row" data-focusable data-pmenu="subtitle:' + i + '"><span>' + esc(label) + (code ? ' <span class="sub-code">' + esc(code) + '</span>' : '') + '</span><span class="val">' + (this.subIndex === i ? '<span class="chk">●</span>' : '') + '</span></div>';
    }
    if (!this.subTracks.length) tracks += '<div class="subs-empty">No subtitle tracks on this stream.</div>';
    let h = '<div class="p-modal-head"><h2>Subtitles</h2><p class="m-sub">Choose a track, then tune size, background and sync.</p></div>' +
      '<div class="p-modal-body"><div class="subs-grid">' +
      '<div class="subs-col"><div class="subs-section">Track</div><div class="subs-tracks">' + tracks + '</div></div>' +
      '<div class="subs-col"><div class="subs-section">Appearance</div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subsize:28"><span>Small</span><span class="val">28 px' + (this.subSize === 28 ? ' <span class="chk">●</span>' : '') + '</span></div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subsize:36"><span>Medium</span><span class="val">36 px' + (this.subSize === 36 ? ' <span class="chk">●</span>' : '') + '</span></div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subsize:44"><span>Large</span><span class="val">44 px' + (this.subSize === 44 ? ' <span class="chk">●</span>' : '') + '</span></div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subbg"><span>Background</span><span class="val">' + (this.subBg ? 'On' : 'Off') + '</span></div>' +
      '<div class="subs-section">Sync</div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subsync:-0.5"><span>Earlier</span><span class="val">−0.5s · ' + this.subSync.toFixed(1) + 's</span></div>' +
      '<div class="p-menu-row" data-focusable data-pmenu="subsync:0.5"><span>Later</span><span class="val">+0.5s · ' + this.subSync.toFixed(1) + 's</span></div>' +
      '</div></div></div>' +
      '<div class="p-modal-actions"><button class="btn ghost" data-focusable data-pmenu="close">Close</button></div>';
    this.openPModal(h, 'subs');
  },

  openQualityMenu: function(){
    const q = localStorage.getItem ? localStorage.getItem('neko.quality') : '1080';
    const opts = [['auto','Auto'],['1080','1080p'],['720','720p'],['480','480p']];
    let h = '<h2>Quality</h2><p class="m-sub">Choose a maximum resolution.</p>';
    for (let i=0;i<opts.length;i++) {
      h += '<div class="p-menu-row" data-focusable data-pmenu="quality:' + opts[i][0] + '"><span>' + opts[i][1] + '</span><span class="val">' + ((localStorage.getItem('neko.quality') || '1080') === opts[i][0] ? '<span class="chk">●</span>' : '') + '</span></div>';
    }
    h += '<div class="p-modal-actions"><button class="btn ghost" data-focusable data-pmenu="close">Close</button></div>';
    this.openPModal(h);
  },

  openInfo: function(){
    this.openPModal('<h2>' + esc(this.post.title || '') + '</h2><p class="m-sub">' + esc(this.episode.name || '') + ' · ' + esc(this.audioLabel()) + ' · ' + esc(this.qualityLabel || 'Auto') + '</p><p style="font-size:19px;line-height:1.5;color:#c9cdd6">' + esc(this.post.overview || '') + '</p><div class="p-modal-actions"><button class="btn ghost" data-focusable data-pmenu="close">Close</button></div>');
  },

  openPModal: function(html, cls){
    this.modalReturn = this.mode;
    this.mode = 'modal';
    $('#pModalCard').className = 'p-modal-card' + (cls ? ' ' + cls : '');
    $('#pModalCard').innerHTML = html;
    $('#pModal').classList.remove('hidden');
    this.modalItems = $$('.p-menu-row, .p-modal-actions .btn', $('#pModalCard'));
    this.modalIndex = 0;
    this.focusModal(0);
  },

  closePModal: function(){
    $('#pModal').classList.add('hidden');
    this.mode = this.modalReturn || 'controls';
    if (this.mode === 'drawer') this.mode = 'controls';
    this.showControls(2);
  },

  focusModal: function(index){
    if (!this.modalItems.length) return;
    for (let i=0;i<this.modalItems.length;i++) this.modalItems[i].classList.remove('focused');
    this.modalIndex = Math.max(0, Math.min(this.modalItems.length - 1, index));
    this.modalItems[this.modalIndex].classList.add('focused');
    try { this.modalItems[this.modalIndex].scrollIntoView({block:'nearest'}); } catch(e) {}
  },

  modalKey: function(k, e){
    if (k === 38) { e.preventDefault(); this.focusModal(this.modalIndex - 1); return; }
    if (k === 40) { e.preventDefault(); this.focusModal(this.modalIndex + 1); return; }
    if (k === 13) { e.preventDefault(); if (this.modalItems[this.modalIndex]) this.modalItems[this.modalIndex].click(); return; }
  },

  menuAction: function(el){
    const v = el.getAttribute('data-pmenu');
    if (!v) return;
    if (v === 'close') { this.closePModal(); return; }
    if (v === 'back-details') { this.close(); return; }
    if (v.indexOf('subtitle:') === 0) {
      const x = v.split(':')[1];
      if (x === 'off') this.setSubtitle(-1); else this.setSubtitle(parseInt(x,10));
      this.closePModal(); return;
    }
    if (v.indexOf('subsize:') === 0) { this.setSubSize(parseInt(v.split(':')[1],10)); this.openSubtitleMenu(); return; }
    if (v === 'subbg') { this.subBg = !this.subBg; localStorage.setItem('neko.subbg', this.subBg ? '1' : '0'); this.paintSubs(); this.openSubtitleMenu(); return; }
    if (v.indexOf('subsync:') === 0) { this.subSync += parseFloat(v.split(':')[1]); this.openSubtitleMenu(); return; }
    if (v.indexOf('quality:') === 0) { this.setQuality(v.split(':')[1]); this.closePModal(); return; }
    if (v.indexOf('audio:') === 0) {
      const idx = parseInt(v.slice(6), 10);
      if (this.hls && this.hls.audioTracks && idx >= 0 && idx < this.hls.audioTracks.length) {
        try { this.hls.audioTrack = idx; } catch(e) {}
        this.updateChips(); this.updateSubLine();
      }
      this.closePModal();
      return;
    }
    if (v === 'retry') { this.closePModal(); this.retry(); return; }
    if (v === 'switch-server') { this.closePModal(); this.openAudioMenu(); return; }
    if (v === 'cancel') { this.closePModal(); this.close(); return; }
    if (v === 'continue') { this.closePModal(); this.startStillWatch(); return; }
    if (v === 'exit') { this.closePModal(); this.close(); return; }
  },

  setSubtitle: function(index){
    this.subIndex = index;
    this.subOn = index >= 0;
    if (index < 0) { const el = $('#subtitle'); if (el) el.textContent = ''; return; }
    const t = this.subTracks[index];
    if (!t || !t.file) { this.subIndex = -1; return; }
    const self = this;
    fetch(Data.subtitleURL(t.file)).then(function(r){ return r.text(); }).then(function(text){
      self.subs = self.parseSubs(text);
      self.paintSubs();
    }).catch(function(e){ log('warn', 'subtitle load failed: ' + e); });
  },

  setupSubtitles: function(){
    this.subs = [];
    let idx = -1;
    for (let i=0;i<this.subTracks.length;i++) {
      const s = this.subTracks[i];
      if (s && s.file && String(s.lang || '').toUpperCase() !== 'OFF') { idx = i; break; }
    }
    this.setSubtitle(idx);
  },

  setSubSize: function(size){
    this.subSize = size || 36;
    localStorage.setItem('neko.subsize', String(this.subSize));
    const el = $('#subtitle'); if (el) el.style.fontSize = this.subSize + 'px';
  },

  setQuality: function(q){
    localStorage.setItem('neko.quality', q);
    if (!this.hls) { toast('AVPlay chooses quality automatically'); return; }
    if (q === 'auto') { this.hls.currentLevel = -1; this.qualityLabel = 'Auto'; }
    else {
      const target = parseInt(q, 10);
      let idx = -1;
      for (let i=0;i<this.hls.levels.length;i++) {
        const h = this.hls.levels[i].height || 0;
        if (h <= target && (idx < 0 || h > (this.hls.levels[idx].height || 0))) idx = i;
      }
      if (idx >= 0) this.hls.currentLevel = idx;
      this.qualityLabel = target + 'p';
    }
    this.updateChips();
  },

  toggleSubs: function(){
    if (this.subOn) { this.subOn = false; const el = $('#subtitle'); if (el) el.textContent = ''; }
    else { this.subOn = true; this.setSubtitle(this.subIndex >= 0 ? this.subIndex : 0); }
    toast(this.subOn ? 'Subtitles on' : 'Subtitles off');
  },

  loading: function(show, text){
    const el = $('#pLoading');
    if (!el) return;
    if (!show) { el.classList.add('hidden'); el.classList.remove('error'); clearTimeout(this.loadTimer); clearTimeout(this.bufferTimer); return; }
    el.classList.remove('hidden'); el.classList.remove('error');
    const t = $('#pLoadingText'); if (t) t.textContent = text || 'Starting stream…';
    const a = $('#pLoadingActions'); if (a) a.classList.add('hidden');
    clearTimeout(this.loadTimer);
    this.loadTimer = setTimeout(function(){
      const tx = $('#pLoadingText'); if (tx) tx.textContent = 'Taking longer than usual';
      const ac = $('#pLoadingActions'); if (ac) ac.classList.remove('hidden');
    }, 6000);
  },

  startBufferWatch: function(){
    const self = this;
    clearTimeout(this.bufferTimer);
    this.bufferTimer = setTimeout(function(){
      const tx = $('#pLoadingText'); if (tx) tx.textContent = 'Slow stream';
      const ac = $('#pLoadingActions'); if (ac) ac.classList.remove('hidden');
    }, 8000);
  },

  fail: function(msg){
    log('error', msg);
    this.loading(false);
    this.openPModal('<h2>Playback error</h2><p class="m-sub">' + esc(msg) + '</p><div class="p-modal-actions"><button class="btn primary" data-focusable data-pmenu="retry">Retry</button><button class="btn ghost" data-focusable data-pmenu="switch-server">Choose audio</button><button class="btn ghost" data-focusable data-pmenu="back-details">Back</button></div><details style="margin-top:16px;color:#9aa0ad"><summary>Details</summary><p>' + esc(msg) + '</p></details>');
  },

  retry: function(){
    if (!this.lastOpts) { this.close(); return; }
    const o = this.lastOpts;
    o.startTime = this.current;
    this.open(o);
  },

  startStillWatch: function(){
    const self = this;
    clearTimeout(this.stillTimer); clearTimeout(this.stillExitTimer);
    if (!this.active || this.playing) return;
    this.stillTimer = setTimeout(function(){
      if (!self.active || self.playing) return;
      self.openPModal('<h2>Still watching?</h2><p class="m-sub">Playback is paused. Continuing in 60 seconds.</p><div class="p-modal-actions"><button class="btn primary" data-focusable data-pmenu="continue">Continue</button><button class="btn ghost" data-focusable data-pmenu="exit">Exit</button></div>');
      self.stillExitTimer = setTimeout(function(){ if (self.active) self.close(); }, 60000);
    }, 30*60*1000);
  },

  finished: function(){
    this.persist();
    if (this.next || (this.episodes && this.episodes.length)) {
      this.showUpNext();
    } else {
      this.showEndCard();
    }
  },

  persist: function(){
    if (!this.post || !this.episode || !this.server) return;
    if (this.current > 5000) {
      const savePost = Object.assign({}, this.post, {selectedSeasonId: this.seasonId, selectedSeasonTitle: this.seasonTitle});
      saveProgress(savePost, this.episode, this.server, this.current, this.duration);
      try {
        const p = progressAll();
        if (p[this.post.id]) { p[this.post.id].watched = this.duration > 0 && this.current / this.duration >= 0.9; localStorage.setItem(LS.progress, JSON.stringify(p)); }
      } catch(e) {}
    }
  },

  close: function(){
    this.persist();
    this.active = false;
    this.stopEngines();
    clearTimeout(this.hideTimer); clearTimeout(this.feedbackTimer);
    $('#player').classList.add('hidden');
    $('#player').classList.remove('paused');
    $('#playerUI').classList.remove('show');
    $('#epDrawer').classList.add('hidden');
    $('#pModal').classList.add('hidden');
    $('#upNext').classList.add('hidden');
    $('#subtitle').textContent = '';
    this.mode = 'hidden'; this.controlsActive = false;
    if (window.Nav) Nav.invalidate();
    const f = this.onExit; this.onExit = null;
    if (f) f();
  },

  parseSubs: function(text){
    text = text.replace(/\r/g, '');
    if (/\[Script Info\]/i.test(text) || /^Dialogue:/m.test(text)) {
      const out = [];
      text.split('\n').forEach(function(line){
        if (!/^Dialogue:/i.test(line)) return;
        const parts = line.replace(/^Dialogue:\s*/i, '').split(',');
        if (parts.length < 10) return;
        const start = assTime(parts[1]), end = assTime(parts[2]);
        if (start == null || end == null) return;
        let txt = parts.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\n/gi, '\n');
        if (txt.trim()) out.push({start:start, end:end, text:txt.trim()});
      });
      return out;
    }
    if (!/^WEBVTT/.test(text)) {
      const blocks = text.split(/\n\n+/);
      const out = [];
      blocks.forEach(function(b){
        const lines = b.split('\n');
        const tm = lines.find(function(l){ return /\d\d:\d\d:\d\d[,.]\d\d\d\s*-->/.test(l); });
        if (!tm) return;
        const m = tm.match(/(\d\d):(\d\d):(\d\d)[,.](\d\d\d)\s*-->\s*(\d\d):(\d\d):(\d\d)[,.](\d\d\d)/);
        if (!m) return;
        const start = (+m[1])*3600 + (+m[2])*60 + (+m[3]) + (+m[4])/1000;
        const end = (+m[5])*3600 + (+m[6])*60 + (+m[7]) + (+m[8])/1000;
        out.push({start:start, end:end, text:lines.slice(lines.indexOf(tm)+1).join('\n').replace(/<[^>]+>/g,'').replace(/\{[^}]*\}/g,'')});
      });
      return out;
    }
    const lines = text.split('\n');
    const out = []; let cur = null;
    for (let i=0;i<lines.length;i++) {
      const l = lines[i];
      const m = l.match(/(\d\d):(\d\d):(\d\d)[.,](\d\d\d)\s*-->\s*(\d\d):(\d\d):(\d\d)[.,](\d\d\d)/);
      if (m) {
        if (cur) out.push(cur);
        cur = {start:(+m[1])*3600+(+m[2])*60+(+m[3])+(+m[4])/1000, end:(+m[5])*3600+(+m[6])*60+(+m[7])+(+m[8])/1000, text:''};
      } else if (cur && l.trim() && !/^(NOTE|STYLE|REGION)/.test(l)) {
        cur.text += (cur.text ? '\n' : '') + l.replace(/<[^>]+>/g,'').replace(/\{[^}]*\}/g,'');
      }
    }
    if (cur) out.push(cur);
    return out;
  }
};

document.addEventListener('keyup', function(e){ if (Player.active) Player.handleKeyUp(e); });
document.addEventListener('click', function(e){
  const t = e.target.closest ? e.target.closest('[data-pmenu]') : null;
  if (t) { Player.menuAction(t); return; }
  const s = e.target.closest ? e.target.closest('[data-season]') : null;
  if (s) { Player.selectSeason(s.getAttribute('data-season')); return; }
  const r = e.target.closest ? e.target.closest('[data-ep-row]') : null;
  if (r) { const i = parseInt(r.getAttribute('data-ep-row'), 10) || 0; if (Player.episodes[i]) Player.switchEpisode(Player.episodes[i]); }
});
