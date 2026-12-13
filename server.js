const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PORT = process.env.PORT || 3000;
const WEBSOCKET_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync('kanban.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    column_id TEXT NOT NULL,
    position INTEGER NOT NULL
  )
`);

const count = db.prepare('SELECT COUNT(*) AS n FROM cards').get();
if (count.n === 0) {
  const insert = db.prepare(
    'INSERT INTO cards (title, column_id, position) VALUES (?, ?, ?)',
  );
  insert.run('Design database schema', 'backlog', 0);
  insert.run('Write project README', 'backlog', 1);
  insert.run('Implement WebSocket parser', 'todo', 0);
  insert.run('Build Kanban UI', 'progress', 0);
}

const server = http.createServer((req, res) => {
  const urlPath = req.url === '/' ? '/index.html' : req.url;
  const filePath = path.join(__dirname, 'public', urlPath);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath);
    const contentType =
      ext === '.html'
        ? 'text/html; charset=utf-8'
        : ext === '.css'
          ? 'text/css; charset=utf-8'
          : ext === '.js'
            ? 'application/javascript; charset=utf-8'
            : 'text/plain; charset=utf-8';

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
});

const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'To Do' },
  { id: 'progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
];

function getBoard() {
  const rows = db
    .prepare(
      'SELECT id, title, column_id FROM cards ORDER BY column_id, position',
    )
    .all();

  const columns = COLUMNS.map((col) => ({
    id: col.id,
    title: col.title,
    cards: rows
      .filter((r) => r.column_id === col.id)
      .map((r) => ({ id: r.id, title: r.title })),
  }));

  return { columns };
}

const clients = new Set();
const HEARTBEAT_INTERVAL = 30000;
const HEARTBEAT_TIMEOUT = 10000;

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});

function sendFrame(socket, opcode, payload) {
  const length = payload.length;

  if (length >= 65536) {
    throw new Error('Payload too large for simple frame implementation');
  }

  let header;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode; // FIN + opcode
    header[1] = length;
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  }

  socket.write(Buffer.concat([header, payload]));
}

function sendTextFrame(socket, text) {
  sendFrame(socket, 0x1, Buffer.from(text, 'utf8'));
}

function sendPingFrame(socket, payload = Buffer.alloc(0)) {
  sendFrame(socket, 0x9, payload);
}

function sendPongFrame(socket, payload = Buffer.alloc(0)) {
  sendFrame(socket, 0xa, payload);
}

function parseFrame(buffer) {
  if (buffer.length < 2) return null;

  const firstByte = buffer[0];
  const secondByte = buffer[1];

  const opcode = firstByte & 0x0f;
  const masked = (secondByte & 0x80) !== 0;
  let payloadLength = secondByte & 0x7f;
  let offset = 2;

  if (payloadLength === 126) {
    if (buffer.length < offset + 2) return null;
    payloadLength = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (payloadLength === 127) {
    if (buffer.length < offset + 8) return null;
    const high = buffer.readUInt32BE(offset);
    const low = buffer.readUInt32BE(offset + 4);
    if (high !== 0) return null;
    payloadLength = low;
    offset += 8;
  }

  let maskKey = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    maskKey = buffer.subarray(offset, offset + 4);
    offset += 4;
  }

  if (buffer.length < offset + payloadLength) return null;

  const payload = Buffer.from(buffer.subarray(offset, offset + payloadLength));

  if (masked && maskKey) {
    for (let i = 0; i < payload.length; i++) {
      payload[i] ^= maskKey[i % 4];
    }
  }

  return { opcode, payload };
}

function broadcast(text) {
  for (const client of clients) {
    try {
      sendTextFrame(client, text);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcastState() {
  broadcast(JSON.stringify({ type: 'state', board: getBoard() }));
}

function applyMove(cardId, toColumnId) {
  const card = db.prepare('SELECT id FROM cards WHERE id = ?').get(cardId);
  if (!card) return false;

  const target = COLUMNS.find((c) => c.id === toColumnId);
  if (!target) return false;

  const maxPos = db
    .prepare(
      'SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?',
    )
    .get(toColumnId).m;

  db.prepare('UPDATE cards SET column_id = ?, position = ? WHERE id = ?').run(
    toColumnId,
    maxPos + 1,
    cardId,
  );

  return true;
}

function applyAdd(title, toColumnId) {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) return null;

  const target = COLUMNS.find((c) => c.id === toColumnId);
  if (!target) return null;

  const maxPos = db
    .prepare(
      'SELECT COALESCE(MAX(position), -1) AS m FROM cards WHERE column_id = ?',
    )
    .get(toColumnId).m;

  const result = db
    .prepare('INSERT INTO cards (title, column_id, position) VALUES (?, ?, ?)')
    .run(trimmed, toColumnId, maxPos + 1);

  return { id: Number(result.lastInsertRowid), title: trimmed };
}

function applyRemove(cardId) {
  const result = db.prepare('DELETE FROM cards WHERE id = ?').run(cardId);
  return result.changes > 0;
}

function applyUpdate(cardId, title) {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) return false;

  const result = db
    .prepare('UPDATE cards SET title = ? WHERE id = ?')
    .run(trimmed, cardId);

  return result.changes > 0;
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WEBSOCKET_MAGIC)
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n` +
      '\r\n',
  );

  console.log('WebSocket client connected');

  clients.add(socket);
  socket.isAlive = true;
  broadcastState();

  socket.on('data', (buffer) => {
    const frame = parseFrame(buffer);
    if (!frame) {
      console.log('Incomplete frame or parse error');
      return;
    }

    if (frame.opcode === 0x1) {
      const text = frame.payload.toString('utf8');

      try {
        const message = JSON.parse(text);
        if (message.action === 'move') {
          const ok = applyMove(message.id, message.to);
          if (ok) {
            broadcastState();
          } else {
            sendTextFrame(
              socket,
              JSON.stringify({ type: 'error', message: 'Move failed' }),
            );
          }
        } else if (message.action === 'add') {
          const card = applyAdd(message.title, message.to);
          if (card) {
            broadcastState();
          } else {
            sendTextFrame(
              socket,
              JSON.stringify({ type: 'error', message: 'Invalid card data' }),
            );
          }
        } else if (message.action === 'remove') {
          const ok = applyRemove(message.id);
          if (ok) {
            broadcastState();
          } else {
            sendTextFrame(
              socket,
              JSON.stringify({ type: 'error', message: 'Card not found' }),
            );
          }
        } else if (message.action === 'update') {
          const ok = applyUpdate(message.id, message.title);
          if (ok) {
            broadcastState();
          } else {
            sendTextFrame(
              socket,
              JSON.stringify({ type: 'error', message: 'Update failed' }),
            );
          }
        }
      } catch {
        console.log('Not JSON, ignoring');
      }
    } else if (frame.opcode === 0x8) {
      console.log('Client sent close frame');
      socket.end();
    } else if (frame.opcode === 0x9) {
      sendPongFrame(socket, frame.payload);
    } else if (frame.opcode === 0xa) {
      socket.isAlive = true;
    }
  });
  socket.on('close', () => {
    clients.delete(socket);
    console.log('WebSocket client disconnected');
  });
  socket.on('error', () => socket.destroy());
});

setInterval(() => {
  for (const socket of clients) {
    if (socket.isAlive === false) {
      console.log('Heartbeat timeout, closing socket');
      socket.destroy();
      clients.delete(socket);
      continue;
    }
    socket.isAlive = false;
    sendPingFrame(socket);
  }
}, HEARTBEAT_INTERVAL);
