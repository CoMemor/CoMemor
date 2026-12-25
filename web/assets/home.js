// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

/* CoMemor home page — home.js v3.0.0
   Page chrome, the interactive terminal + Memory Console demo, the how-it-works stepper,
   trust-tile interactions and testimonials. The waitlist controller at the bottom is unchanged. */
(function () {
  'use strict';

  var RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var TOUCH = window.matchMedia && window.matchMedia('(hover: none)').matches;
  function $(id) { return document.getElementById(id); }
  function qa(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- copy buttons ---------- */
  function copyText(txt) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(txt);
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); resolve();
      } catch (e) { reject(e); }
    });
  }
  qa('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      copyText(b.getAttribute('data-copy')).then(function () {
        var l = b.querySelector('.copy-label'); b.classList.add('copied'); if (l) l.textContent = 'Copied';
        clearTimeout(b._t); b._t = setTimeout(function () { b.classList.remove('copied'); if (l) l.textContent = 'Copy'; }, 1800);
      }).catch(function () { });
    });
  });

  /* ---------- nav, progress, smooth scroll, scroll-sync, menu, anchors, stars, year ---------- */
  var nav = $('nav'), bar = $('progress');
  var heroSec = document.querySelector('.hero');
  var syncSecs = qa('main > section[id]');
  var scEls = qa('.sc');

  function clamp(min, max, v) { return v < min ? min : (v > max ? max : v); }
  function navH() { return nav ? Math.round(nav.getBoundingClientRect().height) : 66; }
  function maxScroll() { return Math.max(0, document.documentElement.scrollHeight - window.innerHeight); }

  function updateScrollSync(y) {
    var vh = window.innerHeight || 800, nh = navH(), max = maxScroll();
    var secRects = syncSecs.map(function (sec) { return sec.getBoundingClientRect(); });
    var elRects = RM ? [] : scEls.map(function (el) { return el.getBoundingClientRect(); });

    if (nav) nav.classList.toggle('scrolled', y > 8);
    if (bar) bar.style.setProperty('--p', max > 0 ? clamp(0, 1, y / max).toFixed(4) : '0');

    syncSecs.forEach(function (sec, i) {
      var r = secRects[i];
      var par = sec === heroSec
        ? clamp(0, 1, y / Math.max(240, vh * 0.72))
        : clamp(-1, 1, (r.top - nh) / Math.max(240, vh * 0.85));
      var v = par.toFixed(4);
      if (sec._par !== v) {
        sec._par = v;
        sec.style.setProperty('--par', v);
      }
    });

    if (RM) return;
    var atBottom = y >= max - 16;
    var startLine = vh * 0.98;
    var endLine = Math.min(vh * 0.66, nh + 420);
    var span = Math.max(120, startLine - endLine);

    scEls.forEach(function (el, i) {
      var r = elRects[i];
      var d = parseFloat(el.style.getPropertyValue('--d')) || 0;
      var step = el.tagName === 'DETAILS' ? 18 : 30;
      var raw = (startLine - (r.top + d * step)) / span;
      var t = (atBottom && r.top < vh) ? 1 : clamp(0, 1, raw);
      var enter = t * t * (3 - 2 * t);
      var v = enter.toFixed(4);
      if (el._enter !== v) {
        el._enter = v;
        el.style.setProperty('--enter', v);
      }
    });
  }

  var yCurrent = window.scrollY || 0, yTarget = yCurrent;
  var rangeMin = yCurrent, rangeMax = yCurrent;
  var wheelActive = false, anchorAnim = null, rafId = 0, lastTick = 0;
  var syncRaf = 0, trackpadUntil = 0;
  var isLanding = !!$('stage');

  function canScrollContainer(el, dy) {
    var term = $('term');
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.id === 'termBody' && term && !term.contains(document.activeElement)) {
        el = el.parentElement;
        continue;
      }
      var st = window.getComputedStyle(el);
      var oy = st.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
        if (dy < 0 && el.scrollTop > 0) return true;
        if (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function resetScrollRange(y) {
    rangeMin = y;
    rangeMax = y;
  }

  function writeScrollY(ny) {
    if (ny < rangeMin) rangeMin = ny;
    if (ny > rangeMax) rangeMax = ny;
    window.scrollTo(0, ny);
    updateScrollSync(ny);
  }

  function cancelScrollMotion() {
    wheelActive = false;
    anchorAnim = null;
  }

  function animateToY(dest, dur) {
    var from = window.scrollY || 0;
    dest = clamp(0, maxScroll(), Math.round(dest));
    if (RM || Math.abs(dest - from) < 1.5) {
      cancelScrollMotion();
      window.scrollTo(0, dest);
      yCurrent = yTarget = dest;
      resetScrollRange(dest);
      updateScrollSync(dest);
      return;
    }
    wheelActive = false;
    resetScrollRange(from);
    anchorAnim = { from: from, to: dest, start: performance.now(), dur: dur || 580 };
    startLoop();
  }

  function stepScroll(now) {
    rafId = 0;
    var dt = lastTick ? Math.min(0.05, (now - lastTick) / 1000) : 0.016;
    lastTick = now;

    if (anchorAnim) {
      var p = clamp(0, 1, (now - anchorAnim.start) / anchorAnim.dur);
      var ease = 1 - Math.pow(1 - p, 3.5);
      var ny = anchorAnim.from + (anchorAnim.to - anchorAnim.from) * ease;
      yCurrent = yTarget = ny;
      writeScrollY(ny);
      if (p < 1) { startLoop(); return; }
      anchorAnim = null;
      lastTick = 0;
      return;
    }

    if (wheelActive) {
      var diff = yTarget - yCurrent;
      if (Math.abs(diff) < 0.6) {
        yCurrent = yTarget;
        writeScrollY(yCurrent);
        wheelActive = false;
        lastTick = 0;
        return;
      }
      var alpha = 1 - Math.exp(-10.5 * dt);
      yCurrent += diff * alpha;
      writeScrollY(yCurrent);
      startLoop();
      return;
    }
    lastTick = 0;
  }

  function startLoop() {
    if (!rafId) {
      lastTick = performance.now();
      rafId = requestAnimationFrame(stepScroll);
    }
  }

  if (isLanding && !RM) {
    window.addEventListener('wheel', function (e) {
      if (e.ctrlKey || e.metaKey || document.body.classList.contains('wl-open') || document.body.classList.contains('menu-open')) {
        cancelScrollMotion();
        return;
      }
      if (canScrollContainer(e.target, e.deltaY)) {
        cancelScrollMotion();
        return;
      }
      var dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 32;
      else if (e.deltaMode === 2) dy *= (window.innerHeight || 800) * 0.85;
      if (!dy) return;

      var now = performance.now();
      var isTrackpad = (e.deltaMode === 0 && (Math.abs(dy) < 48 || Math.abs(e.deltaX) > 0 || !Number.isInteger(e.deltaY))) || now < trackpadUntil;
      if (isTrackpad) {
        trackpadUntil = now + 350;
        cancelScrollMotion();
        return;
      }

      e.preventDefault();
      anchorAnim = null;
      if (!wheelActive) {
        yCurrent = yTarget = window.scrollY || 0;
        resetScrollRange(yCurrent);
        wheelActive = true;
      }
      yTarget = clamp(0, maxScroll(), yTarget + dy);
      startLoop();
    }, { passive: false });

    window.addEventListener('pointerdown', cancelScrollMotion, { passive: true });
    window.addEventListener('touchstart', cancelScrollMotion, { passive: true });
    window.addEventListener('keydown', function (e) {
      if (/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(e.key)) cancelScrollMotion();
    }, { passive: true });
  }

  window.addEventListener('scroll', function () {
    var y = window.scrollY || 0;
    if (wheelActive || anchorAnim) {
      if (y < rangeMin - 8 || y > rangeMax + 8) {
        cancelScrollMotion();
        yCurrent = yTarget = y;
        resetScrollRange(y);
      } else {
        return;
      }
    } else {
      yCurrent = yTarget = y;
    }
    if (!syncRaf) {
      syncRaf = requestAnimationFrame(function () {
        syncRaf = 0;
        updateScrollSync(window.scrollY || 0);
      });
    }
  }, { passive: true });

  window.addEventListener('resize', function () {
    updateScrollSync(window.scrollY || 0);
    if (window.innerWidth > 1080) setMenu(false);
  }, { passive: true });

  updateScrollSync(yCurrent);

  var burger = $('burger'), mmenu = $('mmenu');
  function setMenu(open) {
    if (!burger || !mmenu) return;
    if (open && nav) mmenu.style.setProperty('--nav-bottom', nav.getBoundingClientRect().bottom + 'px');
    document.body.classList.toggle('menu-open', open); mmenu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (burger) burger.addEventListener('click', function () { setMenu(burger.getAttribute('aria-expanded') !== 'true'); });
  if (mmenu) qa('a', mmenu).forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });

  qa('a[href^="#"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var h = a.getAttribute('href');
      if (!h || h === '#' || h === '#team-cloud-waitlist' || h === '#waitlist' || a.hasAttribute('data-wl-open')) return;
      var t = document.getElementById(h.slice(1)); if (!t) return;
      e.preventDefault();
      var dest = h === '#top' ? 0 : Math.round(t.getBoundingClientRect().top + (window.scrollY || 0) - navH());
      animateToY(dest, 620);
      if (history.pushState) history.pushState(null, '', h);
    });
  });

  var yr = $('yr'); if (yr) yr.textContent = String(new Date().getFullYear());
  var starEl = $('gh-stars');
  if (starEl && window.fetch) {
    fetch('https://api.github.com/repos/CoMemor/CoMemor').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d && typeof d.stargazers_count === 'number') { var n = d.stargazers_count; starEl.textContent = 'Star · ' + (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : n); }
    }).catch(function () { });
  }

  /* ---------- reveal ---------- */
  var rvs = qa('.rv');
  if (RM || !('IntersectionObserver' in window)) rvs.forEach(function (el) { el.classList.add('in'); });
  else {
    var rio = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); } }); }, { threshold: .08, rootMargin: '0px 0px -30px 0px' });
    rvs.forEach(function (el) { rio.observe(el); });
  }

  /* =====================================================================
     HERO DEMO — terminal (npx comemor, /records, /dashboard…) + Memory Console window
     Everything here is illustrative demo data. Autoplays on loop; any interaction takes over.
     ===================================================================== */
  (function () {
    var stage = $('stage'); if (!stage) return;
    var term = $('term'), body = $('termBody'), typed = $('typed'), ps = $('ps'), input = $('termInput');
    var chips = $('chips'), browser = $('browser'), dMain = $('dMain'), toast = $('toast'), cursor = $('fakeCursor');
    var VERSION = '1.1.5', URL_ = 'http://127.0.0.1:4321';

    var RECS = [
      { id: 'rec_921aa6bca1d0', s: 'unknown', r: 'low', cmd: 'npx vercel deploy --prod', f: "Error: No Output Directory named 'dist' found", x: 'Set the output directory to .next in vercel.json' },
      { id: 'rec_1f0a838a5cad', s: 'passed', r: 'low', cmd: 'npm run build', f: "TypeError: Cannot read properties of undefined (reading 'map')", x: 'Guard against undefined before calling .map()' },
      { id: 'rec_6082677b2935', s: 'quarantined', r: 'high', cmd: 'npm run test:unit', f: 'Flagged: instruction-override pattern in the stored fix', x: 'Withheld from retrieval until a human reviews it' },
      { id: 'rec_96475265b060', s: 'passed', r: 'low', cmd: 'npm run build', f: "Module not found: Can't resolve 'zod'", x: 'npm install zod' },
      { id: 'rec_01423adbb1b2', s: 'unknown', r: 'low', cmd: 'npm run deploy:preview', f: 'connect ECONNREFUSED 127.0.0.1:5432', x: 'Start the database before the preview deploy' },
      { id: 'rec_c9f532284fe5', s: 'quarantined', r: 'high', cmd: 'npm run test', f: 'Flagged: payload-smuggling pattern in the stored fix', x: 'Withheld from retrieval until a human reviews it' }
    ];
    var gen = 0, started = false, inView = false, chain = Promise.resolve(), history = [], hIdx = 0, sel = 1, view = 'overview';

    function narrow() { return window.innerWidth < 720; }
    function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
    function sleep(ms, g) { return new Promise(function (res) { setTimeout(function () { res(g === undefined || g === gen); }, RM ? Math.min(ms, 1) : ms); }); }
    function waitVisible(g) {
      return new Promise(function (res) {
        (function poll() { if (g !== gen) return res(false); if (inView && !document.hidden) return res(true); setTimeout(poll, 250); })();
      });
    }

    /* ----- terminal output ----- */
    function addLine(html, cls) {
      var d = document.createElement('div'); d.className = 'l' + (cls ? ' ' + cls : ''); d.innerHTML = html;
      body.appendChild(d); body.scrollTop = body.scrollHeight; return d;
    }
    function hr() { return '<span class="hr"></span>'; }
    function psText() { return started ? 'comemor>' : '$'; }
    function stClass(s) { return s === 'quarantined' ? 'y' : s === 'passed' ? 'g' : 'dim'; }

    var LOGO = [
      '   ██████                  █████                  ██████',
      ' ██████████              ██████████             ██████████',
      '████████████            ██████████████      ███████████████',
      '████████████            ███████████████████████████████████',
      ' ██████████             ████████████           ███████████',
      '  ████████                ███████                ████████',
      '   █████                   █████        ███',
      '    ███                     ███      █████████',
      '     ██                     ███     ███████████',
      '     ██                      █     ████████████',
      '     ██                     ███     ███████████',
      '    ███                     ███      █████████',
      '    ████                   █████       █████',
      '  ████████                ███████                 ███████',
      ' ███████████            ███████████             ██████████',
      '███████████████████████████████████            ████████████',
      '████████████████   ████████████████            ████████████',
      ' ██████████             ███████████             ██████████',
      '  ███████                 ███████                 ███████'
    ];
    function logoHtml() {
      /* Pixel-exact rows: every run of block characters becomes one filled box, so no glyph seams. */
      var n = LOGO.length, h = '';
      LOGO.forEach(function (row, i) {
        var s = Math.round(255 - (n > 1 ? i / (n - 1) : 0) * 77), col = 'rgb(' + s + ',' + s + ',' + s + ')', r = '<span class="art-row">';
        (row.match(/ +|\u2588+/g) || []).forEach(function (run) {
          r += run.charAt(0) === ' ' ? '<i style="width:calc(var(--cw)*' + run.length + ')"></i>' : '<b style="width:calc(var(--cw)*' + run.length + ');background:' + col + '"></b>';
        });
        h += r + '</span>';
      });
      return '<span class="art" aria-hidden="true">' + h + '</span>';
    }
    function banner() {
      return [
        logoHtml(),
        '<span class="head-row"><b class="w">CoMemor</b><span class="dim">v' + VERSION + '</span></span>',
        '<span class="dim">Persistent engineering memory for AI coding agents</span>',
        hr(),
        '<span class="dim">MCP SERVER   </span><span class="g">●</span> Running  <span class="dim">(stdio JSON-RPC)</span>',
        '<span class="dim">MEMORY       </span><span class="g">●</span> Connected',
        '<span class="dim">DASHBOARD    </span><button type="button" class="lnk" data-open-dash>' + URL_ + '</button>',
        hr(),
        '<b class="w">Ready.</b> <span class="dim">Waiting for your AI coding agent.</span>',
        'Type <b class="w">/help</b> <span class="dim">' + (narrow() ? 'for commands' : 'for commands (/log, /stats) · Ctrl+C to stop') + '</span>'
      ];
    }
    function section(t) { return ['', '<b class="w">' + esc(t) + '</b>', hr()]; }
    function recordsOut(n) {
      var rows = RECS.slice(0, n || 6), nw = narrow();
      var out = section('Recent Records (' + rows.length + ')');
      out.push('<span class="dim">' + pad('ID', 19) + pad('STATUS', 13) + (nw ? '' : pad('RISK', 7)) + 'COMMAND</span>');
      rows.forEach(function (r) {
        var cmd = nw ? (r.cmd.length > 16 ? r.cmd.slice(0, 15) + '…' : r.cmd) : (r.cmd.length > 28 ? r.cmd.slice(0, 27) + '…' : r.cmd);
        out.push('<span class="w">' + r.id + '</span>  <span class="' + stClass(r.s) + '">' + pad(r.s, 13) + '</span>' + (nw ? '' : '<span class="dim">' + pad(r.r, 7) + '</span>') + '<span>' + esc(cmd) + '</span>');
      });
      out.push(hr()); return out;
    }
    function kv(rows, w) { return rows.map(function (r) { return '<span class="dim">' + pad(r[0], w) + '</span>' + r[1]; }); }
    function statsOut() {
      return section('Memory Store Statistics').concat(kv([
        ['Stored Records', '<b class="w">6</b>'], ['Exact Fingerprints', '<span class="w">6</span>'], ['Verified Passed', '<span class="g">2</span>'],
        ['Verified Failed', '<span class="dim">0</span>'], ['Unverified', '<span class="dim">2</span>'], ['Quarantined', '<span class="y">2</span>'],
        ['Pending Approvals', '<span class="dim">0</span>']
      ], 21), [hr()]);
    }
    function statusOut() {
      return section('CoMemor Live Status').concat(kv([
        ['CoMemor Version', '<span class="w">v' + VERSION + '</span>'], ['MCP Transport', '<span class="g">●</span> Running (stdio JSON-RPC)'],
        ['Workspace', '<span class="w">~/my-app</span>'], ['Records / Quar.', '<span class="w">6</span> stored · <span class="w">2</span> quarantined'],
        ['Dashboard', '<span class="w">' + URL_ + '</span> (<span class="g">● Healthy</span>)']
      ], 19), [hr()]);
    }
    function dashOut() {
      return section('Memory Console Dashboard').concat([
        '<span class="dim">URL           </span><span class="w">' + URL_ + '</span>',
        '<span class="dim">Health        </span><span class="g">reachable</span> (managed by this session)',
        '<span class="dim">Open Browser  </span><button type="button" class="lnk" data-open-dash>Open ' + URL_ + ' in your browser</button>', hr()]);
    }
    function logOut() {
      return section('Recent Logs (showing 3 of 3)').concat([
        '<span class="dim">14:02:11  </span><span class="bl">find_fix          </span> <span class="g">match: fingerprint</span>',
        '<span class="dim">14:02:40  </span><span class="bl">record_failure    </span> stored <span class="w">rec_1f0a838a5cad</span>',
        '<span class="dim">14:03:02  </span><span class="bl">verify_fix        </span> <span class="dim">requiresHostConfirmation</span>', hr()]);
    }
    function helpOut() {
      var rows = [['/help', 'Show this command reference'], ['/log [n]', 'Recent memory server log summary'], ['/stats', 'Record, verification & quarantine counts'], ['/records [n]', 'List recent failure-fix records'], ['/status', 'Live server, workspace and dashboard health'], ['/dashboard', 'Show the Memory Console URL'], ['/clear', 'Clear the screen'], ['/version', 'Version info']];
      return section('CoMemor CLI Commands').concat(rows.map(function (r) { return '<b class="w">' + pad(r[0], 14) + '</b><span class="dim">' + r[1] + '</span>'; }), [hr()]);
    }

    async function printLines(lines, g, delay) {
      for (var i = 0; i < lines.length; i++) {
        addLine(lines[i]);
        if (delay && !RM && !(await sleep(delay, g))) return false;
      }
      return true;
    }
    async function exec(raw, g, fast) {
      var cmd = raw.trim(); if (!cmd) return true;
      var d = fast ? 12 : 34;
      addLine('<span class="g">' + esc(psText()) + '</span> <b class="w">' + esc(cmd) + '</b>');
      var parts = cmd.split(/\s+/), c = parts[0].toLowerCase(), arg = parts[1];
      if (/^npx$/i.test(c) && /^comemor(@[\w.-]+)?$/i.test(parts[1] || '')) {
        if (started) return printLines(['', '<span class="dim">CoMemor is already running in this session.</span>', ''], g, d);
        started = true; ps.textContent = 'comemor>';
        return printLines(banner(), g, d * 2);
      }
      if (c.charAt(0) !== '/') return printLines(['<span class="dim">bash: ' + esc(parts[0]) + ': command not found</span>', '<span class="dim">Try</span> <b class="w">npx comemor</b>'], g, d);
      if (!started) return printLines(['<span class="y">CoMemor is not running yet.</span> <span class="dim">Run</span> <b class="w">npx comemor</b> <span class="dim">first.</span>'], g, d);
      switch (c) {
        case '/help': return printLines(helpOut(), g, d);
        case '/records': case '/list': { var n = parseInt(arg, 10); return printLines(recordsOut(n >= 1 ? Math.min(n, 6) : 6), g, d); }
        case '/stats': return printLines(statsOut(), g, d);
        case '/status': return printLines(statusOut(), g, d);
        case '/log': return printLines(logOut(), g, d);
        case '/dashboard': return printLines(dashOut(), g, d);
        case '/version': return printLines(['<span class="dim">CoMemor</span> <b class="w">v' + VERSION + '</b>'], g, d);
        case '/clear': case '/cls': body.innerHTML = ''; return printLines(banner(), g, d);
        case '/quit': case '/exit': return printLines(['<span class="dim">Press Ctrl+C in your terminal to stop CoMemor. This demo keeps running.</span>'], g, d);
        default: return printLines(['<span class="y">Unknown command.</span> <span class="dim">Type</span> <b class="w">/help</b>'], g, d);
      }
    }

    /* ----- typing ----- */
    async function typeInto(text, g, speed) {
      typed.textContent = '';
      for (var i = 0; i < text.length; i++) {
        typed.textContent += text.charAt(i);
        if (!(await sleep((speed || 62) + ((i * 13) % 30), g))) return false;
      }
      return true;
    }
    async function typeAndRun(cmd, g, speed) {
      if (!(await typeInto(cmd, g, speed))) return false;
      if (!(await sleep(280, g))) return false;
      typed.textContent = '';
      return exec(cmd, g, speed && speed < 40);
    }

    /* ----- Memory Console window ----- */
    function chipS(s) { var m = { passed: ['ok', 'Passed'], unknown: ['mute', 'Unknown'], quarantined: ['warn', 'Quarantined'], failed: ['bad', 'Failed'] }[s]; return '<span class="chip-s ' + m[0] + '">' + m[1] + '</span>'; }
    function renderView(v) {
      view = v; qa('.d-nav', browser).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === v); });
      var h = '';
      if (v === 'overview') {
        h = '<p class="d-crumb">Monitor › <b>Overview</b></p><h3 class="d-h">Workspace overview</h3><p class="d-sub">What the local memory store holds, what needs a human decision, and how much to trust it.</p>' +
          '<div class="d-stats"><div class="d-stat"><small>Total records</small><b>6</b><span>Failure → fix pairs</span></div><div class="d-stat"><small>Verified</small><b class="gr">2</b><span>Outcome reported</span></div><div class="d-stat"><small>Stale</small><b>0</b><span>Checked at retrieval</span></div><div class="d-stat"><small>Quarantined</small><b class="rd">2</b><span>Withheld from retrieval</span></div></div>' +
          '<div class="d-health"><div><span>Local bridge</span><span class="chip-s ok">Responding</span></div><div><span>Live event stream</span><span class="chip-s ok">Connected</span></div><div><span>Pending proposals</span><b>0</b></div></div>';
      } else if (v === 'records') {
        h = '<p class="d-crumb">Investigate › <b>Memory records</b></p><h3 class="d-h">Memory records</h3><div class="d-table"><div class="d-row hd"><span>ID</span><span>Status</span><span>Risk</span><span>Command</span></div>';
        RECS.slice(0, 4).forEach(function (r, i) { h += '<button type="button" class="d-row' + (i === sel ? ' sel' : '') + '" data-sel="' + i + '"><span class="m">' + r.id.slice(0, 12) + '…</span>' + chipS(r.s) + '<span>' + r.r + '</span><span class="m">' + esc(r.cmd) + '</span></button>'; });
        h += '</div><div class="d-detail" id="dDetail"></div>';
      } else {
        h = '<p class="d-crumb">Govern › <b>Security</b></p><h3 class="d-h">Quarantined records</h3><p class="d-sub">Flagged by heuristic detectors and withheld from retrieval. Best-effort, so a human reviews them.</p>';
        RECS.filter(function (r) { return r.s === 'quarantined'; }).forEach(function (r) { h += '<div class="d-q"><div><b>' + r.id + '</b><p>' + esc(r.cmd) + '</p><small>' + esc(r.f.replace('Flagged: ', 'Reason: ')) + '</small></div>' + chipS('quarantined') + '</div>'; });
      }
      dMain.innerHTML = '<div class="d-view">' + h + '</div>';
      if (v === 'records') fillDetail();
    }
    function fillDetail() {
      var r = RECS[sel], el = $('dDetail'); if (!el) return;
      el.className = 'd-detail' + (r.s === 'quarantined' ? ' q' : '');
      el.innerHTML = '<small>Failure</small><p>' + esc(r.f) + '</p><small>' + (r.s === 'quarantined' ? 'Status' : 'Fix') + '</small><p>' + esc(r.x) + '</p>';
    }
    function openDash(v) {
      browser.classList.add('open'); browser.removeAttribute('inert'); browser.setAttribute('aria-hidden', 'false');
      renderView(v || 'overview');
    }
    function closeDash() { browser.classList.remove('open'); browser.setAttribute('inert', ''); browser.setAttribute('aria-hidden', 'true'); }
    qa('.d-nav', browser).forEach(function (b) { b.addEventListener('click', function () { stopAuto(); renderView(b.getAttribute('data-view')); }); });
    dMain.addEventListener('click', function (e) {
      var b = e.target.closest('[data-sel]'); if (!b) return; stopAuto(); sel = +b.getAttribute('data-sel');
      qa('.d-row', dMain).forEach(function (r) { r.classList.toggle('sel', r === b); }); fillDetail();
    });
    $('browserClose').addEventListener('click', function () { stopAuto(); closeDash(); });
    body.addEventListener('click', function (e) {
      var l = e.target.closest('[data-open-dash]'); if (!l) return; stopAuto(); openDash('overview');
    });

    /* ----- fake cursor for the autoplay ----- */
    var cursorPlaced = false;
    function moveCursor(el, dx) {
      var s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
      var x = r.left - s.left + (dx === undefined ? Math.min(r.width / 2, 36) : dx), y = r.top - s.top + r.height / 2 - 2;
      if (!cursorPlaced) { cursor.style.transition = 'none'; cursor.style.transform = 'translate(' + (s.width * .62) + 'px,' + (s.height * .86) + 'px)'; void cursor.offsetWidth; cursor.style.transition = ''; cursorPlaced = true; }
      cursor.classList.add('on'); cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    }
    function press() { cursor.classList.remove('press'); void cursor.offsetWidth; cursor.classList.add('press'); }
    function hideCursor() { cursor.classList.remove('on'); }

    /* ----- control ----- */
    function reset() {
      body.innerHTML = ''; started = false; ps.textContent = '$'; typed.textContent = ''; input.value = '';
      closeDash(); toast.classList.remove('show'); hideCursor(); qa('.lnk.hot', body).forEach(function (n) { n.classList.remove('hot'); });
    }
    function stopAuto() { gen++; hideCursor(); toast.classList.remove('show'); }
    function enqueue(fn) { chain = chain.then(fn).catch(function () { }); return chain; }

    async function autoplay() {
      var g = ++gen; reset();
      while (g === gen) {
        if (!(await waitVisible(g))) return;
        if (!(await sleep(700, g))) return;
        if (!(await typeAndRun('npx comemor', g))) return;
        if (!(await sleep(1500, g))) return;
        if (!(await typeAndRun('/records', g))) return;
        if (!(await sleep(900, g))) return;
        toast.classList.add('show');
        if (!(await sleep(2600, g))) return;
        toast.classList.remove('show');
        if (!(await typeAndRun('/dashboard', g))) return;
        if (!(await sleep(700, g))) return;
        var links = qa('[data-open-dash]', body), lk = links[links.length - 1];
        if (lk) { lk.classList.add('hot'); moveCursor(lk, 14); }
        if (!(await sleep(1100, g))) return;
        press(); openDash('overview');
        if (!(await sleep(1700, g))) return;
        moveCursor(qa('.d-nav', browser)[1]); if (!(await sleep(1000, g))) return;
        press(); renderView('records');
        if (!(await sleep(1500, g))) return;
        sel = 1; fillDetail(); var row = qa('.d-row[data-sel="2"]', dMain)[0];
        if (row) { moveCursor(row, 60); if (!(await sleep(900, g))) return; press(); sel = 2; qa('.d-row', dMain).forEach(function (r) { r.classList.toggle('sel', r === row); }); fillDetail(); }
        if (!(await sleep(2200, g))) return;
        moveCursor(qa('.d-nav', browser)[2]); if (!(await sleep(1000, g))) return;
        press(); renderView('security');
        if (!(await sleep(2800, g))) return;
        moveCursor($('browserClose'), 8); if (!(await sleep(900, g))) return;
        press(); closeDash(); hideCursor();
        if (!(await sleep(1600, g))) return;
        body.innerHTML = ''; started = false; ps.textContent = '$'; sel = 1;
      }
    }
    function staticState() {
      reset(); started = true; ps.textContent = 'comemor>';
      banner().concat(recordsOut(6)).forEach(function (l) { addLine(l); }); body.scrollTop = body.scrollHeight;
    }

    /* user input */
    function run(cmd, speed) {
      stopAuto();
      return enqueue(async function () {
        if (!started && cmd.charAt(0) === '/') { await typeAndRun('npx comemor', undefined, 22); await sleep(150); }
        history.push(cmd); hIdx = history.length;
        if (speed) await typeAndRun(cmd, undefined, speed); else { typed.textContent = ''; await exec(cmd, undefined, true); }
      });
    }
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'replay') { chain = Promise.resolve(); if (RM) staticState(); else autoplay(); return; }
      run(b.getAttribute('data-cmd'), 24);
    });
    term.addEventListener('click', function (e) {
      if (e.target.closest('button, a, input')) return;
      stopAuto(); if (!TOUCH) input.focus();
    });
    input.addEventListener('focus', function () { stopAuto(); typed.textContent = input.value; });
    input.addEventListener('input', function () { typed.textContent = input.value; });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var v = input.value; input.value = ''; typed.textContent = ''; if (v.trim()) run(v.trim()); }
      else if (e.key === 'ArrowUp' && history.length) { e.preventDefault(); hIdx = Math.max(0, hIdx - 1); input.value = history[hIdx] || ''; typed.textContent = input.value; }
      else if (e.key === 'ArrowDown' && history.length) { e.preventDefault(); hIdx = Math.min(history.length, hIdx + 1); input.value = history[hIdx] || ''; typed.textContent = input.value; }
    });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && browser.classList.contains('open')) { stopAuto(); closeDash(); } });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { inView = es[0].isIntersecting; }, { threshold: .25 }).observe(stage);
    } else inView = true;

    if (RM) staticState(); else autoplay();
  })();

  /* =====================================================================
     HOW IT WORKS — auto-advancing stepper (click to jump, hover to pause)
     ===================================================================== */
  (function () {
    var sec = $('how'), stepsEl = $('steps'), agent = $('agent'); if (!sec || !stepsEl || !agent) return;
    var steps = qa('.step', stepsEl), panes = qa('.pane', agent), title = $('agentTitle'), cur = 0;
    var T = ['AI agent · session 1', 'AI agent · session 2 · 7 days later', 'AI agent · review'];
    function show(i) {
      cur = i; title.textContent = T[i];
      panes.forEach(function (p, k) { p.classList.toggle('on', k === i); });
      steps.forEach(function (s, k) { s.classList.remove('on'); if (k === i) { void s.offsetWidth; s.classList.add('on'); } });
    }
    steps.forEach(function (s, i) { s.addEventListener('click', function () { show(i); }); });
    stepsEl.addEventListener('animationend', function (e) { if (e.animationName === 'fill') show((cur + 1) % steps.length); });
    if (!RM && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { sec.classList.toggle('how-live', es[0].isIntersecting); }, { threshold: .35 }).observe(agent);
    }
  })();

  /* =====================================================================
     TRUST — redaction preview + testimonials
     ===================================================================== */
  (function () {
    var btn = $('redactBtn'), tile = $('tRedact');
    if (btn && tile) {
      var timer = null, vis = false;
      function flip() { btn.classList.toggle('on'); }
      function loop() { clearInterval(timer); if (!RM && vis) timer = setInterval(flip, 2600); }
      btn.addEventListener('click', function () { flip(); vis = false; clearInterval(timer); });
      if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { vis = es[0].isIntersecting; loop(); }, { threshold: .5 }).observe(tile);
    }

    var quote = $('quote'), qText = $('qText'), qWho = $('qWho'), dots = qa('.q-dots button');
    if (!quote) return;
    var Q = [
      ['“Didn’t realise how many tokens we burned re-diagnosing the same module resolution issues until CoMemor surfaced the fix on the first lookup.”', 'Madhumitha B', 'IDP'],
      ['“We’re a small shop — I can’t afford the agent chewing through the same dependency conflict three sessions in a row. CoMemor just remembers it.”', 'Madan', 'SVJM Molds'],
      ['“The iteration loop on our internal tooling used to be painful — same TypeScript errors popping up across multiple agent sessions. CoMemor fixed that completely.”', 'Manisha', 'UPS']
    ];
    var qi = 0, qt = null, qvis = false, manual = false;
    function setQ(i) {
      qi = i; quote.classList.add('swap');
      setTimeout(function () {
        qText.textContent = Q[i][0]; qWho.innerHTML = '<b>' + esc(Q[i][1]) + '</b> · ' + esc(Q[i][2]);
        quote.classList.remove('swap');
      }, RM ? 0 : 260);
      dots.forEach(function (d, k) { d.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
    }
    function qloop() { clearInterval(qt); if (!RM && qvis && !manual) qt = setInterval(function () { setQ((qi + 1) % Q.length); }, 7500); }
    dots.forEach(function (d, i) { d.addEventListener('click', function () { manual = true; clearInterval(qt); setQ(i); }); });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { qvis = es[0].isIntersecting; qloop(); }, { threshold: .5 }).observe(quote);
  })();
})();

/* =====================================================================
   WAITLIST MODAL & DIRECT PAGE CONTROLLER — hardened JSON + Turnstile
   ===================================================================== */
(function () {
  'use strict';
  const WAITLIST_CONFIG = {
    endpoint: '/api/waitlist',
    configEndpoint: '/api/waitlist/config',
  };
  const $ = id => document.getElementById(id);
  const dlg = $('wlDialog');
  const form = $('wlForm'), card = $('wlCard'), submit = $('wlSubmit'), status = $('wlStatus');
  if (!form || !card || !submit || !status) return;

  const turnstileEl = $('wlTurnstile');
  const fields = {
    firstName: { el: $('wlFirstName'), err: $('wlFirstNameErr') },
    lastName: { el: $('wlLastName'), err: $('wlLastNameErr') },
    email: { el: $('wlEmail'), err: $('wlEmailErr') },
    teamSize: { el: $('wlTeam'), err: $('wlTeamErr') },
    primaryHost: { el: $('wlHost'), err: $('wlHostErr') }
  };
  const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
  const EMAIL_RE = /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasNative = dlg && typeof dlg.showModal === 'function';
  let lastTrigger = null, busy = false;
  let waitlistEnabled = true;
  let turnstileSiteKey = (turnstileEl && turnstileEl.getAttribute('data-sitekey')) || '';
  let turnstileWidgetId = null;
  let turnstileToken = '';
  let configPromise = null;

  function renderTurnstile() {
    if (!turnstileEl || !turnstileSiteKey || turnstileWidgetId !== null) return;
    let attempts = 0;
    const tryRender = () => {
      if (turnstileWidgetId !== null) return;
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        turnstileWidgetId = window.turnstile.render(turnstileEl, {
          sitekey: turnstileSiteKey,
          theme: 'light',
          callback: token => {
            turnstileToken = token || '';
            setStatus('');
          },
          'expired-callback': () => {
            turnstileToken = '';
          },
          'error-callback': () => {
            turnstileToken = '';
            setStatus('Security check failed to load. Please refresh and try again.');
          }
        });
        return;
      }
      if (++attempts < 100) setTimeout(tryRender, 100);
    };
    tryRender();
  }

  function resetTurnstile() {
    turnstileToken = '';
    if (turnstileWidgetId !== null && window.turnstile && typeof window.turnstile.reset === 'function') {
      try { window.turnstile.reset(turnstileWidgetId); } catch (_) { }
    }
  }

  function loadWaitlistConfig() {
    if (configPromise) return configPromise;
    configPromise = fetch(WAITLIST_CONFIG.configEndpoint, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    })
      .then(res => (res.ok ? res.json() : null))
      .then(cfg => {
        if (!cfg || !cfg.ok) return;
        if (cfg.enabled === false) {
          waitlistEnabled = false;
          submit.disabled = true;
          setStatus('Waitlist is temporarily paused.');
          return;
        }
        if (typeof cfg.turnstileSiteKey === 'string' && cfg.turnstileSiteKey.trim()) {
          turnstileSiteKey = cfg.turnstileSiteKey.trim();
          if (!dlg || dlg.open || dlg.hasAttribute('open')) renderTurnstile();
        }
      })
      .catch(() => { });
    return configPromise;
  }

  loadWaitlistConfig();

  function focusFirstField() {
    const first = fields.firstName.el || fields.email.el;
    if (first && first.focus) first.focus();
  }

  function open(trigger) {
    lastTrigger = trigger || null;
    if (dlg) {
      if (hasNative) { if (!dlg.open) dlg.showModal(); }
      else { dlg.setAttribute('open', ''); dlg.classList.add('wl-fallback'); }
      document.body.classList.add('wl-open');
    }
    loadWaitlistConfig().then(() => { if (waitlistEnabled) renderTurnstile(); });
    setTimeout(focusFirstField, 30);
  }
  function close() {
    if (dlg) {
      if (hasNative) { if (dlg.open) dlg.close(); }
      else { dlg.removeAttribute('open'); dlg.classList.remove('wl-fallback'); }
      document.body.classList.remove('wl-open');
      if (lastTrigger && lastTrigger.focus) lastTrigger.focus();
    } else {
      card.classList.remove('done');
      setStatus('');
      focusFirstField();
    }
  }

  if (dlg) {
    document.querySelectorAll('[data-wl-open]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); open(a); }));
    const closeBtn = $('wlClose');
    if (closeBtn) closeBtn.addEventListener('click', close);
    dlg.addEventListener('close', () => document.body.classList.remove('wl-open'));
    dlg.addEventListener('click', e => { if (e.target === dlg || e.target === $('wlShell')) close(); });
    if (!hasNative) addEventListener('keydown', e => { if (e.key === 'Escape' && dlg.hasAttribute('open')) close(); });
  } else {
    loadWaitlistConfig().then(() => { if (waitlistEnabled) renderTurnstile(); });
    setTimeout(focusFirstField, 60);
  }
  const doneBtn = $('wlDone');
  if (doneBtn) doneBtn.addEventListener('click', close);

  function handleWaitlistAnchor() {
    const h = window.location.hash;
    if (h !== '#team-cloud-waitlist' && h !== '#waitlist') return;
    const target = $('team-cloud-waitlist') || $('pricing');
    if (target) {
      target.scrollIntoView({ behavior: RM ? 'auto' : 'smooth', block: 'center' });
      target.classList.add('wl-highlight');
      setTimeout(() => target.classList.remove('wl-highlight'), 2400);
    }
    if (dlg) open();
  }
  if (window.location.hash === '#team-cloud-waitlist' || window.location.hash === '#waitlist') {
    setTimeout(handleWaitlistAnchor, 80);
  }
  addEventListener('hashchange', handleWaitlistAnchor);

  function check(name) {
    const f = fields[name];
    if (!f || !f.el) return true;
    const raw = f.el.value;
    const v = raw.trim(); let msg = '';
    if (CONTROL_CHAR_RE.test(raw)) {
      msg = 'Please remove invalid characters.';
    } else if (name === 'firstName') {
      if (!v) msg = 'Please enter your first name.';
      else if (v.length > 80) msg = 'First name must be 80 characters or fewer.';
    } else if (name === 'lastName') {
      if (!v) msg = 'Please enter your last name.';
      else if (v.length > 80) msg = 'Last name must be 80 characters or fewer.';
    } else if (name === 'email') {
      if (!v) msg = 'Please enter your email address.';
      else if (v.length > 254 || !EMAIL_RE.test(v)) msg = 'Please enter a valid email address.';
    } else if (!v) {
      msg = name === 'teamSize' ? 'Please select your team size.' : 'Please select your primary host.';
    }
    f.err.textContent = msg;
    f.el.closest('.wl-field').classList.toggle('bad', !!msg);
    f.el.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) f.el.setAttribute('aria-describedby', f.err.id); else f.el.removeAttribute('aria-describedby');
    return !msg;
  }
  Object.keys(fields).forEach(n => {
    const f = fields[n];
    if (!f || !f.el) return;
    f.el.addEventListener('blur', () => { if (f.el.value || f.el.closest('.wl-field').classList.contains('bad')) check(n); });
    f.el.addEventListener('input', () => { if (f.el.closest('.wl-field').classList.contains('bad')) check(n); });
    f.el.addEventListener('change', () => check(n));
  });
  function setStatus(msg) { status.textContent = msg || ''; status.classList.toggle('show', !!msg); }
  function setBusy(b) { busy = b; submit.disabled = b || !waitlistEnabled; submit.textContent = b ? 'Joining\u2026' : 'Join the waitlist'; }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || !waitlistEnabled) return;
    setStatus('');
    const results = Object.keys(fields).map(check);
    if (results.includes(false)) {
      const first = Object.keys(fields).find(n => fields[n].el && fields[n].el.getAttribute('aria-invalid') === 'true');
      if (first) fields[first].el.focus();
      return;
    }
    const hpVal = ($('wlHp') && $('wlHp').value) || '';
    if (hpVal) { card.classList.add('done'); return; }

    if (!turnstileToken) {
      if (!turnstileSiteKey) {
        configPromise = null;
        await loadWaitlistConfig();
        if (waitlistEnabled) renderTurnstile();
      }
      setStatus('Please complete the security check before submitting.');
      return;
    }

    const data = new FormData(form);
    const payload = {
      firstName: String(data.get('firstName') || '').trim(),
      lastName: String(data.get('lastName') || '').trim(),
      email: String(data.get('email') || '').trim().toLowerCase(),
      teamSize: String(data.get('teamSize') || ''),
      primaryHost: String(data.get('primaryHost') || ''),
      website: hpVal,
      'cf-turnstile-response': turnstileToken
    };

    setBusy(true);
    try {
      const res = await fetch(WAITLIST_CONFIG.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      let json = null; try { json = await res.json(); } catch (_) { }
      if (res.ok && json && json.ok === true) {
        card.classList.add('done');
        form.reset();
        resetTurnstile();
      } else if (res.status === 503) {
        resetTurnstile();
        setStatus((json && json.error) || 'Waitlist is temporarily paused.');
      } else if (res.status === 429) {
        resetTurnstile();
        setStatus('Too many attempts. Please wait a minute and try again.');
      } else if (res.status === 403) {
        resetTurnstile();
        setStatus((json && json.error) || 'Verification failed. Please complete the security check and try again.');
      } else {
        resetTurnstile();
        setStatus((json && json.error) || 'Something went wrong. Please try again.');
      }
    } catch (_) {
      resetTurnstile();
      setStatus('Network error. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  });
})();
