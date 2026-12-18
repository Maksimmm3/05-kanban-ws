const statusEl = document.getElementById('status');
const boardEl = document.getElementById('board');

const COLUMN_IDS = ['backlog', 'todo', 'progress', 'done'];
const formErrorEl = document.getElementById('form-error');

function showFormError(message) {
  formErrorEl.textContent = message;
  document.getElementById('add-title').setAttribute('aria-invalid', 'true');
}

function clearFormError() {
  formErrorEl.textContent = '';
  document.getElementById('add-title').removeAttribute('aria-invalid');
}

let ws = null;
let reconnectAttempt = 0;
let reconnectTimer = null;

const RECONNECT_BASE = 1000;
const RECONNECT_MAX = 30000;

function connect() {
  clearTimeout(reconnectTimer);
  statusEl.textContent = 'Connecting…';
  statusEl.style.color = '#666';

  ws = new WebSocket(`ws://${location.host}`);

  ws.addEventListener('open', () => {
    reconnectAttempt = 0;
    statusEl.textContent = 'Connected';
    statusEl.style.color = 'green';
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      console.warn('Non-JSON message from server:', event.data);
      return;
    }
    if (msg.type === 'state') {
      renderBoard(msg.board);
    } else if (msg.type === 'error') {
      showFormError(msg.message);
      document.getElementById('add-title').focus();
    }
  });

  ws.addEventListener('close', () => {
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    // 'error' before 'close'
  });
}

function scheduleReconnect() {
  const delay = Math.min(RECONNECT_BASE * 2 ** reconnectAttempt, RECONNECT_MAX);
  reconnectAttempt++;
  statusEl.textContent = `Reconnecting in ${Math.round(delay / 1000)}s…`;
  statusEl.style.color = 'orange';
  reconnectTimer = setTimeout(connect, delay);
}

function sendMove(id, to) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'move', id, to }));
  }
}

function sendRemove(id) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'remove', id }));
  }
}

document.getElementById('add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  clearFormError();

  const titleInput = document.getElementById('add-title');
  const columnSelect = document.getElementById('add-column');
  const title = titleInput.value.trim();

  if (!title) {
    showFormError('Please enter a card title.');
    titleInput.focus();
    return;
  }

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showFormError('Not connected. Please wait for reconnection.');
    return;
  }

  ws.send(JSON.stringify({ action: 'add', title, to: columnSelect.value }));
  titleInput.value = '';
  titleInput.focus();
});

function renderBoard(board) {
  boardEl.innerHTML = '';
  for (const col of board.columns) {
    const colEl = document.createElement('div');
    colEl.className = 'column';
    colEl.dataset.columnId = col.id;
    colEl.setAttribute('role', 'list');
    colEl.setAttribute('aria-label', col.title);

    const title = document.createElement('h2');
    title.textContent = col.title;
    colEl.appendChild(title);

    for (const card of col.cards) {
      const cardEl = document.createElement('div');
      cardEl.className = 'card';
      cardEl.dataset.cardId = card.id;
      cardEl.tabIndex = 0;
      cardEl.setAttribute('role', 'listitem');
      cardEl.setAttribute('aria-label', `${card.title}, in ${col.title}`);

      const span = document.createElement('span');
      span.className = 'card-title';
      span.textContent = card.title;
      span.title = 'Double-click to edit';
      span.addEventListener('dblclick', () => startEdit(card.id, span));
      cardEl.appendChild(span);

      const removeBtn = document.createElement('button');
      removeBtn.className = 'remove-btn';
      removeBtn.textContent = '×';
      removeBtn.title = 'Delete card';
      removeBtn.addEventListener('click', () => sendRemove(card.id));
      cardEl.appendChild(removeBtn);

      colEl.appendChild(cardEl);
    }

    boardEl.appendChild(colEl);
  }
}

function startEdit(cardId, spanEl) {
  const original = spanEl.textContent;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'card-edit';
  input.value = original;
  input.maxLength = 120;
  input.setAttribute('aria-label', 'Edit card title');

  spanEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;

  function finish(save) {
    if (finished) return;
    finished = true;

    const newTitle = input.value.trim();
    if (save && newTitle && newTitle !== original) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({ action: 'update', id: cardId, title: newTitle }),
        );
      }
    }

    const newSpan = document.createElement('span');
    newSpan.className = 'card-title';
    newSpan.textContent = save && newTitle ? newTitle : original;
    newSpan.title = 'Double-click to edit';
    newSpan.addEventListener('dblclick', () => startEdit(cardId, newSpan));
    input.replaceWith(newSpan);
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });

  input.addEventListener('blur', () => finish(true));
}

let pointerDrag = null;

boardEl.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  if (e.button !== 0) return;
  if (e.target.closest('button, input')) return;

  const cardId = Number(card.dataset.cardId);
  if (!cardId) return;

  pointerDrag = {
    cardId,
    cardEl: card,
    startX: e.clientX,
    startY: e.clientY,
    pointerId: e.pointerId,
    started: false,
    ghost: null,
  };
});

boardEl.addEventListener('pointermove', (e) => {
  if (!pointerDrag) return;
  if (e.pointerId !== pointerDrag.pointerId) return;

  if (!pointerDrag.started) {
    const dx = e.clientX - pointerDrag.startX;
    const dy = e.clientY - pointerDrag.startY;
    if (Math.hypot(dx, dy) < 5) return;

    pointerDrag.started = true;
    const card = pointerDrag.cardEl;

    card.setPointerCapture(e.pointerId);

    const ghost = card.cloneNode(true);

    ghost.classList.add('card-ghost');
    ghost.style.left = `${e.clientX}px`;
    ghost.style.top = `${e.clientY}px`;
    document.body.appendChild(ghost);
    pointerDrag.ghost = ghost;

    card.classList.add('dragging');
    e.preventDefault();
  }

  pointerDrag.ghost.style.left = `${e.clientX}px`;
  pointerDrag.ghost.style.top = `${e.clientY}px`;

  const column = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest('.column');
  boardEl
    .querySelectorAll('.column')
    .forEach((c) => c.classList.remove('drag-over'));
  if (column) column.classList.add('drag-over');
});

boardEl.addEventListener('pointerup', (e) => {
  if (!pointerDrag) return;
  if (e.pointerId !== pointerDrag.pointerId) return;

  const card = pointerDrag.cardEl;
  card.releasePointerCapture(e.pointerId);
  card.classList.remove('dragging');

  if (pointerDrag.ghost) {
    pointerDrag.ghost.remove();
  }
  boardEl
    .querySelectorAll('.column')
    .forEach((c) => c.classList.remove('drag-over'));

  if (pointerDrag.started) {
    const column = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest('.column');
    if (column && column.dataset.columnId) {
      sendMove(pointerDrag.cardId, column.dataset.columnId);
    }
  }

  pointerDrag = null;
});

boardEl.addEventListener('pointercancel', (e) => {
  if (!pointerDrag) return;
  pointerDrag.cardEl.classList.remove('dragging');
  if (pointerDrag.ghost) {
    pointerDrag.ghost.remove();
  }
  boardEl
    .querySelectorAll('.column')
    .forEach((c) => c.classList.remove('drag-over'));
  pointerDrag = null;
});

boardEl.addEventListener('keydown', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const cards = [...boardEl.querySelectorAll('.card')];
    const idx = cards.indexOf(card);
    const next = e.key === 'ArrowDown' ? cards[idx + 1] : cards[idx - 1];
    if (next) next.focus();
    return;
  }

  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    const currentColumn = card.closest('.column');
    const columnId = currentColumn.dataset.columnId;
    const columnIndex = COLUMN_IDS.indexOf(columnId);

    const targetIndex =
      e.key === 'ArrowLeft' ? columnIndex - 1 : columnIndex + 1;
    if (targetIndex < 0 || targetIndex >= COLUMN_IDS.length) return;

    const targetColumnId = COLUMN_IDS[targetIndex];
    const cardId = Number(card.dataset.cardId);
    sendMove(cardId, targetColumnId);

    focusCardById(cardId);
  }
});

function focusCardById(cardId) {
  requestAnimationFrame(() => {
    const el = boardEl.querySelector(`.card[data-card-id="${cardId}"]`);
    if (el) el.focus();
  });
}

const themeToggle = document.getElementById('theme-toggle');
const root = document.documentElement;

function getEffectiveTheme() {
  const stored = localStorage.getItem('theme');
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function applyTheme(theme) {
  root.setAttribute('data-theme', theme);
  themeToggle.textContent = theme === 'dark' ? '☀️' : '🌙';
}

const storedTheme = localStorage.getItem('theme');
if (storedTheme === 'dark' || storedTheme === 'light') {
  applyTheme(storedTheme);
} else {
  themeToggle.textContent = getEffectiveTheme() === 'dark' ? '☀️' : '🌙';
}

themeToggle.addEventListener('click', () => {
  const current = getEffectiveTheme();
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  localStorage.setItem('theme', next);
});

connect();
