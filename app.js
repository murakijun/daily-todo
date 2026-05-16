'use strict';

/* ===== ストレージキー =====
 * STORAGE_KEY: 日付ごとのタスク・振り返り
 *   { "2026-05-16": { tasks, reflection, reflectedAt, carriedOver } }
 *
 * HOLD_KEY: グローバル保留リスト（日付に依存しない）
 *   [{ id, text, priority, createdAt, memo? }]
 */
const STORAGE_KEY = 'daily_todo_data';
const HOLD_KEY    = 'daily_todo_holds';

let currentDate      = getTodayStr();
let selectedPriority = 'high';
let doneCollapsed    = false;
let holdCollapsed    = false;
let pendingConfirm   = null;
let reflectionSaveTimer = null;

/* ===== 日付ユーティリティ ===== */
function getTodayStr() { return toDateStr(new Date()); }

function toDateStr(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function formatDateLabel(dateStr) {
  const d    = new Date(dateStr + 'T00:00:00');
  const today     = getTodayStr();
  const yesterday = offsetDate(today, -1);
  const tomorrow  = offsetDate(today, +1);
  const wd  = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  const base = `${d.getMonth() + 1}月${d.getDate()}日（${wd}）`;
  if (dateStr === today)     return `今日 — ${base}`;
  if (dateStr === yesterday) return `昨日 — ${base}`;
  if (dateStr === tomorrow)  return `明日 — ${base}`;
  return base;
}

function shortDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function offsetDate(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return toDateStr(d);
}

function formatTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDateTime(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${formatTime(ts)} 保存`;
}

/* ===== 日次データ ストレージ ===== */
function loadData() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    // 旧フォーマット移行（array → object）
    const result = {};
    for (const [date, value] of Object.entries(raw)) {
      if (Array.isArray(value)) {
        result[date] = { tasks: value, reflection: '', reflectedAt: null, carriedOver: false };
      } else {
        result[date] = value;
      }
    }
    return result;
  } catch { return {}; }
}

function saveData(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function getDayData(dateStr) {
  return loadData()[dateStr] || { tasks: [], reflection: '', reflectedAt: null, carriedOver: false };
}

function setDayData(dateStr, dayData) {
  const data = loadData();
  const isEmpty = dayData.tasks.length === 0 && !dayData.reflection && !dayData.carriedOver;
  if (isEmpty) delete data[dateStr];
  else          data[dateStr] = dayData;
  saveData(data);
}

/* ===== 保留リスト ストレージ ===== */
function loadHolds() {
  try {
    return JSON.parse(localStorage.getItem(HOLD_KEY)) || [];
  } catch { return []; }
}

function saveHolds(holds) {
  localStorage.setItem(HOLD_KEY, JSON.stringify(holds));
}

/* ===== 保留操作 ===== */
function addHold(task) {
  const holds = loadHolds();
  holds.push({
    id:        task.id,
    text:      task.text,
    priority:  task.priority,
    createdAt: task.createdAt,
    heldAt:    Date.now(),
  });
  saveHolds(holds);
}

function removeHold(id) {
  saveHolds(loadHolds().filter(h => h.id !== id));
}

/** 保留タスクを完了 → 今日の完了リストに追加して保留から削除 */
function completeHold(id) {
  const holds = loadHolds();
  const hold  = holds.find(h => h.id === id);
  if (!hold) return;

  const dayData = getDayData(currentDate);
  dayData.tasks.push({
    id:        generateId(),
    text:      hold.text,
    priority:  hold.priority,
    done:      true,
    doneAt:    Date.now(),
    createdAt: hold.createdAt,
    fromHold:  true,
  });
  setDayData(currentDate, dayData);
  removeHold(id);
}

/* ===== ID生成 ===== */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/* ===== 自動繰り越し =====
 * 起動時に、過去の未処理日付の未完了タスクを今日へ追加する。
 * 保留タスクはグローバル管理なので対象外。
 */
function autoCarryOver() {
  const data  = loadData();
  const today = getTodayStr();

  const uncarried = Object.keys(data)
    .filter(d => d < today && !data[d].carriedOver)
    .sort();

  if (uncarried.length === 0) return 0;

  if (!data[today]) {
    data[today] = { tasks: [], reflection: '', reflectedAt: null, carriedOver: false };
  }

  const todayTasks    = data[today].tasks;
  const existingTexts = new Set(todayTasks.map(t => t.text.toLowerCase()));
  const now           = Date.now();
  let carriedCount    = 0;

  for (const date of uncarried) {
    const incomplete = data[date].tasks.filter(t => !t.done);
    for (const task of incomplete) {
      const key = task.text.toLowerCase();
      if (!existingTexts.has(key)) {
        todayTasks.push({
          id:          generateId(),
          text:        task.text,
          priority:    task.priority,
          done:        false,
          doneAt:      null,
          createdAt:   now,
          carriedFrom: date,
        });
        existingTexts.add(key);
        carriedCount++;
      }
    }
    data[date].carriedOver = true;
  }

  data[today].tasks = todayTasks;
  saveData(data);
  return carriedCount;
}

/* ===== DOM参照 ===== */
const dateLabel          = document.getElementById('dateLabel');
const progressText       = document.getElementById('progressText');
const headerProgressFill = document.getElementById('headerProgressFill');
const quickAdd           = document.getElementById('quickAdd');
const addBtn             = document.getElementById('addBtn');
const holdSection        = document.getElementById('holdSection');
const holdList           = document.getElementById('holdList');
const holdCount          = document.getElementById('holdCount');
const holdToggleIcon     = document.getElementById('holdToggleIcon');
const pendingList        = document.getElementById('pendingList');
const pendingCount       = document.getElementById('pendingCount');
const pendingEmpty       = document.getElementById('pendingEmpty');
const doneSection        = document.getElementById('doneSection');
const doneList           = document.getElementById('doneList');
const doneCount          = document.getElementById('doneCount');
const doneToggle         = document.getElementById('doneToggle');
const doneToggleIcon     = document.getElementById('doneToggleIcon');
const allEmpty           = document.getElementById('allEmpty');
const footer             = document.getElementById('footer');
const clearDoneBtn       = document.getElementById('clearDoneBtn');
const carryNotice        = document.getElementById('carryNotice');
const carryNoticeText    = document.getElementById('carryNoticeText');
const carryNoticeClose   = document.getElementById('carryNoticeClose');
const prevDayBtn         = document.getElementById('prevDay');
const nextDayBtn         = document.getElementById('nextDay');
const goTodayBtn         = document.getElementById('goToday');
const dialogOverlay      = document.getElementById('dialogOverlay');
const dialogText         = document.getElementById('dialogText');
const dialogCancel       = document.getElementById('dialogCancel');
const dialogConfirm      = document.getElementById('dialogConfirm');
const reflectionText     = document.getElementById('reflectionText');
const saveIndicator      = document.getElementById('saveIndicator');
const reflectionSavedAt  = document.getElementById('reflectionSavedAt');
const saveReflectionBtn  = document.getElementById('saveReflectionBtn');

/* ===== 優先度セレクター ===== */
document.querySelectorAll('.priority-dot').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.priority-dot').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedPriority = btn.dataset.priority;
  });
});

/* ===== タスク追加 ===== */
function addTask() {
  const text = quickAdd.value.trim();
  if (!text) { quickAdd.focus(); return; }

  const dayData = getDayData(currentDate);
  dayData.tasks.push({
    id: generateId(), text, done: false,
    priority: selectedPriority, createdAt: Date.now(),
  });
  setDayData(currentDate, dayData);
  quickAdd.value = '';
  quickAdd.focus();
  render();
}

quickAdd.addEventListener('keydown', e => { if (e.key === 'Enter') addTask(); });
addBtn.addEventListener('click', addTask);

/* ===== タスク操作 ===== */
function toggleTask(id) {
  const dayData = getDayData(currentDate);
  const task = dayData.tasks.find(t => t.id === id);
  if (!task) return;
  task.done  = !task.done;
  task.doneAt = task.done ? Date.now() : null;
  setDayData(currentDate, dayData);
  render();
}

function holdTask(id) {
  const dayData = getDayData(currentDate);
  const task    = dayData.tasks.find(t => t.id === id);
  if (!task) return;

  // 同じテキストがすでに保留にあれば追加しない
  const already = loadHolds().some(h => h.text.toLowerCase() === task.text.toLowerCase());
  if (!already) addHold(task);

  dayData.tasks = dayData.tasks.filter(t => t.id !== id);
  setDayData(currentDate, dayData);
  render();
}

function deleteTask(id) {
  const dayData = getDayData(currentDate);
  const task    = dayData.tasks.find(t => t.id === id);
  if (!task) return;
  openDialog(`「${task.text}」を削除しますか？`, () => {
    const fresh = getDayData(currentDate);
    fresh.tasks = fresh.tasks.filter(t => t.id !== id);
    setDayData(currentDate, fresh);
    render();
  });
}

/* ===== タスクアイテム生成 ===== */
function createTaskItem(task) {
  const div = document.createElement('div');
  div.className = `task-item${task.done ? ' done-item' : ''}`;
  div.dataset.id = task.id;

  const timeStr  = task.done && task.doneAt
    ? `完了 ${formatTime(task.doneAt)}`
    : `追加 ${formatTime(task.createdAt)}`;
  const carryHTML = task.carriedFrom
    ? `<span class="carry-badge">📋 ${shortDate(task.carriedFrom)} から繰越</span>`
    : '';
  const holdBadge = task.fromHold
    ? `<span class="carry-badge" style="background:#fed7aa;border-color:#fdba74;color:#c2410c;">⏸ 保留から完了</span>`
    : '';

  div.innerHTML = `
    <label class="task-check">
      <input type="checkbox" ${task.done ? 'checked' : ''}>
      <span class="check-visual"></span>
    </label>
    <div class="task-priority-bar ${task.priority}"></div>
    <div class="task-text-wrap">
      <div class="task-text">${escapeHTML(task.text)}</div>
      <div class="task-meta-row">
        <span class="task-time">${timeStr}</span>
        ${carryHTML}${holdBadge}
      </div>
    </div>
    <div class="task-actions">
      ${!task.done ? `<button class="task-action-btn task-action-hold" title="保留へ移動">⏸ 保留</button>` : ''}
      <button class="task-action-btn" title="削除">✕</button>
    </div>
  `;

  div.querySelector('input[type="checkbox"]').addEventListener('change', () => toggleTask(task.id));
  div.querySelector('.task-action-btn[title="削除"]').addEventListener('click', e => {
    e.stopPropagation();
    deleteTask(task.id);
  });
  const holdBtn = div.querySelector('.task-action-hold');
  if (holdBtn) {
    holdBtn.addEventListener('click', e => {
      e.stopPropagation();
      holdTask(task.id);
    });
  }

  return div;
}

/* ===== 保留アイテム生成 ===== */
function createHoldItem(hold) {
  const div = document.createElement('div');
  div.className = 'hold-item';
  div.dataset.id = hold.id;

  const heldStr = hold.heldAt ? `保留 ${formatTime(hold.heldAt)}` : '';

  div.innerHTML = `
    <span class="hold-item-icon">⏸</span>
    <div class="task-priority-bar ${hold.priority}"></div>
    <div class="hold-item-text-wrap">
      <div class="hold-item-text">${escapeHTML(hold.text)}</div>
      <div class="hold-item-meta">${heldStr}</div>
    </div>
    <div class="hold-item-actions">
      <button class="hold-action-btn hold-action-done" title="完了としてマーク">✓ 完了</button>
      <button class="hold-action-btn hold-action-delete" title="保留を解除・削除">削除</button>
    </div>
  `;

  div.querySelector('.hold-action-done').addEventListener('click', () => {
    completeHold(hold.id);
    render();
  });
  div.querySelector('.hold-action-delete').addEventListener('click', () => {
    openDialog(`「${hold.text}」を保留リストから削除しますか？`, () => {
      removeHold(hold.id);
      render();
    });
  });

  return div;
}

function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ===== 保留セクション 開閉 ===== */
document.getElementById('holdSection').addEventListener('click', e => {
  // ボタン類はバブリングで来るので除外
  if (e.target.closest('.hold-item-actions, .hold-action-btn')) return;
  if (!e.target.closest('.hold-header')) return;
  holdCollapsed = !holdCollapsed;
  render();
});

/* ===== レンダリング ===== */
function render() {
  const dayData = getDayData(currentDate);
  const tasks   = dayData.tasks;
  const pending = tasks.filter(t => !t.done);
  const done    = tasks.filter(t =>  t.done);
  const holds   = loadHolds();

  // ヘッダー
  dateLabel.textContent    = formatDateLabel(currentDate);
  progressText.textContent = `${done.length} / ${tasks.length}`;
  const pct = tasks.length === 0 ? 0 : Math.round(done.length / tasks.length * 100);
  headerProgressFill.style.width = pct + '%';
  goTodayBtn.style.display = currentDate === getTodayStr() ? 'none' : '';

  // 保留セクション
  if (holds.length > 0) {
    holdSection.style.display = '';
    holdCount.textContent = holds.length;
    holdToggleIcon.classList.toggle('collapsed', holdCollapsed);
    holdList.style.display = holdCollapsed ? 'none' : '';
    holdList.innerHTML = '';
    if (!holdCollapsed) holds.forEach(h => holdList.appendChild(createHoldItem(h)));
  } else {
    holdSection.style.display = 'none';
  }

  // 未完了
  pendingList.innerHTML = '';
  pendingCount.textContent = pending.length;
  pendingEmpty.style.display = (pending.length === 0 && tasks.length > 0) ? 'block' : 'none';
  pending.forEach(t => pendingList.appendChild(createTaskItem(t)));

  // 完了
  if (done.length > 0) {
    doneSection.style.display = '';
    doneCount.textContent = done.length;
    doneList.style.display = doneCollapsed ? 'none' : '';
    doneList.innerHTML = '';
    doneToggleIcon.classList.toggle('collapsed', doneCollapsed);
    if (!doneCollapsed) done.forEach(t => doneList.appendChild(createTaskItem(t)));
  } else {
    doneSection.style.display = 'none';
  }

  // 全体空状態（保留があれば空表示しない）
  allEmpty.style.display = (tasks.length === 0 && holds.length === 0) ? 'block' : 'none';

  // フッター
  footer.style.display = done.length > 0 ? '' : 'none';

  // 振り返り
  reflectionText.value = dayData.reflection || '';
  reflectionSavedAt.textContent = dayData.reflectedAt ? formatDateTime(dayData.reflectedAt) : '';
  saveIndicator.style.display = 'none';
}

/* ===== 日付ナビ ===== */
prevDayBtn.addEventListener('click', () => { currentDate = offsetDate(currentDate, -1); render(); });
nextDayBtn.addEventListener('click', () => { currentDate = offsetDate(currentDate, +1); render(); });
goTodayBtn.addEventListener('click', () => { currentDate = getTodayStr(); render(); });

/* ===== 完了セクション開閉 ===== */
doneToggle.addEventListener('click', () => { doneCollapsed = !doneCollapsed; render(); });

/* ===== 完了済みを削除 ===== */
clearDoneBtn.addEventListener('click', () => {
  const done = getDayData(currentDate).tasks.filter(t => t.done);
  if (done.length === 0) return;
  openDialog(`完了済みの ${done.length} 件を削除しますか？`, () => {
    const dayData = getDayData(currentDate);
    dayData.tasks = dayData.tasks.filter(t => !t.done);
    setDayData(currentDate, dayData);
    render();
  });
});

/* ===== 振り返り保存 ===== */
function saveReflection() {
  const text    = reflectionText.value;
  const dayData = getDayData(currentDate);
  dayData.reflection  = text;
  dayData.reflectedAt = text.trim() ? Date.now() : null;
  setDayData(currentDate, dayData);

  saveIndicator.style.display = '';
  reflectionSavedAt.textContent = dayData.reflectedAt ? formatDateTime(dayData.reflectedAt) : '';
  clearTimeout(reflectionSaveTimer);
  reflectionSaveTimer = setTimeout(() => { saveIndicator.style.display = 'none'; }, 3000);
}

reflectionText.addEventListener('input', () => {
  clearTimeout(reflectionSaveTimer);
  reflectionSaveTimer = setTimeout(saveReflection, 1000);
});
saveReflectionBtn.addEventListener('click', saveReflection);

document.querySelectorAll('.prompt-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const insert = chip.dataset.text;
    const pos    = reflectionText.selectionStart;
    const val    = reflectionText.value;
    const prefix = val.slice(0, pos).length > 0 && !val.slice(0, pos).endsWith('\n') ? '\n' : '';
    reflectionText.value = val.slice(0, pos) + prefix + insert + val.slice(pos);
    const newPos = pos + prefix.length + insert.length;
    reflectionText.setSelectionRange(newPos, newPos);
    reflectionText.focus();
  });
});

/* ===== 繰り越し通知 ===== */
carryNoticeClose.addEventListener('click', () => { carryNotice.style.display = 'none'; });

function showCarryNotice(count) {
  carryNoticeText.textContent = `前日までの未完了タスク ${count} 件を今日のリストに追加しました`;
  carryNotice.style.display = '';
}

/* ===== ダイアログ ===== */
function openDialog(message, onConfirm) {
  dialogText.textContent = message;
  pendingConfirm = onConfirm;
  dialogOverlay.classList.add('open');
}

function closeDialog() {
  dialogOverlay.classList.remove('open');
  pendingConfirm = null;
}

dialogCancel.addEventListener('click', closeDialog);
dialogConfirm.addEventListener('click', () => { if (pendingConfirm) pendingConfirm(); closeDialog(); });
dialogOverlay.addEventListener('click', e => { if (e.target === dialogOverlay) closeDialog(); });

/* ===== キーボードショートカット ===== */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && dialogOverlay.classList.contains('open')) closeDialog();
  if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowLeft')  { e.preventDefault(); currentDate = offsetDate(currentDate, -1); render(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') { e.preventDefault(); currentDate = offsetDate(currentDate, +1); render(); }
});

/* ===== 初期化 ===== */
const carriedCount = autoCarryOver();
render();
if (carriedCount > 0) showCarryNotice(carriedCount);

setInterval(() => {
  const n = autoCarryOver();
  if (n > 0) { render(); showCarryNotice(n); }
}, 60_000);
