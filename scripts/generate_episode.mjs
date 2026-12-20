import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const STATE_PATH = path.join(ROOT, 'scripts', 'state.json');
const OUT_DIR = path.join(ROOT, 'out');
fs.mkdirSync(OUT_DIR, { recursive: true });

const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
const day = state.day;
const daysLeft = state.daysLeft;
const opts = state.lastOptions;

// 1. Parse comments (passed via COMMENTS_JSON env var) OR trigger roulette fallback!
// Rule: if NO comments OR only 1 off-topic comment -> spin roulette through all 3 options.
function pickWinningOption() {
  const raw = process.env.COMMENTS_JSON || '[]';
  let comments = [];
  try { comments = JSON.parse(raw); } catch { comments = []; }

  const relevant = comments
    .filter(c => c && typeof c.text === 'string' && /\b[123]\b|руками|пентхаус|кот/i.test(c.text))
    .sort((a, b) => (b.likes || 0) - (a.likes || 0));

  if (relevant.length === 0) {
    return { usedRoulette: true, winnerIdx: Math.floor(Math.random() * 3), commentText: null };
  }
  const top = relevant[0].text.toLowerCase();
  let idx = 0;
  if (/\b2\b|пентхаус/.test(top)) idx = 1;
  else if (/\b3\b|кот/.test(top)) idx = 2;
  return { usedRoulette: false, winnerIdx: idx, commentText: relevant[0].text };
}

const pick = pickWinningOption();
const winner = opts[pick.winnerIdx];

// 2. Build next day's story stats & choices
const budgetDelta = pick.winnerIdx === 0 ? 3000 : pick.winnerIdx === 1 ? 7500 : -100;
const ratingDelta = pick.winnerIdx === 0 ? 0.5 : pick.winnerIdx === 1 ? 0.8 : 0.4;
const nextBudget = Math.max(0, state.budget + budgetDelta);
const nextRating = Math.min(5.0, +(state.rating + ratingDelta).toFixed(1));

const nextOptions = [
  { short: 'РЕКЛАМА', sub1: 'КУПИТЬ ЛИСТОВКИ', sub2: '-1 000 ₽' },
  { short: 'РОБИ УР.2', sub1: 'НОВЫЙ МОТОР',   sub2: '-2 500 ₽' },
  { short: 'КОФЕЙНЯ', sub1: 'НОЧНАЯ УБОРКА',   sub2: '+4 500 ₽' },
];

// 3. Build structured Russian script: HOOK -> (ROULETTE or CHOICE) -> STORY -> ENDING
const hookLine = `День ${day}! До приезда комиссии осталось ${daysLeft} дней.`;
const introLine = pick.usedRoulette
  ? `Комментариев не было, поэтому крутим рулетку! Выпадает вариант ${pick.winnerIdx + 1}: ${winner.short}!`
  : `Самый залайканный комментарий выбрал вариант ${pick.winnerIdx + 1}: ${winner.short}!`;
const storyLine = pick.winnerIdx === 0
  ? `Беру тряпку, ведро и спокойно добиваю эту квартиру руками. Спина ноет, но заказ закрыт честно! Плюс три тысячи в кассу и рейтинг растёт.`
  : pick.winnerIdx === 1
  ? `Покупаю новый фильтр для Роби и лечу в пентхаус наверх. Успели за пять минут, всё блестит! Забираем восемь тысяч и плюс к рейтингу.`
  : `Покупаю рыжему коту сосиску. Он мурлычет и лапой отодвигает ковёр — а там потерянная купюра и секретный контакт клиента!`;
const endLine = `Пишите одно слово или цифру в комментариях на день ${day + 1}. Первое: реклама на листовки. Второе: прокачать Роби до второго уровня. Или третье: ночная уборка кофейни. Голосуйте!`;

const fullText = `${hookLine} ${introLine} ${storyLine} ${endLine}`;
console.log(`=== Generating Day ${day} (roulette=${pick.usedRoulette}, winner=${winner.short}) ===`);

// 4. Generate Russian voiceover with reliable multi-tier fallback for cloud runners
const mp3Path = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}_voice.mp3`);
const vttPath = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}_voice.vtt`);
const txtPath = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}_script.txt`);
fs.writeFileSync(txtPath, fullText, 'utf8');

let hasVtt = false;
try {
  console.log('Trying edge-tts (ru-RU-DmitryNeural)...');
  execSync(
    `edge-tts --voice ru-RU-DmitryNeural --rate=+6% --file "${txtPath}" --write-media "${mp3Path}" --write-subtitles "${vttPath}"`,
    { stdio: 'inherit', timeout: 45000 }
  );
  hasVtt = fs.existsSync(vttPath) && fs.statSync(vttPath).size > 20;
} catch (err) {
  console.warn('edge-tts blocked/failed on cloud IP, falling back to gTTS (ru)...');
  try {
    execSync(
      `gtts-cli --lang ru --file "${txtPath}" --output "${mp3Path}"`,
      { stdio: 'inherit', timeout: 45000 }
    );
  } catch (err2) {
    console.warn('gTTS failed, falling back to offline espeak-ng (ru)...');
    const wavTmp = mp3Path.replace(/\.mp3$/, '.wav');
    execSync(`espeak-ng -v ru -s 165 -f "${txtPath}" -w "${wavTmp}"`, { stdio: 'inherit' });
    execSync(`ffmpeg -y -i "${wavTmp}" -ar 44100 -ac 2 "${mp3Path}"`, { stdio: 'pipe' });
  }
}

const dur = parseFloat(
  execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${mp3Path}"`).toString().trim()
);

// Convert VTT (or raw text + audio duration) to compact y0u_alsolo-style ASS subtitles (NO box!)
function buildAss(vttFile, textFallback, totalDur, assFile) {
  const fmtAss = s => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = (s % 60).toFixed(2).padStart(5, '0');
    return `${h}:${String(m).padStart(2, '0')}:${sec}`;
  };
  const chunkWords = (words) => {
    const groups = [];
    let cur = [];
    for (const w of words) {
      if (cur.length >= 3 || (cur.join(' ').length + w.length > 20 && cur.length >= 1)) {
        groups.push(cur.join(' '));
        cur = [w];
      } else cur.push(w);
    }
    if (cur.length) groups.push(cur.join(' '));
    return groups;
  };

  const events = [];
  if (vttFile && fs.existsSync(vttFile) && fs.statSync(vttFile).size > 20) {
    const raw = fs.readFileSync(vttFile, 'utf8').replace(/\r/g, '');
    const toSec = ts => {
      const p = ts.split(':');
      return p.length === 3 ? +p[0] * 3600 + +p[1] * 60 + parseFloat(p[2]) : +p[0] * 60 + parseFloat(p[1]);
    };
    for (const blk of raw.split(/\n\n+/)) {
      const lines = blk.trim().split('\n');
      const ti = lines.findIndex(l => l.includes('-->'));
      if (ti === -1) continue;
      const [t0, t1] = lines[ti].split('-->').map(s => toSec(s.trim()));
      const words = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const groups = chunkWords(words);
      const totalW = groups.reduce((a, g) => a + Math.max(3, g.length), 0);
      let cursor = Math.max(0, t0);
      groups.forEach((g, idx) => {
        const share = Math.max(0.25, t1 - t0) * (Math.max(3, g.length) / totalW);
        const color = idx % 2 === 1 ? '&H0015CCFA&' : '&H00FFFFFF&';
        events.push(`Dialogue: 0,${fmtAss(cursor)},${fmtAss(cursor + share)},Default,,0,0,0,,{\\c${color}}${g.toUpperCase()}`);
        cursor += share;
      });
    }
  } else {
    const words = textFallback.trim().split(/\s+/).filter(Boolean);
    const groups = chunkWords(words);
    const totalW = groups.reduce((a, g) => a + Math.max(3, g.length), 0);
    let cursor = 0;
    groups.forEach((g, idx) => {
      const share = Math.max(0.3, totalDur * (Math.max(3, g.length) / totalW));
      const color = idx % 2 === 1 ? '&H0015CCFA&' : '&H00FFFFFF&';
      events.push(`Dialogue: 0,${fmtAss(cursor)},${fmtAss(cursor + share)},Default,,0,0,0,,{\\c${color}}${g.toUpperCase()}`);
      cursor += share;
    });
  }

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,58,&H00FFFFFF&,&H0015CCFA&,&H00181C24&,&H00000000&,-1,0,0,0,100,100,0,0,1,6,2,2,48,140,470,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  fs.writeFileSync(assFile, header + events.join('\n') + '\n', 'utf8');
}

const assPath = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}.ass`);
buildAss(hasVtt ? vttPath : null, fullText, dur, assPath);

// 5. Build visual beats matching exact structure: HOOK -> ROULETTE -> STORY -> SPLIT CHOICE
const S_START = { days: daysLeft, rating: state.rating.toFixed(1), money: `${state.budget} ₽` };
const S_AFTER = { days: Math.max(0, daysLeft - 1), rating: nextRating.toFixed(1), money: `${nextBudget} ₽` };

const beats = [
  { t0: 0, t1: Math.min(4.2, dur * 0.12), expr: 'deadpan', pose: 'idle', mud: 0.5, robi: true, robiX: 770, dayBanner: true, stats: S_START },
  ...(pick.usedRoulette
    ? [{ t0: dur * 0.12, t1: dur * 0.28, expr: 'think', pose: 'idle', mud: 0.5, robi: true, robiX: 770, roulette: { options: opts, winnerIdx: pick.winnerIdx }, stats: S_START }]
    : [{ t0: dur * 0.12, t1: dur * 0.24, expr: 'smile', pose: 'point', mud: 0.5, robi: true, robiX: 770, bubble: { text: `ВАРИАНТ ${pick.winnerIdx + 1}`, x: 690, y: 635 }, stats: S_START }]),
  { t0: dur * 0.28, t1: dur * 0.44, expr: 'smirk', pose: 'spray', mud: 0.9, robi: true, robiX: 740, cat: true, badge: { text: winner.short, x: 715, y: 365, bg: '#22c55e', fg: '#ffffff', rot: -0.04 }, stats: S_START },
  { t0: dur * 0.44, t1: dur * 0.58, expr: 'deadpan', pose: 'point', mud: 0.4, robi: true, robiX: 750, cat: true, bubble: { text: 'РАБОТАЕМ', x: 695, y: 635 }, stats: S_AFTER },
  { t0: dur * 0.58, t1: dur * 0.72, expr: 'smile', pose: 'idle', mud: 0.05, robi: true, robiX: 750, cat: true, badge: { text: `БЮДЖЕТ: ${nextBudget} ₽`, x: 720, y: 365, bg: '#38bdf8', fg: '#161a24', rot: 0.04 }, stats: S_AFTER },
  { t0: dur * 0.72, t1: dur * 0.80, choice: true, activeOpt: 0, stats: S_AFTER },
  { t0: dur * 0.80, t1: dur * 0.86, choice: true, activeOpt: 1, stats: S_AFTER },
  { t0: dur * 0.86, t1: dur * 0.92, choice: true, activeOpt: 2, stats: S_AFTER },
  { t0: dur * 0.92, t1: dur + 1,    choice: true, activeOpt: 3, stats: S_AFTER },
];

// 6. Render clean canvas video via Playwright Chromium (1080x1920, 30 FPS)
const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--allow-file-access-from-files'],
});
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
await page.goto(`file://${path.join(ROOT, 'engine', 'scene.html')}`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__ASSETS_READY === true, { timeout: 25000 });

await page.evaluate((epData) => {
  window.__ep = epData;
  window.__startMs = performance.now();
  const c = document.getElementById('c');
  const stream = c.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
  window.__recChunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) window.__recChunks.push(e.data); };
  window.__recStopped = new Promise(res => { rec.onstop = res; });
  window.__rec = rec;
  rec.start(500);
}, { day, duration: dur, beats, choiceOptions: nextOptions });

await page.waitForTimeout(Math.round((dur + 0.5) * 1000));

const b64 = await page.evaluate(async () => {
  window.__rec.stop();
  await window.__recStopped;
  const blob = new Blob(window.__recChunks, { type: 'video/webm' });
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
});
await browser.close();

const webmPath = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}.webm`);
const outMp4 = path.join(OUT_DIR, `ep${String(day).padStart(2, '0')}_day${day}_of_15.mp4`);
fs.writeFileSync(webmPath, Buffer.from(b64, 'base64'));

// Burn exact ASS subtitles + broadcast yuv420p (tv, bt709), GOP=30, +faststart, stereo AAC 44100 Hz
const escAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
execSync(
  `ffmpeg -y -i "${webmPath}" -i "${mp3Path}" ` +
  `-vf "ass='${escAss}',scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" ` +
  `-af "aresample=44100,aformat=sample_rates=44100:channel_layouts=stereo,volume=1.35,alimiter=limit=0.95" ` +
  `-map 0:v:0 -map 1:a:0 -r 30 -fps_mode cfr -c:v libx264 -profile:v high -level 4.1 -preset fast -crf 19 ` +
  `-g 30 -keyint_min 30 -sc_threshold 0 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -pix_fmt yuv420p ` +
  `-c:a aac -ar 44100 -ac 2 -b:a 192k -movflags +faststart -shortest "${outMp4}"`,
  { stdio: 'inherit' }
);
try { fs.unlinkSync(webmPath); } catch {}

// Save metadata for uploader
const caption = `День ${day} из 15. ${pick.usedRoulette ? 'Рулетка выбрала' : 'Вы выбрали'}: ${winner.short}! Что делаем завтра? Пиши 1, 2 или 3 👇 #клининг #день${day} #интерактив #выборзатобой #роби`;
fs.writeFileSync(path.join(OUT_DIR, 'meta.json'), JSON.stringify({ day, file: outMp4, caption, usedRoulette: pick.usedRoulette }, null, 2));

// Advance state for tomorrow
state.history.push({ day, winner: winner.short, usedRoulette: pick.usedRoulette, budget: nextBudget, rating: nextRating });
state.day = day + 1;
state.daysLeft = Math.max(0, daysLeft - 1);
state.budget = nextBudget;
state.rating = nextRating;
state.lastOptions = nextOptions;
fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');

console.log(`=== COMPLETE: ${outMp4} (${dur.toFixed(1)}s) ===`);
