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

const state = JSON.parse(localStorage.getItem(META_KEY) || 'null') || {};
state.records = state.records || [];
state.points = state.points || [];
state.reviews = state.reviews || [];

const save = () => localStorage.setItem(META_KEY, JSON.stringify({
  records: state.records,
  points: state.points,
  reviews: state.reviews,
  lastImportedAt: state.lastImportedAt
}));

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
    pointId: item.pointId || '',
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

/* ========== 知识点档案 ========== */

const INTERVALS = [1, 3, 7, 14, 30];
const RESULT_KINDS = ['会了', '提示后会', '还不会'];

const pad2 = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

function addDays(base, n) {
  const d = new Date(`${base || todayISO()}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dayGap(a, b) {
  if (!a || !b) return 0;
  return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);
}

/* 记录里的日期是「11月28日」，转成 ISO；跨年时退到去年 */
function recDate(record) {
  const m = String(record.date || '').match(/(\d{1,2})\s*月\s*(\d{1,2})/);
  if (m) {
    const y = new Date().getFullYear();
    const iso = `${y}-${pad2(m[1])}-${pad2(m[2])}`;
    return dayGap(iso, todayISO()) < 0 ? `${y - 1}-${pad2(m[1])}-${pad2(m[2])}` : iso;
  }
  if (record.importedAt) return String(record.importedAt).slice(0, 10);
  return todayISO();
}

const cleanKey = s => String(s || '').replace(/\s+/g, '').replace(/[·・•.\-—_/\\]/g, '').toLowerCase();

function pointIdOf(subject, name) {
  const key = `${cleanKey(subject)}|${cleanKey(name)}`;
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
  return 'p' + Math.abs(h).toString(36);
}

function findPoint(name, subject) {
  const k = cleanKey(name);
  if (!k) return null;
  return state.points.find(p => cleanKey(p.name) === k && p.subject === subject)
      || state.points.find(p => cleanKey(p.name) === k)
      || null;
}

/* 名称统一成「叶名 + 上级」：四年级上·除法·余数处理 → 余数处理 / 除法 */
function splitName(raw) {
  const parts = String(raw || '').replace(/^新建[:：]\s*/, '').split(/[·・\/]/).map(x => x.trim()).filter(Boolean);
  return {
    leaf: parts.length ? parts[parts.length - 1] : '',
    parent: parts.length > 1 ? parts[parts.length - 2] : '',
    parts
  };
}

function ensurePoint(name, subject, parent, firstSeen) {
  if (!cleanKey(name)) return null;
  const hit = findPoint(name, subject);
  if (hit) {
    if (firstSeen && (!hit.firstSeen || firstSeen < hit.firstSeen)) hit.firstSeen = firstSeen;
    if (!hit.parent && parent) hit.parent = parent;
    return hit;
  }
  const id = pointIdOf(subject, name);
  const same = state.points.find(p => p.id === id);
  if (same) return same;
  const start = firstSeen || todayISO();
  const point = {
    id,
    name: String(name).trim(),
    subject: subject || '待整理',
    parent: parent || '',
    firstSeen: start,
    recordIds: [],
    stage: 0,
    interval: INTERVALS[0],
    nextReview: addDays(start, INTERVALS[0]),
    nextReviewManual: false,
    lastResult: '',
    lastReviewAt: '',
    mastery: '待观察',
    archived: false
  };
  state.points.push(point);
  return point;
}

function sortPoints() {
  state.points.sort((a, b) => String(a.firstSeen || '').localeCompare(String(b.firstSeen || '')));
  state.points.forEach(p => { p.recordIds = (p.recordIds || []).filter((id, i, arr) => arr.indexOf(id) === i); });
}

/* 改名后旧档案可能变成空壳：没有记录也没有复习历史的，直接清掉 */
function prunePoints() {
  state.points = state.points.filter(p => (p.recordIds || []).length > 0 || state.reviews.some(r => r.pointId === p.id));
}

function linkRecord(record, point) {
  if (!record || !point) return;
  record.pointId = point.id;
  state.points.forEach(p => { if (p.id !== point.id) p.recordIds = (p.recordIds || []).filter(id => id !== record.id); });
  if (!point.recordIds.includes(record.id)) point.recordIds.push(record.id);
  const d = recDate(record);
  if (!point.firstSeen || d < point.firstSeen) point.firstSeen = d;
}

/* 一条记录挂到知识点上：优先用 AI 的归并结果，其次用表单里填的文本 */
function attachPoint(record) {
  const ai = record.ai || {};
  const source = String(ai.point || record.knowledge || '').trim();
  if (!source) return null;
  const { leaf, parent } = splitName(source);
  const point = ensurePoint(leaf, record.subject, String(ai.pointParent || '').trim() || parent, recDate(record));
  linkRecord(record, point);
  if (!record.knowledge) record.knowledge = leaf;
  sortPoints();
  prunePoints();
  save();
  renderToday();
  renderPoints();
  return point;
}

/* 老数据迁移：没有 pointId 的记录按现有文本建档案 */
function rebuildPoints() {
  let changed = 0;
  for (const r of state.records) {
    if (r.pointId && state.points.some(p => p.id === r.pointId)) continue;
    const source = String((r.ai && (r.ai.point || r.ai.knowledge)) || r.knowledge || '').trim();
    if (!source) continue;
    const { leaf, parent } = splitName(source);
    if (!leaf) continue;
    const point = ensurePoint(leaf, r.subject, parent, recDate(r));
    if (!point) continue;
    linkRecord(r, point);
    /* 家长之前手动排过的复习日期，迁移时继承，不要重置成「首次发现 +1 天」 */
    const manual = /^\d{4}-\d{2}-\d{2}$/.test(r.reviewDate || '') ? r.reviewDate : '';
    if (manual && !point.lastResult && (!point.nextReviewManual || manual < point.nextReview)) {
      point.nextReview = manual;
      point.nextReviewManual = true;
    }
    changed++;
  }
  sortPoints();
  prunePoints();
  if (changed) save();
  return changed;
}

const pointOf = record => state.points.find(p => p.id === record.pointId) || null;

const duePoints = () => {
  const t = todayISO();
  return state.points
    .filter(p => !p.archived && p.nextReview && p.nextReview <= t)
    .sort((a, b) => String(a.nextReview).localeCompare(String(b.nextReview)));
};

const recordsOfPoint = point => (point.recordIds || [])
  .map(id => state.records.find(r => r.id === id))
  .filter(Boolean)
  .sort((a, b) => recDate(a).localeCompare(recDate(b)));

/* 间隔由「这次的结果」决定，不是由第几轮决定 */
function recordReview(point, result, note) {
  if (!point || !RESULT_KINDS.includes(result)) return;
  const today = todayISO();
  state.reviews.push({ id: `r${Date.now()}`, pointId: point.id, date: today, result, note: note || '' });
  if (result === '会了') point.stage = Math.min(point.stage + 1, INTERVALS.length - 1);
  else if (result === '还不会') point.stage = 0;
  point.interval = INTERVALS[point.stage];
  point.nextReview = addDays(today, point.interval);
  point.nextReviewManual = false;
  point.lastResult = result;
  point.lastReviewAt = today;
  point.mastery = masteryOf(point);
  save();
  renderToday();
  renderPoints();
  toast(result === '会了' ? `「${point.name}」下次 ${fmtDate(point.nextReview)} 再看` : '没关系，明天再看一次');
}

function masteryOf(point) {
  const last = point.lastResult;
  if (last === '还不会') return '不稳';
  if (point.stage >= 4 && last === '会了') return '已掌握';
  if (point.stage >= 2 && last === '会了') return '基本掌握';
  if (point.stage >= 1) return '有进步';
  return '待观察';
}

const reviewsOf = point => state.reviews
  .filter(r => r.pointId === point.id)
  .sort((a, b) => String(a.date).localeCompare(String(b.date)));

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
  document.getElementById('recordCount').textContent = state.records.length;
  renderToday();
  renderPoints();
  syncRecordCount();
}

/* ========== 今天该复习 ========== */

function renderToday() {
  const list = document.getElementById('reviewList');
  if (!list) return;
  const sum = document.getElementById('todaySummary');
  const note = document.getElementById('todayNote');
  const due = duePoints();
  const pending = state.records.filter(r => r.status === '待确认').length;
  const observing = state.points.filter(p => !p.archived && p.mastery !== '已掌握').length;

  if (note) note.textContent = due.length ? `到期 ${due.length} 个` : '今天没有到期';

  if (sum) {
    let line;
    if (!state.records.length) line = '还没有导入记录。从 iPad 导出一次，就会有第一条知识点。';
    else if (due.length) line = `今天有 ${due.length} 个知识点到了该看的时候，挑 1–2 个就够，不必一次做完。`;
    else if (pending) line = `有 ${pending} 条记录等着你确认，AI 的初稿已经填在下面了。`;
    else if (observing) line = `今天不用复习。还有 ${observing} 个知识点在观察中，等它们到期会自动出现在这里。`;
    else line = '今天不用复习。';
    sum.innerHTML = `<span>${esc(line)}</span>${due.length ? '<button class="text-link" data-scroll="pointsSection">看档案 →</button>' : ''}`;
    const jump = sum.querySelector('[data-scroll]');
    if (jump) jump.onclick = () => document.getElementById('pointsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (!due.length) {
    list.innerHTML = '';
    return;
  }

  list.innerHTML = due.map(point => {
    const recs = recordsOfPoint(point);
    const why = point.lastResult
      ? `上次 ${fmtDate(point.lastReviewAt)}「${point.lastResult}」· 已隔 ${dayGap(point.lastReviewAt, todayISO())} 天 · 共 ${recs.length} 条错题`
      : `首次发现 ${fmtDate(point.firstSeen)} · 共 ${recs.length} 条错题`;
    return `<article class="review-card" data-point="${esc(point.id)}">
      <div class="review-main">
        <div class="review-top"><span class="review-subject">${esc(point.subject)}</span>${point.parent ? `<span class="review-path">${esc(point.parent)}</span>` : ''}</div>
        <h3>${esc(point.name)}</h3>
        <p class="review-why">${esc(why)}</p>
      </div>
      <div class="review-actions">
        <button class="rbtn ok" data-result="会了">会了</button>
        <button class="rbtn half" data-result="提示后会">提示后会</button>
        <button class="rbtn miss" data-result="还不会">还不会</button>
        <button class="rbtn ghost" data-reschedule>改日期</button>
      </div>
    </article>`;
  }).join('');

  list.querySelectorAll('.review-card').forEach(card => {
    const point = state.points.find(p => p.id === card.dataset.point);
    if (!point) return;
    card.querySelectorAll('[data-result]').forEach(btn => {
      btn.onclick = () => recordReview(point, btn.dataset.result);
    });
    const reschedule = card.querySelector('[data-reschedule]');
    if (reschedule) reschedule.onclick = () => {
      const input = document.createElement('input');
      input.type = 'date';
      input.className = 'review-date';
      input.value = point.nextReview || todayISO();
      input.onchange = () => {
        if (!input.value) return;
        point.nextReview = input.value;
        point.nextReviewManual = true;
        save();
        renderToday();
        renderPoints();
        toast(`已改到 ${fmtDate(point.nextReview)}`);
      };
      reschedule.replaceWith(input);
      try { input.showPicker(); } catch (e) { input.focus(); }
    };
  });
}

/* ========== 知识点档案 ========== */

const masteryTone = m => m === '已掌握' || m === '基本掌握' ? 'green' : m === '不稳' ? 'warn' : '';

function pointItemHtml(point) {
  const recs = recordsOfPoint(point);
  const lastRec = recs.length ? recDate(recs[recs.length - 1]) : '';
  const open = (point.nextReview && point.nextReview <= todayISO()) || (lastRec && dayGap(lastRec, todayISO()) <= 10);
  const lines = recs.map(r => {
    const desc = (r.ai && r.ai.stuck) || r.errorType || String(r.text || '').slice(0, 24);
    return `<li><span>${esc(fmtDate(recDate(r)))}</span><i></i><p>${esc(desc)}</p></li>`;
  }).join('') || '<li class="none"><p>这条知识点还没有关联的错题</p></li>';
  return `<div class="point-item${open ? ' open' : ''}" data-point-item="${esc(point.id)}">
    <button class="point-head" data-point-toggle>
      <span class="point-title"><b>${esc(point.name)}</b>${point.parent ? `<em>${esc(point.parent)}</em>` : ''}</span>
      <span class="point-badges">
        <span>${recs.length} 条</span>
        <span class="pb ${masteryTone(point.mastery)}">${esc(point.mastery)}</span>
        <span>${point.nextReview ? '下次 ' + esc(fmtDate(point.nextReview)) : '未排期'}${point.nextReviewManual ? ' ·改动' : ''}</span>
      </span>
    </button>
    <ul class="point-timeline">${lines}</ul>
  </div>`;
}

function renderPoints() {
  const host = document.getElementById('pointTree');
  if (!host) return;
  const stats = document.getElementById('pointStats');
  const points = state.points.filter(p => !p.archived);
  const weekAgo = addDays(todayISO(), -7);
  const dl = document.getElementById('pointOptions');
  if (dl) dl.innerHTML = points.map(p => `<option value="${esc(p.name)}">${esc(p.subject)}${p.parent ? ' · ' + esc(p.parent) : ''}</option>`).join('');
  if (stats) {
    stats.innerHTML = `<span><b>${points.filter(p => p.mastery !== '已掌握').length}</b> 个在跟</span><span><b>${points.filter(p => p.mastery === '已掌握').length}</b> 个已掌握</span><span>本周新增 <b>${points.filter(p => p.firstSeen >= weekAgo).length}</b></span>`;
  }
  if (!points.length) {
    host.innerHTML = '<div class="empty-records">还没有知识点档案。导入记录后，AI 会把同类错题自动归到同一个知识点下。</div>';
    return;
  }
  const bySubject = {};
  points.forEach(p => { (bySubject[p.subject] = bySubject[p.subject] || []).push(p); });
  host.innerHTML = Object.entries(bySubject).map(([subject, arr]) => {
    const items = arr.slice().sort((a, b) => (b.recordIds || []).length - (a.recordIds || []).length).map(pointItemHtml).join('');
    return `<div class="point-group"><div class="point-group-head"><b>${esc(subject)}</b><span>${arr.length} 个知识点</span></div>${items}</div>`;
  }).join('');
  host.querySelectorAll('[data-point-toggle]').forEach(btn => {
    btn.onclick = () => btn.closest('.point-item').classList.toggle('open');
  });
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
    '你的任务不是评判孩子，而是帮家长看懂四件事：这道题在考什么、她具体卡在哪一步、这个错放在这个年龄算不算正常、家长接下来该问哪一句话；然后再说清楚家长可以怎么帮他。',
    '规则：',
    '1. 只依据照片和孩子写下的文字。看不清就明说，绝对不要编造题目内容或编造她的答案。',
    `2. 用小学${c.grade}的课标语言解释，不要套用更高年级的概念，也不要超纲。`,
    '3. 判断这个知识点属于：本册 / 前册欠账 / 略有超前。',
    '4. 判断这个错在这个年级属于：常见 / 偶发 / 需要专门补。',
    '5. 不要用“粗心”“不认真”这种空话，要说出具体动作（例如：没先圈出条件、竖式没写进位、句子缺主语）。',
    '6. 给家长一句可以直接问出口的话，不要给长篇讲解。',
    '7. 在前面的分析之后，再给家长 2-3 步“可以怎么帮”：每一步都是家长具体能做的一个动作，从今晚就能做的开始，最后一步说明怎么看出他真会了。不要写“多练习”“认真听讲”这类空话；也不要让家长直接把答案或全过程讲给他听，要让他自己动口、动手。',
    '只输出一个 JSON 对象，不要任何解释文字、不要代码块。'
  ].join('\n');
}

function pointContext() {
  const list = state.points.filter(p => !p.archived).slice(-40);
  if (!list.length) return '知识点档案还是空的，这次需要新建一个。';
  return '已有知识点（能对上就填这里的原名，不要造近义词；确实对不上才新建）：\n'
    + list.map(p => `- ${p.subject}/${p.name}${p.parent ? `（属 ${p.parent}）` : ''}`).join('\n');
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
    pointContext(),
    '',
    '请按下面的字段输出 JSON：',
    '{"see":"照片里是哪道题，转写要点（≤30字）",',
    ' "childAnswer":"她写的答案或做法（看不清就写 看不出）",',
    ' "correct":"正确结果或正确的第一步（≤30字）",',
    ' "stuck":"具体卡在哪一步，写动作（≤30字）",',
    ' "causeCategory":"审题 或 概念 或 方法 或 计算 或 表达",',
    ' "gradeFit":"本册 或 前册欠账 或 略有超前",',
    ' "normality":"常见 或 偶发 或 需要专门补",',
    ' "knowledge":"知识点全称，格式：单元·知识点（≤16字）",',
    ' "point":"从上面清单里选的原名（≤10字）；清单里确实没有，才写新名称",',
    ' "pointParent":"上级类别，例如 分数应用题（≤10字，可留空）",',
    ' "ask":"家长可以直接问出口的一句话（≤28字）",',
    ' "help":["第一件今晚就能做的事（≤28字，一个具体动作）","第二件带他做的事（≤28字）","怎么看出他真会了（≤28字）"],',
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
  const linked = pointOf(record);
  const chipName = linked ? linked.name : ai.knowledge;
  const helpList = (Array.isArray(ai.help) ? ai.help : (ai.help ? [ai.help] : [])).map(x => String(x || '').trim()).filter(Boolean).slice(0, 4);
  const hasHelp = helpList.length > 0;
  const askLine = ai.ask ? `先这样问：“${ai.ask}”` : '';
  const rows = [
    ai.see && ['题目', ai.see],
    ai.childAnswer && ['她写的', ai.childAnswer],
    ai.correct && ['应该', ai.correct],
    ai.stuck && ['卡在', ai.stuck],
    (ai.gradeFit || ai.normality) && ['年级判断', [ai.gradeFit, ai.normality].filter(Boolean).join(' · ')],
    (!hasHelp && askLine) && ['先这样问', `“${ai.ask}”`]
  ].filter(Boolean);

  const helpHtml = hasHelp
    ? `<div class="ai-help">
        <div class="ai-help-title">家长可以怎么帮</div>
        ${askLine ? `<p class="ai-help-ask">${esc(askLine)}</p>` : ''}
        <ol>${helpList.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      </div>`
    : (aiReady() ? `<div class="ai-help ai-help-old"><span>这条是之前看的，还没有“怎么帮”。</span><button class="ai-link" data-ai-retry>补看</button></div>` : '');

  return `
    <div class="ai-result">
      ${rows.map(([k, v]) => `<div class="ai-row"><span>${esc(k)}</span><p>${esc(v)}</p></div>`).join('')}
      <div class="ai-chips">
        ${chipName ? `<span class="ai-chip">${esc(chipName)}</span>` : ''}
        ${ai.causeCategory ? `<span class="ai-chip ghost">${esc(ai.causeCategory)}</span>` : ''}
        ${low ? '<span class="ai-chip warn">不太确定，务必对照照片</span>' : ''}
      </div>
      ${ai.note ? `<div class="ai-note">${esc(ai.note)}</div>` : ''}
      ${helpHtml}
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
    attachPoint(record);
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
  if (record.knowledge) {
    const { leaf, parent } = splitName(record.knowledge);
    const point = ensurePoint(leaf, record.subject, parent, recDate(record));
    if (point) linkRecord(record, point);
    sortPoints();
    save();
    renderToday();
    renderPoints();
  }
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
  const linked = pointOf(r);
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
      <label>知识点<input data-field="knowledge" list="pointOptions" value="${esc(r.knowledge || '')}" placeholder="例如：单位 1"></label>
      <label>错误类型<select data-field="errorType"><option value="">暂不确定</option>${['审题', '概念', '方法', '计算', '表达'].map(x => `<option ${r.errorType === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>当前状态<select data-field="status">${['待确认', '待复习', '观察中', '基本掌握', '已掌握'].map(x => `<option ${r.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>下次复习<span class="field-static">${linked ? esc(fmtDate(linked.nextReview)) : '未排期'}<em>${linked ? '按知识点统一安排' : '先在下方档案里建知识点'}</em></span></label>
      <label class="wide">家长观察<textarea data-field="parentNote" placeholder="例如：她已经能在提示后先圈出总数…">${esc(r.parentNote || '')}</textarea></label>
    </div>
    <div class="record-actions">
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
    card.querySelector('[data-save]').onclick = () => {
      const before = r.knowledge;
      card.querySelectorAll('[data-field]').forEach(input => { r[input.dataset.field] = input.value; });
      r.confirmedAt = new Date().toISOString();
      if (r.knowledge && r.knowledge !== before) {
        const { leaf, parent } = splitName(r.knowledge);
        const point = ensurePoint(leaf, r.subject, parent, recDate(r));
        if (point) linkRecord(r, point);
        sortPoints();
        prunePoints();
      }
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
  rebuildPoints();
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
  const blob = new Blob([JSON.stringify({
    format: 'ccparent',
    version: 2,
    exportedAt: new Date().toISOString(),
    childLabel: '澄澄',
    records,
    points: state.points,
    reviews: state.reviews
  })], { type: 'application/json' });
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
      if (Array.isArray(payload.points)) {
        for (const p of payload.points) {
          if (!p || !p.id || state.points.some(x => x.id === p.id)) continue;
          state.points.push({ ...p, recordIds: Array.isArray(p.recordIds) ? p.recordIds : [] });
        }
        sortPoints();
      }
      if (Array.isArray(payload.reviews)) {
        for (const rv of payload.reviews) {
          if (!rv || !rv.pointId || state.reviews.some(x => x.id === rv.id)) continue;
          state.reviews.push(rv);
        }
      }
      rebuildPoints();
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
rebuildPoints();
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
