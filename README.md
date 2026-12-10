# Kanban WS

**Real-time Kanban board built with Vanilla JavaScript and Node.js.**

A lightweight collaborative task board featuring real-time synchronization across multiple clients, persistent storage, and native drag-and-drop — without frameworks or third-party dependencies.

## Features

- **Real-time synchronization** — instant board updates across connected clients using WebSocket.
- **Custom WebSocket implementation** — handshake, frame parsing, masking, ping/pong (RFC 6455).
- **Persistent storage** — SQLite with automatic schema initialization and sample data seeding.
- **Card operations** — create, move between columns, and delete cards with client-side and server-side validation.
- **Drag and drop** — native HTML5 Drag and Drop API.
- **Connection management** — heartbeat monitoring and automatic reconnection with exponential backoff.
- **Responsive UI** — CSS Grid, Flexbox, and media queries.
- **Accessibility** — ARIA attributes and focus management.

## Tech Stack

| Layer         | Technology                                  |
| ------------- | ------------------------------------------- |
| Frontend      | HTML5, CSS3, Vanilla JavaScript             |
| Backend       | Node.js (`http`, `crypto`, `node:sqlite`)   |
| Communication | WebSocket (RFC 6455, custom implementation) |
| Database      | SQLite                                      |

## Project Structure

```text
05-kanban-ws/
├── server.js
├── public/
│   ├── index.html
│   ├── style.css
│   └── script.js
├── .gitignore
└── README.md
```

The SQLite database (`kanban.db`) is created automatically on first run and ignored by Git.

## Getting Started

### Requirements

- Node.js 22.5+ (for `node:sqlite`).
- Node.js 22.x requires the `--experimental-sqlite` flag.
- Node.js 23.4+ supports `node:sqlite` without the experimental flag.

### Installation

Clone the repository:

```bash
git clone <repo-url>
cd 05-kanban-ws
```

Start the server:

```bash
node server.js
```

On Node.js 22.x:

```bash
node --experimental-sqlite server.js
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

Open the same URL in a second tab to test real-time synchronization.

## Architecture

- **Server-authoritative state** — clients send actions; the server validates, persists, and broadcasts the updated board. No optimistic DOM updates, so all clients render the same server-confirmed state.
- **Full-state broadcasting** — keeps synchronization simple and reliable for a small board; diffs would be a potential next step at scale.
- **Manual WebSocket protocol** — handshake, frame parsing, masking, and ping/pong implemented using Node.js built-in modules without external libraries.
- **Heartbeat and reconnection** — detects disconnected clients and restores connections using exponential backoff.

## Known Limitations

- Native HTML5 drag-and-drop is not optimized for touch devices.
- No authentication — all connected clients can modify the shared board.
- SQLite synchronous operations block the event loop during database queries.
