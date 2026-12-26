/* DillDoe store UI: theme picker, theme music, bubbles, hero carousel, shelves and ad dock. */
(function () {
  'use strict';

  var THEME_KEY = 'dilldoe-theme';
  var MUSIC_KEY = 'dilldoe-music-muted';
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var THEMES = {
    frutiger: { label: 'Frutiger Aero', sub: 'Lagoon glass & bubbles', chrome: '#075a8a', bubbles: { highlight: '255, 255, 255', mid: '0, 210, 255', edge: '0, 100, 220' } },
    pink: { label: 'Pink & Green Aero', sub: 'Blossoms, pink glass & green', chrome: '#ffd9ea', bubbles: { highlight: '255, 235, 245', mid: '255, 120, 185', edge: '60, 210, 110' } },
    ps2: { label: 'Retro PS2', sub: 'Boot-screen midnight blue', chrome: '#041238', bubbles: null },
    dark: { label: 'Xbox 360', sub: 'Glossy black & green glow', chrome: '#050805', bubbles: null },
    flesh: { label: 'Flesh', sub: 'Wet skin & raw meat', chrome: '#1c0204', bubbles: null },
    hub: { label: 'The Hub', sub: 'Black, orange & lowercase', chrome: '#000000', bubbles: null },
    weezer: { label: 'Weezer Blue', sub: 'Flat blue & Rockwell serif', chrome: '#189bcc', bubbles: null },
    modern: { label: 'Modern', sub: 'Clean white & calm air', chrome: '#f4f6f9', bubbles: null },
    cardboard: { label: 'Cardboard', sub: 'Rust roof & hard shadows', chrome: '#1c1008', bubbles: null }
  };
  var DEFAULT_THEME = 'frutiger';
  var root = document.documentElement;
  var activeTheme = THEMES[root.getAttribute('data-theme')] ? root.getAttribute('data-theme') : DEFAULT_THEME;

  /* ---------- Theme picker ---------- */
  var themeBtn = document.getElementById('themeBtn');
  var themeDropdown = document.getElementById('themeDropdown');
  var themeLabel = document.getElementById('themeLabel');
  var themeOptions = themeDropdown ? Array.prototype.slice.call(themeDropdown.querySelectorAll('[data-theme-option]')) : [];

  function closeThemeMenu(returnFocus) {
    if (!themeDropdown || !themeBtn) return;
    themeDropdown.classList.remove('open');
    themeBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) themeBtn.focus();
  }

  function applyTheme(name, remember) {
    if (!THEMES[name]) name = DEFAULT_THEME;
    activeTheme = name;
    root.setAttribute('data-theme', name);
    if (themeLabel) themeLabel.textContent = THEMES[name].label;
    themeOptions.forEach(function (option) {
      var active = option.getAttribute('data-theme-option') === name;
      option.classList.toggle('active', active);
      option.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    var chrome = document.querySelector('meta[name="theme-color"]');
    if (chrome) chrome.setAttribute('content', THEMES[name].chrome);
    if (remember) {
      try { localStorage.setItem(THEME_KEY, name); } catch (error) { /* Storage is optional. */ }
      document.dispatchEvent(new CustomEvent('dilldoe-theme-change', { detail: { theme: name } }));
    }
    syncThemeMusic();
    syncBubbles();
  }

  if (themeBtn && themeDropdown) {
    themeBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      var open = themeDropdown.classList.toggle('open');
      themeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    themeOptions.forEach(function (option) {
      option.addEventListener('click', function () {
        applyTheme(option.getAttribute('data-theme-option'), true);
        closeThemeMenu(true);
      });
    });
    themeDropdown.addEventListener('keydown', function (event) {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      var index = themeOptions.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') index = (index + 1) % themeOptions.length;
      else if (event.key === 'ArrowUp') index = (index - 1 + themeOptions.length) % themeOptions.length;
      else if (event.key === 'Home') index = 0;
      else index = themeOptions.length - 1;
      themeOptions[index].focus();
    });
    document.addEventListener('click', function (event) {
      if (!themeDropdown.contains(event.target) && !themeBtn.contains(event.target)) closeThemeMenu(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && themeDropdown.classList.contains('open')) closeThemeMenu(true);
    });
  }

  window.addEventListener('storage', function (event) {
    if (event.key === THEME_KEY && THEMES[event.newValue] && event.newValue !== activeTheme) applyTheme(event.newValue, false);
  });

  /* ---------- Theme music ---------- */
  var defaultMusic = document.getElementById('musicDefault');
  var weezerMusic = document.getElementById('musicWeezer');
  var frutigerMusic = document.getElementById('musicFrutiger');
  var allMusic = [defaultMusic, weezerMusic, frutigerMusic].filter(Boolean);
  var themeMusic = { frutiger: frutigerMusic, weezer: weezerMusic };
  var muteBtn = document.getElementById('musicMuteBtn');
  var muteIcon = document.getElementById('musicMuteIcon');
  var muteLabel = document.getElementById('musicMuteLabel');
  var musicMuted = false;
  try { musicMuted = localStorage.getItem(MUSIC_KEY) === '1'; } catch (error) { /* Storage is optional. */ }
  allMusic.forEach(function (track) { track.volume = 0.4; });

  function renderMusicMute() {
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', musicMuted ? 'true' : 'false');
    muteBtn.setAttribute('aria-label', musicMuted ? 'Unmute music' : 'Mute music');
    muteBtn.title = musicMuted ? 'Unmute music' : 'Mute music';
    if (muteIcon) muteIcon.textContent = musicMuted ? '🔇' : '🔊';
    if (muteLabel) muteLabel.textContent = musicMuted ? 'Muted' : 'Music';
  }

  function syncThemeMusic() {
    if (!allMusic.length) return;
    var wanted = themeMusic[activeTheme] || defaultMusic;
    allMusic.forEach(function (track) {
      if (track !== wanted || musicMuted) track.pause();
    });
    if (!wanted || musicMuted || !wanted.paused) return;
    var attempt = wanted.play();
    if (attempt && typeof attempt.catch === 'function') attempt.catch(function () { /* Autoplay waits for the first click. */ });
  }

  if (muteBtn) {
    muteBtn.addEventListener('click', function () {
      musicMuted = !musicMuted;
      try { localStorage.setItem(MUSIC_KEY, musicMuted ? '1' : '0'); } catch (error) { /* Storage is optional. */ }
      renderMusicMute();
      syncThemeMusic();
    });
  }
  renderMusicMute();

  /* ---------- Tiny aqua hover sound (Aero themes only, after first click) ---------- */
  var audioCtx = null;
  function unlockAudio() {
    try {
      if (!audioCtx) {
        var AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) audioCtx = new AudioContextClass();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    } catch (error) { /* Audio is optional. */ }
    syncThemeMusic();
  }
  document.addEventListener('pointerdown', unlockAudio, { passive: true });

  function playAquaSound() {
    if (!audioCtx || audioCtx.state !== 'running') return;
    if (activeTheme !== 'frutiger' && activeTheme !== 'pink') return;
    try {
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(900, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1700, audioCtx.currentTime + 0.06);
      gain.gain.setValueAtTime(0.035, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.07);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.07);
    } catch (error) { /* Audio is optional. */ }
  }
  document.addEventListener('mouseover', function (event) {
    var target = event.target.closest ? event.target.closest('.game-card, .capsule-card, .category-tile, .feature-item') : null;
    if (target && !target.contains(event.relatedTarget)) playAquaSound();
  });

  /* ---------- Floating bubbles (Frutiger Aero and Pink & Green) ---------- */
  var canvas = document.getElementById('bubbleCanvas');
  var bubbleCtx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  var bubbles = [];
  var bubbleFrame = null;

  function sizeBubbles() {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  function bubblesOn() {
    return !reducedMotion && !!bubbleCtx && (activeTheme === 'frutiger' || activeTheme === 'pink');
  }
  if (bubbleCtx) {
    for (var i = 0; i < 26; i++) {
      bubbles.push({
        x: Math.random(), y: Math.random(),
        radius: Math.random() * 15 + 5,
        vy: -(Math.random() * 0.65 + 0.22) / 1000,
        vx: (Math.random() - 0.5) * 0.25 / 1000,
        opacity: Math.random() * 0.4 + 0.22
      });
    }
    window.addEventListener('resize', sizeBubbles);
    sizeBubbles();
  }
  function drawBubbles(now) {
    bubbleFrame = null;
    if (!bubblesOn()) return;
    var w = canvas.width, h = canvas.height;
    bubbleCtx.clearRect(0, 0, w, h);
    var palette = THEMES[activeTheme].bubbles;
    var dt = Math.min(40, now - (drawBubbles.last || now));
    drawBubbles.last = now;
    bubbles.forEach(function (b) {
      b.y += b.vy * dt;
      b.x += b.vx * dt;
      if (b.y < -0.05) { b.y = 1.05; b.x = Math.random(); }
      if (b.x < -0.05) b.x = 1.05;
      if (b.x > 1.05) b.x = -0.05;
      var px = b.x * w, py = b.y * h, r = b.radius;
      bubbleCtx.beginPath();
      bubbleCtx.arc(px, py, r, 0, Math.PI * 2);
      var grad = bubbleCtx.createRadialGradient(px - r * 0.35, py - r * 0.35, r * 0.1, px, py, r);
      grad.addColorStop(0, 'rgba(' + palette.highlight + ', ' + (b.opacity + 0.35) + ')');
      grad.addColorStop(0.5, 'rgba(' + palette.mid + ', ' + (b.opacity * 0.4) + ')');
      grad.addColorStop(1, 'rgba(' + palette.edge + ', ' + (b.opacity * 0.65) + ')');
      bubbleCtx.fillStyle = grad;
      bubbleCtx.fill();
      bubbleCtx.lineWidth = 1.2;
      bubbleCtx.strokeStyle = 'rgba(' + palette.highlight + ', ' + (b.opacity * 0.9) + ')';
      bubbleCtx.stroke();
    });
    bubbleFrame = requestAnimationFrame(drawBubbles);
  }
  function syncBubbles() {
    if (!bubbleCtx) return;
    if (!bubblesOn()) {
      if (bubbleFrame) cancelAnimationFrame(bubbleFrame);
      bubbleFrame = null;
      bubbleCtx.clearRect(0, 0, canvas.width, canvas.height);
      drawBubbles.last = 0;
      return;
    }
    if (!bubbleFrame) bubbleFrame = requestAnimationFrame(drawBubbles);
  }

  /* ---------- Featured hero carousel (home page) ---------- */
  var slides = Array.prototype.slice.call(document.querySelectorAll('[data-hero-slide]'));
  var featureItems = Array.prototype.slice.call(document.querySelectorAll('[data-hero-to]'));
  var heroDots = Array.prototype.slice.call(document.querySelectorAll('[data-hero-dot]'));
  var heroRegion = document.querySelector('.home-hero');
  var heroStage = document.getElementById('heroStage');
  if (slides.length) {
    var current = Math.max(0, slides.findIndex(function (slide) { return slide.classList.contains('is-active'); }));
    var heroTimer = null;
    var heroHovered = false;
    var heroFocused = false;

    var stopHero = function () { if (heroTimer) { clearInterval(heroTimer); heroTimer = null; } };
    var startHero = function () {
      stopHero();
      if (reducedMotion || slides.length < 2 || heroHovered || heroFocused || document.hidden) return;
      heroTimer = setInterval(function () { showSlide(current + 1); }, 7000);
    };
    var showSlide = function (index) {
      current = (index + slides.length) % slides.length;
      slides.forEach(function (slide, i) {
        var active = i === current;
        slide.classList.toggle('is-active', active);
        slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      });
      featureItems.forEach(function (item, i) {
        var active = i === current;
        item.classList.toggle('is-active', active);
        if (active) item.setAttribute('aria-current', 'true'); else item.removeAttribute('aria-current');
      });
      heroDots.forEach(function (dot, i) {
        var active = i === current;
        dot.classList.toggle('is-active', active);
        dot.setAttribute('aria-current', active ? 'true' : 'false');
      });
      startHero();
    };

    featureItems.forEach(function (item) { item.addEventListener('click', function () { showSlide(Number(item.getAttribute('data-hero-to')) || 0); }); });
    heroDots.forEach(function (dot) { dot.addEventListener('click', function () { showSlide(Number(dot.getAttribute('data-hero-dot')) || 0); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-hero-prev]'), function (btn) { btn.addEventListener('click', function () { showSlide(current - 1); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-hero-next]'), function (btn) { btn.addEventListener('click', function () { showSlide(current + 1); }); });

    if (heroRegion) {
      heroRegion.addEventListener('mouseenter', function () { heroHovered = true; stopHero(); });
      heroRegion.addEventListener('mouseleave', function () { heroHovered = false; startHero(); });
      heroRegion.addEventListener('focusin', function () { heroFocused = true; stopHero(); });
      heroRegion.addEventListener('focusout', function (event) { if (!heroRegion.contains(event.relatedTarget)) { heroFocused = false; startHero(); } });
    }
    if (heroStage) {
      var touchX = null;
      heroStage.addEventListener('touchstart', function (event) { touchX = event.touches[0].clientX; }, { passive: true });
      heroStage.addEventListener('touchend', function (event) {
        if (touchX === null) return;
        var dx = event.changedTouches[0].clientX - touchX;
        touchX = null;
        if (Math.abs(dx) > 45) showSlide(current + (dx < 0 ? 1 : -1));
      }, { passive: true });
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) stopHero(); else startHero(); });
    showSlide(current);
  }

  /* ---------- Shelf arrows ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('[data-shelf]'), function (section) {
    var shelf = section.querySelector('.shelf');
    var prev = section.querySelector('[data-shelf-prev]');
    var next = section.querySelector('[data-shelf-next]');
    if (!shelf || !prev || !next) return;
    var step = function (dir) {
      shelf.scrollBy({ left: dir * Math.max(260, shelf.clientWidth * 0.72), behavior: reducedMotion ? 'auto' : 'smooth' });
    };
    var update = function () {
      var max = shelf.scrollWidth - shelf.clientWidth;
      prev.disabled = shelf.scrollLeft <= 2;
      next.disabled = max <= 2 || shelf.scrollLeft >= max - 2;
    };
    prev.addEventListener('click', function () { step(-1); });
    next.addEventListener('click', function () { step(1); });
    shelf.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  });

  /* ---------- Ad dock ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('[data-ad-toggle]'), function (btn) {
    btn.addEventListener('click', function () {
      var dock = btn.closest('.ad-dock');
      var body = dock && dock.querySelector('.ad-dock-body');
      if (!body) return;
      body.hidden = !body.hidden;
      btn.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
      btn.textContent = body.hidden ? '+' : '–';
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-ad-close]'), function (btn) {
    btn.addEventListener('click', function () {
      var dock = btn.closest('.ad-dock');
      if (dock) dock.hidden = true;
    });
  });

  /* ---------- Start ---------- */
  applyTheme(activeTheme, false);
})();
