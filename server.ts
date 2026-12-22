import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { getCaseForRound, normalizeCode } from './src/lib/cases.ts';
import {
  ALLOWED_REACTIONS,
  type ChatMessage,
  type ClientToServerMessage,
  type ParticipantRole,
  type PublicParticipant,
  type ReactionBurst,
  type ReactionEmoji,
  type RoomPhase,
  type RoomPreview,
  type RoomSnapshot,
  type ServerToClientMessage,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_ROOMS = 80;
const MAX_MESSAGES_PER_ROOM = 60;
const MAX_AUDIO_DATA_URL_LENGTH = 380_000;
const MAX_NAME_LENGTH = 14;
const MAX_MESSAGE_LENGTH = 300;
const MAX_CUSTOM_CASE_LENGTH = 180;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFENSE_TIMER_MS = 20_000;
const SNAPSHOT_FILE = '/tmp/ick-court-rooms.json';

interface InternalParticipant {
  id: string;
  name: string;
  role: ParticipantRole;
  isHost: boolean;
  connected: boolean;
  vote: number | null;
  votedRound: number | null;
  reaction: ReactionEmoji | null;
  reactionRound: number | null;
  joinedAt: number;
  lastSeen: number;
}

interface InternalRoom {
  code: string;
  phase: RoomPhase;
  round: number;
  customCaseText: string | null;
  revealed: boolean;
  revealAt: number | null;
  defenseEndsAt: number | null;
  outlierId: string | null;
  outlierName: string | null;
  average: number | null;
  participants: Map<string, InternalParticipant>;
  messages: ChatMessage[];
  hostId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface SerializedRoom {
  code: string;
  phase: RoomPhase;
  round: number;
  customCaseText: string | null;
  revealed: boolean;
  revealAt: number | null;
  defenseEndsAt: number | null;
  outlierId: string | null;
  outlierName: string | null;
  average: number | null;
  participants: InternalParticipant[];
  messages: ChatMessage[];
  hostId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface ClientSocketMeta {
  code: string;
  clientId: string;
}

const rooms = new Map<string, InternalRoom>();
const roomSockets = new Map<string, Map<WebSocket, ClientSocketMeta>>();

const ALLOWED_REACTION_SET = new Set<string>(ALLOWED_REACTIONS);

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function isValidCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

function isValidClientId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(id);
}

let saveTimer: NodeJS.Timeout | null = null;

function scheduleSaveRooms() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const payload: SerializedRoom[] = [];
      for (const room of rooms.values()) {
        payload.push({
          code: room.code,
          phase: room.phase,
          round: room.round,
          customCaseText: room.customCaseText,
          revealed: room.revealed,
          revealAt: room.revealAt,
          defenseEndsAt: room.defenseEndsAt,
          outlierId: room.outlierId,
          outlierName: room.outlierName,
          average: room.average,
          participants: Array.from(room.participants.values()).map((p) => ({
            ...p,
            connected: false,
          })),
          messages: room.messages.slice(-MAX_MESSAGES_PER_ROOM),
          hostId: room.hostId,
          createdAt: room.createdAt,
          updatedAt: room.updatedAt,
        });
      }
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(payload), 'utf8');
    } catch {
      // Non-fatal persistence failure
    }
  }, 800);
}

function loadRooms() {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return;
    const raw = fs.readFileSync(SNAPSHOT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as SerializedRoom[];
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const s of parsed) {
      if (!s || !isValidCode(s.code)) continue;
      if (now - (s.updatedAt || 0) > ROOM_IDLE_TTL_MS) continue;
      const participants = new Map<string, InternalParticipant>();
      for (const p of Array.isArray(s.participants) ? s.participants : []) {
        if (!p || !isValidClientId(p.id)) continue;
        participants.set(p.id, { ...p, connected: false });
      }
      rooms.set(s.code, {
        code: s.code,
        phase: s.phase === 'playing' ? 'playing' : 'lobby',
        round: Number.isInteger(s.round) && s.round >= 0 ? s.round : 0,
        customCaseText: typeof s.customCaseText === 'string' ? s.customCaseText : null,
        revealed: Boolean(s.revealed),
        revealAt: typeof s.revealAt === 'number' ? s.revealAt : null,
        defenseEndsAt: typeof s.defenseEndsAt === 'number' ? s.defenseEndsAt : null,
        outlierId: typeof s.outlierId === 'string' ? s.outlierId : null,
        outlierName: typeof s.outlierName === 'string' ? s.outlierName : null,
        average: typeof s.average === 'number' ? s.average : null,
        participants,
        messages: Array.isArray(s.messages) ? s.messages.slice(-MAX_MESSAGES_PER_ROOM) : [],
        hostId: typeof s.hostId === 'string' ? s.hostId : null,
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : now,
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : now,
      });
    }
  } catch {
    // Ignore corrupted snapshot
  }
}

function pruneIdleRooms() {
  const now = Date.now();
  let changed = false;
  for (const [code, room] of rooms.entries()) {
    const activeSockets = roomSockets.get(code)?.size ?? 0;
    if (activeSockets === 0 && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
      rooms.delete(code);
      roomSockets.delete(code);
      changed = true;
    }
  }
  if (changed) scheduleSaveRooms();
}

function createRoom(code: string, hostId: string): InternalRoom {
  if (rooms.size >= MAX_ROOMS) {
    // Drop oldest room with zero connected sockets
    let oldestCode: string | null = null;
    let oldestTime = Infinity;
    for (const [c, r] of rooms.entries()) {
      const sockCount = roomSockets.get(c)?.size ?? 0;
      if (sockCount === 0 && r.updatedAt < oldestTime) {
        oldestTime = r.updatedAt;
        oldestCode = c;
      }
    }
    if (oldestCode) {
      rooms.delete(oldestCode);
      roomSockets.delete(oldestCode);
    }
  }

  const now = Date.now();
  const room: InternalRoom = {
    code,
    phase: 'lobby',
    round: 0,
    customCaseText: null,
    revealed: false,
    revealAt: null,
    defenseEndsAt: null,
    outlierId: null,
    outlierName: null,
    average: null,
    participants: new Map(),
    messages: [],
    hostId,
    createdAt: now,
    updatedAt: now,
  };
  rooms.set(code, room);
  return room;
}

function computeVerdict(room: InternalRoom) {
  const voters = Array.from(room.participants.values()).filter(
    (p) => p.role === 'player' && p.votedRound === room.round && typeof p.vote === 'number'
  );
  if (voters.length === 0) {
    room.average = null;
    room.outlierId = null;
    room.outlierName = null;
    room.defenseEndsAt = null;
    return;
  }

  const avg = voters.reduce((sum, p) => sum + (p.vote ?? 0), 0) / voters.length;
  room.average = Number(avg.toFixed(2));

  if (voters.length > 1) {
    const sorted = [...voters].sort(
      (a, b) => Math.abs((b.vote ?? 0) - avg) - Math.abs((a.vote ?? 0) - avg)
    );
    const top = sorted[0];
    if (Math.abs((top.vote ?? 0) - avg) >= 2) {
      room.outlierId = top.id;
      room.outlierName = top.name;
      room.defenseEndsAt = Date.now() + DEFENSE_TIMER_MS;
      return;
    }
  }

  room.outlierId = null;
  room.outlierName = null;
  room.defenseEndsAt = null;
}

function revealRound(room: InternalRoom) {
  if (room.revealed) return;
  room.revealed = true;
  room.revealAt = Date.now();
  computeVerdict(room);
  room.updatedAt = Date.now();
}

function maybeAutoReveal(room: InternalRoom) {
  if (room.phase !== 'playing' || room.revealed) return;
  const connectedPlayers = Array.from(room.participants.values()).filter(
    (p) => p.role === 'player' && p.connected
  );
  if (connectedPlayers.length === 0) return;
  const allVoted = connectedPlayers.every((p) => p.votedRound === room.round && p.vote !== null);
  if (allVoted) {
    revealRound(room);
  }
}

function ensureHost(room: InternalRoom) {
  const currentHost = room.hostId ? room.participants.get(room.hostId) : undefined;
  if (currentHost && currentHost.connected) {
    for (const p of room.participants.values()) {
      p.isHost = p.id === room.hostId;
    }
    return;
  }

  // Keep original host if nobody else is connected yet
  if (currentHost) {
    const connectedPlayer = Array.from(room.participants.values())
      .filter((p) => p.connected && p.role === 'player')
      .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (!connectedPlayer) {
      for (const p of room.participants.values()) {
        p.isHost = p.id === room.hostId;
      }
      return;
    }
    room.hostId = connectedPlayer.id;
  } else {
    const fallback = Array.from(room.participants.values())
      .filter((p) => p.connected && p.role === 'player')
      .sort((a, b) => a.joinedAt - b.joinedAt)[0]
      ?? Array.from(room.participants.values())
        .filter((p) => p.connected)
        .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    room.hostId = fallback ? fallback.id : null;
  }

  for (const p of room.participants.values()) {
    p.isHost = p.id === room.hostId;
  }
}

function buildSnapshotForClient(room: InternalRoom, viewerId: string): RoomSnapshot {
  const baseCase = getCaseForRound(room.round);
  const caseText = room.customCaseText ? room.customCaseText : baseCase.text;
  const allParticipants = Array.from(room.participants.values())
    // Show connected participants plus any disconnected player who voted this round
    .filter((p) => p.connected || (p.role === 'player' && p.votedRound === room.round))
    .sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      if (a.role !== b.role) return a.role === 'player' ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });

  const publicParticipants: PublicParticipant[] = allParticipants.map((p) => {
    const hasVoted = p.role === 'player' && p.votedRound === room.round && typeof p.vote === 'number';
    const canSeeVote = hasVoted && (room.revealed || p.id === viewerId);
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      isHost: p.isHost,
      connected: p.connected,
      hasVoted,
      vote: canSeeVote ? p.vote : null,
      reaction: p.reactionRound === room.round ? p.reaction : null,
      reactionRound: p.reactionRound === room.round ? p.reactionRound : null,
      joinedAt: p.joinedAt,
    };
  });

  const playersOnly = publicParticipants.filter((p) => p.role === 'player');
  const connectedPlayers = playersOnly.filter((p) => p.connected);
  const votedCount = playersOnly.filter((p) => p.hasVoted).length;
  const spectators = publicParticipants.filter((p) => p.role === 'spectator' && p.connected);
  const host = room.hostId ? room.participants.get(room.hostId) : undefined;

  return {
    code: room.code,
    phase: room.phase,
    round: room.round,
    caseText,
    caseIndex: baseCase.index,
    isCustomCase: Boolean(room.customCaseText),
    revealed: room.revealed,
    revealAt: room.revealAt,
    defenseEndsAt: room.defenseEndsAt,
    outlierId: room.outlierId,
    outlierName: room.outlierName,
    average: room.average,
    participants: publicParticipants,
    messages: room.messages.slice(-MAX_MESSAGES_PER_ROOM),
    hostConnected: Boolean(host && host.connected),
    playerCount: playersOnly.length,
    connectedPlayerCount: connectedPlayers.length,
    votedCount,
    spectatorCount: spectators.length,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function sendJson(ws: WebSocket, msg: ServerToClientMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoomState(room: InternalRoom) {
  const sockets = roomSockets.get(room.code);
  if (!sockets) return;
  for (const [ws, meta] of sockets.entries()) {
    const me = room.participants.get(meta.clientId);
    if (!me) continue;
    sendJson(ws, {
      type: 'room:state',
      state: buildSnapshotForClient(room, meta.clientId),
      you: {
        clientId: me.id,
        role: me.role,
        isHost: me.isHost,
        name: me.name,
      },
    });
  }
}

function broadcastBurst(code: string, burst: ReactionBurst) {
  const sockets = roomSockets.get(code);
  if (!sockets) return;
  for (const [ws] of sockets.entries()) {
    sendJson(ws, { type: 'reaction:burst', burst });
  }
}

function detachSocket(ws: WebSocket, meta: ClientSocketMeta | null) {
  if (!meta) return;
  const sockets = roomSockets.get(meta.code);
  if (sockets) {
    sockets.delete(ws);
    if (sockets.size === 0) roomSockets.delete(meta.code);
  }
  const room = rooms.get(meta.code);
  if (!room) return;

  // Check if same clientId still has another open socket in this room
  let stillConnected = false;
  const remaining = roomSockets.get(meta.code);
  if (remaining) {
    for (const m of remaining.values()) {
      if (m.clientId === meta.clientId) {
        stillConnected = true;
        break;
      }
    }
  }

  const p = room.participants.get(meta.clientId);
  if (p && !stillConnected) {
    p.connected = false;
    p.lastSeen = Date.now();
    room.updatedAt = Date.now();
    ensureHost(room);
    maybeAutoReveal(room);
    scheduleSaveRooms();
    broadcastRoomState(room);
  }
}

async function startServer() {
  loadRooms();
  setInterval(pruneIdleRooms, 15 * 60 * 1000).unref();

  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms/:code/exists', (req, res) => {
    const code = normalizeCode(req.params.code || '');
    if (!isValidCode(code)) {
      res.json({ exists: false, code } satisfies RoomPreview);
      return;
    }
    const room = rooms.get(code);
    if (!room) {
      res.json({ exists: false, code } satisfies RoomPreview);
      return;
    }
    const participants = Array.from(room.participants.values());
    const playerCount = participants.filter((p) => p.role === 'player' && p.connected).length;
    const spectatorCount = participants.filter((p) => p.role === 'spectator' && p.connected).length;
    const host = room.hostId ? room.participants.get(room.hostId) : undefined;
    res.json({
      exists: true,
      code,
      phase: room.phase,
      playerCount,
      spectatorCount,
      round: room.round,
      hostConnected: Boolean(host && host.connected),
    } satisfies RoomPreview);
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

  wss.on('connection', (ws) => {
    let meta: ClientSocketMeta | null = null;

    ws.on('message', (rawData) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(String(rawData)) as ClientToServerMessage;
      } catch {
        sendJson(ws, { type: 'room:error', error: 'Invalid message format.' });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'room:join') {
        const code = normalizeCode(msg.code || '');
        if (!isValidCode(code)) {
          sendJson(ws, { type: 'room:error', error: 'Room code must be 6 digits.' });
          return;
        }
        if (!isValidClientId(msg.clientId)) {
          sendJson(ws, { type: 'room:error', error: 'Invalid session ID. Refresh and try again.' });
          return;
        }
        const role: ParticipantRole = msg.role === 'spectator' ? 'spectator' : 'player';
        const fallbackName = role === 'spectator' ? 'Viewer' : '';
        const name = sanitizeName(msg.name) || fallbackName;
        if (!name) {
          sendJson(ws, { type: 'room:error', error: 'Please enter a display name.' });
          return;
        }

        let room = rooms.get(code);
        if (!room) {
          if (!msg.createIfMissing) {
            sendJson(ws, {
              type: 'room:error',
              code: 'ROOM_NOT_FOUND',
              error: `Room ${code.slice(0, 3)} ${code.slice(3)} doesn’t exist yet. Double-check the code or host a new court.`,
            });
            return;
          }
          room = createRoom(code, msg.clientId);
        }

        // Detach from any previous room on this socket
        if (meta && (meta.code !== code || meta.clientId !== msg.clientId)) {
          detachSocket(ws, meta);
        }

        const now = Date.now();
        const existing = room.participants.get(msg.clientId);
        if (existing) {
          existing.name = name;
          existing.connected = true;
          existing.lastSeen = now;
          // Respect role switch only if explicitly rejoining as viewer or player
          existing.role = role;
          if (role === 'spectator' && existing.votedRound === room.round && !room.revealed) {
            existing.vote = null;
            existing.votedRound = null;
          }
        } else {
          const isHost = room.hostId === null || room.hostId === msg.clientId;
          if (isHost) room.hostId = msg.clientId;
          room.participants.set(msg.clientId, {
            id: msg.clientId,
            name,
            role,
            isHost,
            connected: true,
            vote: null,
            votedRound: null,
            reaction: null,
            reactionRound: null,
            joinedAt: now,
            lastSeen: now,
          });
        }

        room.updatedAt = now;
        meta = { code, clientId: msg.clientId };
        let sockets = roomSockets.get(code);
        if (!sockets) {
          sockets = new Map();
          roomSockets.set(code, sockets);
        }
        sockets.set(ws, meta);

        ensureHost(room);
        scheduleSaveRooms();
        broadcastRoomState(room);
        return;
      }

      if (!meta) {
        sendJson(ws, { type: 'room:error', error: 'Join a room first.' });
        return;
      }

      const room = rooms.get(meta.code);
      if (!room) {
        sendJson(ws, { type: 'room:error', code: 'ROOM_NOT_FOUND', error: 'Room was closed.' });
        return;
      }

      const participant = room.participants.get(meta.clientId);
      if (!participant) return;
      participant.lastSeen = Date.now();

      switch (msg.type) {
        case 'room:start': {
          if (!participant.isHost) {
            sendJson(ws, { type: 'room:error', error: 'Only the host can start the trial.' });
            return;
          }
          room.phase = 'playing';
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'vote:lock': {
          if (room.phase !== 'playing' || room.revealed) return;
          if (participant.role !== 'player') return;
          const val = Number(msg.value);
          if (!Number.isFinite(val) || val < 0 || val > 10) return;
          participant.vote = Math.round(val);
          participant.votedRound = room.round;
          room.updatedAt = Date.now();
          maybeAutoReveal(room);
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'round:reveal': {
          if (room.phase !== 'playing') return;
          if (participant.role !== 'player' && !participant.isHost) return;
          revealRound(room);
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'round:next': {
          if (room.phase !== 'playing') return;
          if (participant.role !== 'player' && !participant.isHost) return;
          room.round += 1;
          room.customCaseText = null;
          room.revealed = false;
          room.revealAt = null;
          room.defenseEndsAt = null;
          room.outlierId = null;
          room.outlierName = null;
          room.average = null;
          for (const p of room.participants.values()) {
            p.vote = null;
            p.votedRound = null;
          }
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'round:custom-case': {
          if (room.phase !== 'playing') return;
          if (participant.role !== 'player' && !participant.isHost) return;
          const text = sanitizeText(msg.text, MAX_CUSTOM_CASE_LENGTH);
          if (!text) return;
          room.round += 1;
          room.customCaseText = text;
          room.revealed = false;
          room.revealAt = null;
          room.defenseEndsAt = null;
          room.outlierId = null;
          room.outlierName = null;
          room.average = null;
          for (const p of room.participants.values()) {
            p.vote = null;
            p.votedRound = null;
          }
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'defense:restart': {
          if (!room.revealed || !room.outlierId) return;
          room.defenseEndsAt = Date.now() + DEFENSE_TIMER_MS;
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'reaction:send': {
          if (!ALLOWED_REACTION_SET.has(msg.emoji)) return;
          participant.reaction = msg.emoji;
          participant.reactionRound = room.round;
          room.updatedAt = Date.now();
          broadcastBurst(room.code, {
            id: crypto.randomUUID(),
            senderId: participant.id,
            senderName: participant.name,
            emoji: msg.emoji,
            at: Date.now(),
          });
          broadcastRoomState(room);
          break;
        }

        case 'role:switch': {
          const nextRole: ParticipantRole = msg.role === 'spectator' ? 'spectator' : 'player';
          if (participant.role === nextRole) return;
          participant.role = nextRole;
          if (nextRole === 'spectator' && !room.revealed && participant.votedRound === room.round) {
            participant.vote = null;
            participant.votedRound = null;
          }
          room.updatedAt = Date.now();
          ensureHost(room);
          maybeAutoReveal(room);
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'chat:send': {
          const hasAudio = typeof msg.audio === 'string' && msg.audio.startsWith('data:audio/');
          const text = sanitizeText(msg.text, MAX_MESSAGE_LENGTH);

          if (!hasAudio && !text) return;
          if (hasAudio && msg.audio!.length > MAX_AUDIO_DATA_URL_LENGTH) {
            sendJson(ws, { type: 'room:error', error: 'Voice note is too large. Try a shorter clip.' });
            return;
          }

          const message: ChatMessage = {
            id: `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            senderId: participant.id,
            senderName: participant.name,
            role: participant.role,
            createdAt: Date.now(),
          };

          if (hasAudio) {
            message.audio = msg.audio;
            if (typeof msg.durationSec === 'number' && Number.isFinite(msg.durationSec)) {
              message.durationSec = Math.max(1, Math.min(15, Math.round(msg.durationSec)));
            }
          } else {
            message.text = text;
          }

          room.messages.push(message);
          if (room.messages.length > MAX_MESSAGES_PER_ROOM) {
            room.messages = room.messages.slice(-MAX_MESSAGES_PER_ROOM);
          }
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }

        case 'chat:delete': {
          const id = typeof msg.messageId === 'string' ? msg.messageId : '';
          const idx = room.messages.findIndex((m) => m.id === id);
          if (idx === -1) return;
          const target = room.messages[idx];
          if (target.senderId !== participant.id && !participant.isHost) {
            sendJson(ws, { type: 'room:error', error: 'You can only delete your own messages.' });
            return;
          }
          room.messages.splice(idx, 1);
          room.updatedAt = Date.now();
          scheduleSaveRooms();
          broadcastRoomState(room);
          break;
        }
      }
    });

    ws.on('close', () => {
      detachSocket(ws, meta);
      meta = null;
    });

    ws.on('error', () => {
      detachSocket(ws, meta);
      meta = null;
    });
  });

  const isProduction = process.env.NODE_ENV === 'production';
  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Ick Court server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
