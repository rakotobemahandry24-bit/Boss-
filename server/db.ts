import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import type {
  BlockScope,
  Language,
  PlatformSettings,
  PrivateUser,
  PublicUser,
  SSEEventPayload,
  UserRole,
  Visibility,
} from '../src/types';

export interface DBUser {
  id: string;
  fullName: string;
  username: string;
  phone?: string;
  email?: string;
  authProvider: 'phone' | 'facebook';
  facebookId?: string | null;
  passwordHash: string;
  passwordSalt: string;
  dateOfBirth?: string;
  bio: string;
  avatarUrl: string;
  coverUrl: string;
  isPrivate: boolean;
  role: UserRole;
  emailVerified: boolean;
  verificationTokenHash?: string | null;
  resetTokenHash?: string | null;
  resetTokenExpiresAt?: string | null;
  suspended: boolean;
  suspendedReason?: string;
  restrictedUntil?: string | null;
  preferredLang: Language;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
}

export interface DBPost {
  id: string;
  authorId: string;
  type: 'text' | 'photo' | 'photos' | 'video';
  text: string;
  mediaUrls: string[];
  hashtags: string[];
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  visibility: Visibility;
  sharedFromPostId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DBComment {
  id: string;
  targetType: 'post' | 'video';
  targetId: string;
  authorId: string;
  parentCommentId?: string | null;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
  audioDuration?: number | null;
  likesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DBLike {
  id: string;
  userId: string;
  targetType: 'post' | 'video' | 'comment' | 'story';
  targetId: string;
  reaction?: string;
  createdAt: string;
}

export interface DBFriend {
  id: string;
  userA: string;
  userB: string;
  createdAt: string;
}

export interface DBFriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface DBFollow {
  id: string;
  followerId: string;
  followingId: string;
  createdAt: string;
}

export interface DBChat {
  id: string;
  participants: [string, string];
  isRequest: boolean;
  requestRecipientId?: string | null;
  requestStatus: 'accepted' | 'pending' | 'declined';
  deletedBy: Record<string, string>;
  lastMessageText: string;
  lastMessageAt: string;
  lastMessageSenderId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DBMessage {
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  mediaUrl?: string | null;
  mediaType?: 'image' | 'video' | null;
  replyToStoryId?: string | null;
  status: 'sent' | 'delivered' | 'read';
  readAt?: string | null;
  createdAt: string;
}

export interface DBStory {
  id: string;
  authorId: string;
  mediaUrl: string;
  mediaType: 'image' | 'video' | 'text';
  text: string;
  bgGradient?: string;
  caption: string;
  viewers: string[];
  reactions: Record<string, string>;
  musicTitle?: string | null;
  musicArtist?: string | null;
  musicSource?: 'youtube' | 'tiktok' | 'audio' | null;
  musicUrl?: string | null;
  musicEmbedId?: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface DBVideo {
  id: string;
  authorId: string;
  videoUrl: string;
  thumbnailUrl?: string;
  caption: string;
  hashtags: string[];
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  visibility: Visibility;
  createdAt: string;
  updatedAt: string;
}

export interface DBNotification {
  id: string;
  userId: string;
  actorId: string;
  type:
    | 'message'
    | 'friend_request'
    | 'friend_accept'
    | 'like'
    | 'comment'
    | 'reply'
    | 'follow'
    | 'story'
    | 'video'
    | 'system';
  targetId?: string | null;
  targetType?: string | null;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface DBReport {
  id: string;
  reporterId: string;
  targetType: 'post' | 'video' | 'user' | 'chat' | 'comment';
  targetId: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export interface DBBlock {
  id: string;
  blockerId: string;
  blockedId: string;
  scope?: BlockScope;
  createdAt: string;
}

export interface DBSavedPost {
  id: string;
  userId: string;
  postId: string;
  createdAt: string;
}

export interface DBAdminLog {
  id: string;
  adminId: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export interface DBSession {
  tokenHash: string;
  userId: string;
  userAgent: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface DatabaseSchema {
  users: DBUser[];
  posts: DBPost[];
  comments: DBComment[];
  likes: DBLike[];
  friends: DBFriend[];
  friendRequests: DBFriendRequest[];
  follows: DBFollow[];
  chats: DBChat[];
  messages: DBMessage[];
  stories: DBStory[];
  videos: DBVideo[];
  notifications: DBNotification[];
  reports: DBReport[];
  blocks: DBBlock[];
  savedPosts: DBSavedPost[];
  adminLogs: DBAdminLog[];
  sessions: DBSession[];
  settings: PlatformSettings;
}

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const DEFAULT_COVER = '/src/assets/images/cover_default_horizon_1798198416421.jpg';

function createDefaultDb(): DatabaseSchema {
  const now = new Date().toISOString();
  return {
    users: [],
    posts: [],
    comments: [],
    likes: [],
    friends: [],
    friendRequests: [],
    follows: [],
    chats: [],
    messages: [],
    stories: [],
    videos: [],
    notifications: [],
    reports: [],
    blocks: [],
    savedPosts: [],
    adminLogs: [],
    sessions: [],
    settings: {
      appName: 'Vibe Mada',
      slogan: 'Connect • Share • Chat',
      allowPublicRegistration: true,
      minAgeYears: 13,
      maxImageMB: 100,
      maxVideoMB: 0,
      maintenanceMode: false,
      adminClaimed: false,
      requiresSetupCode: Boolean(process.env.ADMIN_SETUP_CODE && process.env.ADMIN_SETUP_CODE.trim()),
      updatedAt: now,
    },
  };
}

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function loadDb(): DatabaseSchema {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const initial = createDefaultDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    const defaults = createDefaultDb();
    return {
      ...defaults,
      ...parsed,
      settings: {
        ...defaults.settings,
        ...(parsed.settings ?? {}),
        requiresSetupCode: Boolean(process.env.ADMIN_SETUP_CODE && process.env.ADMIN_SETUP_CODE.trim()),
      },
    };
  } catch {
    return createDefaultDb();
  }
}

export const db: DatabaseSchema = loadDb();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let isSaving = false;
let pendingSave = false;

export function saveDb(immediate = false): void {
  if (immediate) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    flushDbSync();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushDbAsync();
  }, 60);
}

function flushDbSync(): void {
  ensureDirs();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function flushDbAsync(): void {
  if (isSaving) {
    pendingSave = true;
    return;
  }
  isSaving = true;
  ensureDirs();
  const tmpFile = `${DB_FILE}.tmp`;
  const payload = JSON.stringify(db);
  fs.writeFile(tmpFile, payload, 'utf8', (err) => {
    if (!err) {
      fs.rename(tmpFile, DB_FILE, () => {
        isSaving = false;
        if (pendingSave) {
          pendingSave = false;
          flushDbAsync();
        }
      });
    } else {
      isSaving = false;
      pendingSave = false;
    }
  });
}

// Crypto utilities
export function generateId(): string {
  return crypto.randomUUID();
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createSession(userId: string, userAgent = ''): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  db.sessions.push({
    tokenHash: hashToken(rawToken),
    userId,
    userAgent: userAgent.slice(0, 180),
    createdAt: now.toISOString(),
    lastActiveAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  });
  saveDb();
  return rawToken;
}

export function extractHashtags(text: string): string[] {
  const matches = text.match(/#[\p{L}\p{N}_]{2,40}/gu) || [];
  return Array.from(new Set(matches.map((tag) => tag.slice(1).toLowerCase()))).slice(0, 15);
}

export function isValidSafeUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/api/media/') || trimmed.startsWith('/src/assets/images/')) {
    return !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '');
}

export function normalizePhone(input: string): string {
  const cleaned = input.trim().replace(/[\s\-().]/g, '');
  if (/^0(32|33|34|38|37|39)\d{7}$/.test(cleaned)) {
    return `+261${cleaned.slice(1)}`;
  }
  if (/^261\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^\+\d{7,15}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^\d{7,15}$/.test(cleaned)) {
    return cleaned;
  }
  return '';
}

export function isAgeEligible(dateOfBirth: string, minAge: number): boolean {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return false;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age -= 1;
  return age >= minAge && age <= 120;
}

export function pruneExpiredStoriesAndSessions(): void {
  const nowMs = Date.now();
  const prevStories = db.stories.length;
  db.stories = db.stories.filter((s) => new Date(s.expiresAt).getTime() > nowMs);
  const prevSessions = db.sessions.length;
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > nowMs);
  if (db.stories.length !== prevStories || db.sessions.length !== prevSessions) {
    saveDb();
  }
}

// Real-time SSE hub
const sseClients = new Map<string, Set<Response>>();

export function getOnlineUserIds(): Set<string> {
  const online = new Set<string>();
  for (const [userId, sockets] of sseClients.entries()) {
    if (sockets.size > 0) online.add(userId);
  }
  return online;
}

export function registerSSEClient(userId: string, res: Response): () => void {
  let set = sseClients.get(userId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set();
    sseClients.set(userId, set);
  }
  set.add(res);

  const user = db.users.find((u) => u.id === userId);
  if (user) {
    user.lastSeenAt = new Date().toISOString();
    saveDb();
  }
  if (wasOffline) {
    emitBroadcast({ type: 'presence', data: { userId, isOnline: true, lastSeenAt: new Date().toISOString() } }, userId);
  }

  return () => {
    const current = sseClients.get(userId);
    if (!current) return;
    current.delete(res);
    if (current.size === 0) {
      sseClients.delete(userId);
      const u = db.users.find((item) => item.id === userId);
      const lastSeenAt = new Date().toISOString();
      if (u) {
        u.lastSeenAt = lastSeenAt;
        saveDb();
      }
      emitBroadcast({ type: 'presence', data: { userId, isOnline: false, lastSeenAt } });
    }
  };
}

function sendSSE(res: Response, event: SSEEventPayload): void {
  try {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  } catch {
    // ignore broken pipe
  }
}

export function emitToUser(userId: string, event: SSEEventPayload): void {
  const set = sseClients.get(userId);
  if (!set) return;
  for (const res of set) {
    sendSSE(res, event);
  }
}

export function emitBroadcast(event: SSEEventPayload, excludeUserId?: string): void {
  for (const [uid, set] of sseClients.entries()) {
    if (excludeUserId && uid === excludeUserId) continue;
    for (const res of set) {
      sendSSE(res, event);
    }
  }
}

// Relationship & blocking helpers
export function areFriends(a: string, b: string): boolean {
  const [userA, userB] = a < b ? [a, b] : [b, a];
  return db.friends.some((f) => f.userA === userA && f.userB === userB);
}

export function getBlockScope(blockerId: string, blockedId: string): BlockScope | null {
  const entry = db.blocks.find((bl) => bl.blockerId === blockerId && bl.blockedId === blockedId);
  if (!entry) return null;
  return entry.scope || 'all';
}

export function isBlockedForScope(a: string, b: string, scope: 'mp' | 'posts'): boolean {
  return db.blocks.some((bl) => {
    const matchPair = (bl.blockerId === a && bl.blockedId === b) || (bl.blockerId === b && bl.blockedId === a);
    if (!matchPair) return false;
    const effective = bl.scope || 'all';
    return effective === 'all' || effective === scope;
  });
}

export function isBlockedBetween(a: string, b: string): boolean {
  return db.blocks.some(
    (bl) => (bl.blockerId === a && bl.blockedId === b) || (bl.blockerId === b && bl.blockedId === a),
  );
}

export function hasBlocked(blockerId: string, blockedId: string): boolean {
  return db.blocks.some((bl) => bl.blockerId === blockerId && bl.blockedId === blockedId);
}

export function getFriendIds(userId: string): string[] {
  const ids: string[] = [];
  for (const f of db.friends) {
    if (f.userA === userId) ids.push(f.userB);
    else if (f.userB === userId) ids.push(f.userA);
  }
  return ids;
}

export function getMutualFriendsCount(viewerId: string | undefined, targetId: string): number {
  if (!viewerId || viewerId === targetId) return 0;
  const viewerFriends = new Set(getFriendIds(viewerId));
  return getFriendIds(targetId).filter((id) => viewerFriends.has(id)).length;
}

export function isUserOnline(user: DBUser): boolean {
  if (sseClients.has(user.id) && (sseClients.get(user.id)?.size ?? 0) > 0) return true;
  return Date.now() - new Date(user.lastSeenAt).getTime() < 2 * 60 * 1000;
}

export function canViewUserContent(
  viewerId: string | undefined,
  viewerRole: UserRole | undefined,
  owner: DBUser,
  visibility: Visibility,
): boolean {
  if (viewerRole === 'admin') return true;
  if (owner.suspended) return false;
  if (viewerId && viewerId === owner.id) return true;
  if (viewerId && isBlockedForScope(viewerId, owner.id, 'posts')) return false;
  if (visibility === 'private') return false;
  if (owner.isPrivate && (!viewerId || !areFriends(viewerId, owner.id))) return false;
  if (visibility === 'friends') return Boolean(viewerId && areFriends(viewerId, owner.id));
  return true;
}

export function toPublicUser(user: DBUser, viewerId?: string): PublicUser {
  let relationship: PublicUser['relationship'] = 'none';
  let requestId: string | undefined;
  if (viewerId) {
    if (viewerId === user.id) {
      relationship = 'self';
    } else if (hasBlocked(viewerId, user.id)) {
      relationship = 'blocked';
    } else if (hasBlocked(user.id, viewerId)) {
      relationship = 'blocked_by';
    } else if (areFriends(viewerId, user.id)) {
      relationship = 'friend';
    } else {
      const sent = db.friendRequests.find(
        (r) => r.fromUserId === viewerId && r.toUserId === user.id && r.status === 'pending',
      );
      if (sent) {
        relationship = 'request_sent';
        requestId = sent.id;
      } else {
        const rec = db.friendRequests.find(
          (r) => r.fromUserId === user.id && r.toUserId === viewerId && r.status === 'pending',
        );
        if (rec) {
          relationship = 'request_received';
          requestId = rec.id;
        }
      }
    }
  }

  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    coverUrl: user.coverUrl || DEFAULT_COVER,
    isPrivate: user.isPrivate,
    role: user.role,
    emailVerified: user.emailVerified,
    suspended: user.suspended,
    suspendedReason: user.suspendedReason,
    restrictedUntil: user.restrictedUntil ?? null,
    createdAt: user.createdAt,
    lastSeenAt: user.lastSeenAt,
    isOnline: isUserOnline(user),
    friendsCount: getFriendIds(user.id).length,
    followersCount: db.follows.filter((f) => f.followingId === user.id).length,
    followingCount: db.follows.filter((f) => f.followerId === user.id).length,
    postsCount: db.posts.filter((p) => p.authorId === user.id).length,
    videosCount: db.videos.filter((v) => v.authorId === user.id).length,
    mutualFriendsCount: getMutualFriendsCount(viewerId, user.id),
    relationship,
    blockScope: viewerId ? getBlockScope(viewerId, user.id) ?? undefined : undefined,
    isFollowing: viewerId ? db.follows.some((f) => f.followerId === viewerId && f.followingId === user.id) : false,
    requestId,
  };
}

export function toPrivateUser(user: DBUser): PrivateUser {
  return {
    ...toPublicUser(user, user.id),
    phone: user.phone,
    email: user.email,
    dateOfBirth: user.dateOfBirth,
    authProvider: user.authProvider || 'phone',
    facebookId: user.facebookId ?? null,
    preferredLang: user.preferredLang,
    updatedAt: user.updatedAt,
  };
}

export function createNotification(input: {
  userId: string;
  actorId: string;
  type: DBNotification['type'];
  message: string;
  targetId?: string | null;
  targetType?: string | null;
}): void {
  if (input.userId === input.actorId && input.type !== 'system') return;
  const notification: DBNotification = {
    id: generateId(),
    userId: input.userId,
    actorId: input.actorId,
    type: input.type,
    targetId: input.targetId ?? null,
    targetType: input.targetType ?? null,
    message: input.message.slice(0, 260),
    read: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(notification);
  if (db.notifications.length > 5000) {
    db.notifications = db.notifications.slice(0, 5000);
  }
  saveDb();

  const actor = db.users.find((u) => u.id === input.actorId);
  emitToUser(input.userId, {
    type: 'notification:new',
    data: {
      notification: {
        ...notification,
        actor: actor ? toPublicUser(actor, input.userId) : undefined,
      },
    },
  });
}

export function getUnreadCounts(userId: string) {
  const unreadNotifications = db.notifications.filter((n) => n.userId === userId && !n.read).length;
  const pendingFriendRequests = db.friendRequests.filter((r) => r.toUserId === userId && r.status === 'pending').length;
  const userChatIds = new Set(
    db.chats
      .filter((c) => c.participants.includes(userId) && !c.deletedBy[userId] && c.requestStatus !== 'declined')
      .map((c) => c.id),
  );
  const unreadMessages = db.messages.filter(
    (m) => userChatIds.has(m.chatId) && m.senderId !== userId && m.status !== 'read',
  ).length;
  return { unreadNotifications, unreadMessages, pendingFriendRequests };
}

export function addAdminLog(adminId: string, action: string, targetType: string, targetId: string, details: string): void {
  db.adminLogs.unshift({
    id: generateId(),
    adminId,
    action,
    targetType,
    targetId,
    details: details.slice(0, 500),
    createdAt: new Date().toISOString(),
  });
  saveDb();
}
