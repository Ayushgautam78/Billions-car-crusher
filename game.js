

(function () {
  'use strict';

  // ---------- CONFIG ----------
  const W = 400, H = 600;                  // logical canvas size (aspect)
  const FLAME_COUNT = 10;
  const POWER_DURATION = 5000;            // 5 seconds
  const SPEED_INTERVAL = 30000;           // 30 seconds for dynamic boost
  const MAX_SPEED_MULT = 64;
  const SPAWN_MIN_INTERVAL = 300;         // ms lower cap

  // ---------- ELEMENTS / CANVAS ----------
  const canvas = document.getElementById('game-canvas') || document.querySelector('canvas');
  if (!canvas) { console.error('No <canvas id="game-canvas"> or canvas found in DOM'); return; }
  const ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  // place canvas centered and scalable
  canvas.style.position = 'absolute';
  canvas.style.top = '50%';
  canvas.style.left = '50%';
  canvas.style.transformOrigin = 'center center';

  
  let mainMenu = document.getElementById('main-menu') || document.getElementById('menuScreen') || document.querySelector('.main-menu') || null;

  // ---------- STATE ----------
  let laneX = [W * 0.3, W * 0.5, W * 0.7];
  let player = { lane: 1, x: laneX[1], y: H - 120, w: 45, h: 75 };

  let robots = [];    // {lane, x, y, w,h, vy}
  let flames = [];    // {lane, x, y, vy, img, id}
  let powerups = [];  // {type, lane, x, y, vy}
  let popups = [];    // {x,y,text,alpha}

  let score = 0;
  let gameRunning = false;

  // spawn timing and difficulty
  let spawnInterval = 1500;  // default easy-ish
  let spawnTimer = 0;

  // dynamic speed
  let speedMult = 1;
  let lastSpeedBoostAt = 0;
  let easyMode = false;

  // power states
  let isShield = false, isDouble = false, isSlow = false;
  let powerTimeLeft = 0;      // ms
  let activePowerName = '';   // string to show top-right when active

  // background scrolling
  let bgOffset = 0;

  // ---------- ASSETS ----------
  const asset = {
    player: 'images/car.png',
    robot: 'images/robot.png',
    bg: 'images/background_game.jpg',
    flamePrefix: 'images/flame', // flame1..flame10.png
    power_shield: 'images/power_shield.png',
    power_double: 'images/power_double.png',
    power_slow: 'images/power_slow.png',
    hit_sound: 'sounds/hit.mpeg'
  };

  const imgPlayer = new Image(); imgPlayer.src = asset.player;
  const imgRobot  = new Image(); imgRobot.src = asset.robot;
  const imgBg     = new Image(); imgBg.src = asset.bg;

  const flameImgs = [];
  for (let i = 1; i <= FLAME_COUNT; ++i) {
    const im = new Image();
    im.src = `${asset.flamePrefix}${i}.png`;
    im.onerror = () => console.warn(`Failed to load: flame${i}.png`);
    flameImgs.push(im);
  }

  const imgPow = {
    shield: new Image(), double: new Image(), slow: new Image()
  };
  imgPow.shield.src = asset.power_shield;
  imgPow.double.src = asset.power_double;
  imgPow.slow.src = asset.power_slow;
  imgPow.shield.onerror = () => console.warn('power_shield.png missing');
  imgPow.double.onerror = () => console.warn('power_double.png missing');
  imgPow.slow.onerror = () => console.warn('power_slow.png missing');

  const hitSound = new Audio(asset.hit_sound);
  hitSound.onerror = () => console.warn('hit.mpeg missing or cannot play');

  // ---------- UTIL ----------
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function addPopup(x, y, text) { popups.push({ x, y, text, alpha: 1.0 }); }

  // ---------- MENU AUTO-DETECT & HOOKS ----------
  // We accept:
  // - elements with ids btnEasy, btnMedium, btnHard, btnExtreme
  // - elements with data-difficulty attributes ('easy','medium','hard','extreme')
  // - images whose src contains 'menu_easy', 'menu_medium', etc.
  function findMenuButtons() {
    const mapping = { easy: null, medium: null, hard: null, extreme: null };

    // try ids first
    ['Easy', 'Medium', 'Hard', 'Extreme'].forEach(k => {
      const el = document.getElementById('btn' + k);
      if (el) mapping[k.toLowerCase()] = el;
    });

    // try data-difficulty if not found
    if (!mapping.easy || !mapping.medium || !mapping.hard || !mapping.extreme) {
      const els = document.querySelectorAll('[data-difficulty]');
      els.forEach(el => {
        const d = (el.getAttribute('data-difficulty') || '').toLowerCase();
        if (mapping.hasOwnProperty(d)) mapping[d] = mapping[d] || el;
      });
    }

    // try src contains menu_easy etc.
    if (!mapping.easy || !mapping.medium || !mapping.hard || !mapping.extreme) {
      const imgs = document.querySelectorAll('img');
      imgs.forEach(img => {
        const s = (img.getAttribute('src') || '').toLowerCase();
        if (s.includes('menu_easy')) mapping.easy = mapping.easy || img;
        if (s.includes('menu_medium')) mapping.medium = mapping.medium || img;
        if (s.includes('menu_hard')) mapping.hard = mapping.hard || img;
        if (s.includes('menu_extreme')) mapping.extreme = mapping.extreme || img;
      });
    }

    // fallback: any .menu-btn elements in order
    if (!mapping.easy || !mapping.medium || !mapping.hard || !mapping.extreme) {
      const c = document.querySelectorAll('.menu-btn');
      if (c.length >= 4) {
        mapping.easy = mapping.easy || c[0];
        mapping.medium = mapping.medium || c[1];
        mapping.hard = mapping.hard || c[2];
        mapping.extreme = mapping.extreme || c[3];
      }
    }

    return mapping;
  }

  const foundBtns = findMenuButtons();
  function attachMenuHandlers() {
    const map = foundBtns;
    function attach(el, diff) {
      if (!el) return;
      el.style.cursor = 'pointer';
      el.addEventListener('click', () => {
        setDifficulty(diff);
        startGame();
      });
    }
    attach(map.easy, 'easy');
    attach(map.medium, 'medium');
    attach(map.hard, 'hard');
    attach(map.extreme, 'extreme');
  }
  attachMenuHandlers();

  // find mainMenu container (optional) fallback to first div
  mainMenu = mainMenu || document.getElementById('main-menu') || document.querySelector('.main-menu') || document.querySelector('body > div');

  // ---------- DIFFICULTY ----------
  function setDifficulty(name) {
    name = (name || 'easy').toLowerCase();
    easyMode = (name === 'easy');
    switch (name) {
      case 'easy': spawnInterval = 1500; break;
      case 'medium': spawnInterval = 1200; break;
      case 'hard': spawnInterval = 900; break;
      case 'extreme': spawnInterval = 600; break;
      default: spawnInterval = 1500;
    }
  }

  // ---------- GAME START/STOP ----------
  function startGame() {
    if (mainMenu) try { mainMenu.style.display = 'none'; } catch (e) { }
    canvas.style.display = 'block';
    robots.length = 0; flames.length = 0; powerups.length = 0; popups.length = 0;
    score = 0;
    speedMult = 1;
    lastSpeedBoostAt = now();
    isShield = isDouble = isSlow = false;
    powerTimeLeft = 0;
    activePowerName = '';
    player.lane = 1; player.x = laneX[1];
    spawnTimer = 0;
    lastFrameTs = 0;
    resizeForViewport();
    gameRunning = true;
    requestAnimationFrame(gameLoop);
  }

  function stopToMenu() {
    gameRunning = false;
    canvas.style.display = 'none';
    if (mainMenu) try { mainMenu.style.display = 'flex'; } catch (e) { }
  }

  // ---------- INPUT: keyboard + touch ----------
  document.addEventListener('keydown', e => {
    if (!gameRunning) return;
    if (e.key === 'ArrowLeft' || e.key === 'a') moveLeft();
    if (e.key === 'ArrowRight' || e.key === 'd') moveRight();
  });

  let touchStartX = null;
  canvas.addEventListener('touchstart', e => {
    if (e.touches && e.touches[0]) touchStartX = e.touches[0].clientX;
  }, { passive: true });
  canvas.addEventListener('touchend', e => {
    if (touchStartX === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const dx = touchEndX - touchStartX;
    if (dx < -30) moveLeft();
    else if (dx > 30) moveRight();
    touchStartX = null;
  }, { passive: true });

  function moveLeft() { if (player.lane > 0) { player.lane--; player.x = laneX[player.lane]; } }
  function moveRight() { if (player.lane < 2) { player.lane++; player.x = laneX[player.lane]; } }

  // ---------- SPAWN logic ----------
  function randLane() { return Math.floor(Math.random() * 3); }
  function spawnEntities() {
    // robot spawn
    if (robots.length < 30 && Math.random() < 0.6) {
      const l = randLane();
      robots.push({ lane: l, x: laneX[l], y: -80, w: 50, h: 50, vy: 2 + Math.random() * 2 });
    }
    // flames
    if (flames.length < 40 && Math.random() < 0.7) {
      const l = randLane();
      const idx = Math.floor(Math.random() * flameImgs.length);
      flames.push({ lane: l, x: laneX[l], y: -60, vy: 2, img: flameImgs[idx], id: idx + 1 });
    }
    // powerups rare
    if (powerups.length < 6 && Math.random() < 0.03) {
      const types = ['shield', 'double', 'slow'];
      const t = types[Math.floor(Math.random() * types.length)];
      const l = randLane();
      powerups.push({ type: t, lane: l, x: laneX[l], y: -60, vy: 1.8 });
    }
  }

  // ---------- COLLISION helper ----------
  function collideRect(ax, ay, aw, ah, bx, by, bw, bh) {
    return !(ax + aw < bx || ax > bx + bw || ay + ah < by || ay > by + bh);
  }

  // ---------- RESIZE & CENTER ----------
  function resizeForViewport() {
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.transform = `translate(-50%, -50%) scale(${scale})`;
    if (mainMenu) {
      mainMenu.style.position = 'absolute';
      mainMenu.style.top = '50%';
      mainMenu.style.left = '50%';
      mainMenu.style.transformOrigin = 'center center';
      mainMenu.style.transform = `translate(-50%, -50%) scale(${scale})`;
    }
  }
  window.addEventListener('resize', resizeForViewport);

  // ---------- DRAW HELPERS ----------
  function drawBackground(bgY) {
    if (imgBg && imgBg.complete) {
      ctx.drawImage(imgBg, 0, bgY - H, W, H);
      ctx.drawImage(imgBg, 0, bgY, W, H);
    } else {
      ctx.fillStyle = '#081018';
      ctx.fillRect(0, 0, W, H);
    }
  }

  // ---------- MAIN LOOP ----------
  let lastFrameTs = 0;
  let bgY = 0;

  function gameLoop(ts) {
    if (!gameRunning) return;
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = ts - lastFrameTs;
    lastFrameTs = ts;

    // dynamic speed: only if NOT easyMode
    if (!easyMode && ts - lastSpeedBoostAt > SPEED_INTERVAL) {
      speedMult = clamp(speedMult * 2, 1, MAX_SPEED_MULT);
      lastSpeedBoostAt = ts;
      addPopup(W / 2, H / 2 - 40, `Speed x${speedMult}`);
    }

    spawnTimer += dt;
    if (spawnTimer > Math.max(SPAWN_MIN_INTERVAL, spawnInterval)) {
      spawnTimer = 0;
      spawnEntities();
    }

    // clear
    ctx.clearRect(0, 0, W, H);

    // background scroll
    bgY += 2 * speedMult * (isSlow ? 0.5 : 1);
    if (bgY >= H) bgY = 0;
    drawBackground(bgY);

    // player rect for collision checks
    const playerRect = { x: player.x - player.w / 2, y: player.y, w: player.w, h: player.h };

    // update & draw robots
    for (let i = robots.length - 1; i >= 0; i--) {
      const r = robots[i];
      r.y += r.vy * speedMult * (isSlow ? 0.5 : 1);
      if (imgRobot && imgRobot.complete) ctx.drawImage(imgRobot, r.x - r.w / 2, r.y, r.w, r.h);
      else { ctx.fillStyle = 'red'; ctx.fillRect(r.x - 20, r.y, 40, 40); }

      // collision -> if shield not active then game over
      if (!isShield && collideRect(playerRect.x, playerRect.y, playerRect.w, playerRect.h, r.x - r.w / 2, r.y, r.w, r.h)) {
        try { hitSound.currentTime = 0; hitSound.play().catch(() => { }); } catch (e) { }
        alert('Game Over!\nScore: ' + score);
        stopToMenu();
        return;
      }
      if (r.y > H + 120) robots.splice(i, 1);
    }

    // update & draw flames
    for (let i = flames.length - 1; i >= 0; i--) {
      const f = flames[i];
      f.y += f.vy * speedMult * (isSlow ? 0.5 : 1);
      if (f.img && f.img.complete) ctx.drawImage(f.img, f.x - 30, f.y - 30, 60, 60);
      else { ctx.fillStyle = 'orange'; ctx.beginPath(); ctx.arc(f.x, f.y, 14, 0, Math.PI * 2); ctx.fill(); }

      if (collideRect(playerRect.x, playerRect.y, playerRect.w, playerRect.h, f.x - 30, f.y - 30, 60, 60)) {
        // Points: flame id 4 => 50, else 10. Double power doubles.
        const base = (f.id === 4 ? 50 : 10);
        const gained = isDouble ? base * 2 : base;
        score += gained;
        addPopup(f.x, f.y - 30, `+${gained}`);
        flames.splice(i, 1);
        continue;
      }
      if (f.y > H + 120) flames.splice(i, 1);
    }

    // update & draw powerups
    for (let i = powerups.length - 1; i >= 0; i--) {
      const p = powerups[i];
      p.y += p.vy * speedMult * 0.9 * (isSlow ? 0.5 : 1);
      // draw icon if loaded, else fallback
      const img = p.type === 'shield' ? imgPow.shield : p.type === 'double' ? imgPow.double : imgPow.slow;
      if (img && img.complete) ctx.drawImage(img, p.x - 22, p.y - 22, 44, 44);
      else { ctx.fillStyle = p.type === 'shield' ? 'cyan' : p.type === 'double' ? 'magenta' : 'lightblue'; ctx.fillRect(p.x - 14, p.y - 14, 28, 28); }

      if (collideRect(playerRect.x, playerRect.y, playerRect.w, playerRect.h, p.x - 22, p.y - 22, 44, 44)) {
        // activate
        activatePower(p.type);
        addPopup(p.x, p.y - 10, p.type.toUpperCase());
        powerups.splice(i, 1);
        continue;
      }
      if (p.y > H + 120) powerups.splice(i, 1);
    }

    // update power timers
    if (powerTimeLeft > 0) {
      powerTimeLeft -= dt;
      if (powerTimeLeft <= 0) {
        // end effects
        if (isSlow) { speedMult *= 2; isSlow = false; }
        isShield = false; isDouble = false;
        activePowerName = '';
        powerTimeLeft = 0;
      }
    }

    // draw player
    if (imgPlayer && imgPlayer.complete) ctx.drawImage(imgPlayer, player.x - player.w / 2, player.y, player.w, player.h);
    else { ctx.fillStyle = 'cyan'; ctx.fillRect(player.x - player.w / 2, player.y, player.w, player.h); }

    // draw popups
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      ctx.fillStyle = `rgba(255,255,0,${p.alpha})`;
      ctx.font = '18px Arial';
      ctx.fillText(p.text, p.x - 12, p.y);
      p.y -= 0.8;
      p.alpha -= 0.02;
      if (p.alpha <= 0) popups.splice(i, 1);
    }

    // HUD: score
    ctx.fillStyle = 'white';
    ctx.font = '20px Arial';
    ctx.fillText('Score: ' + score, 10, 30);

    // show active power name top-right
    if (activePowerName) {
      ctx.fillStyle = 'cyan';
      ctx.font = '18px Arial';
      const txt = activePowerName;
      const textW = ctx.measureText(txt).width;
      ctx.fillText(txt, W - textW - 10, 30);
    }

    requestAnimationFrame(gameLoop);
  }

  // ---------- POWER activation ----------
  function activatePower(type) {
    powerTimeLeft = POWER_DURATION;
    activePowerName = type.toUpperCase();
    if (type === 'shield') {
      isShield = true; isDouble = false;
      if (isSlow) { isSlow = false; speedMult *= 2; } // cancel slow if active
    } else if (type === 'double') {
      isDouble = true; isShield = false;
      if (isSlow) { isSlow = false; speedMult *= 2; }
    } else if (type === 'slow') {
      if (!isSlow) { speedMult /= 2; isSlow = true; }
      isShield = false; isDouble = false;
    }
  }

  // ---------- spawn timer & helpers ----------
  function addPopup(x, y, text) { popups.push({ x, y, text, alpha: 1 }); }

  // ---------- INIT UI ----------
  function init() {
    // ensure menu visible and canvas hidden initially
    if (mainMenu) try { mainMenu.style.display = 'flex'; } catch (e) { }
    canvas.style.display = 'none';
    resizeForViewport();
    // basic console hints
    console.log('Game engine loaded. Menu buttons auto-detected. Click menu to start.');
  }

  // small compatibility: alias function name
  function resizeForViewport() { resizeForViewport = resizeForViewport; resizeForViewport = function () { resizeForViewportImpl(); }; resizeForViewportImpl(); }
  function resizeForViewportImpl() { const scale = Math.min(window.innerWidth / W, window.innerHeight / H); canvas.style.transform = `translate(-50%, -50%) scale(${scale})`; if (mainMenu) { mainMenu.style.position = 'absolute'; mainMenu.style.top = '50%'; mainMenu.style.left = '50%'; mainMenu.style.transform = `translate(-50%, -50%) scale(${scale})`; } }

  // call init
  init();

  // expose debug helpers
  window._carGame = {
    startGame, stopToMenu, getState: () => ({
      score, robots: robots.length, flames: flames.length, powerups: powerups.length,
      speedMult, isShield, isDouble, isSlow, activePowerName
    })
  };

})(); // end