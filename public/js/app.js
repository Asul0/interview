let history = [];
let briefText = '';
let totalTokens = 0;
let totalCost = 0;
let apiCalls = 0;
let uploadedFiles = [];
let originalBriefText = '';
let formDept = '';
let formContact = '';

// ── Инициализация ──────────────────────────────────────────────────────────────

fetch('/api/health').then(r => r.json()).then(d => {
  const el = document.getElementById('keyStatus');
  if (d.key_configured) {
    el.textContent = '✓ API ключ настроен';
    el.className = 'key-status ok';
  } else {
    el.textContent = '✗ Нет ключа в .env';
    el.className = 'key-status bad';
  }
}).catch(() => {
  document.getElementById('keyStatus').textContent = '✗ Сервер недоступен';
});

// ── Утилиты ────────────────────────────────────────────────────────────────────

function setStep(n) {
  [1, 2, 3].forEach(i => {
    const el = document.getElementById('s' + i);
    el.classList.remove('active', 'done');
    if (i < n) el.classList.add('done');
    if (i === n) el.classList.add('active');
  });
}

// ── Файлы (форма) ──────────────────────────────────────────────────────────────

function handleFiles(files) {
  for (const f of files) {
    if (!uploadedFiles.find(x => x.name === f.name && x.size === f.size)) {
      uploadedFiles.push(f);
    }
  }
  renderFileList();
  document.getElementById('fileInput').value = '';
}

function removeFile(idx) {
  uploadedFiles.splice(idx, 1);
  renderFileList();
}

function renderFileList() {
  const list = document.getElementById('fileList');
  list.innerHTML = '';
  uploadedFiles.forEach((f, i) => {
    const item = document.createElement('div');
    item.className = 'file-item';
    item.innerHTML = `<span class="file-name">📎 ${f.name} <span style="color:var(--muted)">(${(f.size / 1024).toFixed(0)} KB)</span></span>
      <button class="file-remove" onclick="removeFile(${i})" title="Удалить">×</button>`;
    list.appendChild(item);
  });
}

// ── Чат ────────────────────────────────────────────────────────────────────────

function addMessage(role, text) {
  const msgs   = document.getElementById('messages');
  const typing = document.getElementById('typing');
  const div    = document.createElement('div');
  div.className = 'msg ' + role;
  div.innerHTML = `<div class="msg-bubble">${text.replace(/\n/g, '<br>')}</div>
    <div class="msg-time">${new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}</div>`;
  msgs.insertBefore(div, typing);
  msgs.scrollTop = msgs.scrollHeight;
}

function showTyping(show) {
  document.getElementById('typing').style.display = show ? 'flex' : 'none';
  if (show) document.getElementById('messages').scrollTop = 99999;
}

function handleKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
}

function autoResize(el) {
  el.style.height = '';
  el.style.height = Math.min(el.scrollHeight, 100) + 'px';
}

// ── API ────────────────────────────────────────────────────────────────────────

async function callAPI(messages) {
  const resp = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, system: SYSTEM_PROMPT }),
  });

  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || 'Ошибка сервера');

  const u = data.usage;
  totalTokens += u.input_tokens + u.output_tokens;
  totalCost   += (u.input_tokens / 1e6 * 3) + (u.output_tokens / 1e6 * 15);
  apiCalls++;

  return data.text;
}

// ── Форма ──────────────────────────────────────────────────────────────────────

async function submitForm() {
  const required = ['f_dept', 'f_name', 'f_process', 'f_tools', 'f_freq', 'f_pain', 'f_time', 'f_goal'];
  for (const id of required) {
    const el = document.getElementById(id);
    if (!el.value.trim()) {
      el.style.borderColor = 'var(--error)';
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => el.style.borderColor = '', 2000);
      return;
    }
  }

  const g = id => document.getElementById(id).value || '';
  formDept    = g('f_dept');
  formContact = g('f_name');

  const filesNote = uploadedFiles.length
    ? uploadedFiles.map(f => f.name).join(', ')
    : 'нет';

  const formText = `ЗАЯВКА НА AI-ОПТИМИЗАЦИЮ:
Подразделение: ${formDept}
Контактное лицо: ${formContact}
Дата: ${new Date().toLocaleDateString('ru')}

ПРОЦЕСС:
${g('f_process')}
Инструменты: ${g('f_tools')}
Частота: ${g('f_freq')}
Участников: ${g('f_people') || 'не указано'}

БОЛЬ:
${g('f_pain')}
Время на итерацию: ${g('f_time')}
Инциденты: ${g('f_errors') || 'не указано'}

ЖЕЛАЕМЫЙ РЕЗУЛЬТАТ:
${g('f_goal')}

ФАЙЛЫ И ДАННЫЕ:
${g('f_files') || 'не указано'}
Конфиденциальность: ${g('f_conf') || 'не указано'}
Уже пробовали: ${g('f_tried') || 'нет'}

ПРИКРЕПЛЁННЫЕ ФАЙЛЫ:
${filesNote}`;

  document.getElementById('formPage').style.display = 'none';
  document.getElementById('chatPage').style.display = 'block';
  setStep(2);
  showTyping(true);
  document.getElementById('btnSend').disabled = true;

  history = [{ role: 'user', content: formText }];

  try {
    const reply = await callAPI(history);
    showTyping(false);
    history.push({ role: 'assistant', content: reply });
    addMessage('ai', reply);
    document.getElementById('btnSend').disabled = false;
    document.getElementById('chatStatus').textContent = 'Готов к диалогу';
    document.getElementById('userInput').focus();
    if (isBrief(reply)) setTimeout(() => showBrief(reply), 1200);
  } catch (e) {
    showTyping(false);
    addMessage('ai', '⚠️ ' + e.message);
    document.getElementById('btnSend').disabled = false;
  }
}

async function sendMessage() {
  const input = document.getElementById('userInput');
  const text  = input.value.trim();
  if (!text) return;
  input.value = ''; input.style.height = '';
  addMessage('user', text);
  history.push({ role: 'user', content: text });
  document.getElementById('btnSend').disabled = true;
  showTyping(true);
  try {
    const reply = await callAPI(history);
    showTyping(false);
    history.push({ role: 'assistant', content: reply });
    addMessage('ai', reply);
    document.getElementById('btnSend').disabled = false;
    if (isBrief(reply)) setTimeout(() => showBrief(reply), 1200);
  } catch (e) {
    showTyping(false);
    addMessage('ai', '⚠️ ' + e.message);
    document.getElementById('btnSend').disabled = false;
  }
}

// ── Бриф ───────────────────────────────────────────────────────────────────────

function isBrief(t) {
  return t.includes('=== БРИФ') || (t.includes('--- ПРОЦЕСС ---') && t.includes('--- ЦЕЛЬ ---'));
}

function renderBriefHtml(text) {
  let html = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('---')) html += `<h4>${line.replace(/---/g, '').trim()}</h4>`;
    else if (!line.startsWith('===')) html += line + '\n';
  }
  return html.replace(/\n/g, '<br>');
}

function showBrief(text) {
  briefText = text;
  originalBriefText = text;
  setStep(3);
  setTimeout(() => {
    document.getElementById('chatPage').style.display = 'none';
    document.getElementById('briefPage').style.display = 'block';

    document.getElementById('briefBody').innerHTML = renderBriefHtml(text);
    document.getElementById('briefBody').style.display = 'block';
    document.getElementById('briefEdit').value = text;
    document.getElementById('briefEdit').style.display = 'none';

    const filesWrap = document.getElementById('briefFiles');
    const linksDiv  = document.getElementById('briefFileLinks');
    linksDiv.innerHTML = '';
    if (uploadedFiles.length) {
      uploadedFiles.forEach(f => {
        const url = URL.createObjectURL(f);
        const a   = document.createElement('a');
        a.href = url; a.download = f.name; a.className = 'file-dl';
        a.innerHTML = `📎 ${f.name} <span style="color:var(--muted);font-size:10px">(${(f.size / 1024).toFixed(0)} KB)</span>`;
        linksDiv.appendChild(a);
      });
      filesWrap.style.display = 'block';
    } else {
      filesWrap.style.display = 'none';
    }

    document.getElementById('briefConfirm').style.display = 'flex';
    document.getElementById('briefActions1').style.display = 'flex';
    document.getElementById('briefActions2').style.display = 'none';
    document.getElementById('briefSent').style.display = 'none';
  }, 700);
}

function startEdit() {
  document.getElementById('briefBody').style.display = 'none';
  document.getElementById('briefEdit').style.display = 'block';
  document.getElementById('briefConfirm').style.display = 'none';
  document.getElementById('briefActions1').style.display = 'none';
  document.getElementById('briefActions2').style.display = 'flex';
}

function cancelEdit() {
  document.getElementById('briefEdit').style.display = 'none';
  document.getElementById('briefBody').style.display = 'block';
  document.getElementById('briefConfirm').style.display = 'flex';
  document.getElementById('briefActions1').style.display = 'flex';
  document.getElementById('briefActions2').style.display = 'none';
}

function confirmBrief() {
  sendToExecutor(originalBriefText, null);
}

function saveAndSend() {
  const edited = document.getElementById('briefEdit').value;
  briefText = edited;
  document.getElementById('briefBody').innerHTML = renderBriefHtml(edited);
  document.getElementById('briefEdit').style.display = 'none';
  document.getElementById('briefBody').style.display = 'block';
  sendToExecutor(originalBriefText, edited);
}

async function sendToExecutor(original, edited) {
  document.getElementById('briefConfirm').style.display = 'none';
  document.getElementById('briefActions1').style.display = 'none';
  document.getElementById('briefActions2').style.display = 'none';

  const sentDiv = document.getElementById('briefSent');
  const titleEl = document.getElementById('briefSentTitle');
  sentDiv.style.display = 'block';
  titleEl.textContent = '⏳ Отправляем...';

  try {
    const fd = new FormData();
    fd.append('brief',   original);
    fd.append('dept',    formDept);
    fd.append('contact', formContact);
    fd.append('stats', JSON.stringify({ tokens: totalTokens, cost: totalCost, calls: apiCalls }));
    if (edited && edited !== original) fd.append('edited', edited);
    uploadedFiles.forEach(f => fd.append('files', f));

    const resp = await fetch('/api/send-brief', { method: 'POST', body: fd });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Ошибка сервера');

    titleEl.textContent = '✓ Бриф направлен исполнителю';
  } catch (e) {
    titleEl.textContent = '⚠️ ' + e.message;
  }

  const versionsDiv = document.getElementById('briefVersions');
  const hasEdits    = edited && edited !== original;
  if (hasEdits) {
    versionsDiv.innerHTML =
      `<div class="brief-version"><div class="brief-version-head">Версия AI-координатора</div><div class="brief-version-body">${original}</div></div>` +
      `<div class="brief-version"><div class="brief-version-head">Версия заказчика</div><div class="brief-version-body">${edited}</div></div>`;
  } else {
    versionsDiv.style.gridTemplateColumns = '1fr';
    versionsDiv.innerHTML =
      `<div class="brief-version"><div class="brief-version-head">Бриф AI-координатора (без изменений)</div><div class="brief-version-body">${original}</div></div>`;
  }
}

// ── Сброс ──────────────────────────────────────────────────────────────────────

function newForm() {
  history = []; briefText = ''; originalBriefText = '';
  totalTokens = 0; totalCost = 0; apiCalls = 0;
  formDept = ''; formContact = '';
  uploadedFiles = []; renderFileList();
  document.getElementById('briefVersions').style.gridTemplateColumns = '';
  ['briefPage', 'chatPage'].forEach(id => document.getElementById(id).style.display = 'none');
  document.getElementById('formPage').style.display = 'block';
  setStep(1);
  document.querySelectorAll('input[type=text],textarea').forEach(el => el.value = '');
  document.getElementById('messages').innerHTML =
    '<div class="typing" id="typing" style="display:none"><span></span><span></span><span></span></div>';
  window.scrollTo(0, 0);
}
