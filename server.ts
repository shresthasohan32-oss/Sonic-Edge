import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start';

const MAX_PEERS_PER_ROOM = 8;
const MAX_ROOMS = 500;
const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // excludes confusing 0/O/1/I

interface PeerRecord {
  id: string;
  socket: WebSocket;
  roomCode: string;
  displayName: string;
  role: string;
  isHost: boolean;
  client: 'web' | 'android';
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  mode: string;
  joinedAt: number;
  alive: boolean;
}

interface PeerPublic {
  id: string;
  displayName: string;
  role: string;
  isHost: boolean;
  client: 'web' | 'android';
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  mode: string;
  joinedAt: number;
}

// Server-authoritative room registry: roomCode -> Map<peerId, PeerRecord>
const rooms = new Map<string, Map<string, PeerRecord>>();
const socketToPeer = new WeakMap<WebSocket, PeerRecord>();

function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Player';
  const cleaned = raw.trim().replace(/[\r\n\t<>]/g, '').slice(0, 24);
  return cleaned || 'Player';
}

function sanitizeRole(raw: unknown): string {
  const allowed = new Set(['IGL', 'Rusher', 'Sniper', 'Support']);
  return typeof raw === 'string' && allowed.has(raw) ? raw : 'IGL';
}

function sanitizeClient(raw: unknown): 'web' | 'android' {
  return raw === 'android' ? 'android' : 'web';
}

function sanitizeMode(raw: unknown): string {
  const allowed = new Set([
    'tournament',
    'headphone',
    'lowResource',
    'voiceFocus',
    'balanced',
    'custom',
  ]);
  return typeof raw === 'string' && allowed.has(raw) ? raw : 'tournament';
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function toPublic(peer: PeerRecord): PeerPublic {
  return {
    id: peer.id,
    displayName: peer.displayName,
    role: peer.role,
    isHost: peer.isHost,
    client: peer.client,
    muted: peer.muted,
    deafened: peer.deafened,
    speaking: peer.speaking,
    mode: peer.mode,
    joinedAt: peer.joinedAt,
  };
}

function sendJson(socket: WebSocket, payload: Record<string, unknown>) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(
  roomCode: string,
  payload: Record<string, unknown>,
  excludePeerId?: string
) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const peer of room.values()) {
    if (excludePeerId && peer.id === excludePeerId) continue;
    if (peer.socket.readyState === WebSocket.OPEN) {
      peer.socket.send(raw);
    }
  }
}

function removePeerFromRoom(socket: WebSocket) {
  const peer = socketToPeer.get(socket);
  if (!peer) return;
  socketToPeer.delete(socket);
  const room = rooms.get(peer.roomCode);
  if (!room) return;
  room.delete(peer.id);
  if (room.size === 0) {
    rooms.delete(peer.roomCode);
  } else {
    broadcastToRoom(peer.roomCode, {
      type: 'peer:left',
      peerId: peer.id,
    });
    if (peer.isHost) {
      const nextHost = Array.from(room.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (nextHost) {
        nextHost.isHost = true;
        broadcastToRoom(peer.roomCode, {
          type: 'peer:updated',
          peerId: nextHost.id,
          patch: { isHost: true },
        });
      }
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
      ok: true,
      activeRooms: rooms.size,
      totalPlayers: Array.from(rooms.values()).reduce((sum, r) => sum + r.size, 0),
    });
  });

  // Lookup room code metadata before joining
  app.get('/api/rooms/:code', (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (code.length < 4) {
      res.status(400).json({ exists: false, message: 'Invalid room code format.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    const room = rooms.get(code);
    if (!room) {
      res.json({ exists: false, code, playerCount: 0, maxPlayers: MAX_PEERS_PER_ROOM });
      return;
    }
    res.json({
      exists: true,
      code,
      playerCount: room.size,
      maxPlayers: MAX_PEERS_PER_ROOM,
      full: room.size >= MAX_PEERS_PER_ROOM,
    });
  });

  const server = http.createServer(app);

  // Real WebSocket signaling server attached manually ONLY on /ws
  // so it never intercepts or kills unrelated upgrade requests (e.g., @vite/client)
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (socket: WebSocket) => {
    const heartbeatPeer = { alive: true };

    socket.on('pong', () => {
      heartbeatPeer.alive = true;
      const peer = socketToPeer.get(socket);
      if (peer) peer.alive = true;
    });

    socket.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data));
      } catch {
        sendJson(socket, { type: 'room:error', message: 'Malformed signaling message.' });
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'ping') {
        sendJson(socket, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'room:create' || type === 'room:join') {
        // Leave any previous room first to stay idempotent
        removePeerFromRoom(socket);

        const requestedCode = normalizeRoomCode(msg.code);
        let roomCode = '';
        let autoCreated = false;

        if (type === 'room:create') {
          if (requestedCode.length >= 4) {
            roomCode = requestedCode;
            if (!rooms.has(roomCode)) {
              if (rooms.size >= MAX_ROOMS) {
                sendJson(socket, {
                  type: 'room:error',
                  message: 'Server room capacity reached. Try joining an existing code.',
                });
                return;
              }
              rooms.set(roomCode, new Map());
            }
          } else {
            if (rooms.size >= MAX_ROOMS) {
              sendJson(socket, {
                type: 'room:error',
                message: 'Server room capacity reached. Try joining an existing code.',
              });
              return;
            }
            roomCode = generateRoomCode();
            rooms.set(roomCode, new Map());
          }
        } else {
          roomCode = requestedCode;
          if (roomCode.length < 4) {
            sendJson(socket, {
              type: 'room:error',
              message: 'Enter a valid 4–8 character room code.',
            });
            return;
          }
          if (!rooms.has(roomCode)) {
            if (rooms.size >= MAX_ROOMS) {
              sendJson(socket, {
                type: 'room:error',
                message: 'Server room capacity reached. Try again shortly.',
              });
              return;
            }
            rooms.set(roomCode, new Map());
            autoCreated = true;
          }
        }

        const room = rooms.get(roomCode)!;
        if (room.size >= MAX_PEERS_PER_ROOM) {
          sendJson(socket, {
            type: 'room:error',
            message: `Room "${roomCode}" is full (max ${MAX_PEERS_PER_ROOM} players).`,
          });
          return;
        }

        const peerId = crypto.randomUUID();
        const isFirstPeer = room.size === 0;
        const record: PeerRecord = {
          id: peerId,
          socket,
          roomCode,
          displayName: sanitizeName(msg.displayName),
          role: sanitizeRole(msg.role),
          isHost: isFirstPeer,
          client: sanitizeClient(msg.client),
          muted: Boolean(msg.muted),
          deafened: Boolean(msg.deafened),
          speaking: false,
          mode: sanitizeMode(msg.mode),
          joinedAt: Date.now(),
          alive: true,
        };

        const existingPeers = Array.from(room.values()).map(toPublic);
        room.set(peerId, record);
        socketToPeer.set(socket, record);

        sendJson(socket, {
          type: 'room:joined',
          code: roomCode,
          selfId: peerId,
          isHost: record.isHost,
          autoCreated,
          maxPlayers: MAX_PEERS_PER_ROOM,
          peers: existingPeers,
        });

        broadcastToRoom(
          roomCode,
          {
            type: 'peer:joined',
            peer: toPublic(record),
          },
          peerId
        );
        return;
      }

      if (type === 'room:leave') {
        removePeerFromRoom(socket);
        sendJson(socket, { type: 'room:left' });
        return;
      }

      const sender = socketToPeer.get(socket);
      if (!sender) return;

      if (type === 'peer:update') {
        const patch: Partial<PeerPublic> = {};
        if (typeof msg.muted === 'boolean') {
          sender.muted = msg.muted;
          patch.muted = msg.muted;
        }
        if (typeof msg.deafened === 'boolean') {
          sender.deafened = msg.deafened;
          patch.deafened = msg.deafened;
        }
        if (typeof msg.speaking === 'boolean') {
          sender.speaking = sender.muted ? false : msg.speaking;
          patch.speaking = sender.speaking;
        }
        if (typeof msg.mode === 'string') {
          sender.mode = sanitizeMode(msg.mode);
          patch.mode = sender.mode;
        }
        if (typeof msg.role === 'string') {
          sender.role = sanitizeRole(msg.role);
          patch.role = sender.role;
        }
        if (typeof msg.displayName === 'string') {
          sender.displayName = sanitizeName(msg.displayName);
          patch.displayName = sender.displayName;
        }
        if (Object.keys(patch).length > 0) {
          broadcastToRoom(
            sender.roomCode,
            {
              type: 'peer:updated',
              peerId: sender.id,
              patch,
            },
            sender.id
          );
        }
        return;
      }

      if (type === 'rtc:signal') {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        const room = rooms.get(sender.roomCode);
        const target = room?.get(targetId);
        if (!target || target.socket.readyState !== WebSocket.OPEN) return;

        sendJson(target.socket, {
          type: 'rtc:signal',
          fromId: sender.id,
          signal: msg.signal,
        });
      }
    });

    socket.on('close', () => {
      removePeerFromRoom(socket);
    });

    socket.on('error', () => {
      removePeerFromRoom(socket);
    });
  });

  // Periodic keepalive sweep to clear dropped mobile connections cleanly
  const keepalive = setInterval(() => {
    for (const client of wss.clients) {
      const peer = socketToPeer.get(client);
      if (peer) {
        if (!peer.alive) {
          removePeerFromRoom(client);
          client.terminate();
          continue;
        }
        peer.alive = false;
      }
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25000);

  wss.on('close', () => clearInterval(keepalive));

  // Mount Vite middleware in development, static dist/ in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Prevent @vite/client from opening a failing HMR WebSocket to port 24678
    // when HMR is disabled, while preserving all real runtime/style exports.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'await wsTransport.connect(handlers);',
            'return;'
          )
          .replaceAll(
            'ws.send(JSON.stringify(data));',
            'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SONIC EDGE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SONIC EDGE server:', err);
  process.exit(1);
});
