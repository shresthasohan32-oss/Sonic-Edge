import 'dotenv/config';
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
const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours inactivity TTL
const EMPTY_ROOM_GRACE_MS = 10 * 60 * 1000; // 10 minutes before empty rooms expire
const DISCONNECT_GRACE_MS = 25 * 1000; // 25s mobile network blip reconnect grace
const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // excludes confusing 0/O/1/I

const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.resolve(DATA_DIR, 'rooms.json');

interface PersistedPeer {
  id: string;
  clientId: string;
  tokenHash: string;
  roomCode: string;
  displayName: string;
  role: string;
  isHost: boolean;
  client: 'web' | 'android';
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  rtcState: 'connecting' | 'connected' | 'failed';
  mode: string;
  joinedAt: number;
  lastSeenAt: number;
  disconnectedAt: number | null;
}

interface PersistedRoom {
  code: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  hostClientId: string;
  emptySince: number | null;
  peers: Record<string, PersistedPeer>;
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
  online: boolean;
  rtcState: 'connecting' | 'connected' | 'failed';
  mode: string;
  joinedAt: number;
}

interface SocketBinding {
  roomCode: string;
  peerId: string;
  alive: boolean;
}

// Persistent room store backed by atomic JSON write under data/rooms.json
const rooms = new Map<string, PersistedRoom>();
const expiredRooms = new Map<string, number>(); // code -> expiredAt (for clear 410 errors)
const peerSockets = new Map<string, WebSocket>(); // peerId -> active WebSocket
const socketToBinding = new WeakMap<WebSocket, SocketBinding>();

let persistTimer: NodeJS.Timeout | null = null;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function safeTokenEquals(rawToken: string, expectedHash: string): boolean {
  if (!rawToken || !expectedHash) return false;
  const actual = Buffer.from(hashToken(rawToken), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function loadStore() {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { rooms?: PersistedRoom[] };
    const now = Date.now();
    for (const r of parsed.rooms || []) {
      if (!r || typeof r.code !== 'string') continue;
      if (r.expiresAt <= now) {
        expiredRooms.set(r.code, r.expiresAt);
        continue;
      }
      // Restore peers as temporarily disconnected so reconnecting clients resume seamlessly
      for (const p of Object.values(r.peers || {})) {
        if (p.disconnectedAt === null) p.disconnectedAt = now;
        p.speaking = false;
      }
      rooms.set(r.code, r);
    }
  } catch (err) {
    console.warn('Could not load room store, starting fresh:', (err as Error).message);
  }
}

function flushStoreNow() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      rooms: Array.from(rooms.values()),
    });
    const tmpFile = path.resolve(DATA_DIR, 'rooms.json.tmp');
    fs.writeFileSync(tmpFile, payload, 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.warn('Failed to persist room store:', (err as Error).message);
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushStoreNow();
  }, 150);
}

function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function sanitizeClientId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length >= 6 ? cleaned : '';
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

function sanitizeRtcState(raw: unknown): 'connecting' | 'connected' | 'failed' | null {
  if (raw === 'connecting' || raw === 'connected' || raw === 'failed') return raw;
  return null;
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceServerConfig {
  iceServers: IceServerEntry[];
  stunOnlyServers: IceServerEntry[];
  stunCount: number;
  turnCount: number;
  turnConfigured: boolean;
  iceConfigWarning?: string;
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

function isPlaceholderValue(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.includes('example.com') ||
    lower.includes('example.org') ||
    lower.includes('example.net') ||
    lower.includes('my_turn_') ||
    lower.includes('your_turn_') ||
    lower.includes('turn.placeholder') ||
    lower === 'changeme' ||
    lower === 'placeholder'
  );
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseIceUrls(raw: string): { valid: string[]; invalidCount: number; placeholderCount: number } {
  const cleaned = stripOuterQuotes(raw);
  if (!cleaned) return { valid: [], invalidCount: 0, placeholderCount: 0 };

  let tokens: string[] = [];
  if (cleaned.startsWith('[')) {
    try {
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        tokens = parsed.map((item) => (typeof item === 'string' ? item : ''));
      }
    } catch {
      tokens = cleaned.split(/[\s,;]+/);
    }
  } else {
    tokens = cleaned.split(/[\s,;]+/);
  }

  const seen = new Set<string>();
  const valid: string[] = [];
  let invalidCount = 0;
  let placeholderCount = 0;

  for (const rawToken of tokens) {
    const token = stripOuterQuotes(rawToken);
    if (!token) continue;
    if (!/^(stuns?|turns?):/i.test(token)) {
      invalidCount++;
      continue;
    }
    if (isPlaceholderValue(token)) {
      placeholderCount++;
      continue;
    }
    // Require a host component after scheme (e.g. turn:host:3478 or turns:host:5349?transport=tcp)
    const afterScheme = token.replace(/^(stuns?|turns?):(\/\/)?/i, '');
    if (!afterScheme || afterScheme.startsWith(':') || afterScheme.startsWith('?')) {
      invalidCount++;
      continue;
    }
    const key = token.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      valid.push(token);
    }
  }

  return { valid, invalidCount, placeholderCount };
}

function buildIceServers(): IceServerConfig {
  const turnUrlsRaw = (process.env.TURN_URLS || '').trim();
  const turnUsername = stripOuterQuotes(process.env.TURN_USERNAME || '');
  const turnCredential = stripOuterQuotes(process.env.TURN_CREDENTIAL || '');

  const parsed = parseIceUrls(turnUrlsRaw);
  const customStunUrls = parsed.valid.filter((u) => /^stuns?:/i.test(u));
  const turnUrls = parsed.valid.filter((u) => /^turns?:/i.test(u));

  // Merge default Google STUN servers with any custom STUN URLs (never attach auth to STUN)
  const stunSeen = new Set<string>();
  const allStunUrls: string[] = [];
  for (const url of [...DEFAULT_STUN_URLS, ...customStunUrls]) {
    const key = url.toLowerCase();
    if (!stunSeen.has(key)) {
      stunSeen.add(key);
      allStunUrls.push(url);
    }
  }

  const stunOnlyServers: IceServerEntry[] = allStunUrls.map((urls) => ({ urls }));
  const iceServers: IceServerEntry[] = [...stunOnlyServers];

  const warnings: string[] = [];
  if (parsed.placeholderCount > 0) {
    warnings.push(`Ignored ${parsed.placeholderCount} placeholder ICE URL(s).`);
  }
  if (parsed.invalidCount > 0) {
    warnings.push(`Ignored ${parsed.invalidCount} malformed ICE URL(s).`);
  }

  let turnConfigured = false;
  let activeTurnCount = 0;

  if (turnUrls.length > 0) {
    const hasUser = turnUsername.length > 0 && !isPlaceholderValue(turnUsername);
    const hasCred = turnCredential.length > 0 && !isPlaceholderValue(turnCredential);
    if (hasUser && hasCred) {
      iceServers.push({
        urls: turnUrls,
        username: turnUsername,
        credential: turnCredential,
      });
      turnConfigured = true;
      activeTurnCount = turnUrls.length;
    } else {
      warnings.push(
        'TURN_URLS is set but TURN_USERNAME and/or TURN_CREDENTIAL is missing or a placeholder; falling back to STUN only.'
      );
    }
  } else if (turnUsername || turnCredential) {
    warnings.push(
      'TURN credentials are set without a valid TURN_URLS entry; falling back to STUN only.'
    );
  }

  return {
    iceServers,
    stunOnlyServers,
    stunCount: allStunUrls.length,
    turnCount: activeTurnCount,
    turnConfigured,
    ...(warnings.length > 0 ? { iceConfigWarning: warnings.join(' ') } : {}),
  };
}

function buildIceClientPayload(config: IceServerConfig, includeTurn: boolean) {
  return {
    iceServers: includeTurn ? config.iceServers : config.stunOnlyServers,
    stunCount: config.stunCount,
    turnCount: config.turnCount,
    turnConfigured: config.turnConfigured,
    authRequiredForTurn: !includeTurn && config.turnConfigured,
    ...(config.iceConfigWarning ? { iceConfigWarning: config.iceConfigWarning } : {}),
  };
}

function toPublic(peer: PersistedPeer): PeerPublic {
  const activeSocket = peerSockets.get(peer.id);
  const online = Boolean(
    (activeSocket && activeSocket.readyState === WebSocket.OPEN) ||
      peer.disconnectedAt === null
  );
  return {
    id: peer.id,
    displayName: peer.displayName,
    role: peer.role,
    isHost: peer.isHost,
    client: peer.client,
    muted: peer.muted,
    deafened: peer.deafened,
    speaking: peer.speaking && online && !peer.muted,
    online,
    rtcState: peer.rtcState,
    mode: peer.mode,
    joinedAt: peer.joinedAt,
  };
}

function roomSummary(room: PersistedRoom) {
  const allPeers = Object.values(room.peers).sort((a, b) => a.joinedAt - b.joinedAt);
  const hostPeer = allPeers.find((p) => p.isHost) || allPeers[0];
  return {
    code: room.code,
    playerCount: allPeers.length,
    maxPlayers: MAX_PEERS_PER_ROOM,
    full: allPeers.length >= MAX_PEERS_PER_ROOM,
    hostName: hostPeer?.displayName || 'Host',
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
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
  for (const peerId of Object.keys(room.peers)) {
    if (excludePeerId && peerId === excludePeerId) continue;
    const sock = peerSockets.get(peerId);
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(raw);
    }
  }
}

function findHostedRoomByClient(clientId: string): PersistedRoom | null {
  if (!clientId) return null;
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.expiresAt <= now) continue;
    if (room.hostClientId === clientId && Object.values(room.peers).some((p) => p.clientId === clientId)) {
      return room;
    }
  }
  return null;
}

function removePeerPermanently(roomCode: string, peerId: string) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const peer = room.peers[peerId];
  if (!peer) return;

  delete room.peers[peerId];
  const oldSock = peerSockets.get(peerId);
  if (oldSock) {
    peerSockets.delete(peerId);
    socketToBinding.delete(oldSock);
  }

  const remaining = Object.values(room.peers).sort((a, b) => a.joinedAt - b.joinedAt);
  const now = Date.now();
  room.updatedAt = now;

  if (remaining.length === 0) {
    room.emptySince = now;
    // Remove immediately if explicitly left; sweep handles idle empties
    rooms.delete(roomCode);
    expiredRooms.set(roomCode, now);
    schedulePersist();
    return;
  }

  broadcastToRoom(roomCode, { type: 'peer:left', peerId });
  if (peer.isHost) {
    const nextHost = remaining[0];
    nextHost.isHost = true;
    room.hostClientId = nextHost.clientId;
    broadcastToRoom(roomCode, {
      type: 'peer:updated',
      peerId: nextHost.id,
      patch: { isHost: true },
    });
  }
  schedulePersist();
}

function markSocketDisconnected(socket: WebSocket) {
  const binding = socketToBinding.get(socket);
  if (!binding) return;
  socketToBinding.delete(socket);
  const currentSock = peerSockets.get(binding.peerId);
  if (currentSock === socket) {
    peerSockets.delete(binding.peerId);
  }
  const room = rooms.get(binding.roomCode);
  const peer = room?.peers[binding.peerId];
  if (!room || !peer) return;
  if (peerSockets.has(binding.peerId)) return; // already replaced by newer socket

  peer.disconnectedAt = Date.now();
  peer.speaking = false;
  broadcastToRoom(
    room.code,
    {
      type: 'peer:updated',
      peerId: peer.id,
      patch: { online: false, speaking: false },
    },
    peer.id
  );
  schedulePersist();
}

function setCorsHeaders(res: express.Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

function hasValidRoomAuth(req: express.Request): boolean {
  const authHeader = req.headers.authorization || '';
  const rawToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const code = normalizeRoomCode(req.query.code);
  const peerId = typeof req.query.peerId === 'string' ? req.query.peerId.trim() : '';
  if (!rawToken || code.length < 4 || !peerId) return false;
  const room = rooms.get(code);
  if (!room || room.expiresAt <= Date.now()) return false;
  const peer = room.peers[peerId];
  if (!peer) return false;
  return safeTokenEquals(rawToken, peer.tokenHash);
}

function cleanupExpiredAndStale() {
  const now = Date.now();
  let changed = false;

  for (const [code, room] of Array.from(rooms.entries())) {
    const peerList = Object.values(room.peers);
    // Drop peers disconnected longer than reconnect grace window
    for (const p of peerList) {
      if (p.disconnectedAt !== null && now - p.disconnectedAt > DISCONNECT_GRACE_MS) {
        // Also allow freshly REST-registered peers 45s to open their first WebSocket
        const sinceJoin = now - p.joinedAt;
        if (sinceJoin > 45_000 || p.disconnectedAt > p.joinedAt) {
          removePeerPermanently(code, p.id);
          changed = true;
        }
      }
    }

    const updatedRoom = rooms.get(code);
    if (!updatedRoom) continue;
    const isExpired = updatedRoom.expiresAt <= now;
    const isEmptyTooLong =
      Object.keys(updatedRoom.peers).length === 0 &&
      updatedRoom.emptySince !== null &&
      now - updatedRoom.emptySince > EMPTY_ROOM_GRACE_MS;

    if (isExpired || isEmptyTooLong) {
      broadcastToRoom(code, {
        type: 'room:error',
        code: 'ROOM_EXPIRED',
        message: `Room "${code}" has expired.`,
      });
      for (const peerId of Object.keys(updatedRoom.peers)) {
        const sock = peerSockets.get(peerId);
        if (sock) {
          peerSockets.delete(peerId);
          socketToBinding.delete(sock);
          try {
            sock.close(1000, 'room_expired');
          } catch {
            // Ignore.
          }
        }
      }
      rooms.delete(code);
      expiredRooms.set(code, now);
      changed = true;
    }
  }

  // Keep expired marker map bounded
  for (const [code, ts] of Array.from(expiredRooms.entries())) {
    if (now - ts > ROOM_TTL_MS) expiredRooms.delete(code);
  }

  if (changed) schedulePersist();
}

async function startServer() {
  loadStore();

  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.use('/api', (req, res, next) => {
    setCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const iceCfg = buildIceServers();
    res.json({
      ok: true,
      activeRooms: rooms.size,
      totalPlayers: Array.from(rooms.values()).reduce(
        (sum, r) => sum + Object.keys(r.peers).length,
        0
      ),
      turnConfigured: iceCfg.turnConfigured,
      stunCount: iceCfg.stunCount,
      turnCount: iceCfg.turnCount,
      ...(iceCfg.iceConfigWarning ? { iceConfigWarning: iceCfg.iceConfigWarning } : {}),
      serverTime: Date.now(),
    });
  });

  app.get('/api/ice-servers', (req, res) => {
    const iceCfg = buildIceServers();
    const includeTurn = hasValidRoomAuth(req);
    res.json(buildIceClientPayload(iceCfg, includeTurn));
  });

  // Lookup exact room status
  app.get('/api/rooms/:code', (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (code.length < 4) {
      res.status(400).json({ exists: false, message: 'Invalid room code format (4–8 characters).' });
      return;
    }
    const room = rooms.get(code);
    if (!room) {
      const wasExpired = expiredRooms.has(code);
      res.status(wasExpired ? 410 : 404).json({
        exists: false,
        expired: wasExpired,
        code,
        playerCount: 0,
        maxPlayers: MAX_PEERS_PER_ROOM,
        message: wasExpired
          ? `Room "${code}" has expired.`
          : `Room "${code}" does not exist.`,
      });
      return;
    }
    const now = Date.now();
    if (room.expiresAt <= now) {
      rooms.delete(code);
      expiredRooms.set(code, now);
      schedulePersist();
      res.status(410).json({
        exists: false,
        expired: true,
        code,
        playerCount: 0,
        maxPlayers: MAX_PEERS_PER_ROOM,
        message: `Room "${code}" has expired.`,
      });
      return;
    }
    const summary = roomSummary(room);
    res.json({
      exists: true,
      expired: false,
      ...summary,
      players: Object.values(room.peers).map(toPublic),
    });
  });

  // POST /api/rooms/host — create a real unique 6-character (or custom) room and register host
  app.post('/api/rooms/host', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const clientId = sanitizeClientId(body.clientId) || crypto.randomUUID();
    const displayName = sanitizeName(body.displayName);
    const role = sanitizeRole(body.role);
    const client = sanitizeClient(body.client);
    const mode = sanitizeMode(body.mode);
    const muted = Boolean(body.muted);
    const deafened = Boolean(body.deafened);
    const requestedCode = normalizeRoomCode(body.code);
    const replaceExisting = Boolean(body.replaceExisting);

    if (typeof body.code === 'string' && body.code.trim().length > 0 && requestedCode.length < 4) {
      res.status(400).json({
        ok: false,
        error: 'INVALID_CODE',
        message: 'Custom room code must be 4–8 letters or numbers.',
      });
      return;
    }

    // Prevent duplicate room creation for the same active host client
    const existingHosted = findHostedRoomByClient(clientId);
    if (existingHosted && !replaceExisting) {
      const hostPeer = Object.values(existingHosted.peers).find((p) => p.clientId === clientId);
      if (hostPeer) {
        const rawToken = generateToken();
        hostPeer.tokenHash = hashToken(rawToken);
        hostPeer.displayName = displayName;
        hostPeer.role = role;
        hostPeer.client = client;
        hostPeer.muted = muted;
        hostPeer.deafened = deafened;
        hostPeer.mode = mode;
        hostPeer.lastSeenAt = Date.now();
        existingHosted.expiresAt = Date.now() + ROOM_TTL_MS;
        schedulePersist();
        const icePayload = buildIceClientPayload(buildIceServers(), true);
        res.json({
          ok: true,
          reused: true,
          code: existingHosted.code,
          selfId: hostPeer.id,
          roomToken: rawToken,
          isHost: true,
          maxPlayers: MAX_PEERS_PER_ROOM,
          expiresAt: existingHosted.expiresAt,
          room: roomSummary(existingHosted),
          peers: Object.values(existingHosted.peers)
            .filter((p) => p.id !== hostPeer.id)
            .map(toPublic),
          ...icePayload,
        });
        return;
      }
    }

    if (existingHosted && replaceExisting) {
      const prevPeer = Object.values(existingHosted.peers).find((p) => p.clientId === clientId);
      if (prevPeer) removePeerPermanently(existingHosted.code, prevPeer.id);
    }

    if (rooms.size >= MAX_ROOMS) {
      res.status(503).json({
        ok: false,
        error: 'SERVER_FULL',
        message: 'Server room capacity reached. Try again shortly.',
      });
      return;
    }

    let code = requestedCode;
    if (code) {
      if (rooms.has(code)) {
        res.status(409).json({
          ok: false,
          error: 'ROOM_EXISTS',
          code,
          message: `Room "${code}" already exists. Use Join Team or choose another code.`,
        });
        return;
      }
    } else {
      code = generateRoomCode();
    }

    const now = Date.now();
    const peerId = crypto.randomUUID();
    const roomToken = generateToken();
    const peer: PersistedPeer = {
      id: peerId,
      clientId,
      tokenHash: hashToken(roomToken),
      roomCode: code,
      displayName,
      role,
      isHost: true,
      client,
      muted,
      deafened,
      speaking: false,
      rtcState: 'connecting',
      mode,
      joinedAt: now,
      lastSeenAt: now,
      disconnectedAt: null, // allow initial grace before first WS attach
    };

    const room: PersistedRoom = {
      code,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + ROOM_TTL_MS,
      hostClientId: clientId,
      emptySince: null,
      peers: { [peerId]: peer },
    };

    rooms.set(code, room);
    expiredRooms.delete(code);
    schedulePersist();

    const icePayload = buildIceClientPayload(buildIceServers(), true);
    res.status(201).json({
      ok: true,
      reused: false,
      code,
      selfId: peerId,
      roomToken,
      isHost: true,
      maxPlayers: MAX_PEERS_PER_ROOM,
      expiresAt: room.expiresAt,
      room: roomSummary(room),
      peers: [],
      ...icePayload,
    });
  });

  // POST /api/rooms/join — strictly verify room exists, is not expired, and has space
  app.post('/api/rooms/join', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const code = normalizeRoomCode(body.code);
    if (code.length < 4) {
      res.status(400).json({
        ok: false,
        error: 'INVALID_CODE',
        message: 'Enter a valid 4–8 character room code.',
      });
      return;
    }

    const room = rooms.get(code);
    const now = Date.now();
    if (!room) {
      const wasExpired = expiredRooms.has(code);
      res.status(wasExpired ? 410 : 404).json({
        ok: false,
        error: wasExpired ? 'ROOM_EXPIRED' : 'ROOM_NOT_FOUND',
        message: wasExpired
          ? `Room "${code}" has expired. Ask the host for a new code.`
          : `Room "${code}" was not found. Double-check the exact code with your host.`,
      });
      return;
    }

    if (room.expiresAt <= now) {
      rooms.delete(code);
      expiredRooms.set(code, now);
      schedulePersist();
      res.status(410).json({
        ok: false,
        error: 'ROOM_EXPIRED',
        message: `Room "${code}" has expired. Ask the host to create a new room.`,
      });
      return;
    }

    const clientId = sanitizeClientId(body.clientId) || crypto.randomUUID();
    const displayName = sanitizeName(body.displayName);
    const role = sanitizeRole(body.role);
    const client = sanitizeClient(body.client);
    const mode = sanitizeMode(body.mode);
    const muted = Boolean(body.muted);
    const deafened = Boolean(body.deafened);

    // Check if the same clientId is rejoining this exact room
    const existingPeer = Object.values(room.peers).find((p) => p.clientId === clientId);
    if (!existingPeer && Object.keys(room.peers).length >= MAX_PEERS_PER_ROOM) {
      res.status(409).json({
        ok: false,
        error: 'ROOM_FULL',
        message: `Room "${code}" is full (max ${MAX_PEERS_PER_ROOM} players).`,
      });
      return;
    }

    const roomToken = generateToken();
    let selfPeer: PersistedPeer;

    if (existingPeer) {
      existingPeer.tokenHash = hashToken(roomToken);
      existingPeer.displayName = displayName;
      existingPeer.role = role;
      existingPeer.client = client;
      existingPeer.muted = muted;
      existingPeer.deafened = deafened;
      existingPeer.mode = mode;
      existingPeer.lastSeenAt = now;
      existingPeer.disconnectedAt = null;
      selfPeer = existingPeer;
    } else {
      const peerId = crypto.randomUUID();
      selfPeer = {
        id: peerId,
        clientId,
        tokenHash: hashToken(roomToken),
        roomCode: code,
        displayName,
        role,
        isHost: Object.keys(room.peers).length === 0,
        client,
        muted,
        deafened,
        speaking: false,
        rtcState: 'connecting',
        mode,
        joinedAt: now,
        lastSeenAt: now,
        disconnectedAt: null,
      };
      room.peers[peerId] = selfPeer;
    }

    room.updatedAt = now;
    room.expiresAt = now + ROOM_TTL_MS;
    room.emptySince = null;
    schedulePersist();

    const otherPeers = Object.values(room.peers)
      .filter((p) => p.id !== selfPeer.id)
      .map(toPublic);

    const icePayload = buildIceClientPayload(buildIceServers(), true);
    res.json({
      ok: true,
      code: room.code,
      selfId: selfPeer.id,
      roomToken,
      isHost: selfPeer.isHost,
      maxPlayers: MAX_PEERS_PER_ROOM,
      expiresAt: room.expiresAt,
      room: roomSummary(room),
      peers: otherPeers,
      ...icePayload,
    });
  });

  // POST /api/rooms/leave — remove player cleanly and promote next host
  app.post('/api/rooms/leave', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const code = normalizeRoomCode(body.code);
    const peerId = typeof body.peerId === 'string' ? body.peerId : '';
    const roomToken = typeof body.roomToken === 'string' ? body.roomToken : '';
    const room = rooms.get(code);
    if (!room || !peerId) {
      res.json({ ok: true });
      return;
    }
    const peer = room.peers[peerId];
    if (!peer) {
      res.json({ ok: true });
      return;
    }
    if (!safeTokenEquals(roomToken, peer.tokenHash)) {
      res.status(403).json({ ok: false, message: 'Invalid room session token.' });
      return;
    }
    removePeerPermanently(code, peerId);
    res.json({ ok: true });
  });

  const server = http.createServer(app);

  // Real WebSocket signaling server attached manually ONLY on /ws
  // so it never intercepts unrelated upgrade requests (e.g. @vite/client)
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (socket: WebSocket) => {
    socket.on('pong', () => {
      const binding = socketToBinding.get(socket);
      if (binding) binding.alive = true;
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

      // Preferred flow: attach WebSocket to a player registered via POST /api/rooms/host or /join
      if (type === 'room:attach') {
        const code = normalizeRoomCode(msg.code);
        const peerId = typeof msg.peerId === 'string' ? msg.peerId : '';
        const roomToken = typeof msg.roomToken === 'string' ? msg.roomToken : '';
        const room = rooms.get(code);
        if (!room || room.expiresAt <= Date.now()) {
          sendJson(socket, {
            type: 'room:error',
            code: 'ROOM_NOT_FOUND',
            message: `Room "${code}" does not exist or has expired.`,
          });
          return;
        }
        const peer = room.peers[peerId];
        if (!peer || !safeTokenEquals(roomToken, peer.tokenHash)) {
          sendJson(socket, {
            type: 'room:error',
            code: 'INVALID_SESSION',
            message: 'Room session expired. Please host or rejoin the room.',
          });
          return;
        }

        // Replace previous socket for this peer if still open
        const prevSock = peerSockets.get(peer.id);
        if (prevSock && prevSock !== socket) {
          socketToBinding.delete(prevSock);
          try {
            prevSock.close(1000, 'replaced');
          } catch {
            // Ignore.
          }
        }

        const wasDisconnected = peer.disconnectedAt !== null;
        peer.disconnectedAt = null;
        peer.lastSeenAt = Date.now();
        room.expiresAt = Date.now() + ROOM_TTL_MS;

        peerSockets.set(peer.id, socket);
        socketToBinding.set(socket, { roomCode: code, peerId: peer.id, alive: true });
        schedulePersist();

        const otherPeers = Object.values(room.peers)
          .filter((p) => p.id !== peer.id)
          .map(toPublic);

        sendJson(socket, {
          type: 'room:joined',
          code: room.code,
          selfId: peer.id,
          isHost: peer.isHost,
          maxPlayers: MAX_PEERS_PER_ROOM,
          expiresAt: room.expiresAt,
          peers: otherPeers,
        });

        broadcastToRoom(
          code,
          wasDisconnected
            ? {
                type: 'peer:updated',
                peerId: peer.id,
                patch: { online: true, muted: peer.muted, deafened: peer.deafened },
              }
            : {
                type: 'peer:joined',
                peer: toPublic(peer),
              },
          peer.id
        );
        return;
      }

      // Direct WS room:create / room:join (strict — room:join never auto-creates fake rooms)
      if (type === 'room:create' || type === 'room:join') {
        const oldBinding = socketToBinding.get(socket);
        if (oldBinding) removePeerPermanently(oldBinding.roomCode, oldBinding.peerId);

        const requestedCode = normalizeRoomCode(msg.code);
        const now = Date.now();
        let room: PersistedRoom | undefined;

        if (type === 'room:create') {
          if (typeof msg.code === 'string' && msg.code.trim().length > 0 && requestedCode.length < 4) {
            sendJson(socket, {
              type: 'room:error',
              code: 'INVALID_CODE',
              message: 'Custom room code must be 4–8 letters or numbers.',
            });
            return;
          }
          if (rooms.size >= MAX_ROOMS) {
            sendJson(socket, {
              type: 'room:error',
              code: 'SERVER_FULL',
              message: 'Server room capacity reached.',
            });
            return;
          }
          const code = requestedCode || generateRoomCode();
          if (rooms.has(code)) {
            sendJson(socket, {
              type: 'room:error',
              code: 'ROOM_EXISTS',
              message: `Room "${code}" already exists. Use Join Team instead.`,
            });
            return;
          }
          room = {
            code,
            createdAt: now,
            updatedAt: now,
            expiresAt: now + ROOM_TTL_MS,
            hostClientId: sanitizeClientId(msg.clientId) || crypto.randomUUID(),
            emptySince: null,
            peers: {},
          };
          rooms.set(code, room);
        } else {
          if (requestedCode.length < 4) {
            sendJson(socket, {
              type: 'room:error',
              code: 'INVALID_CODE',
              message: 'Enter a valid 4–8 character room code.',
            });
            return;
          }
          room = rooms.get(requestedCode);
          if (!room || room.expiresAt <= now) {
            sendJson(socket, {
              type: 'room:error',
              code: room ? 'ROOM_EXPIRED' : 'ROOM_NOT_FOUND',
              message: `Room "${requestedCode}" does not exist or has expired.`,
            });
            return;
          }
          if (Object.keys(room.peers).length >= MAX_PEERS_PER_ROOM) {
            sendJson(socket, {
              type: 'room:error',
              code: 'ROOM_FULL',
              message: `Room "${requestedCode}" is full (max ${MAX_PEERS_PER_ROOM} players).`,
            });
            return;
          }
        }

        const peerId = crypto.randomUUID();
        const isHost = Object.keys(room.peers).length === 0;
        const record: PersistedPeer = {
          id: peerId,
          clientId: sanitizeClientId(msg.clientId) || crypto.randomUUID(),
          tokenHash: hashToken(generateToken()),
          roomCode: room.code,
          displayName: sanitizeName(msg.displayName),
          role: sanitizeRole(msg.role),
          isHost,
          client: sanitizeClient(msg.client),
          muted: Boolean(msg.muted),
          deafened: Boolean(msg.deafened),
          speaking: false,
          rtcState: 'connecting',
          mode: sanitizeMode(msg.mode),
          joinedAt: now,
          lastSeenAt: now,
          disconnectedAt: null,
        };
        if (isHost) room.hostClientId = record.clientId;
        const existingPeers = Object.values(room.peers).map(toPublic);
        room.peers[peerId] = record;
        peerSockets.set(peerId, socket);
        socketToBinding.set(socket, { roomCode: room.code, peerId, alive: true });
        schedulePersist();

        sendJson(socket, {
          type: 'room:joined',
          code: room.code,
          selfId: peerId,
          isHost,
          maxPlayers: MAX_PEERS_PER_ROOM,
          expiresAt: room.expiresAt,
          peers: existingPeers,
        });
        broadcastToRoom(room.code, { type: 'peer:joined', peer: toPublic(record) }, peerId);
        return;
      }

      const binding = socketToBinding.get(socket);
      if (!binding) return;
      const room = rooms.get(binding.roomCode);
      const sender = room?.peers[binding.peerId];
      if (!room || !sender) return;

      sender.lastSeenAt = Date.now();

      if (type === 'room:leave') {
        removePeerPermanently(binding.roomCode, binding.peerId);
        sendJson(socket, { type: 'room:left' });
        return;
      }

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
        const rtcState = sanitizeRtcState(msg.rtcState);
        if (rtcState) {
          sender.rtcState = rtcState;
          patch.rtcState = rtcState;
        }
        if (Object.keys(patch).length > 0) {
          room.updatedAt = Date.now();
          broadcastToRoom(
            sender.roomCode,
            {
              type: 'peer:updated',
              peerId: sender.id,
              patch,
            },
            sender.id
          );
          schedulePersist();
        }
        return;
      }

      if (type === 'rtc:signal') {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || !room.peers[targetId]) return;
        const targetSock = peerSockets.get(targetId);
        if (!targetSock || targetSock.readyState !== WebSocket.OPEN) return;
        sendJson(targetSock, {
          type: 'rtc:signal',
          fromId: sender.id,
          signal: msg.signal,
        });
      }
    });

    socket.on('close', () => {
      markSocketDisconnected(socket);
    });

    socket.on('error', () => {
      markSocketDisconnected(socket);
    });
  });

  // Periodic keepalive & expiration sweep
  const keepalive = setInterval(() => {
    for (const client of wss.clients) {
      const binding = socketToBinding.get(client);
      if (binding) {
        if (!binding.alive) {
          markSocketDisconnected(client);
          client.terminate();
          continue;
        }
        binding.alive = false;
      }
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
    cleanupExpiredAndStale();
  }, 15000);

  wss.on('close', () => clearInterval(keepalive));

  // Mount Vite middleware in development, static dist/ in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Prevent @vite/client from opening a failing HMR WebSocket to port 24678
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace('await wsTransport.connect(handlers);', 'return;')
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
    const ice = buildIceServers();
    console.log(
      `SONIC EDGE server listening on http://0.0.0.0:${PORT} (ICE: STUN=${ice.stunCount}, TURN=${ice.turnCount}${ice.turnConfigured ? ' enabled' : ' disabled'})`
    );
    if (ice.iceConfigWarning) {
      console.warn(`ICE configuration notice: ${ice.iceConfigWarning}`);
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start SONIC EDGE server:', err);
  process.exit(1);
});
