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

    const title = document.createElement('h2');
    title.textContent = col.title;
    colEl.appendChild(title);

    for (const card of col.cards) {
      const cardEl = document.createElement('div');
      cardEl.className = 'card';
      cardEl.draggable = true;
      cardEl.dataset.cardId = card.id;

      const span = document.createElement('span');
      span.className = 'card-title';
      span.textContent = card.title;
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

// Drag-and-drop
let draggedCardId = null;

boardEl.addEventListener('dragstart', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  draggedCardId = Number(card.dataset.cardId);
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(draggedCardId));
});

boardEl.addEventListener('dragend', (e) => {
  const card = e.target.closest('.card');
  if (card) card.classList.remove('dragging');
  draggedCardId = null;
});

boardEl.addEventListener('dragover', (e) => {
  const column = e.target.closest('.column');
  if (!column) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  column.classList.add('drag-over');
});

boardEl.addEventListener('dragleave', (e) => {
  const column = e.target.closest('.column');
  if (!column) return;
  if (column.contains(e.relatedTarget)) return;
  column.classList.remove('drag-over');
});

boardEl.addEventListener('drop', (e) => {
  const column = e.target.closest('.column');
  if (!column) return;
  e.preventDefault();
  boardEl
    .querySelectorAll('.column')
    .forEach((c) => c.classList.remove('drag-over'));
  const toColumnId = column.dataset.columnId;
  if (draggedCardId === null || !toColumnId) return;
  sendMove(draggedCardId, toColumnId);
  draggedCardId = null;
});

connect();
