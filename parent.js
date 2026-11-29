/* 澄澄成长记录 · 家长端
   数据全部留在本机：记录在 localStorage，照片/录音在 IndexedDB。 */

const META_KEY = 'chengcheng-parent-v1';
const AI_KEY = 'chengcheng-parent-ai-v1';

const mediaDb = (() => new Promise((resolve, reject) => {
  const r = indexedDB.open('chengcheng-parent-media-v1', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('media');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}))();

const state = JSON.parse(localStorage.getItem(META_KEY) || 'null') || { records: [], lastImportedAt: null };

const save = () => localStorage.setItem(META_KEY, JSON.stringify({ records: state.records, lastImportedAt: state.lastImportedAt }));

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const putMedia = async blob => {
  const db = await mediaDb, id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await new Promise((res, rej) => {
    const tx = db.transaction('media', 'readwrite');
    tx.objectStore('media').put(blob, id);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
  return id;
};

const getMedia = async id => {
  if (!id) return null;
  const db = await mediaDb;
  return new Promise((res, rej) => {
    const r = db.transaction('media').objectStore('media').get(id);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
};

const dataUrlBlob = async url => url ? (await fetch(url)).blob() : null;
const blobData = blob => new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(blob); });

const toast = message => {
  const el = document.getElementById('toast'), status = document.getElementById('importStatus');
  el.textContent = message;
  if (status) status.textContent = message;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 2400);
};

const recordId = item => item.id || `import-${btoa(unescape(encodeURIComponent(`${item.subject || ''}|${item.date || ''}|${item.text || ''}`))).replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;

function normalize(item) {
  return {
    id: recordId(item),
    subject: item.subject || '待整理',
    date: item.date || '',
    text: item.text || '还没写下反思',
    learning: item.learning || '',
    source: item.source || '',
    photoId: item.photoId || null,
    audioId: item.audioId || null,
    knowledge: item.knowledge || '',
    errorType: item.errorType || '',
    status: item.status || '待确认',
    reviewDate: item.reviewDate || '',
    parentNote: item.parentNote || '',
    confirmedAt: item.confirmedAt || '',
    ai: item.ai || null,
    importedAt: item.importedAt || new Date().toISOString()
  };
}

function classify(record) {
  const text = `${record.subject} ${record.text} ${record.learning}`;
  if (/英语|单词|语法|过去时|时态/.test(text)) return '英语基础';
  if (/分数|单位|应用题|数学|计算|小数/.test(text)) return '数学概念';
  if (/阅读|作文|生字|语文/.test(text)) return '语文表达';
  return record.subject || '待归类';
}

function deriveSuggestion() {
  const pending = state.records.filter(r => r.status === '待确认');
  if (!state.records.length) return '等澄澄的第一份周记录进来，再一起看看变化。';
  if (pending.length) return `本周有 ${pending.length} 条记录还等着家长确认，先挑两条看她自己的表达，不必一次处理完。`;
  const repeated = Object.entries(state.records.reduce((a, r) => (a[classify(r)] = (a[classify(r)] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1])[0];
  return repeated && repeated[1] > 1
    ? `最近较常出现的是“${repeated[0]}”。下周安排 2 道相近题，先观察她能不能自己说出第一步。`
    : '本周记录还不多，继续保持现在的节奏，先观察她能不能越来越早说出自己卡在哪里。';
}

function renderDashboard() {
  const records = state.records;
  const pending = records.filter(r => r.status === '待确认').length;
  const review = records.filter(r => r.status === '待复习' || (r.reviewDate && r.reviewDate <= new Date().toISOString().slice(0, 10))).length;
  const confirmed = records.filter(r => r.status !== '待确认').length;
  document.getElementById('recordCount').textContent = records.length;
  document.getElementById('metrics').innerHTML = `<div class="metric"><b>${records.length}</b><span>累计记录</span></div><div class="metric"><b>${pending}</b><span>待家长确认</span></div><div class="metric"><b>${review}</b><span>需要复习</span></div><div class="metric"><b>${confirmed}</b><span>已完成整理</span></div>`;
  const counts = Object.entries(records.reduce((a, r) => (a[classify(r)] = (a[classify(r)] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]);
  document.getElementById('weeklyFinding').innerHTML = records.length
    ? `目前最常见的是“${esc(counts[0]?.[0] || '待归类')}”，共有 ${counts[0]?.[1] || 0} 条。重点先看她是否开始能说出自己的思路。`
    : '还没有导入记录。把 iPad 上本周导出的 .ccgrowth 文件放进来，就可以开始整理。';
  document.getElementById('nextSuggestion').textContent = deriveSuggestion();
  document.getElementById('noWorry').textContent = records.length
    ? '偶尔一次计算错误，不急着贴标签；先看同类问题是否重复出现。'
    : '不用提前建立完整知识点库，真实记录会慢慢长出来。';
  syncRecordCount();
}

function statusLabel(status) {
  return status === '基本掌握' || status === '已掌握'
    ? '<span class="status-pill green">' + esc(status) + '</span>'
    : `<span class="status-pill">${esc(status || '待确认')}</span>`;
}

function syncRecordCount() {
  const count = document.getElementById('recordListCount');
  if (count) count.textContent = state.records.length + ' 条';
}

/* ========== AI 配置 ========== */

const AI_PRESETS = {
  deepseek: { label: 'DeepSeek · V4.1 Flash（能看图）', base: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash' },
  dashscope: { label: '阿里百炼 · qwen-vl-max', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-vl-max' },
  siliconflow: { label: '硅基流动 · Qwen2.5-VL', base: 'https://api.siliconflow.cn/v1/chat/completions', model: 'Qwen/Qwen2.5-VL-72B-Instruct' },
  ark: { label: '火山方舟 · 豆包视觉', base: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', model: 'doubao-1-5-vision-pro-32k-250115' },
  custom: { label: '自定义（OpenAI 兼容）', base: '', model: '' }
};

const AI_DEFAULT_KEY = 'sk-1eeacbd658e949758e90a95c1da836af';

function aiConf() {
  const d = { grade: '四年级', book: '', provider: 'deepseek', base: AI_PRESETS.deepseek.base, model: AI_PRESETS.deepseek.model, key: AI_DEFAULT_KEY, auto: true };
  try { return Object.assign(d, JSON.parse(localStorage.getItem(AI_KEY) || '{}')); } catch (e) { return d; }
}

function aiSaveConf(patch) {
  localStorage.setItem(AI_KEY, JSON.stringify(Object.assign(aiConf(), patch)));
  paintAiSetup();
  document.querySelectorAll('.record-card').forEach(card => {
    const r = state.records.find(x => x.id === card.dataset.id);
    if (r) aiPaint(card, r);
  });
}

const aiReady = () => { const c = aiConf(); return !!(c.key && c.base && c.model); };

/* ========== 调用模型 ========== */

function aiSystemPrompt() {
  const c = aiConf();
  return [
    `你是一位带过很多小学${c.grade}孩子的老师。家长会把孩子的一次错题（作业照片 + 孩子自己的反思）给你看。`,
    '你的任务不是评判孩子，而是帮家长看懂四件事：这道题在考什么、她具体卡在哪一步、这个错放在这个年龄算不算正常、家长接下来该问哪一句话。',
    '规则：',
    '1. 只依据照片和孩子写下的文字。看不清就明说，绝对不要编造题目内容或编造她的答案。',
    `2. 用小学${c.grade}的课标语言解释，不要套用更高年级的概念，也不要超纲。`,
    '3. 判断这个知识点属于：本册 / 前册欠账 / 略有超前。',
    '4. 判断这个错在这个年级属于：常见 / 偶发 / 需要专门补。',
    '5. 不要用“粗心”“不认真”这种空话，要说出具体动作（例如：没先圈出条件、竖式没写进位、句子缺主语）。',
    '6. 给家长一句可以直接问出口的话，不要给长篇讲解。',
    '只输出一个 JSON 对象，不要任何解释文字、不要代码块。'
  ].join('\n');
}

function aiUserPrompt(record) {
  const c = aiConf();
  const lines = [
    `学科：${record.subject}`,
    `年级：${c.grade}`,
    c.book ? `教材：${c.book}` : '',
    `孩子自己的反思：${record.text || '（没写）'}`,
    record.learning ? `她最后的理解：${record.learning}` : '',
    '',
    '请按下面的字段输出 JSON：',
    '{"see":"照片里是哪道题，转写要点（≤30字）",',
    ' "childAnswer":"她写的答案或做法（看不清就写 看不出）",',
    ' "correct":"正确结果或正确的第一步（≤30字）",',
    ' "stuck":"具体卡在哪一步，写动作（≤30字）",',
    ' "causeCategory":"审题 或 概念 或 方法 或 计算 或 表达",',
    ' "gradeFit":"本册 或 前册欠账 或 略有超前",',
    ' "normality":"常见 或 偶发 或 需要专门补",',
    ' "knowledge":"知识点，格式：四年级上·单元·知识点（≤16字）",',
    ' "ask":"家长可以直接问出口的一句话（≤28字）",',
    ' "nextDays":3,',
    ' "confidence":"high 或 medium 或 low",',
    ' "note":"看不清或不是作业时，在这里说明；否则留空"}'
  ];
  return lines.filter(x => x !== '').join('\n');
}

function parseAiJson(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

async function shrinkPhoto(blob, max = 1280) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.82);
}

async function callAi(record) {
  const c = aiConf();
  if (!aiReady()) throw new Error('还没有填模型 Key');

  let image = null;
  if (record.photoId) {
    const blob = await getMedia(record.photoId);
    if (blob) image = await shrinkPhoto(blob);
  }

  const text = aiUserPrompt(record);
  const userContent = image
    ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }]
    : text;

  const res = await fetch(c.base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.key },
    body: JSON.stringify({
      model: c.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: aiSystemPrompt() },
        { role: 'user', content: userContent }
      ]
    })
  });

  if (!res.ok) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(`模型返回 ${res.status}：${body}`);
  }

  const data = await res.json();
  let content = data.choices?.[0]?.message?.content;
  if (Array.isArray(content)) content = content.map(x => x.text || '').join('');
  const parsed = parseAiJson(content);
  if (!parsed) throw new Error('模型没有按格式返回，可以再试一次');
  return { ...parsed, at: new Date().toISOString(), model: c.model, grade: c.grade, hadPhoto: !!image };
}

/* ========== AI 结果渲染 ========== */

const AI_CONF_DOT = { high: 'high', medium: 'medium', low: 'low' };

function aiDaysLater(days) {
  const n = Math.max(1, Math.min(30, Number(days) || 3));
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const fmtDate = iso => iso ? `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日` : '';

function aiBodyHtml(record) {
  const ai = record.ai;
  const c = aiConf();

  if (!aiReady()) {
    return `<div class="ai-empty">模型没有连上，这一条暂时看不出问题。<button class="ai-link" data-ai-setup>检查设置</button></div>`;
  }

  if (!ai) {
    return `<div class="ai-empty">${record.photoId ? '这条还没看，导入后会自动排上。' : '这条没有照片，只能按她写的反思来判断，准确度有限。'}
      <button class="ai-run" data-ai-run>现在就看</button></div>`;
  }

  if (ai.failed) {
    return `<div class="ai-empty ai-fail">这次没看成：${esc(ai.failed)}<button class="ai-run" data-ai-run>再试一次</button></div>`;
  }

  const low = ai.confidence === 'low' || ai.confidence === 'medium';
  const rows = [
    ai.see && ['题目', ai.see],
    ai.childAnswer && ['她写的', ai.childAnswer],
    ai.correct && ['应该', ai.correct],
    ai.stuck && ['卡在', ai.stuck],
    (ai.gradeFit || ai.normality) && ['年级判断', [ai.gradeFit, ai.normality].filter(Boolean).join(' · ')],
    ai.ask && ['先这样问', `“${ai.ask}”`]
  ].filter(Boolean);

  return `
    <div class="ai-result">
      ${rows.map(([k, v]) => `<div class="ai-row"><span>${esc(k)}</span><p>${esc(v)}</p></div>`).join('')}
      <div class="ai-chips">
        ${ai.knowledge ? `<span class="ai-chip">${esc(ai.knowledge)}</span>` : ''}
        ${ai.causeCategory ? `<span class="ai-chip ghost">${esc(ai.causeCategory)}</span>` : ''}
        ${ai.nextDays ? `<span class="ai-chip ghost">${Number(ai.nextDays) || 3} 天后复习 · ${fmtDate(aiDaysLater(ai.nextDays))}</span>` : ''}
        ${low ? '<span class="ai-chip warn">不太确定，务必对照照片</span>' : ''}
      </div>
      ${ai.note ? `<div class="ai-note">${esc(ai.note)}</div>` : ''}
      <div class="ai-foot">
        <span class="ai-by">${esc(ai.model || '')} ${ai.grade ? '· ' + esc(ai.grade) : ''}${ai.adoptedAt ? ' · 已采纳' : ai.filledAt ? ' · 已填进表单' : ''}</span>
        <div class="ai-actions">
          <button class="ai-link" data-ai-retry>重看</button>
          <button class="ai-adopt" data-ai-adopt>${ai.adoptedAt ? '再填一次' : '采纳到表单'}</button>
        </div>
      </div>
    </div>`;
}

function aiBlockHtml(record) {
  const c = aiConf();
  const tag = record.ai && !record.ai.failed ? 'AI 初稿' : 'AI 先看一遍';
  return `<div class="ai-block" data-ai="${esc(record.id)}">
    <div class="ai-head"><span class="ai-tag" data-ai-tag>${tag}</span><span class="ai-meta">${esc(c.grade)} · ${esc(record.subject)}</span></div>
    <div class="ai-body" data-ai-body>${aiBodyHtml(record)}</div>
  </div>`;
}

function aiPaint(card, record) {
  const body = card.querySelector('[data-ai-body]');
  if (!body) return;
  body.innerHTML = aiBodyHtml(record);
  const tag = card.querySelector('[data-ai-tag]');
  if (tag) tag.textContent = record.ai && !record.ai.failed ? 'AI 初稿' : 'AI 先看一遍';
  bindAi(card, record);
}

function aiLoading(card, text) {
  const body = card.querySelector('[data-ai-body]');
  if (body) body.innerHTML = `<div class="ai-empty ai-loading"><i></i>${esc(text)}</div>`;
}

/* 导入后自动跑：不需要家长点 */

const AI_CONCURRENCY = 2;
const AI_ERROR_TYPES = ['审题', '概念', '方法', '计算', '表达'];
const aiPending = new Set();
let aiActive = 0;

function enqueueAi(list) {
  if (!aiReady()) return false;
  let added = 0;
  for (const r of list) {
    if (!r || !r.id) continue;
    if (r.ai && !r.ai.failed) continue;
    if (aiPending.has(r.id)) continue;
    aiPending.add(r.id);
    added++;
  }
  pumpAi();
  return added > 0;
}

function pumpAi() {
  while (aiActive < AI_CONCURRENCY && aiPending.size) {
    const id = aiPending.values().next().value;
    aiPending.delete(id);
    const record = state.records.find(x => x.id === id);
    if (!record) continue;
    runAiTask(record);
  }
  paintAiProgress();
}

async function runAiTask(record) {
  aiActive++;
  const card = document.querySelector(`.record-card[data-id="${record.id}"]`);
  if (card) aiLoading(card, record.photoId ? '正在看照片…' : '正在读她写的话…');
  paintAiProgress();
  try {
    record.ai = await callAi(record);
    save();
    if (card && card.isConnected) {
      applyAiFields(card, record, false);
      aiPaint(card, record);
    }
  } catch (err) {
    record.ai = Object.assign({}, record.ai || {}, { failed: String(err.message || err).slice(0, 160), at: new Date().toISOString() });
    save();
    if (card && card.isConnected) aiPaint(card, record);
  } finally {
    aiActive--;
    paintAiProgress();
    pumpAi();
  }
}

function syncFieldsToCard(card, record) {
  ['knowledge', 'errorType', 'reviewDate', 'status'].forEach(name => {
    const input = card.querySelector(`[data-field="${name}"]`);
    if (input) input.value = record[name] || '';
  });
}

/* force=false：只填空着的格子；force=true：整条覆盖 */
function applyAiFields(card, record, force) {
  const ai = record.ai || {};
  let changed = false;
  if (ai.knowledge && (force || !record.knowledge)) { record.knowledge = ai.knowledge; changed = true; }
  if (AI_ERROR_TYPES.includes(ai.causeCategory) && (force || !record.errorType)) { record.errorType = ai.causeCategory; changed = true; }
  if (ai.nextDays && (force || !record.reviewDate)) { record.reviewDate = aiDaysLater(ai.nextDays); changed = true; }
  if (changed) { ai.filledAt = new Date().toISOString(); save(); }
  if (card) syncFieldsToCard(card, record);
  return changed;
}

function adoptAi(card, record) {
  const ai = record.ai || {};
  applyAiFields(card, record, true);
  if (record.status === '待确认' && ai.confidence !== 'low') record.status = '待复习';
  ai.adoptedAt = new Date().toISOString();
  save();
  syncFieldsToCard(card, record);
  aiPaint(card, record);
  toast('已按 AI 初稿填好，核对后点“保存家长确认”');
}

function zoomPhoto(src) {
  const box = document.createElement('div');
  box.className = 'photo-zoom';
  const img = document.createElement('img');
  img.src = src;
  box.appendChild(img);
  box.onclick = () => box.remove();
  document.body.appendChild(box);
}

function bindAi(card, record) {
  const rerun = () => {
    record.ai = null;
    aiPending.add(record.id);
    pumpAi();
  };
  const run = card.querySelector('[data-ai-run]');
  if (run) run.onclick = rerun;
  const retry = card.querySelector('[data-ai-retry]');
  if (retry) retry.onclick = rerun;
  const adopt = card.querySelector('[data-ai-adopt]');
  if (adopt) adopt.onclick = () => adoptAi(card, record);
  const setup = card.querySelector('[data-ai-setup]');
  if (setup) setup.onclick = () => openAiSetup();
}

/* ========== 记录列表 ========== */

let currentFilter = 'all';

function recordCardHtml(r) {
  return `<article class="record-card" data-id="${esc(r.id)}">
    <div class="record-top">
      <div class="record-subject"><h3>${esc(r.subject)}</h3><span class="record-date">${esc(r.date || '日期未记')}</span></div>
      ${statusLabel(r.status)}
    </div>
    <div class="record-body">
      <div>
        <p class="original-text">${esc(r.text)}</p>
        ${r.learning ? `<p class="original-text"><strong>澄澄最后的理解：</strong>${esc(r.learning)}</p>` : ''}
      </div>
      <div class="media-area" data-media="${esc(r.id)}"></div>
    </div>
    ${aiBlockHtml(r)}
    <div class="record-fields">
      <label>知识点<input data-field="knowledge" value="${esc(r.knowledge || classify(r))}" placeholder="例如：单位 1"></label>
      <label>错误类型<select data-field="errorType"><option value="">暂不确定</option>${['审题', '概念', '方法', '计算', '表达'].map(x => `<option ${r.errorType === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>当前状态<select data-field="status">${['待确认', '待复习', '观察中', '基本掌握', '已掌握'].map(x => `<option ${r.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>下次复习<input data-field="reviewDate" type="date" value="${esc(r.reviewDate || '')}"></label>
      <label class="wide">家长观察<textarea data-field="parentNote" placeholder="例如：她已经能在提示后先圈出总数…">${esc(r.parentNote || '')}</textarea></label>
    </div>
    <div class="record-actions">
      <button data-suggest>采用初步归类：${esc(classify(r))}</button>
      <button class="save-record" data-save>保存家长确认</button>
    </div>
  </article>`;
}

async function renderRecords(filter = 'all') {
  currentFilter = filter;
  const el = document.getElementById('recordList');
  let rows = state.records;
  if (filter === 'pending') rows = rows.filter(r => r.status === '待确认');
  if (filter === 'review') rows = rows.filter(r => r.status === '待复习' || r.reviewDate);
  if (!rows.length) {
    el.innerHTML = '<div class="empty-records">这里还没有对应记录。<br>每周从 iPad 导出一次，再放到这里就好。</div>';
    return;
  }
  el.innerHTML = rows.map(recordCardHtml).join('');

  for (const card of el.querySelectorAll('.record-card')) {
    const id = card.dataset.id;
    const r = state.records.find(x => x.id === id);
    if (!r) continue;
    const media = card.querySelector('[data-media]');
    if (r.photoId) {
      const blob = await getMedia(r.photoId);
      if (blob) {
        const img = document.createElement('img');
        img.alt = '错题照片';
        img.src = URL.createObjectURL(blob);
        img.onclick = () => zoomPhoto(img.src);
        media.appendChild(img);
      }
    }
    if (r.audioId) {
      const blob = await getMedia(r.audioId);
      if (blob) { const audio = document.createElement('audio'); audio.controls = true; audio.src = URL.createObjectURL(blob); media.appendChild(audio); }
    }
    card.querySelector('[data-suggest]').onclick = () => {
      card.querySelector('[data-field="knowledge"]').value = classify(r);
      toast('已放入初步归类，请确认后保存');
    };
    card.querySelector('[data-save]').onclick = () => {
      card.querySelectorAll('[data-field]').forEach(input => { r[input.dataset.field] = input.value; });
      r.confirmedAt = new Date().toISOString();
      save(); renderDashboard(); renderRecords(filter);
      toast('这条记录已保存');
    };
    bindAi(card, r);
  }
}

/* ========== 导入 / 导出 ========== */

async function importGrowth(file) {
  const payload = JSON.parse(await file.text());
  if (payload.format !== 'ccgrowth' && !Array.isArray(payload.mistakes)) throw new Error('not growth');
  const fresh = [];
  for (const incoming of payload.mistakes || []) {
    const id = recordId(incoming);
    if (state.records.some(r => r.id === id)) continue;
    const record = normalize({ ...incoming, id });
    if (incoming.photo) record.photoId = await putMedia(await dataUrlBlob(incoming.photo));
    if (incoming.audio) record.audioId = await putMedia(await dataUrlBlob(incoming.audio));
    state.records.unshift(record);
    fresh.push(record);
  }
  state.lastImportedAt = new Date().toISOString();
  save(); renderDashboard(); await renderRecords();
  if (fresh.length) {
    toast(`导入 ${fresh.length} 条，AI 正在逐条看`);
    enqueueAi(fresh);
  } else {
    toast('这份文件里的记录已经导入过了');
  }
  return fresh.length;
}

async function exportArchive() {
  const records = [];
  for (const r of state.records) {
    const copy = { ...r };
    if (r.photoId) { const b = await getMedia(r.photoId); if (b) copy.photo = await blobData(b); }
    if (r.audioId) { const b = await getMedia(r.audioId); if (b) copy.audio = await blobData(b); }
    delete copy.photoId; delete copy.audioId;
    records.push(copy);
  }
  const blob = new Blob([JSON.stringify({ format: 'ccparent', version: 1, exportedAt: new Date().toISOString(), childLabel: '澄澄', records })], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url;
  a.download = `澄澄家长成长档案_${new Date().toISOString().slice(0, 10)}.ccparent`;
  a.click();
  URL.revokeObjectURL(url);
  toast('家长档案已导出');
}

/* ========== AI 设置面板 ========== */

function ensureAiSetup() {
  if (document.getElementById('aiSetup')) return;
  const main = document.querySelector('main');
  const section = document.createElement('section');
  section.className = 'ai-setup';
  section.id = 'aiSetup';
  section.innerHTML = `
    <div class="ai-setup-head">
      <div class="ai-setup-title"><span class="eyebrow">AI / 先看一遍</span>
        <p>导入记录后自动开始：先看照片和她写的反思，按年级出一份初稿，家长再逐条核对。<span class="ai-state" id="aiSetupState"></span></p>
      </div>
      <button class="text-link" id="aiSetupToggle">设置</button>
    </div>
    <div class="ai-setup-body hidden" id="aiSetupBody">
      <div class="ai-form">
        <label>年级<select id="aiGrade">${['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'].map(g => `<option>${g}</option>`).join('')}</select></label>
        <label>教材 / 地区<input id="aiBook" placeholder="例如：沪教版数学（可留空）"></label>
        <label>服务商<select id="aiProvider">${Object.entries(AI_PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></label>
        <label>模型名<input id="aiModel" placeholder="qwen-vl-max"></label>
        <label class="wide">接口地址<input id="aiBase" placeholder="https://…/v1/chat/completions"></label>
        <label class="wide">API Key<input id="aiKey" type="password" autocomplete="off" placeholder="只保存在这台电脑的浏览器里"></label>
      </div>
      <div class="ai-setup-foot">
        <p class="ai-tip">Key 已内置在这台电脑的浏览器里，不进备份文件；照片和文字直接发给模型服务商，不经过其他服务器。</p>
        <div class="ai-setup-actions"><button class="ghost-btn" id="aiTest">测试一下</button><button class="primary-btn" id="aiSaveConf">保存</button></div>
      </div>
    </div>`;
  main.insertBefore(section, main.firstChild);
  document.getElementById('aiSetupToggle').onclick = () => toggleAiSetup();
  document.getElementById('aiProvider').onchange = e => {
    const preset = AI_PRESETS[e.target.value];
    if (preset.base) { document.getElementById('aiBase').value = preset.base; document.getElementById('aiModel').value = preset.model; }
  };
  document.getElementById('aiSaveConf').onclick = () => {
    aiSaveConf({
      grade: document.getElementById('aiGrade').value,
      book: document.getElementById('aiBook').value.trim(),
      provider: document.getElementById('aiProvider').value,
      base: document.getElementById('aiBase').value.trim(),
      model: document.getElementById('aiModel').value.trim(),
      key: document.getElementById('aiKey').value.trim()
    });
    toast('已保存在这台电脑上');
    toggleAiSetup(false);
    renderRecords(currentFilter);
  };
  document.getElementById('aiTest').onclick = testAi;
}

function fillAiForm() {
  const c = aiConf();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  set('aiGrade', c.grade); set('aiBook', c.book || ''); set('aiProvider', c.provider || 'deepseek');
  set('aiBase', c.base || ''); set('aiModel', c.model || ''); set('aiKey', c.key || '');
}

function paintAiSetup() {
  ensureAiSetup();
  const c = aiConf();
  const stateEl = document.getElementById('aiSetupState');
  const running = aiActive + aiPending.size;
  if (stateEl) {
    if (!aiReady()) {
      stateEl.textContent = '模型未连接';
    } else if (running) {
      stateEl.textContent = `正在看…还剩 ${running} 条`;
    } else {
      stateEl.textContent = `${c.model} · ${c.grade}`;
    }
    stateEl.className = 'ai-state' + (aiReady() ? ' on' : '');
  }
  const batch = document.getElementById('aiBatch');
  if (batch) {
    const todo = state.records.filter(r => !r.ai || r.ai.failed).length;
    batch.textContent = running ? `AI 正在看（剩 ${running}）` : `补齐没看的（${todo}）`;
    batch.disabled = !aiReady() || !todo || running > 0;
  }
}

const paintAiProgress = paintAiSetup;

function toggleAiSetup(force) {
  const body = document.getElementById('aiSetupBody');
  if (!body) return;
  const show = force === undefined ? body.classList.contains('hidden') : force;
  body.classList.toggle('hidden', !show);
  if (show) fillAiForm();
}

function openAiSetup() {
  toggleAiSetup(true);
  document.getElementById('aiSetup')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function testAi() {
  const c = aiConf();
  const draft = {
    grade: document.getElementById('aiGrade').value,
    model: document.getElementById('aiModel').value.trim(),
    base: document.getElementById('aiBase').value.trim(),
    key: document.getElementById('aiKey').value.trim()
  };
  if (!draft.key || !draft.base || !draft.model) { toast('先把地址、模型和 Key 填完'); return; }
  aiSaveConf(draft);
  toast('正在测试…');
  try {
    const res = await fetch(draft.base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + draft.key },
      body: JSON.stringify({ model: draft.model, max_tokens: 8, messages: [{ role: 'user', content: '回复两个字：可以' }] })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 120)}`);
    toast('连通了，可以用了');
  } catch (err) {
    toast('没连上：' + String(err.message || err).slice(0, 80));
  }
  paintAiSetup();
}

function aiBatchRun() {
  const started = enqueueAi(state.records);
  toast(started ? '排上了，正在逐条看' : '没有需要看的记录了');
}

/* ========== 初始化 ========== */

document.getElementById('importBtn').onclick = () => document.getElementById('importInput').click();
document.getElementById('importInput').onchange = async e => {
  if (!e.target.files[0]) return;
  try {
    const payload = JSON.parse(await e.target.files[0].text());
    const list = Array.isArray(payload.records) ? payload.records : payload.mistakes;
    if (payload.format === 'ccparent' && Array.isArray(list)) {
      const fresh = [];
      for (const incoming of list) {
        const id = recordId(incoming);
        if (state.records.some(r => r.id === id)) continue;
        const record = normalize({ ...incoming, id });
        if (incoming.photo) record.photoId = await putMedia(await dataUrlBlob(incoming.photo));
        if (incoming.audio) record.audioId = await putMedia(await dataUrlBlob(incoming.audio));
        state.records.unshift(record);
        fresh.push(record);
      }
      save(); renderDashboard(); await renderRecords();
      toast(fresh.length + ' 条家长档案记录已恢复');
      enqueueAi(fresh);
    } else {
      await importGrowth(e.target.files[0]);
    }
  } catch (err) {
    toast('文件无法读取，请确认是 .ccgrowth 或 .ccparent 文件');
  }
  e.target.value = '';
  document.getElementById('aiBatch') && paintAiSetup();
};
document.getElementById('exportBtn').onclick = exportArchive;
document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-filter]').forEach(x => x.classList.remove('active'));
  b.classList.add('active');
  renderRecords(b.dataset.filter);
});
document.querySelectorAll('[data-scroll]').forEach(b => b.onclick = () => document.getElementById(b.dataset.scroll).scrollIntoView({ behavior: 'smooth' }));

ensureAiSetup();
fillAiForm();
renderDashboard();
renderRecords();
paintAiSetup();
document.getElementById('aiBatch').onclick = aiBatchRun;

/* 打开页面时，把还没有 AI 解读的记录补上（失败的不自动重试，避免白跑额度） */
setTimeout(() => enqueueAi(state.records.filter(r => !r.ai)), 1200);

if (state.lastImportedAt) {
  const status = document.getElementById('importStatus');
  if (status) status.textContent = '上次导入：' + new Date(state.lastImportedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

document.getElementById('importInput').addEventListener('change', () => setTimeout(() => document.getElementById('recordsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 700));
