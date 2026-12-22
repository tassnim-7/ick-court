export type ParticipantRole = 'player' | 'spectator';

export type RoomPhase = 'lobby' | 'playing';

export const ALLOWED_REACTIONS = ['💀', '😭', '🚩', '🫶', '🧢'] as const;
export type ReactionEmoji = (typeof ALLOWED_REACTIONS)[number];

export interface PublicParticipant {
  id: string;
  name: string;
  role: ParticipantRole;
  isHost: boolean;
  connected: boolean;
  hasVoted: boolean;
  vote: number | null;
  reaction: ReactionEmoji | null;
  reactionRound: number | null;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  role: ParticipantRole;
  text?: string;
  audio?: string;
  durationSec?: number;
  createdAt: number;
}

export interface ReactionBurst {
  id: string;
  senderId: string;
  senderName: string;
  emoji: ReactionEmoji;
  at: number;
}

export interface RoomSnapshot {
  code: string;
  phase: RoomPhase;
  round: number;
  caseText: string;
  caseIndex: number;
  isCustomCase: boolean;
  revealed: boolean;
  revealAt: number | null;
  defenseEndsAt: number | null;
  outlierId: string | null;
  outlierName: string | null;
  average: number | null;
  participants: PublicParticipant[];
  messages: ChatMessage[];
  hostConnected: boolean;
  playerCount: number;
  connectedPlayerCount: number;
  votedCount: number;
  spectatorCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface RoomPreview {
  exists: boolean;
  code: string;
  phase?: RoomPhase;
  playerCount?: number;
  spectatorCount?: number;
  round?: number;
  hostConnected?: boolean;
}

export type ServerToClientMessage =
  | {
      type: 'room:state';
      state: RoomSnapshot;
      you: {
        clientId: string;
        role: ParticipantRole;
        isHost: boolean;
        name: string;
      };
    }
  | {
      type: 'reaction:burst';
      burst: ReactionBurst;
    }
  | {
      type: 'room:error';
      error: string;
      code?: string;
    }
  | {
      type: 'pong';
    };

export type ClientToServerMessage =
  | {
      type: 'room:join';
      code: string;
      clientId: string;
      name: string;
      role: ParticipantRole;
      createIfMissing?: boolean;
    }
  | {
      type: 'room:start';
      code: string;
      clientId: string;
    }
  | {
      type: 'vote:lock';
      code: string;
      clientId: string;
      value: number;
    }
  | {
      type: 'round:reveal';
      code: string;
      clientId: string;
    }
  | {
      type: 'round:next';
      code: string;
      clientId: string;
    }
  | {
      type: 'round:custom-case';
      code: string;
      clientId: string;
      text: string;
    }
  | {
      type: 'defense:restart';
      code: string;
      clientId: string;
    }
  | {
      type: 'reaction:send';
      code: string;
      clientId: string;
      emoji: ReactionEmoji;
    }
  | {
      type: 'role:switch';
      code: string;
      clientId: string;
      role: ParticipantRole;
    }
  | {
      type: 'chat:send';
      code: string;
      clientId: string;
      text?: string;
      audio?: string;
      durationSec?: number;
    }
  | {
      type: 'chat:delete';
      code: string;
      clientId: string;
      messageId: string;
    }
  | {
      type: 'ping';
    };
