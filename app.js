'use strict';
const APP_VERSION = '1.7'; // 每次更新都要改，畫面上會顯示

/* ---------- 工具 ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem('hiit.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hiit.' + k, JSON.stringify(v)); } catch {} },
};
const fmt = sec => { sec = Math.max(0, Math.round(sec)); const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${String(s).padStart(2, '0')}`; };
const sayDur = sec => {
  sec = Math.round(sec); const m = Math.floor(sec / 60), s = sec % 60;
  if (!m) return `${s}秒`;
  return s ? `${m}分${s}秒` : `${m}分鐘`;
};

const TYPES = {
  mid:  { label: '中強度', color: 'var(--mid)' },
  hard: { label: '高強度', color: 'var(--hard)' },
  rest: { label: '休息',   color: 'var(--rest)' },
  warm: { label: '暖身',   color: 'var(--warm)' },
  cool: { label: '緩和',   color: 'var(--cool)' },
  prep: { label: '準備',   color: 'var(--prep)' },
};

/* ---------- 資料 ---------- */
const DEFAULT_SETTINGS = { voice: true, engine: 'clips', duck: true, rate: 1.05, countdown: 3, prep: 5, wakeMode: 'video', bgAudio: false, voiceURI: '' };
const settings = Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
const saveSettings = () => store.set('settings', settings);

function defaultWorkout() {
  return {
    id: uid(), name: '', mode: 'multi', rounds: 4, skipLastRest: true,
    simple: { work: 40, rest: 20 },
    segments: [
      { name: '中強度', sec: 180, type: 'mid' },
      { name: '高強度', sec: 60, type: 'hard' },
      { name: '休息', sec: 120, type: 'rest' },
    ],
    warmup: { on: false, sec: 300 },
    cooldown: { on: false, sec: 300 },
  };
}
let workout = Object.assign(defaultWorkout(), store.get('current', {}));
const saveCurrent = () => store.set('current', workout);
let plans = store.get('plans', []);
const savePlans = () => store.set('plans', plans);
let history = store.get('history', []);
const saveHistory = () => store.set('history', history);

/* ---------- 時間軸 ---------- */
function roundSegments(w) {
  const list = w.mode === 'simple'
    ? [{ name: '運動', sec: w.simple.work, type: 'hard' }, { name: '休息', sec: w.simple.rest, type: 'rest' }]
    : w.segments;
  return list.filter(s => s.sec > 0);
}
function buildTimeline(w, withPrep) {
  const t = [];
  if (withPrep && settings.prep > 0) t.push({ name: '準備', sec: settings.prep, type: 'prep', round: 0 });
  if (w.warmup.on && w.warmup.sec > 0) t.push({ name: '暖身', sec: w.warmup.sec, type: 'warm', round: 0 });
  const segs = roundSegments(w);
  for (let r = 1; r <= w.rounds; r++) {
    let list = segs;
    if (r === w.rounds && w.skipLastRest) {
      let end = list.length;
      while (end > 0 && list[end - 1].type === 'rest') end--;
      list = list.slice(0, end);
    }
    list.forEach((s, i) => t.push({ name: s.name || TYPES[s.type].label, sec: s.sec, type: s.type, round: r, part: i + 1, parts: segs.length }));
  }
  if (w.cooldown.on && w.cooldown.sec > 0) t.push({ name: '緩和', sec: w.cooldown.sec, type: 'cool', round: 0 });
  let acc = 0;
  t.forEach(s => { s.start = acc; acc += s.sec; });
  return t;
}
const totalSec = t => t.reduce((a, s) => a + s.sec, 0);

/* ---------- 語音 ---------- */
const synth = window.speechSynthesis;
let zhVoice = null;
function pickVoice() {
  if (!synth) return;
  const vs = synth.getVoices();
  zhVoice = vs.find(v => v.voiceURI === settings.voiceURI)
    || vs.find(v => /zh[-_]TW/i.test(v.lang))
    || vs.find(v => /zh[-_](HK|Hant)/i.test(v.lang))
    || vs.find(v => /^zh/i.test(v.lang)) || null;
  updateVoiceChip();
}
if (synth) { pickVoice(); synth.addEventListener?.('voiceschanged', () => { pickVoice(); if (currentTab === 'settings') renderSettings(); }); }

function speak(text, { interrupt = true } = {}) {
  if (!settings.voice || !synth) return;
  if (interrupt && (synth.speaking || synth.pending)) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = zhVoice?.lang || 'zh-TW';
  if (zhVoice) u.voice = zhVoice;
  u.rate = settings.rate;
  u.volume = 1;
  synth.speak(u);
}
function updateVoiceChip() {
  const el = $('#voiceState'); if (!el) return;
  const v = !settings.voice ? '語音關' : settings.engine === 'clips' ? (settings.bgAudio ? '鎖屏報時（會暫停音樂）' : '預錄語音') : '系統語音';
  el.textContent = `v${APP_VERSION}・${v}`;
}

function audioDiag() {
  if (settings.engine !== 'clips') return '系統語音模式';
  const st = { running: '已啟動', suspended: '暫停中', interrupted: '被中斷', closed: '已關閉' };
  return `音訊：${clip.ctx ? st[clip.ctx.state] || clip.ctx.state : '尚未啟動（點任一處）'}・音檔：${clip.buf ? '就緒' : clipRaw ? '解碼中' : '下載中'}・模式：${('audioSession' in navigator) ? navigator.audioSession.type : '不支援'}${clip.err ? '・' + clip.err : ''}`;
}

/* ---------- 預錄語音（Web Audio，說話時壓低音樂、可與 Spotify 並存） ---------- */
const AC = window.AudioContext || window.webkitAudioContext;
const clip = { ctx: null, buf: null, meta: null, active: [] };
const sessionType = () => settings.bgAudio ? 'playback' : settings.duck ? 'transient' : 'ambient';
function applySession() { try { if ('audioSession' in navigator) navigator.audioSession.type = sessionType(); } catch {} }
// 音檔先下載；AudioContext 一定要在使用者點擊當下才建立（iOS 規定），之後才解碼
let clipRaw = null, decoding = null;
const clipReady = Promise.all([
  fetch('audio/voice.json').then(r => r.json()),
  fetch('audio/voice.mp3').then(r => r.arrayBuffer()),
]).then(([m, a]) => { clip.meta = m; clipRaw = a; if (clip.ctx) decodeClips(); })
  .catch(e => { clip.err = '音檔下載失敗：' + e.message; });

function decodeClips() {
  if (clip.buf || decoding || !clipRaw || !clip.ctx) return;
  decoding = new Promise((ok, bad) => clip.ctx.decodeAudioData(clipRaw.slice(0), ok, bad))
    .then(b => {
      clip.buf = b;
      if (clip.pending && Date.now() - clip.pending.at < 3000) playClips(clip.pending.keys);
      clip.pending = null;
    })
    .catch(e => { clip.err = '音檔解碼失敗：' + (e?.message || e); decoding = null; });
}

// 必須在點擊當下呼叫，iOS 才允許出聲
function wakeAudio() {
  if (settings.engine !== 'clips' || !AC) return;
  applySession();
  if (!clip.ctx) clip.ctx = new AC();
  const c = clip.ctx;
  if (c.state !== 'running') {
    c.resume().catch(() => {});
    try { // iOS 解鎖：在點擊當下播一個極短的無聲片段
      const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0);
    } catch {}
  }
  decodeClips();
}
document.addEventListener('touchend', wakeAudio, { passive: true });
document.addEventListener('click', wakeAudio);

function playClips(keys) {
  if (!clip.buf) { clip.pending = { keys, at: Date.now() }; return; }
  const c = clip.ctx;
  if (c.state !== 'running') c.resume().catch(() => {});
  stopClips();
  let t = c.currentTime + 0.03;
  for (const k of keys) {
    const m = clip.meta[k]; if (!m) continue;
    const src = c.createBufferSource(); src.buffer = clip.buf; src.connect(c.destination);
    src.start(t, m[0], m[1]); t += m[1] + 0.04;
    clip.active.push(src);
  }
}
function stopClips() { clip.active.forEach(x => { try { x.stop(); } catch {} }); clip.active = []; }

const clipLabel = seg => (clip.meta && clip.meta['w_' + seg.name]) ? 'w_' + seg.name : 'w_' + TYPES[seg.type].label;
function durKeys(sec) {
  sec = Math.round(sec); const m = Math.min(Math.floor(sec / 60), 60), r = sec % 60;
  if (!m) return r ? [`s${r}`] : [];
  return r ? [`mm${m}`, `s${r}`] : [`m${m}`];
}
// 統一出口：預錄模式只用音檔，不碰系統語音（系統語音會暫停 Spotify）
function say(keys, text, opts) {
  if (!settings.voice) return;
  if (settings.engine === 'clips') playClips(keys); else speak(text, opts);
}
function stopVoice() { if (settings.engine === 'clips') stopClips(); else synth?.cancel(); }
const cue = {
  seg: seg => seg.type === 'prep' ? say(['w_準備'], '準備') : say([clipLabel(seg), ...durKeys(seg.sec)], `${seg.name}，${sayDur(seg.sec)}`),
  remain: (seg, r, pre = []) => say([...pre.map(w => 'w_' + w), clipLabel(seg), 'w_剩', ...durKeys(r)], `${pre.map(w => w + '，').join('')}${seg.name}，剩${sayDur(r)}`),
  count: n => say([`n${n}`], String(n)),
  word: w => say(['w_' + w], w, { interrupt: w !== '訓練完成' }),
};

/* ---------- 螢幕常亮 / 背景音軌 ---------- */
let wakeLock = null;
// 螢幕常亮：預設用無聲循環影片（沒有音軌，不會影響 Spotify）。
// 系統 Wake Lock API 在 iPhone 上報時會讓 Spotify 暫停（實測 2026-12-08），只當選項。
let keepVideo = null;
function lockScreen() {
  if (settings.wakeMode === 'video') {
    if (!keepVideo) {
      keepVideo = document.createElement('video');
      keepVideo.src = 'media/keepawake.mp4';
      keepVideo.muted = true; keepVideo.loop = true; keepVideo.playsInline = true;
      keepVideo.setAttribute('muted', ''); keepVideo.setAttribute('playsinline', '');
      keepVideo.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none;';
      document.body.appendChild(keepVideo);
    }
    keepVideo.play().catch(() => {});
  } else if (settings.wakeMode === 'api' && 'wakeLock' in navigator && !wakeLock) {
    navigator.wakeLock.request('screen').then(l => { wakeLock = l; l.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {});
  }
}
function unlockScreen() {
  keepVideo?.pause();
  try { wakeLock?.release(); } catch {} wakeLock = null;
}

let bgAudio = null;
function silentWavURL() {
  const rate = 8000, n = rate; // 1 秒靜音
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function startBgAudio() {
  if (!settings.bgAudio) return;
  if (!bgAudio) { bgAudio = new Audio(silentWavURL()); bgAudio.loop = true; bgAudio.setAttribute('playsinline', ''); }
  bgAudio.play().catch(() => {});
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: '間歇計時', artist: workout.name || '訓練中' });
  }
}
function stopBgAudio() { bgAudio?.pause(); }

/* ---------- 計時引擎（以絕對時間計算，切回時自動校正） ---------- */
const run = { tl: null, total: 0, startAt: 0, offset: 0, running: false, active: false, done: false, lastIdx: -1, lastCount: null, lastTick: 0, timer: null };

const elapsedMs = () => run.running ? Date.now() - run.startAt : run.offset;
function locate(ms) {
  const s = ms / 1000;
  for (let i = 0; i < run.tl.length; i++) {
    const seg = run.tl[i];
    if (s < seg.start + seg.sec) return { idx: i, seg, remain: seg.start + seg.sec - s, inSeg: s - seg.start };
  }
  const last = run.tl.length - 1;
  return { idx: last, seg: run.tl[last], remain: 0, inSeg: run.tl[last].sec };
}

const announce = seg => cue.seg(seg);

function startWorkout() {
  const tl = buildTimeline(workout, true);
  if (!tl.length || totalSec(tl) <= 0) { alert('請先設定至少一段大於 0 秒的時間'); return; }
  run.tl = tl; run.total = totalSec(tl);
  run.offset = 0; run.startAt = Date.now(); run.running = true; run.active = true; run.done = false;
  run.lastIdx = 0; run.lastCount = null; run.lastTick = Date.now();
  wakeAudio();
  announce(tl[0]); // 在點擊當下出聲，解鎖 iOS 音訊
  startBgAudio(); lockScreen();
  document.body.classList.add('running');
  $('#idle').hidden = true; $('#run').hidden = false; $('#runBanner').hidden = true;
  $('#runStrip').innerHTML = tl.map(s => `<i style="flex:${s.sec};--c:${TYPES[s.type].color}"></i>`).join('');
  startTicker(); renderRun();
}

function startTicker() { clearInterval(run.timer); run.timer = setInterval(tick, 200); }
function stopTicker() { clearInterval(run.timer); run.timer = null; }

function tick() {
  if (!run.active || run.done) return;
  const now = Date.now();
  const jumped = run.running && now - run.lastTick > 2500; // 從背景／鎖屏回來
  run.lastTick = now;
  const ms = elapsedMs();
  if (ms >= run.total * 1000) { finish(true); return; }
  const { idx, seg, remain, inSeg } = locate(ms);

  if (idx !== run.lastIdx) {
    run.lastIdx = idx; run.lastCount = null;
    if (jumped) {
      cue.remain(seg, Math.ceil(remain));
      showBanner(`已校正：目前是「${seg.name}」`);
    } else announce(seg);
  } else if (jumped) {
    showBanner('已校正時間');
  }

  const n = Math.ceil(remain);
  if (run.running && !jumped && settings.countdown > 0 && n <= settings.countdown && n >= 1
      && n !== run.lastCount && inSeg > 1.2) {
    run.lastCount = n;
    cue.count(n);
  }
  renderRun();
}

let bannerTimer = null;
function showBanner(text) {
  const b = $('#runBanner'); b.textContent = text; b.hidden = false;
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { b.hidden = true; }, 4000);
}

function pauseResume() {
  if (!run.active || run.done) return;
  if (run.running) {
    run.offset = elapsedMs(); run.running = false;
    stopVoice(); stopBgAudio(); unlockScreen();
    cue.word('暫停');
  } else {
    run.startAt = Date.now() - run.offset; run.running = true; run.lastTick = Date.now();
    const { seg, remain } = locate(run.offset);
    wakeAudio();
    cue.remain(seg, Math.ceil(remain), ['繼續']);
    startBgAudio(); lockScreen();
  }
  renderRun();
}

function jump(dir) {
  if (!run.active || run.done) return;
  const ms = elapsedMs();
  const { idx, seg, inSeg } = locate(ms);
  let target;
  if (dir > 0) {
    if (idx >= run.tl.length - 1) { finish(true); return; }
    target = run.tl[idx + 1].start;
  } else {
    target = inSeg > 2 || idx === 0 ? seg.start : run.tl[idx - 1].start;
  }
  run.offset = target * 1000 + 1;
  if (run.running) run.startAt = Date.now() - run.offset;
  run.lastTick = Date.now();
  const n = locate(run.offset);
  run.lastIdx = n.idx; run.lastCount = null;
  wakeAudio();
  announce(n.seg);
  renderRun();
}

function finish(completed) {
  const ms = Math.min(elapsedMs(), run.total * 1000);
  stopTicker(); stopVoice();
  run.running = false; run.done = true; run.offset = ms;
  const workSec = Math.round(ms / 1000) - (run.tl[0]?.type === 'prep' ? Math.min(run.tl[0].sec, Math.round(ms / 1000)) : 0);
  if (completed || workSec >= 30) {
    history.unshift({ id: uid(), at: Date.now(), name: workout.name || summaryName(workout), sec: workSec, completed });
    history = history.slice(0, 500); saveHistory();
  }
  if (completed) cue.word('訓練完成');
  stopBgAudio(); unlockScreen();
  renderRun();
}

function closeRun() {
  if (run.active && !run.done) {
    if (!confirm('要結束這次訓練嗎？')) return;
    finish(false);
  }
  run.active = false; run.done = false; stopTicker();
  document.body.classList.remove('running');
  $('#run').hidden = true; $('#idle').hidden = false;
  renderIdle();
}

function renderRun() {
  const el = $('#run');
  if (run.done) {
    el.style.setProperty('--seg', 'var(--ok)');
    el.className = 'done';
    $('#runName').textContent = '訓練完成';
    $('#runClock').textContent = fmt(history[0]?.sec ?? run.offset / 1000);
    $('#runBarFill').style.transform = 'scaleX(1)';
    $('#runNext').textContent = `${workout.rounds} 組完成`;
    $('#runRound').textContent = workout.name || '';
    $('#runTotal').textContent = '';
    $('#btnPause').textContent = '返回';
    $('#runBanner').hidden = true;
    return;
  }
  const ms = elapsedMs();
  const { idx, seg, remain } = locate(ms);
  el.style.setProperty('--seg', TYPES[seg.type].color);
  const ending = run.running && settings.countdown > 0 && remain <= settings.countdown;
  el.className = (run.running ? '' : 'paused') + (ending ? ' ending' : '');
  const strip = $('#runStrip').children;
  for (let i = 0; i < strip.length; i++) strip[i].className = i < idx ? 'past' : i === idx ? 'now' : '';
  if (strip[idx]) strip[idx].style.setProperty('--p', `${clamp((1 - remain / seg.sec) * 100, 0, 100)}%`);
  $('#runName').textContent = run.running ? seg.name : `${seg.name}（暫停）`;
  $('#runClock').textContent = fmt(Math.ceil(remain));
  $('#runBarFill').style.transform = `scaleX(${clamp(1 - remain / seg.sec, 0, 1)})`;
  const nx = run.tl[idx + 1];
  $('#runNext').textContent = nx ? `下一段：${nx.name} ${fmt(nx.sec)}` : '最後一段';
  $('#runRound').textContent = seg.round ? `第 ${seg.round} / ${workout.rounds} 組 · ${seg.part}/${seg.parts} 段` : seg.name;
  $('#runTotal').textContent = `剩 ${fmt(Math.ceil(run.total - ms / 1000))}`;
  $('#btnPause').textContent = run.running ? '暫停' : '繼續';
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && run.active && !run.done) {
    if (run.running) wakeAudio();
    tick();
    if (run.running) lockScreen();
  }
});

/* ---------- 編輯器 ---------- */
function summaryName(w) {
  const segs = roundSegments(w);
  return `${segs.map(s => `${s.name || TYPES[s.type].label}${fmt(s.sec)}`).join('→')} ×${w.rounds}`;
}

const durHTML = (key, sec) => {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `<span class="dur"><input type="number" inputmode="numeric" min="0" max="99" data-dur="${key}" data-part="m" value="${m}" aria-label="分鐘">分<input type="number" inputmode="numeric" min="0" max="59" data-dur="${key}" data-part="s" value="${s}" aria-label="秒">秒</span>`;
};
const switchHTML = (key, on) => `<label class="switch"><input type="checkbox" data-toggle="${key}" ${on ? 'checked' : ''}><span></span></label>`;

function renderIdle() {
  document.querySelectorAll('.seg-switch button').forEach(b => b.classList.toggle('on', b.dataset.mode === workout.mode));
  const w = workout;
  let h = `<div class="card">
    <div class="field"><span class="lbl">組數</span>
      <span class="stepper"><button data-act="rounds-">−</button><input type="number" inputmode="numeric" data-k="rounds" value="${w.rounds}"><button data-act="rounds+">＋</button></span></div>
    <div class="field"><span class="lbl">最後一組不休息<span class="hint">最後一組跑完運動段就結束（跳過結尾的休息段）</span></span>${switchHTML('skipLastRest', w.skipLastRest)}</div>
  </div>`;

  if (w.mode === 'simple') {
    h += `<div class="card">
      <div class="field"><span class="lbl" style="color:var(--hard);font-weight:700">運動</span>${durHTML('simple.work', w.simple.work)}</div>
      <div class="field"><span class="lbl" style="color:var(--rest);font-weight:700">休息</span>${durHTML('simple.rest', w.simple.rest)}</div>
    </div>`;
  } else {
    h += `<p class="note">每一組依序跑完下面所有段落，每段開始時會語音報出名稱與時間。${settings.voice && settings.engine === 'clips' ? '（預錄語音會把自訂段名唸成它的類型）' : ''}</p>`;
    w.segments.forEach((s, i) => {
      const last = w.segments.length - 1;
      h += `<div class="seg" data-i="${i}" style="--c:${TYPES[s.type].color}">
        <div class="seg-row">
          <span class="seg-no">${i + 1}</span>
          <input class="name" data-seg="name" value="${esc(s.name)}" placeholder="${TYPES[s.type].label}" maxlength="20" aria-label="第 ${i + 1} 段名稱">
          <button class="icon-btn" data-act="del" aria-label="刪除第 ${i + 1} 段" ${last === 0 ? 'disabled' : ''}><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="seg-row">
          ${durHTML('seg.' + i, s.sec)}
          <span class="seg-move">
            <button class="icon-btn" data-act="up" aria-label="上移第 ${i + 1} 段" ${i === 0 ? 'disabled' : ''}><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg></button>
            <button class="icon-btn" data-act="down" aria-label="下移第 ${i + 1} 段" ${i === last ? 'disabled' : ''}><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
          </span>
        </div>
        <div class="types" role="radiogroup" aria-label="強度">${['mid', 'hard', 'rest'].map(t => `<button role="radio" aria-checked="${s.type === t}" data-type="${t}" class="${s.type === t ? 'on' : ''}" style="--tc:${TYPES[t].color}">${TYPES[t].label}</button>`).join('')}</div>
      </div>`;
    });
    h += `<button class="add" data-act="add">＋ 新增段落</button>`;
  }

  h += `<div class="card">
    <div class="field"><span class="lbl">暖身<span class="hint">第一組前跑一次</span></span>${w.warmup.on ? durHTML('warmup', w.warmup.sec) : ''}${switchHTML('warmup', w.warmup.on)}</div>
    <div class="field"><span class="lbl">緩和<span class="hint">全部組數完成後跑一次</span></span>${w.cooldown.on ? durHTML('cooldown', w.cooldown.sec) : ''}${switchHTML('cooldown', w.cooldown.on)}</div>
  </div>`;
  $('#editor').innerHTML = h;
  renderHero();
  updateVoiceChip();
}

// 訓練形狀：高度代表強度，寬度代表時間
const SHAPE_H = { hard: 100, mid: 70, warm: 50, cool: 50, rest: 30, prep: 30 };
const shapeHTML = tl => tl.map(s => `<i style="flex:${s.sec};height:${SHAPE_H[s.type]}%;background:${TYPES[s.type].color}"></i>`).join('');

function renderHero() {
  const tl = buildTimeline(workout, false);
  const tot = totalSec(tl);
  $('#totalTime').textContent = fmt(tot);
  $('#heroBars').innerHTML = shapeHTML(tl);
}

function setDur(key, sec) {
  sec = clamp(sec, 0, 99 * 60 + 59);
  if (key === 'simple.work') workout.simple.work = sec;
  else if (key === 'simple.rest') workout.simple.rest = sec;
  else if (key === 'warmup') workout.warmup.sec = sec;
  else if (key === 'cooldown') workout.cooldown.sec = sec;
  else if (key.startsWith('seg.')) workout.segments[+key.slice(4)].sec = sec;
}

const editor = $('#editor');
editor.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.dur) {
    const box = t.closest('.dur');
    const m = parseInt(box.querySelector('[data-part=m]').value, 10) || 0;
    const s = parseInt(box.querySelector('[data-part=s]').value, 10) || 0;
    setDur(t.dataset.dur, m * 60 + s);
    saveCurrent(); renderIdle(); return;
  }
  if (t.dataset.k === 'rounds') { workout.rounds = clamp(parseInt(t.value, 10) || 1, 1, 99); saveCurrent(); renderIdle(); return; }
  if (t.dataset.toggle) {
    const k = t.dataset.toggle;
    if (k === 'skipLastRest') workout.skipLastRest = t.checked;
    else workout[k].on = t.checked;
    saveCurrent(); renderIdle();
  }
});
editor.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.seg === 'name') {
    workout.segments[+t.closest('.seg').dataset.i].name = t.value.trim();
    saveCurrent(); renderHero();
  }
});
editor.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const segEl = b.closest('.seg'); const i = segEl ? +segEl.dataset.i : -1;
  const segs = workout.segments;
  if (b.dataset.type) {
    const s = segs[i], old = s.type; s.type = b.dataset.type;
    if (!s.name || s.name === TYPES[old].label) s.name = TYPES[s.type].label;
  } else switch (b.dataset.act) {
    case 'rounds-': workout.rounds = clamp(workout.rounds - 1, 1, 99); break;
    case 'rounds+': workout.rounds = clamp(workout.rounds + 1, 1, 99); break;
    case 'up': if (i > 0) [segs[i - 1], segs[i]] = [segs[i], segs[i - 1]]; break;
    case 'down': if (i < segs.length - 1) [segs[i + 1], segs[i]] = [segs[i], segs[i + 1]]; break;
    case 'del': if (segs.length > 1) segs.splice(i, 1); break;
    case 'add': segs.push({ name: '高強度', sec: 60, type: 'hard' }); break;
    default: return;
  }
  saveCurrent(); renderIdle();
});
editor.addEventListener('focusin', e => { if (e.target.matches('.dur input, .stepper input')) e.target.select(); });

document.querySelectorAll('.seg-switch button').forEach(b => b.addEventListener('click', () => {
  workout.mode = b.dataset.mode; saveCurrent(); renderIdle();
}));

$('#btnStart').addEventListener('click', startWorkout);
$('#btnPause').addEventListener('click', () => run.done ? closeRun() : pauseResume());
$('#btnPrev').addEventListener('click', () => jump(-1));
$('#btnNext').addEventListener('click', () => jump(1));
$('#btnStop').addEventListener('click', closeRun);
$('#btnSave').addEventListener('click', () => {
  const name = prompt('課表名稱', workout.name || summaryName(workout));
  if (name === null) return;
  workout.name = name.trim() || summaryName(workout);
  const copy = JSON.parse(JSON.stringify(workout));
  const idx = plans.findIndex(p => p.id === workout.id);
  if (idx >= 0 && confirm(`「${plans[idx].name}」已存在，要覆蓋嗎？（取消＝另存新課表）`)) plans[idx] = copy;
  else { copy.id = workout.id = uid(); plans.unshift(copy); }
  savePlans(); saveCurrent();
  alert(`已儲存「${workout.name}」`);
});

/* ---------- 課表 ---------- */
function renderPlans() {
  if (!plans.length) { $('#plans').innerHTML = `<div class="empty">還沒有儲存的課表<br>在「計時」頁設定好後按「儲存課表」</div>`; return; }
  $('#plans').innerHTML = plans.map((p, i) => {
    const tl = buildTimeline(p, false);
    return `<div class="card plan" data-i="${i}">
    <div class="head"><div class="title">${esc(p.name)}</div><div class="meta">${p.rounds} 組・${fmt(totalSec(tl))}</div></div>
    <div class="shape sm" aria-hidden="true">${shapeHTML(tl)}</div>
    <div class="acts">
      <button class="btn ghost sm" data-act="rename">改名</button>
      <button class="btn ghost sm danger" data-act="del">刪除</button>
      <button class="btn primary sm" data-act="load">載入</button>
    </div></div>`;
  }).join('');
}
$('#plans').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const i = +b.closest('.plan').dataset.i, p = plans[i];
  if (b.dataset.act === 'load') {
    workout = Object.assign(defaultWorkout(), JSON.parse(JSON.stringify(p)));
    saveCurrent(); showTab('timer');
  } else if (b.dataset.act === 'rename') {
    const n = prompt('新名稱', p.name); if (n && n.trim()) { p.name = n.trim(); if (workout.id === p.id) { workout.name = p.name; saveCurrent(); } savePlans(); renderPlans(); }
  } else if (b.dataset.act === 'del') {
    if (confirm(`刪除「${p.name}」？`)) { plans.splice(i, 1); savePlans(); renderPlans(); }
  }
});

/* ---------- 紀錄 ---------- */
function renderLog() {
  const now = new Date();
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
  const week = history.filter(h => h.at >= weekStart);
  const stats = `<div class="stats">
    <div><b>${week.length}</b><small>本週次數</small></div>
    <div><b>${Math.round(week.reduce((a, h) => a + h.sec, 0) / 60)}</b><small>本週分鐘</small></div>
    <div><b>${history.length}</b><small>累計次數</small></div></div>`;
  if (!history.length) { $('#log').innerHTML = stats + `<div class="empty">完成一次訓練後會出現在這裡</div>`; return; }
  let h = stats, lastDay = '';
  for (const e of history) {
    const d = new Date(e.at);
    const day = d.toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
    if (day !== lastDay) { h += `<div class="day">${day}</div>`; lastDay = day; }
    h += `<div class="card entry"><div><div>${esc(e.name)}</div><span class="tag ${e.completed ? 'ok' : ''}">${e.completed ? '完成' : '中途結束'}</span></div>
      <div class="r"><div>${fmt(e.sec)}</div><span class="when">${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}</span></div></div>`;
  }
  h += `<button class="btn ghost sm danger" id="clearLog" style="margin-top:16px">清除全部紀錄</button>`;
  $('#log').innerHTML = h;
  $('#clearLog').onclick = () => { if (confirm('確定清除全部訓練紀錄？無法復原。')) { history = []; saveHistory(); renderLog(); } };
}

/* ---------- 設定 ---------- */
function renderSettings() {
  const voices = synth ? synth.getVoices().filter(v => /^zh/i.test(v.lang)) : [];
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`).join('');
  $('#settings').innerHTML = `
  <div class="card">
    <div class="field"><span class="lbl">語音播報</span>${switchHTML('s.voice', settings.voice)}</div>
    <div class="field"><span class="lbl">語音來源<span class="hint">${settings.engine === 'clips' ? '可邊聽 Spotify 邊報時。自訂段名會唸成它的類型（中強度／高強度／休息）。' : '可唸出自訂段名，但在 iPhone 上會讓 Spotify 暫停'}</span></span><select class="pick" data-s="engine">${opt([['clips', '預錄語音'], ['speech', '系統語音']], settings.engine)}</select></div>
    ${settings.engine === 'clips' ? `
    <div class="field"><span class="lbl">背景音樂<span class="hint">${settings.duck ? '說話時音樂自動變小聲，說完恢復' : '音樂音量不變；手機開靜音撥桿時會聽不到提示'}</span></span><select class="pick" data-s="duck">${opt([[1, '說話時壓低'], [0, '不壓低']], settings.duck ? 1 : 0)}</select></div>` : `
    <div class="field"><span class="lbl">中文語音</span><select class="pick" data-s="voiceURI">${opt([['', '自動（台灣中文優先）'], ...voices.map(v => [v.voiceURI, `${v.name}（${v.lang}）`])], settings.voiceURI)}</select></div>
    <div class="field"><span class="lbl">語速</span><select class="pick" data-s="rate">${opt([[0.9, '慢'], [1.05, '正常'], [1.2, '快']], settings.rate)}</select></div>`}
    <div class="field"><span class="lbl">換段前倒數<span class="hint">每段結束前唸「3、2、1」</span></span><select class="pick" data-s="countdown">${opt([[0, '關閉'], [3, '3 秒'], [5, '5 秒'], [10, '10 秒']], settings.countdown)}</select></div>
    <div class="field"><span class="lbl">開始前準備</span><select class="pick" data-s="prep">${opt([[0, '不需要'], [5, '5 秒'], [10, '10 秒'], [15, '15 秒']], settings.prep)}</select></div>
    <div class="field"><span class="lbl">試聽語音<span class="hint" id="audioDiag">${audioDiag()}</span></span><button class="btn ghost sm" id="testVoice">播放</button></div>
  </div>
  <div class="card">
    <div class="field"><span class="lbl">計時中螢幕常亮<span class="hint">${{ video: '用無聲影片保持螢幕亮著，不影響音樂', api: '系統方式最穩定，但在 iPhone 上報時會讓 Spotify 暫停', off: '可改到 iPhone 設定 →「螢幕顯示與亮度」→「自動鎖定」設為「永不」' }[settings.wakeMode]}</span></span><select class="pick" data-s="wakeMode">${opt([['video', '無聲影片'], ['api', '系統方式'], ['off', '關閉']], settings.wakeMode)}</select></div>
    <div class="field"><span class="lbl">鎖屏報時（實驗）<span class="hint">鎖屏時也盡量繼續報時，但會讓 Spotify 暫停。在 iPhone 網頁上「鎖屏報時」和「邊聽音樂」只能選一個。</span></span>${switchHTML('s.bgAudio', settings.bgAudio)}</div>
  </div>
  <div class="card">
    <div class="field"><span class="lbl">加到主畫面<span class="hint">Safari 點「分享」→「加入主畫面」，就能全螢幕開啟、離線使用</span></span></div>
    <div class="field"><span class="lbl">使用提醒<span class="hint">訓練時建議讓本頁保持在前景。切到其他 App 或鎖屏時報時可能延遲或漏掉；切回來時倒數會自動校正到正確位置。</span></span></div>
  </div>
  <p class="note" style="text-align:center">課表與紀錄只存在這支手機的瀏覽器裡。<br>版本 ${APP_VERSION}</p>`;
}
$('#settings').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.toggle?.startsWith('s.')) settings[t.dataset.toggle.slice(2)] = t.checked;
  else if (t.dataset.s) {
    const k = t.dataset.s;
    settings[k] = ['voiceURI', 'engine', 'wakeMode'].includes(k) ? t.value : k === 'duck' ? t.value === '1' : Number(t.value);
    if (k === 'voiceURI') pickVoice();
    if (['engine', 'duck', 'wakeMode'].includes(k)) renderSettings();
  }
  saveSettings(); updateVoiceChip(); applySession();
});
$('#settings').addEventListener('click', e => {
  if (e.target.id === 'testVoice') {
    if (!settings.voice) { alert('請先開啟語音播報'); return; }
    wakeAudio();
    cue.seg({ name: '高強度', type: 'hard', sec: 60 });
    if (settings.countdown) [3, 2, 1].forEach((n, i) => setTimeout(() => cue.count(n), 2200 + i * 1000));
    [300, 1500, 5000].forEach(ms => setTimeout(() => { const d = $('#audioDiag'); if (d) d.textContent = audioDiag(); }, ms));
  }
});

/* ---------- 分頁 ---------- */
let currentTab = 'timer';
function showTab(name) {
  currentTab = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + name));
  document.querySelectorAll('#tabs button').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (name === 'timer') renderIdle();
  if (name === 'plans') renderPlans();
  if (name === 'log') renderLog();
  if (name === 'settings') renderSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

renderIdle();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
