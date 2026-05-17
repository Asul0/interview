require('dotenv').config();
const express = require('express');
const fetch   = require('node-fetch');
const FormData = require('form-data');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const app      = express();
const PORT     = process.env.PORT || 3000;
const API_KEY  = process.env.ANTHROPIC_API_KEY;
const TG_TOKEN = process.env.TG_BOT_TOKEN;
const TG_CHAT  = process.env.TG_CHAT_ID;
const APP_URL  = process.env.APP_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : null);

// ── Access tokens ──────────────────────────────────────────────────────────────
// Format in .env: ACCESS_TOKENS=abc123:Иванов,def456:Петров
function getTokenMap() {
  const map = {};
  (process.env.ACCESS_TOKENS || '').split(',').forEach(part => {
    const s = part.trim();
    if (!s) return;
    const i = s.indexOf(':');
    if (i > 0) map[s.slice(0, i).trim()] = s.slice(i + 1).trim();
    else        map[s] = s;
  });
  return map;
}

function getCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const [k, ...v] = c.trim().split('=');
    if (k) out[k.trim()] = decodeURIComponent(v.join('='));
  });
  return out;
}

// ── Brief storage ──────────────────────────────────────────────────────────────
const DATA_DIR   = path.join(__dirname, 'data');
const BRIEFS_FILE = path.join(DATA_DIR, 'briefs.json');

function loadBriefs() {
  if (!fs.existsSync(BRIEFS_FILE)) return [];
  try { return JSON.parse(fs.readFileSync(BRIEFS_FILE, 'utf8')); }
  catch { return []; }
}

function saveBrief(brief) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const list = loadBriefs();
  brief.id = list.length + 1;
  list.unshift(brief);
  if (list.length > 200) list.splice(200);
  fs.writeFileSync(BRIEFS_FILE, JSON.stringify(list, null, 2));
  return brief.id;
}

// ── Telegram helpers ───────────────────────────────────────────────────────────
async function tgApi(method, body) {
  if (!TG_TOKEN) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.json();
  } catch (e) { console.error('TG API:', e.message); return null; }
}

async function tgSend(chatId, text) {
  return tgApi('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
}

async function tgSendDoc(chatId, buffer, filename, caption) {
  if (!TG_TOKEN) return;
  try {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append('document', buffer, { filename, contentType: 'application/octet-stream' });
    if (caption) fd.append('caption', caption);
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendDocument`, {
      method: 'POST', body: fd,
    });
  } catch (e) { console.error('TG sendDoc:', e.message); }
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function extractSection(label, text) {
  const m = text.match(new RegExp(`--- ${label} ---([\\s\\S]*?)(?=---|={3}|$)`));
  return m ? m[1].trim() : '';
}

function formatCard(b) {
  const dt = new Date(b.timestamp).toLocaleString('ru', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
  const pain   = extractSection('БОЛЬ',   b.text || '');
  const goal   = extractSection('ЦЕЛЬ',   b.text || '');
  const assess = extractSection('ОЦЕНКА', b.text || '');
  const typeMatch = (b.text || '').match(/Тип решения:\s*([^\n]+)/);
  const type = typeMatch ? typeMatch[1].trim() : b.type || '—';

  let msg = `<b>🗂 БРИФ #${b.id}</b> · <b>${escHtml(b.dept)}</b>\n`;
  msg    += `━━━━━━━━━━━━━━━━━━━━━━━\n`;
  msg    += `👤 ${escHtml(b.contact)}\n`;
  msg    += `📅 ${dt}\n`;
  if (b.tokenLabel) msg += `🔗 Ссылка: <i>${escHtml(b.tokenLabel)}</i>\n`;
  if (type)         msg += `🔖 Тип: <b>${escHtml(type)}</b>\n`;
  msg += '\n';
  if (pain)   msg += `💊 <b>БОЛЬ</b>\n${escHtml(pain.slice(0, 350))}\n\n`;
  if (goal)   msg += `🎯 <b>ЦЕЛЬ</b>\n${escHtml(goal.slice(0, 350))}\n\n`;
  if (assess) msg += `📊 <b>ОЦЕНКА</b>\n${escHtml(assess.slice(0, 200))}\n\n`;
  if (b.stats) {
    const s = b.stats;
    msg += `💰 ${(s.tokens || 0).toLocaleString('ru')} tok · $${(s.cost || 0).toFixed(4)} · ${s.calls || 0} вызовов\n`;
  }
  if (b.fileNames?.length) {
    msg += `📎 Файлы: ${b.fileNames.map(escHtml).join(', ')}\n`;
  }
  msg += `━━━━━━━━━━━━━━━━━━━━━━━`;
  return msg;
}

// ── Telegram commands ──────────────────────────────────────────────────────────
async function handleTgUpdate(update) {
  const msg = update.message;
  if (!msg) return;
  const chatId = msg.chat.id;
  const text   = (msg.text || '').trim();

  if (text === '/start' || text === '/help') {
    await tgSend(chatId,
      `<b>🤖 AI-координатор · Русский Экспресс</b>\n\n` +
      `Команды:\n` +
      `/list — последние 10 брифов\n` +
      `/last — последний бриф (карточка + файл)\n` +
      `/brief N — бриф по номеру\n` +
      `/stats — статистика сессий`
    );
    return;
  }

  const briefs = loadBriefs();

  if (text === '/list') {
    if (!briefs.length) { await tgSend(chatId, 'Брифов пока нет.'); return; }
    const lines = briefs.slice(0, 10).map(b => {
      const dt = new Date(b.timestamp).toLocaleString('ru', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
      });
      const mark = b.editedText ? ' ✏️' : '';
      return `#${b.id} ${dt} · ${escHtml(b.dept)} · ${escHtml(b.contact)}${mark}`;
    }).join('\n');
    await tgSend(chatId, `<b>📋 Последние брифы:</b>\n\n${lines}\n\n<i>/brief N — подробнее</i>`);
    return;
  }

  if (text === '/last') {
    if (!briefs.length) { await tgSend(chatId, 'Брифов пока нет.'); return; }
    await sendFullBrief(chatId, briefs[0]);
    return;
  }

  if (text.startsWith('/brief ')) {
    const num = parseInt(text.slice(7));
    const b = briefs.find(x => x.id === num);
    if (!b) { await tgSend(chatId, `Бриф #${num} не найден.`); return; }
    await sendFullBrief(chatId, b);
    return;
  }

  if (text === '/stats') {
    const total  = briefs.length;
    const cost   = briefs.reduce((s, b) => s + (b.stats?.cost   || 0), 0);
    const tokens = briefs.reduce((s, b) => s + (b.stats?.tokens || 0), 0);
    await tgSend(chatId,
      `<b>📊 Статистика</b>\n\n` +
      `Брифов: ${total}\n` +
      `Токенов: ${tokens.toLocaleString('ru')}\n` +
      `Расходы: $${cost.toFixed(4)}`
    );
  }
}

async function sendFullBrief(chatId, b) {
  await tgSend(chatId, formatCard(b));
  const buf = Buffer.from(b.text || '', 'utf8');
  await tgSendDoc(chatId, buf, `brief_${b.id}.txt`, null);
  if (b.editedText && b.editedText !== b.text) {
    const ebuf = Buffer.from(`=== ВЕРСИЯ ЗАКАЗЧИКА ===\n\n${b.editedText}`, 'utf8');
    await tgSendDoc(chatId, ebuf, `brief_${b.id}_edited.txt`, '✏️ Версия заказчика');
  }
}

// ── Register Telegram webhook ──────────────────────────────────────────────────
async function setupTelegram() {
  if (!TG_TOKEN) { console.log('TG: токен не настроен'); return; }
  if (!APP_URL)  { console.log('TG: APP_URL не задан — webhook не зарегистрирован'); return; }
  const url = `${APP_URL}/tg-hook`;
  const r   = await tgApi('setWebhook', { url, drop_pending_updates: true });
  console.log(`TG webhook: ${r?.ok ? '✓ ' + url : '✗ ' + JSON.stringify(r)}`);
}

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));

// Access token gate
app.use((req, res, next) => {
  if (req.path === '/tg-hook') return next();

  const tokens = getTokenMap();
  if (!Object.keys(tokens).length) return next(); // open if not configured

  const cookies    = getCookies(req);
  const cookieTok  = cookies.access_token;
  if (cookieTok && tokens[cookieTok]) {
    req.tokenLabel = tokens[cookieTok];
    return next();
  }

  const queryTok = req.query.t;
  if (queryTok && tokens[queryTok]) {
    res.setHeader('Set-Cookie',
      `access_token=${queryTok}; Max-Age=${30 * 24 * 3600}; HttpOnly; SameSite=Strict; Path=/`
    );
    return res.redirect('/');
  }

  if (req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'Доступ запрещён' });
  }
  return res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Telegram webhook ───────────────────────────────────────────────────────────
app.post('/tg-hook', express.json(), (req, res) => {
  res.sendStatus(200);
  handleTgUpdate(req.body).catch(e => console.error('TG update error:', e));
});

// ── Multer ─────────────────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
});

// ── POST /api/send-brief ───────────────────────────────────────────────────────
app.post('/api/send-brief', upload.array('files'), async (req, res) => {
  try {
    const { brief, edited, dept, contact } = req.body;
    const stats = req.body.stats ? JSON.parse(req.body.stats) : null;
    const files = req.files || [];

    const cookies   = getCookies(req);
    const tokens    = getTokenMap();
    const cookieTok = cookies.access_token;
    const tokenLabel = cookieTok ? (tokens[cookieTok] || cookieTok) : null;

    const record = {
      dept:       dept || '',
      contact:    contact || '',
      text:       brief || '',
      editedText: (edited && edited !== brief) ? edited : null,
      tokenLabel,
      stats,
      fileNames: files.map(f => f.originalname),
      timestamp: new Date().toISOString(),
    };
    const id = saveBrief(record);
    record.id = id;

    if (TG_TOKEN && TG_CHAT) {
      await tgSend(TG_CHAT, formatCard(record));
      await tgSendDoc(TG_CHAT, Buffer.from(brief || '', 'utf8'), `brief_${id}.txt`, null);
      if (record.editedText) {
        await tgSendDoc(TG_CHAT,
          Buffer.from(`=== ВЕРСИЯ ЗАКАЗЧИКА ===\n\n${record.editedText}`, 'utf8'),
          `brief_${id}_edited.txt`,
          '✏️ Версия заказчика'
        );
      }
      for (const f of files) {
        await tgSendDoc(TG_CHAT, f.buffer, f.originalname, `📎 ${f.originalname}`);
      }
    }

    res.json({ ok: true, id });
  } catch (err) {
    console.error('send-brief error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/chat ─────────────────────────────────────────────────────────────
app.post('/api/chat', async (req, res) => {
  if (!API_KEY || API_KEY.includes('ВАШ_КЛЮЧ')) {
    return res.status(500).json({ error: 'API ключ не настроен' });
  }
  const { messages, system } = req.body;
  const t0 = Date.now();
  console.log(`\n[${new Date().toLocaleTimeString('ru')}] chat · ${req.tokenLabel || '—'} · ${messages.length} msgs`);

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 2000,
        system,
        messages,
      }),
    });

    const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
    const data    = await resp.json();

    if (!resp.ok) {
      console.error(`✗ ${resp.status}:`, data.error?.message);
      return res.status(resp.status).json({ error: data.error?.message });
    }

    const u      = data.usage || {};
    const input  = u.input_tokens  || 0;
    const output = u.output_tokens || 0;
    const cost   = (input / 1e6 * 3) + (output / 1e6 * 15);
    console.log(`  ← ${elapsed}s | ${input}+${output} tok | $${cost.toFixed(5)}`);

    res.json({
      text: data.content[0].text,
      usage: {
        input_tokens:  input,
        output_tokens: output,
        total_tokens:  input + output,
        elapsed_sec:   parseFloat(elapsed),
        cost_usd:      parseFloat(cost.toFixed(5)),
      },
      stop_reason: data.stop_reason,
    });
  } catch (err) {
    console.error('chat fetch error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/health ────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    key_configured: !!(API_KEY && !API_KEY.includes('ВАШ_КЛЮЧ')),
    tg_configured:  !!(TG_TOKEN && TG_CHAT),
    tokens_count:   Object.keys(getTokenMap()).length,
    timestamp:      new Date().toISOString(),
  });
});

// ── Start ──────────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  const toks = getTokenMap();
  console.log('\n╔════════════════════════════════════════╗');
  console.log('║   Русский Экспресс — AI-координатор   ║');
  console.log('╠════════════════════════════════════════╣');
  console.log(`║  URL    : http://localhost:${PORT}          ║`);
  console.log(`║  API    : ${API_KEY ? '✓ настроен  ' : '✗ НЕ НАСТРОЕН'}               ║`);
  console.log(`║  TG бот : ${TG_TOKEN ? '✓ настроен  ' : '✗ не настроен'}               ║`);
  console.log(`║  Токены : ${Object.keys(toks).length} шт. → ${Object.values(toks).join(', ') || 'нет'}  ║`);
  console.log('╚════════════════════════════════════════╝\n');
  await setupTelegram();
});
