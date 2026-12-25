import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response, Router } from 'express';
import {
  UPLOADS_DIR,
  addAdminLog,
  areFriends,
  canViewUserContent,
  createNotification,
  createSession,
  db,
  emitBroadcast,
  emitToUser,
  extractHashtags,
  generateId,
  getBlockScope,
  getFriendIds,
  getOnlineUserIds,
  getUnreadCounts,
  hasBlocked,
  hashPassword,
  hashToken,
  isAgeEligible,
  isBlockedBetween,
  isBlockedForScope,
  isValidSafeUrl,
  normalizePhone,
  normalizeUsername,
  pruneExpiredStoriesAndSessions,
  registerSSEClient,
  safeEqualString,
  saveDb,
  toPrivateUser,
  toPublicUser,
  verifyPassword,
  type DBComment,
  type DBPost,
  type DBUser,
  type DBVideo,
} from './db';
import type { BlockScope, Language, PostItem, Visibility } from '../src/types';

interface AuthedRequest extends Request {
  user?: DBUser;
  sessionTokenHash?: string;
}

const DEFAULT_COVER = '/src/assets/images/cover_default_horizon_1798198416421.jpg';

// Rate limiting (in-memory sliding window)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(max: number, windowMs: number, keyPrefix: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > max) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    }
    return next();
  };
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.length >= 20 && token.length <= 200) return token;
  }
  return null;
}

function resolveUser(req: AuthedRequest): DBUser | null {
  pruneExpiredStoriesAndSessions();
  const token = getBearerToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = db.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
    saveDb();
    return null;
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) return null;
  session.lastActiveAt = new Date().toISOString();
  user.lastSeenAt = session.lastActiveAt;
  req.sessionTokenHash = tokenHash;
  req.user = user;
  return user;
}

function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  resolveUser(req);
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = resolveUser(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  if (user.suspended) {
    return res.status(403).json({ error: 'Your account has been suspended.' });
  }
  return next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = resolveUser(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  if (user.suspended) return res.status(403).json({ error: 'Account suspended.' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Administrator privileges required.' });
  return next();
}

function isUserRestricted(user: DBUser): boolean {
  if (!user.restrictedUntil) return false;
  return new Date(user.restrictedUntil).getTime() > Date.now();
}

function enrichPost(post: DBPost, viewerId?: string): PostItem {
  const author = db.users.find((u) => u.id === post.authorId);
  const shared = post.sharedFromPostId ? db.posts.find((p) => p.id === post.sharedFromPostId) : undefined;
  let sharedPost: PostItem | null = null;
  if (shared) {
    const sharedAuthor = db.users.find((u) => u.id === shared.authorId);
    const viewer = viewerId ? db.users.find((u) => u.id === viewerId) : undefined;
    if (sharedAuthor && canViewUserContent(viewerId, viewer?.role, sharedAuthor, shared.visibility)) {
      sharedPost = {
        ...shared,
        author: toPublicUser(sharedAuthor, viewerId),
        sharedPost: null,
      };
    }
  }
  const postLikes = db.likes.filter((l) => l.targetType === 'post' && l.targetId === post.id);
  const myLike = viewerId ? postLikes.find((l) => l.userId === viewerId) : undefined;
  const reactionCounts: Record<string, number> = {};
  for (const l of postLikes) {
    const emoji = l.reaction || '❤️';
    reactionCounts[emoji] = (reactionCounts[emoji] || 0) + 1;
  }
  return {
    ...post,
    author: author ? toPublicUser(author, viewerId) : undefined,
    sharedPost,
    likedByMe: Boolean(myLike),
    myReaction: myLike ? myLike.reaction || '❤️' : null,
    reactionCounts,
    savedByMe: viewerId ? db.savedPosts.some((s) => s.userId === viewerId && s.postId === post.id) : false,
  };
}

function enrichVideo(video: DBVideo, viewerId?: string) {
  const author = db.users.find((u) => u.id === video.authorId);
  return {
    ...video,
    author: author ? toPublicUser(author, viewerId) : undefined,
    likedByMe: viewerId
      ? db.likes.some((l) => l.userId === viewerId && l.targetType === 'video' && l.targetId === video.id)
      : false,
    followingAuthor: viewerId ? db.follows.some((f) => f.followerId === viewerId && f.followingId === video.authorId) : false,
  };
}

function buildCommentTree(targetType: 'post' | 'video', targetId: string, viewerId?: string) {
  const all = db.comments
    .filter((c) => c.targetType === targetType && c.targetId === targetId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const map = new Map<string, ReturnType<typeof toCommentDto>>();
  const toCommentDto = (c: DBComment) => {
    const author = db.users.find((u) => u.id === c.authorId);
    return {
      ...c,
      author: author ? toPublicUser(author, viewerId) : undefined,
      likedByMe: viewerId
        ? db.likes.some((l) => l.userId === viewerId && l.targetType === 'comment' && l.targetId === c.id)
        : false,
      replies: [] as unknown[],
    };
  };

  for (const c of all) {
    map.set(c.id, toCommentDto(c));
  }

  const roots: ReturnType<typeof toCommentDto>[] = [];
  for (const c of all) {
    const node = map.get(c.id)!;
    if (c.parentCommentId && map.has(c.parentCommentId)) {
      map.get(c.parentCommentId)!.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function canAdminSetupBeClaimed(): boolean {
  const hasAdmin = db.users.some((u) => u.role === 'admin');
  return !hasAdmin && !db.settings.adminClaimed;
}

function getSetupCodeFromEnv(): string {
  return (process.env.ADMIN_SETUP_CODE || '').trim();
}

function validateVisibility(v: unknown): Visibility {
  if (v === 'friends' || v === 'private' || v === 'public') return v;
  return 'public';
}

const ALLOWED_MEDIA_MIME: Record<string, { ext: string; kind: 'image' | 'video' | 'audio' }> = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/jpg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'image/gif': { ext: 'gif', kind: 'image' },
  'image/avif': { ext: 'avif', kind: 'image' },
  'image/bmp': { ext: 'bmp', kind: 'image' },
  'image/heic': { ext: 'heic', kind: 'image' },
  'image/heif': { ext: 'heif', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
  'video/quicktime': { ext: 'mov', kind: 'video' },
  'video/x-matroska': { ext: 'mkv', kind: 'video' },
  'video/x-msvideo': { ext: 'avi', kind: 'video' },
  'video/avi': { ext: 'avi', kind: 'video' },
  'video/3gpp': { ext: '3gp', kind: 'video' },
  'video/3gpp2': { ext: '3gp', kind: 'video' },
  'video/x-m4v': { ext: 'm4v', kind: 'video' },
  'video/ogg': { ext: 'ogv', kind: 'video' },
  'video/mpeg': { ext: 'mpg', kind: 'video' },
  'audio/mpeg': { ext: 'mp3', kind: 'audio' },
  'audio/mp3': { ext: 'mp3', kind: 'audio' },
  'audio/mp4': { ext: 'm4a', kind: 'audio' },
  'audio/x-m4a': { ext: 'm4a', kind: 'audio' },
  'audio/aac': { ext: 'aac', kind: 'audio' },
  'audio/wav': { ext: 'wav', kind: 'audio' },
  'audio/x-wav': { ext: 'wav', kind: 'audio' },
  'audio/ogg': { ext: 'ogg', kind: 'audio' },
  'audio/opus': { ext: 'opus', kind: 'audio' },
  'audio/webm': { ext: 'webm', kind: 'audio' },
};

const EXT_TO_MEDIA: Record<string, { ext: string; kind: 'image' | 'video' | 'audio'; mime: string }> = {
  jpg: { ext: 'jpg', kind: 'image', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', kind: 'image', mime: 'image/jpeg' },
  png: { ext: 'png', kind: 'image', mime: 'image/png' },
  webp: { ext: 'webp', kind: 'image', mime: 'image/webp' },
  gif: { ext: 'gif', kind: 'image', mime: 'image/gif' },
  avif: { ext: 'avif', kind: 'image', mime: 'image/avif' },
  bmp: { ext: 'bmp', kind: 'image', mime: 'image/bmp' },
  heic: { ext: 'heic', kind: 'image', mime: 'image/heic' },
  heif: { ext: 'heif', kind: 'image', mime: 'image/heif' },
  mp4: { ext: 'mp4', kind: 'video', mime: 'video/mp4' },
  webm: { ext: 'webm', kind: 'video', mime: 'video/webm' },
  mov: { ext: 'mov', kind: 'video', mime: 'video/quicktime' },
  mkv: { ext: 'mkv', kind: 'video', mime: 'video/x-matroska' },
  avi: { ext: 'avi', kind: 'video', mime: 'video/x-msvideo' },
  '3gp': { ext: '3gp', kind: 'video', mime: 'video/3gpp' },
  m4v: { ext: 'm4v', kind: 'video', mime: 'video/x-m4v' },
  ogv: { ext: 'ogv', kind: 'video', mime: 'video/ogg' },
  mpg: { ext: 'mpg', kind: 'video', mime: 'video/mpeg' },
  mp3: { ext: 'mp3', kind: 'audio', mime: 'audio/mpeg' },
  m4a: { ext: 'm4a', kind: 'audio', mime: 'audio/mp4' },
  aac: { ext: 'aac', kind: 'audio', mime: 'audio/aac' },
  wav: { ext: 'wav', kind: 'audio', mime: 'audio/wav' },
  ogg: { ext: 'ogg', kind: 'audio', mime: 'audio/ogg' },
  opus: { ext: 'opus', kind: 'audio', mime: 'audio/opus' },
};

const MEDIA_EXT_REGEX =
  /^[a-f0-9-]+\.(jpg|jpeg|png|webp|gif|avif|bmp|heic|heif|mp4|webm|mov|mkv|avi|3gp|m4v|ogv|mpg|mp3|m4a|aac|wav|ogg|opus)$/i;

function resolveUploadSpec(rawMime: string, rawFileName: string) {
  const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
  if (ALLOWED_MEDIA_MIME[cleanMime]) {
    return { ...ALLOWED_MEDIA_MIME[cleanMime], mime: cleanMime };
  }
  const extMatch = rawFileName.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (extMatch && EXT_TO_MEDIA[extMatch[1]]) {
    return EXT_TO_MEDIA[extMatch[1]];
  }
  if (cleanMime.startsWith('video/')) {
    return { ext: 'mp4', kind: 'video' as const, mime: cleanMime };
  }
  if (cleanMime.startsWith('audio/')) {
    return { ext: 'webm', kind: 'audio' as const, mime: cleanMime };
  }
  if (cleanMime.startsWith('image/')) {
    return { ext: 'jpg', kind: 'image' as const, mime: cleanMime };
  }
  return null;
}

function parseMusicLink(rawUrl: string): {
  source: 'youtube' | 'tiktok';
  embedId: string;
  canonicalUrl: string;
} | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();

  // YouTube allowlist
  if (
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com'
  ) {
    let vid = '';
    if (host === 'youtu.be') {
      vid = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (parsed.pathname.startsWith('/shorts/')) {
      vid = parsed.pathname.split('/')[2] || '';
    } else if (parsed.pathname.startsWith('/embed/')) {
      vid = parsed.pathname.split('/')[2] || '';
    } else {
      vid = parsed.searchParams.get('v') || '';
    }
    if (/^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
      return {
        source: 'youtube',
        embedId: vid,
        canonicalUrl: `https://www.youtube.com/watch?v=${vid}`,
      };
    }
  }

  // TikTok allowlist
  if (
    host === 'tiktok.com' ||
    host === 'www.tiktok.com' ||
    host === 'm.tiktok.com' ||
    host === 'vm.tiktok.com' ||
    host === 'vt.tiktok.com'
  ) {
    const m = parsed.pathname.match(/\/video\/(\d{6,25})/);
    return {
      source: 'tiktok',
      embedId: m ? m[1] : '',
      canonicalUrl: parsed.toString(),
    };
  }
  return null;
}

function validateBlockScope(raw: unknown): BlockScope {
  if (raw === 'mp' || raw === 'posts' || raw === 'all') return raw;
  return 'all';
}

export function registerRoutes(api: Router): void {
  // Public status / config endpoint (safe non-secret settings)
  api.get('/meta', (_req, res) => {
    const setupCode = getSetupCodeFromEnv();
    res.json({
      appName: db.settings.appName,
      slogan: db.settings.slogan,
      allowPublicRegistration: db.settings.allowPublicRegistration,
      minAgeYears: db.settings.minAgeYears,
      maxImageMB: db.settings.maxImageMB,
      maxVideoMB: db.settings.maxVideoMB,
      maintenanceMode: db.settings.maintenanceMode,
      adminSetupAvailable: canAdminSetupBeClaimed(),
      requiresSetupCode: Boolean(setupCode),
      emailDeliveryConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
      totalUsersCount: db.users.filter((u) => !u.suspended).length,
    });
  });

  // ---------------------------------------------------------------------------
  // AUTHENTICATION
  // ---------------------------------------------------------------------------
  api.post('/auth/register', rateLimit(15, 60_000, 'register'), (req, res) => {
    if (!db.settings.allowPublicRegistration) {
      return res.status(403).json({ error: 'Public registration is currently closed.' });
    }
    const { phone, password, confirmPassword, fullName, preferredLang } = req.body ?? {};
    const cleanPhone = typeof phone === 'string' ? normalizePhone(phone) : '';
    const lang: Language = preferredLang === 'mg' || preferredLang === 'en' ? preferredLang : 'fr';

    if (!cleanPhone) {
      return res
        .status(400)
        .json({ error: 'Veuillez entrer un numéro de téléphone valide (ex: 034 12 345 67 ou +261341234567).' });
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    }
    if (typeof confirmPassword === 'string' && confirmPassword.length > 0 && password !== confirmPassword) {
      return res.status(400).json({ error: 'Les mots de passe ne correspondent pas.' });
    }
    if (db.users.some((u) => u.phone && normalizePhone(u.phone) === cleanPhone)) {
      return res.status(409).json({ error: 'Ce numéro de téléphone est déjà utilisé.' });
    }

    const tail = cleanPhone.replace(/\D/g, '').slice(-4) || '0000';
    let username = `vibe_${tail}`;
    let attempt = 0;
    while (db.users.some((u) => u.username === username) && attempt < 20) {
      username = `vibe_${tail}${crypto.randomInt(10, 99)}`;
      attempt += 1;
    }
    const cleanName =
      typeof fullName === 'string' && fullName.trim().length >= 2
        ? fullName.trim().slice(0, 80)
        : `Vibe Mada ${tail}`;

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    const user: DBUser = {
      id: generateId(),
      fullName: cleanName,
      username,
      phone: cleanPhone,
      authProvider: 'phone',
      facebookId: null,
      passwordHash: hash,
      passwordSalt: salt,
      bio: '',
      avatarUrl: '',
      coverUrl: DEFAULT_COVER,
      isPrivate: false,
      role: 'user',
      emailVerified: true,
      suspended: false,
      restrictedUntil: null,
      preferredLang: lang,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
    };
    db.users.push(user);
    saveDb(true);

    const token = createSession(user.id, String(req.headers['user-agent'] || ''));
    res.status(201).json({
      token,
      user: toPrivateUser(user),
      ...getUnreadCounts(user.id),
      adminSetupAvailable: canAdminSetupBeClaimed(),
      requiresSetupCode: Boolean(getSetupCodeFromEnv()),
    });
  });

  api.get('/auth/check-username', rateLimit(60, 60_000, 'check-username'), (req, res) => {
    const raw = typeof req.query.username === 'string' ? req.query.username : '';
    const clean = normalizeUsername(raw);
    if (!/^[a-z0-9._]{3,30}$/.test(clean)) {
      return res.json({ available: false, valid: false });
    }
    const exists = db.users.some((u) => u.username === clean);
    return res.json({ available: !exists, valid: true, username: clean });
  });

  api.post('/auth/login', rateLimit(20, 60_000, 'login'), (req, res) => {
    const { identifier, password } = req.body ?? {};
    if (typeof identifier !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Numéro de téléphone et mot de passe requis.' });
    }
    const raw = identifier.trim();
    const normalizedPhone = normalizePhone(raw);
    const needle = raw.toLowerCase();
    const user = db.users.find(
      (u) =>
        (normalizedPhone && u.phone && normalizePhone(u.phone) === normalizedPhone) ||
        u.username === needle ||
        (u.email && u.email === needle),
    );
    if (!user || user.authProvider === 'facebook' || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return res.status(401).json({ error: 'Numéro de téléphone ou mot de passe incorrect.' });
    }
    if (user.suspended) {
      return res.status(403).json({
        error: user.suspendedReason
          ? `Account suspended: ${user.suspendedReason}`
          : 'Your account has been suspended.',
      });
    }
    user.lastSeenAt = new Date().toISOString();
    saveDb();
    const token = createSession(user.id, String(req.headers['user-agent'] || ''));
    res.json({
      token,
      user: toPrivateUser(user),
      ...getUnreadCounts(user.id),
      adminSetupAvailable: canAdminSetupBeClaimed(),
      requiresSetupCode: Boolean(getSetupCodeFromEnv()),
    });
  });

  api.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionTokenHash) {
      db.sessions = db.sessions.filter((s) => s.tokenHash !== req.sessionTokenHash);
      saveDb();
    }
    res.json({ ok: true });
  });

  api.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({
      user: toPrivateUser(user),
      ...getUnreadCounts(user.id),
      adminSetupAvailable: canAdminSetupBeClaimed(),
      requiresSetupCode: Boolean(getSetupCodeFromEnv()),
    });
  });

  api.post('/auth/request-verification', requireAuth, rateLimit(5, 60_000, 'req-verify'), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.emailVerified) return res.json({ alreadyVerified: true });
    const code = crypto.randomInt(100000, 999999).toString();
    user.verificationTokenHash = hashToken(code);
    saveDb();
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    res.json({
      sent: true,
      smtpConfigured,
      previewVerificationCode: smtpConfigured ? undefined : code,
    });
  });

  api.post('/auth/verify-email', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!code || !user.verificationTokenHash) {
      return res.status(400).json({ error: 'Verification code is required.' });
    }
    if (!safeEqualString(hashToken(code), user.verificationTokenHash)) {
      return res.status(400).json({ error: 'Invalid verification code.' });
    }
    user.emailVerified = true;
    user.verificationTokenHash = null;
    user.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ user: toPrivateUser(user) });
  });

  api.post('/auth/forgot-password', rateLimit(10, 60_000, 'forgot-pw'), (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const user = db.users.find((u) => u.email === email);
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    if (user) {
      const code = crypto.randomBytes(16).toString('hex');
      user.resetTokenHash = hashToken(code);
      user.resetTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      saveDb();
    }
    res.json({
      ok: true,
      smtpConfigured,
      message: smtpConfigured
        ? 'If an account matches that email, a password reset link has been sent.'
        : 'Password reset emails require SMTP configuration (SMTP_HOST / SMTP_USER / SMTP_PASS). Contact your administrator or change your password while signed in.',
    });
  });

  api.post('/auth/reset-password', rateLimit(10, 60_000, 'reset-pw'), (req, res) => {
    const { email, code, newPassword } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const user = db.users.find((u) => u.email === cleanEmail);
    if (!user || !user.resetTokenHash || !user.resetTokenExpiresAt) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }
    if (new Date(user.resetTokenExpiresAt).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Reset token has expired.' });
    }
    if (!safeEqualString(hashToken(cleanCode), user.resetTokenHash)) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }
    const { hash, salt } = hashPassword(newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    user.resetTokenHash = null;
    user.resetTokenExpiresAt = null;
    user.updatedAt = new Date().toISOString();
    db.sessions = db.sessions.filter((s) => s.userId !== user.id);
    saveDb(true);
    res.json({ ok: true });
  });

  api.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, user.passwordSalt, user.passwordHash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const { hash, salt } = hashPassword(newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    user.updatedAt = new Date().toISOString();
    saveDb(true);
    res.json({ ok: true });
  });

  // One-time admin claim or env ADMIN_SETUP_CODE protected admin promotion
  api.post('/auth/claim-admin', requireAuth, rateLimit(10, 60_000, 'claim-admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.role === 'admin') {
      return res.json({ user: toPrivateUser(user) });
    }
    const envCode = getSetupCodeFromEnv();
    const providedCode = typeof req.body?.setupCode === 'string' ? req.body.setupCode.trim() : '';

    if (envCode) {
      if (!providedCode || !safeEqualString(providedCode, envCode)) {
        return res.status(403).json({ error: 'Invalid administrator setup code.' });
      }
    } else if (!canAdminSetupBeClaimed()) {
      return res.status(403).json({
        error: 'An administrator account has already been claimed. Set ADMIN_SETUP_CODE on the server to assign additional admins.',
      });
    }

    user.role = 'admin';
    user.updatedAt = new Date().toISOString();
    db.settings.adminClaimed = true;
    db.settings.updatedAt = user.updatedAt;
    addAdminLog(user.id, 'ADMIN_CLAIMED', 'user', user.id, `Admin role granted to @${user.username}`);
    saveDb(true);
    res.json({ user: toPrivateUser(user) });
  });

  // User data export (privacy & GDPR)
  api.get('/auth/export', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const payload = {
      exportedAt: new Date().toISOString(),
      account: toPrivateUser(user),
      posts: db.posts.filter((p) => p.authorId === user.id),
      videos: db.videos.filter((v) => v.authorId === user.id),
      stories: db.stories.filter((s) => s.authorId === user.id),
      comments: db.comments.filter((c) => c.authorId === user.id),
      friendsCount: getFriendIds(user.id).length,
      savedPostIds: db.savedPosts.filter((s) => s.userId === user.id).map((s) => s.postId),
      notifications: db.notifications.filter((n) => n.userId === user.id),
    };
    res.json(payload);
  });

  // Delete own account
  api.delete('/auth/account', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (user.authProvider === 'facebook') {
      if (password !== 'DELETE' && password !== 'SUPPRIMER') {
        return res.status(400).json({ error: 'Type DELETE or SUPPRIMER to confirm.' });
      }
    } else if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return res.status(400).json({ error: 'Password confirmation failed.' });
    }
    const uid = user.id;
    db.users = db.users.filter((u) => u.id !== uid);
    db.sessions = db.sessions.filter((s) => s.userId !== uid);
    db.posts = db.posts.filter((p) => p.authorId !== uid);
    db.videos = db.videos.filter((v) => v.authorId !== uid);
    db.stories = db.stories.filter((s) => s.authorId !== uid);
    db.comments = db.comments.filter((c) => c.authorId !== uid);
    db.likes = db.likes.filter((l) => l.userId !== uid);
    db.friends = db.friends.filter((f) => f.userA !== uid && f.userB !== uid);
    db.friendRequests = db.friendRequests.filter((r) => r.fromUserId !== uid && r.toUserId !== uid);
    db.follows = db.follows.filter((f) => f.followerId !== uid && f.followingId !== uid);
    db.blocks = db.blocks.filter((b) => b.blockerId !== uid && b.blockedId !== uid);
    db.savedPosts = db.savedPosts.filter((s) => s.userId !== uid);
    db.notifications = db.notifications.filter((n) => n.userId !== uid && n.actorId !== uid);
    const removedChatIds = new Set(db.chats.filter((c) => c.participants.includes(uid)).map((c) => c.id));
    db.chats = db.chats.filter((c) => !removedChatIds.has(c.id));
    db.messages = db.messages.filter((m) => !removedChatIds.has(m.chatId));
    saveDb(true);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // REAL-TIME SSE STREAM
  // ---------------------------------------------------------------------------
  api.get('/events', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const cleanup = registerSSEClient(user.id, res);
    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        data: { userId: user.id, onlineUsers: Array.from(getOnlineUserIds()) },
      })}\n\n`,
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      cleanup();
    });
  });

  // ---------------------------------------------------------------------------
  // MEDIA UPLOAD & SAFE SERVING
  // ---------------------------------------------------------------------------
  // Streaming raw binary upload (zero base64 bloat, no video size restrictions, original image quality)
  api.post('/upload/raw', requireAuth, rateLimit(60, 60_000, 'upload-raw'), (req: AuthedRequest, res) => {
    const rawMime = String(req.headers['content-type'] || 'application/octet-stream');
    let rawName = '';
    try {
      rawName = decodeURIComponent(String(req.headers['x-file-name'] || ''));
    } catch {
      rawName = '';
    }
    const spec = resolveUploadSpec(rawMime, rawName);
    if (!spec) {
      return res.status(400).json({ error: 'Format non pris en charge.' });
    }
    if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const fileName = `${generateId()}.${spec.ext}`;
    const targetPath = path.resolve(UPLOADS_DIR, fileName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid upload path.' });
    }

    let sizeBytes = 0;
    let responded = false;
    const writeStream = fs.createWriteStream(targetPath);

    const fail = (status: number, message: string) => {
      if (responded) return;
      responded = true;
      writeStream.destroy();
      fs.unlink(targetPath, () => {});
      res.status(status).json({ error: message });
    };

    req.on('data', (chunk: Buffer) => {
      sizeBytes += chunk.length;
    });
    req.on('aborted', () => fail(400, 'Upload aborted.'));
    req.on('error', () => fail(500, 'Upload stream failed.'));
    writeStream.on('error', () => fail(500, 'Failed to save uploaded media.'));
    writeStream.on('finish', () => {
      if (responded) return;
      if (sizeBytes === 0) {
        fail(400, 'Uploaded file is empty.');
        return;
      }
      responded = true;
      res.status(201).json({
        url: `/api/media/${fileName}`,
        mediaType: spec.kind,
        mimeType: spec.mime,
        sizeBytes,
      });
    });

    req.pipe(writeStream);
  });

  api.post('/upload', requireAuth, rateLimit(40, 60_000, 'upload'), (req: AuthedRequest, res) => {
    const { dataUrl, mimeType, fileName: rawName } = req.body ?? {};
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      return res.status(400).json({ error: 'Invalid media payload.' });
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return res.status(400).json({ error: 'Malformed data URL.' });
    const header = dataUrl.slice(5, commaIdx);
    const detectedMime = (mimeType && typeof mimeType === 'string' ? mimeType : header.split(';')[0]).toLowerCase();
    const spec = resolveUploadSpec(detectedMime, typeof rawName === 'string' ? rawName : '');
    if (!spec) {
      return res.status(400).json({ error: 'Unsupported file type.' });
    }
    const base64 = dataUrl.slice(commaIdx + 1);
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0) {
      return res.status(400).json({ error: 'Uploaded file is empty.' });
    }

    if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const fileName = `${generateId()}.${spec.ext}`;
    const targetPath = path.resolve(UPLOADS_DIR, fileName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid upload path.' });
    }
    fs.writeFileSync(targetPath, buffer);
    res.status(201).json({
      url: `/api/media/${fileName}`,
      mediaType: spec.kind,
      mimeType: spec.mime,
      sizeBytes: buffer.length,
    });
  });

  api.get('/media/:filename', (req, res) => {
    const raw = String(req.params.filename || '');
    if (!MEDIA_EXT_REGEX.test(raw)) {
      return res.status(400).json({ error: 'Invalid media filename.' });
    }
    const resolved = path.resolve(UPLOADS_DIR, raw);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'Media not found.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(resolved);
  });

  // ---------------------------------------------------------------------------
  // USERS & PROFILES
  // ---------------------------------------------------------------------------
  api.get('/users/suggested', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const myFriends = new Set(getFriendIds(me.id));
    const list = db.users
      .filter((u) => u.id !== me.id && !u.suspended && !isBlockedBetween(me.id, u.id) && !myFriends.has(u.id))
      .slice(0, 18)
      .map((u) => toPublicUser(u, me.id))
      .sort((a, b) => (b.mutualFriendsCount ?? 0) - (a.mutualFriendsCount ?? 0));
    res.json({ users: list });
  });

  api.get('/users/me/blocks', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const blocked = db.blocks
      .filter((b) => b.blockerId === me.id)
      .map((b) => {
        const u = db.users.find((item) => item.id === b.blockedId);
        if (!u) return null;
        return {
          ...toPublicUser(u, me.id),
          blockScope: (b.scope || 'all') as BlockScope,
        };
      })
      .filter((u): u is NonNullable<typeof u> => Boolean(u));
    res.json({ users: blocked });
  });

  api.patch('/users/me', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { fullName, bio, avatarUrl, coverUrl, isPrivate, preferredLang } = req.body ?? {};
    if (typeof fullName === 'string' && fullName.trim().length >= 2) {
      me.fullName = fullName.trim().slice(0, 80);
    }
    if (typeof bio === 'string') {
      me.bio = bio.trim().slice(0, 300);
    }
    if (typeof avatarUrl === 'string' && (avatarUrl === '' || isValidSafeUrl(avatarUrl))) {
      me.avatarUrl = avatarUrl.trim();
    }
    if (typeof coverUrl === 'string' && (coverUrl === '' || isValidSafeUrl(coverUrl))) {
      me.coverUrl = coverUrl.trim() || DEFAULT_COVER;
    }
    if (typeof isPrivate === 'boolean') {
      me.isPrivate = isPrivate;
    }
    if (preferredLang === 'fr' || preferredLang === 'mg' || preferredLang === 'en') {
      me.preferredLang = preferredLang;
    }
    me.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ user: toPrivateUser(me) });
  });

  api.get('/users/:idOrUsername', optionalAuth, (req: AuthedRequest, res) => {
    const needle = String(req.params.idOrUsername).toLowerCase();
    const target = db.users.find((u) => u.id === req.params.idOrUsername || u.username === needle);
    if (!target || target.suspended) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (req.user && getBlockScope(target.id, req.user.id) === 'all') {
      return res.status(404).json({ error: 'User not found.' });
    }
    const viewerIsOwner = req.user?.id === target.id;
    const viewerIsAdmin = req.user?.role === 'admin';
    const canViewDetails =
      viewerIsOwner || viewerIsAdmin || !target.isPrivate || Boolean(req.user && areFriends(req.user.id, target.id));

    res.json({
      user: toPublicUser(target, req.user?.id),
      canViewContent: canViewDetails && !(req.user && isBlockedForScope(req.user.id, target.id, 'posts')),
    });
  });

  api.get('/users/:id/friends', optionalAuth, (req: AuthedRequest, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.isPrivate && req.user?.id !== target.id && req.user?.role !== 'admin') {
      if (!req.user || !areFriends(req.user.id, target.id)) {
        return res.status(403).json({ error: 'This profile is private.' });
      }
    }
    const list = getFriendIds(target.id)
      .map((fid) => db.users.find((u) => u.id === fid))
      .filter((u): u is DBUser => Boolean(u && !u.suspended))
      .map((u) => toPublicUser(u, req.user?.id));
    res.json({ users: list });
  });

  api.get('/users/:id/followers', optionalAuth, (req: AuthedRequest, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.isPrivate && req.user?.id !== target.id && req.user?.role !== 'admin') {
      if (!req.user || !areFriends(req.user.id, target.id)) {
        return res.status(403).json({ error: 'This profile is private.' });
      }
    }
    const list = db.follows
      .filter((f) => f.followingId === target.id)
      .map((f) => db.users.find((u) => u.id === f.followerId))
      .filter((u): u is DBUser => Boolean(u && !u.suspended))
      .map((u) => toPublicUser(u, req.user?.id));
    res.json({ users: list });
  });

  api.get('/users/:id/following', optionalAuth, (req: AuthedRequest, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.isPrivate && req.user?.id !== target.id && req.user?.role !== 'admin') {
      if (!req.user || !areFriends(req.user.id, target.id)) {
        return res.status(403).json({ error: 'This profile is private.' });
      }
    }
    const list = db.follows
      .filter((f) => f.followerId === target.id)
      .map((f) => db.users.find((u) => u.id === f.followingId))
      .filter((u): u is DBUser => Boolean(u && !u.suspended))
      .map((u) => toPublicUser(u, req.user?.id));
    res.json({ users: list });
  });

  api.post('/users/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const targetId = String(req.params.id);
    if (targetId === me.id) return res.status(400).json({ error: 'Cannot block yourself.' });
    const target = db.users.find((u) => u.id === targetId);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const scope = validateBlockScope(req.body?.scope);
    const existing = db.blocks.find((b) => b.blockerId === me.id && b.blockedId === targetId);
    if (existing) {
      existing.scope = scope;
    } else {
      db.blocks.push({
        id: generateId(),
        blockerId: me.id,
        blockedId: targetId,
        scope,
        createdAt: new Date().toISOString(),
      });
    }

    // Only sever friendships/follows when blocking everything ('all')
    if (scope === 'all') {
      const [a, b] = me.id < targetId ? [me.id, targetId] : [targetId, me.id];
      db.friends = db.friends.filter((f) => !(f.userA === a && f.userB === b));
      db.follows = db.follows.filter(
        (f) => !((f.followerId === me.id && f.followingId === targetId) || (f.followerId === targetId && f.followingId === me.id)),
      );
      db.friendRequests = db.friendRequests.filter(
        (r) =>
          !(
            (r.fromUserId === me.id && r.toUserId === targetId) ||
            (r.fromUserId === targetId && r.toUserId === me.id)
          ),
      );
    }
    saveDb();
    res.json({ blocked: true, scope });
  });

  api.delete('/users/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const targetId = String(req.params.id);
    db.blocks = db.blocks.filter((b) => !(b.blockerId === me.id && b.blockedId === targetId));
    saveDb();
    res.json({ blocked: false });
  });

  // ---------------------------------------------------------------------------
  // POSTS & FEED
  // ---------------------------------------------------------------------------
  api.get('/posts', optionalAuth, (req: AuthedRequest, res) => {
    const viewer = req.user;
    const limit = Math.min(Math.max(Number(req.query.limit) || 15, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const authorId = typeof req.query.authorId === 'string' ? req.query.authorId : '';
    const hashtag = typeof req.query.hashtag === 'string' ? req.query.hashtag.replace(/^#/, '').toLowerCase() : '';
    const savedOnly = req.query.saved === '1';

    let savedIds: Set<string> | null = null;
    if (savedOnly) {
      if (!viewer) return res.status(401).json({ error: 'Authentication required.' });
      savedIds = new Set(db.savedPosts.filter((s) => s.userId === viewer.id).map((s) => s.postId));
    }

    const filtered = db.posts
      .filter((p) => {
        if (authorId && p.authorId !== authorId) return false;
        if (hashtag && !p.hashtags.includes(hashtag)) return false;
        if (savedIds && !savedIds.has(p.id)) return false;
        const owner = db.users.find((u) => u.id === p.authorId);
        if (!owner) return false;
        return canViewUserContent(viewer?.id, viewer?.role, owner, p.visibility);
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const slice = filtered.slice(offset, offset + limit).map((p) => enrichPost(p, viewer?.id));
    res.json({
      posts: slice,
      total: filtered.length,
      hasMore: offset + limit < filtered.length,
    });
  });

  api.get('/posts/:id', optionalAuth, (req: AuthedRequest, res) => {
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication not found.' });
    const owner = db.users.find((u) => u.id === post.authorId);
    if (!owner || !canViewUserContent(req.user?.id, req.user?.role, owner, post.visibility)) {
      return res.status(403).json({ error: 'You do not have permission to view this publication.' });
    }
    res.json({ post: enrichPost(post, req.user?.id) });
  });

  api.post('/posts', requireAuth, rateLimit(30, 60_000, 'create-post'), (req: AuthedRequest, res) => {
    const me = req.user!;
    if (isUserRestricted(me)) {
      return res.status(403).json({ error: 'Your account is temporarily restricted from posting.' });
    }
    const { text, mediaUrls, mediaType, visibility } = req.body ?? {};
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 3000) : '';
    const urls = Array.isArray(mediaUrls)
      ? mediaUrls.filter((u): u is string => typeof u === 'string' && isValidSafeUrl(u)).slice(0, 10)
      : [];

    if (!cleanText && urls.length === 0) {
      return res.status(400).json({ error: 'Publication must include text or media.' });
    }

    let type: DBPost['type'] = 'text';
    if (urls.length > 0) {
      if (mediaType === 'video' || /\.(mp4|webm|mov|mkv|avi|3gp|m4v|ogv|mpg)$/i.test(urls[0])) {
        type = 'video';
      } else if (urls.length > 1) {
        type = 'photos';
      } else {
        type = 'photo';
      }
    }

    const now = new Date().toISOString();
    const post: DBPost = {
      id: generateId(),
      authorId: me.id,
      type,
      text: cleanText,
      mediaUrls: urls,
      hashtags: extractHashtags(cleanText),
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      visibility: validateVisibility(visibility),
      createdAt: now,
      updatedAt: now,
    };
    db.posts.unshift(post);
    saveDb();

    const enriched = enrichPost(post, me.id);
    if (post.visibility === 'public' && !me.isPrivate) {
      emitBroadcast({ type: 'post:new', data: { postId: post.id, authorId: me.id } });
    }
    res.status(201).json({ post: enriched });
  });

  api.patch('/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication not found.' });
    if (post.authorId !== me.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'You cannot edit this publication.' });
    }
    const { text, visibility } = req.body ?? {};
    if (typeof text === 'string') {
      post.text = text.trim().slice(0, 3000);
      post.hashtags = extractHashtags(post.text);
    }
    if (visibility) {
      post.visibility = validateVisibility(visibility);
    }
    post.updatedAt = new Date().toISOString();
    saveDb();
    emitBroadcast({ type: 'post:update', data: { postId: post.id } });
    res.json({ post: enrichPost(post, me.id) });
  });

  api.delete('/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication not found.' });
    if (post.authorId !== me.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'You cannot delete this publication.' });
    }
    db.posts = db.posts.filter((p) => p.id !== post.id);
    db.comments = db.comments.filter((c) => !(c.targetType === 'post' && c.targetId === post.id));
    db.likes = db.likes.filter((l) => !(l.targetType === 'post' && l.targetId === post.id));
    db.savedPosts = db.savedPosts.filter((s) => s.postId !== post.id);
    if (me.role === 'admin' && post.authorId !== me.id) {
      addAdminLog(me.id, 'DELETE_POST', 'post', post.id, 'Removed publication during moderation');
    }
    saveDb();
    emitBroadcast({ type: 'post:delete', data: { postId: post.id } });
    res.json({ ok: true });
  });

  api.post('/posts/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication not found.' });
    const owner = db.users.find((u) => u.id === post.authorId);
    if (!owner || !canViewUserContent(me.id, me.role, owner, post.visibility)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const ALLOWED_REACTIONS = new Set(['❤️', '👍', '😂', '😮', '😢', '😡', '🔥']);
    const rawReaction = typeof req.body?.reaction === 'string' ? req.body.reaction.trim() : '';
    const requestedReaction = ALLOWED_REACTIONS.has(rawReaction) ? rawReaction : null;

    const existingIdx = db.likes.findIndex(
      (l) => l.userId === me.id && l.targetType === 'post' && l.targetId === post.id,
    );
    let liked = false;
    let myReaction: string | null = null;

    if (existingIdx >= 0) {
      const existing = db.likes[existingIdx];
      const existingEmoji = existing.reaction || '❤️';
      if (requestedReaction && requestedReaction !== existingEmoji) {
        // Switch reaction without removing like
        existing.reaction = requestedReaction;
        liked = true;
        myReaction = requestedReaction;
      } else {
        // Toggle off
        db.likes.splice(existingIdx, 1);
        post.likesCount = Math.max(0, post.likesCount - 1);
      }
    } else {
      const emoji = requestedReaction || '❤️';
      db.likes.push({
        id: generateId(),
        userId: me.id,
        targetType: 'post',
        targetId: post.id,
        reaction: emoji,
        createdAt: new Date().toISOString(),
      });
      post.likesCount += 1;
      liked = true;
      myReaction = emoji;
      createNotification({
        userId: post.authorId,
        actorId: me.id,
        type: 'like',
        targetId: post.id,
        targetType: 'post',
        message: `${me.fullName} ${emoji}`,
      });
    }

    const reactionCounts: Record<string, number> = {};
    for (const l of db.likes) {
      if (l.targetType === 'post' && l.targetId === post.id) {
        const e = l.reaction || '❤️';
        reactionCounts[e] = (reactionCounts[e] || 0) + 1;
      }
    }

    saveDb();
    emitBroadcast({ type: 'post:update', data: { postId: post.id, likesCount: post.likesCount, reactionCounts } });
    res.json({ liked, myReaction, likesCount: post.likesCount, reactionCounts });
  });

  api.post('/posts/:id/save', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication not found.' });
    const existingIdx = db.savedPosts.findIndex((s) => s.userId === me.id && s.postId === post.id);
    let saved = false;
    if (existingIdx >= 0) {
      db.savedPosts.splice(existingIdx, 1);
    } else {
      db.savedPosts.push({ id: generateId(), userId: me.id, postId: post.id, createdAt: new Date().toISOString() });
      saved = true;
    }
    saveDb();
    res.json({ saved });
  });

  api.post('/posts/:id/share', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const original = db.posts.find((p) => p.id === req.params.id);
    if (!original) return res.status(404).json({ error: 'Publication not found.' });
    const owner = db.users.find((u) => u.id === original.authorId);
    if (!owner || !canViewUserContent(me.id, me.role, owner, original.visibility)) {
      return res.status(403).json({ error: 'Cannot share this publication.' });
    }
    const note = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1000) : '';
    const now = new Date().toISOString();
    const sharedPost: DBPost = {
      id: generateId(),
      authorId: me.id,
      type: 'text',
      text: note,
      mediaUrls: [],
      hashtags: extractHashtags(note),
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      visibility: validateVisibility(req.body?.visibility),
      sharedFromPostId: original.id,
      createdAt: now,
      updatedAt: now,
    };
    original.sharesCount += 1;
    db.posts.unshift(sharedPost);
    saveDb();
    emitBroadcast({ type: 'post:new', data: { postId: sharedPost.id, authorId: me.id } });
    res.status(201).json({ post: enrichPost(sharedPost, me.id), sharesCount: original.sharesCount });
  });

  // ---------------------------------------------------------------------------
  // COMMENTS & REPLIES
  // ---------------------------------------------------------------------------
  api.get('/comments/:targetType/:targetId', optionalAuth, (req: AuthedRequest, res) => {
    const targetType = req.params.targetType === 'video' ? 'video' : 'post';
    const targetId = String(req.params.targetId);
    res.json({ comments: buildCommentTree(targetType, targetId, req.user?.id) });
  });

  api.post('/comments/:targetType/:targetId', requireAuth, rateLimit(40, 60_000, 'comment'), (req: AuthedRequest, res) => {
    const me = req.user!;
    if (isUserRestricted(me)) {
      return res.status(403).json({ error: 'Your account is temporarily restricted from commenting.' });
    }
    const targetType = req.params.targetType === 'video' ? 'video' : 'post';
    const targetId = String(req.params.targetId);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1000) : '';
    const imageUrl =
      typeof req.body?.imageUrl === 'string' && isValidSafeUrl(req.body.imageUrl) ? req.body.imageUrl.trim() : null;
    const audioUrl =
      typeof req.body?.audioUrl === 'string' && isValidSafeUrl(req.body.audioUrl) ? req.body.audioUrl.trim() : null;
    const audioDuration =
      typeof req.body?.audioDuration === 'number' && Number.isFinite(req.body.audioDuration)
        ? Math.max(0, Math.min(600, Math.round(req.body.audioDuration)))
        : null;
    const parentCommentId = typeof req.body?.parentCommentId === 'string' ? req.body.parentCommentId : null;
    if (!text && !imageUrl && !audioUrl) {
      return res.status(400).json({ error: 'Comment text, photo, or voice note is required.' });
    }

    let ownerId = '';
    if (targetType === 'post') {
      const post = db.posts.find((p) => p.id === targetId);
      if (!post) return res.status(404).json({ error: 'Post not found.' });
      if (isBlockedForScope(me.id, post.authorId, 'posts')) {
        return res.status(403).json({ error: 'Comments are blocked on this publication.' });
      }
      post.commentsCount += 1;
      ownerId = post.authorId;
    } else {
      const video = db.videos.find((v) => v.id === targetId);
      if (!video) return res.status(404).json({ error: 'Video not found.' });
      if (isBlockedForScope(me.id, video.authorId, 'posts')) {
        return res.status(403).json({ error: 'Comments are blocked on this video.' });
      }
      video.commentsCount += 1;
      ownerId = video.authorId;
    }

    const now = new Date().toISOString();
    const comment: DBComment = {
      id: generateId(),
      targetType,
      targetId,
      authorId: me.id,
      parentCommentId,
      text,
      imageUrl,
      audioUrl,
      audioDuration,
      likesCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    db.comments.push(comment);

    if (parentCommentId) {
      const parent = db.comments.find((c) => c.id === parentCommentId);
      if (parent && parent.authorId !== me.id) {
        createNotification({
          userId: parent.authorId,
          actorId: me.id,
          type: 'reply',
          targetId,
          targetType,
          message: `${me.fullName} replied to your comment.`,
        });
      }
    } else if (ownerId) {
      createNotification({
        userId: ownerId,
        actorId: me.id,
        type: 'comment',
        targetId,
        targetType,
        message: `${me.fullName} commented on your ${targetType}.`,
      });
    }

    saveDb();
    emitBroadcast({ type: targetType === 'post' ? 'post:update' : 'video:update', data: { targetId } });
    res.status(201).json({
      comment: {
        ...comment,
        author: toPublicUser(me, me.id),
        likedByMe: false,
        replies: [],
      },
    });
  });

  api.delete('/comments/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const comment = db.comments.find((c) => c.id === req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found.' });
    if (comment.authorId !== me.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'You cannot delete this comment.' });
    }
    const removedIds = new Set([comment.id]);
    for (const c of db.comments) {
      if (c.parentCommentId === comment.id) removedIds.add(c.id);
    }
    db.comments = db.comments.filter((c) => !removedIds.has(c.id));
    if (comment.targetType === 'post') {
      const post = db.posts.find((p) => p.id === comment.targetId);
      if (post) post.commentsCount = Math.max(0, post.commentsCount - removedIds.size);
    } else {
      const video = db.videos.find((v) => v.id === comment.targetId);
      if (video) video.commentsCount = Math.max(0, video.commentsCount - removedIds.size);
    }
    saveDb();
    res.json({ ok: true });
  });

  api.post('/comments/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const comment = db.comments.find((c) => c.id === req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found.' });
    const idx = db.likes.findIndex((l) => l.userId === me.id && l.targetType === 'comment' && l.targetId === comment.id);
    let liked = false;
    if (idx >= 0) {
      db.likes.splice(idx, 1);
      comment.likesCount = Math.max(0, comment.likesCount - 1);
    } else {
      db.likes.push({ id: generateId(), userId: me.id, targetType: 'comment', targetId: comment.id, createdAt: new Date().toISOString() });
      comment.likesCount += 1;
      liked = true;
    }
    saveDb();
    res.json({ liked, likesCount: comment.likesCount });
  });

  // ---------------------------------------------------------------------------
  // FRIENDS & FOLLOWERS
  // ---------------------------------------------------------------------------
  api.get('/friends', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const friends = getFriendIds(me.id)
      .map((id) => db.users.find((u) => u.id === id))
      .filter((u): u is DBUser => Boolean(u && !u.suspended))
      .map((u) => toPublicUser(u, me.id));
    res.json({ friends });
  });

  api.get('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const incoming = db.friendRequests
      .filter((r) => r.toUserId === me.id && r.status === 'pending')
      .map((r) => ({
        ...r,
        fromUser: (() => {
          const u = db.users.find((item) => item.id === r.fromUserId);
          return u ? toPublicUser(u, me.id) : undefined;
        })(),
      }));
    const outgoing = db.friendRequests
      .filter((r) => r.fromUserId === me.id && r.status === 'pending')
      .map((r) => ({
        ...r,
        toUser: (() => {
          const u = db.users.find((item) => item.id === r.toUserId);
          return u ? toPublicUser(u, me.id) : undefined;
        })(),
      }));
    res.json({ incoming, outgoing });
  });

  api.post('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const toUserId = typeof req.body?.toUserId === 'string' ? req.body.toUserId : '';
    if (!toUserId || toUserId === me.id) return res.status(400).json({ error: 'Invalid recipient.' });
    const target = db.users.find((u) => u.id === toUserId && !u.suspended);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (isBlockedBetween(me.id, toUserId)) {
      return res.status(403).json({ error: 'Cannot send a friend request to this user.' });
    }
    if (areFriends(me.id, toUserId)) {
      return res.status(409).json({ error: 'You are already friends.' });
    }
    const existing = db.friendRequests.find(
      (r) =>
        r.status === 'pending' &&
        ((r.fromUserId === me.id && r.toUserId === toUserId) || (r.fromUserId === toUserId && r.toUserId === me.id)),
    );
    if (existing) {
      return res.status(409).json({ error: 'A friend request already exists.' });
    }
    const now = new Date().toISOString();
    const request = {
      id: generateId(),
      fromUserId: me.id,
      toUserId,
      status: 'pending' as const,
      createdAt: now,
      updatedAt: now,
    };
    db.friendRequests.unshift(request);
    saveDb();
    createNotification({
      userId: toUserId,
      actorId: me.id,
      type: 'friend_request',
      targetId: request.id,
      targetType: 'friend_request',
      message: `${me.fullName} sent you a friend request.`,
    });
    emitToUser(toUserId, { type: 'friend:update', data: { requestId: request.id } });
    res.status(201).json({ request });
  });

  api.post('/friend-requests/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const request = db.friendRequests.find((r) => r.id === req.params.id);
    if (!request || request.toUserId !== me.id || request.status !== 'pending') {
      return res.status(404).json({ error: 'Friend request not found.' });
    }
    const action = req.body?.action === 'accept' ? 'accept' : 'reject';
    request.status = action === 'accept' ? 'accepted' : 'rejected';
    request.updatedAt = new Date().toISOString();

    if (action === 'accept') {
      const [userA, userB] = request.fromUserId < request.toUserId
        ? [request.fromUserId, request.toUserId]
        : [request.toUserId, request.fromUserId];
      if (!db.friends.some((f) => f.userA === userA && f.userB === userB)) {
        db.friends.push({ id: generateId(), userA, userB, createdAt: request.updatedAt });
      }
      // Accept any pending chat request between these two users
      for (const chat of db.chats) {
        if (chat.participants.includes(userA) && chat.participants.includes(userB) && chat.requestStatus === 'pending') {
          chat.isRequest = false;
          chat.requestStatus = 'accepted';
        }
      }
      createNotification({
        userId: request.fromUserId,
        actorId: me.id,
        type: 'friend_accept',
        targetId: me.id,
        targetType: 'user',
        message: `${me.fullName} accepted your friend request.`,
      });
    }
    saveDb();
    emitToUser(request.fromUserId, { type: 'friend:update', data: { userId: me.id, action } });
    res.json({ ok: true, status: request.status });
  });

  api.delete('/friend-requests/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const request = db.friendRequests.find((r) => r.id === req.params.id);
    if (!request || request.fromUserId !== me.id || request.status !== 'pending') {
      return res.status(404).json({ error: 'Pending request not found.' });
    }
    request.status = 'cancelled';
    request.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ ok: true });
  });

  api.delete('/friends/:userId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const otherId = String(req.params.userId);
    const [a, b] = me.id < otherId ? [me.id, otherId] : [otherId, me.id];
    db.friends = db.friends.filter((f) => !(f.userA === a && f.userB === b));
    saveDb();
    res.json({ ok: true });
  });

  api.post('/follows/:userId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const targetId = String(req.params.userId);
    if (targetId === me.id) return res.status(400).json({ error: 'Cannot follow yourself.' });
    const target = db.users.find((u) => u.id === targetId && !u.suspended);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (getBlockScope(me.id, targetId) === 'all' || getBlockScope(targetId, me.id) === 'all') {
      return res.status(403).json({ error: 'Cannot follow this user.' });
    }
    const now = new Date().toISOString();
    let isMutualFriend = false;
    if (!db.follows.some((f) => f.followerId === me.id && f.followingId === targetId)) {
      db.follows.push({ id: generateId(), followerId: me.id, followingId: targetId, createdAt: now });
      const followsBack = db.follows.some((f) => f.followerId === targetId && f.followingId === me.id);
      if (followsBack) {
        // Mutual follow -> automatically add both users to each other's friends list
        const [userA, userB] = me.id < targetId ? [me.id, targetId] : [targetId, me.id];
        if (!db.friends.some((f) => f.userA === userA && f.userB === userB)) {
          db.friends.push({ id: generateId(), userA, userB, createdAt: now });
        }
        for (const reqItem of db.friendRequests) {
          if (
            reqItem.status === 'pending' &&
            ((reqItem.fromUserId === me.id && reqItem.toUserId === targetId) ||
              (reqItem.fromUserId === targetId && reqItem.toUserId === me.id))
          ) {
            reqItem.status = 'accepted';
            reqItem.updatedAt = now;
          }
        }
        for (const chat of db.chats) {
          if (chat.participants.includes(userA) && chat.participants.includes(userB) && chat.requestStatus === 'pending') {
            chat.isRequest = false;
            chat.requestStatus = 'accepted';
          }
        }
        isMutualFriend = true;
        createNotification({
          userId: targetId,
          actorId: me.id,
          type: 'friend_accept',
          targetId: me.id,
          targetType: 'user',
          message: `Nom: ${me.fullName} — Vous êtes maintenant amis !`,
        });
        emitToUser(targetId, { type: 'friend:update', data: { userId: me.id, action: 'accept' } });
        emitToUser(me.id, { type: 'friend:update', data: { userId: targetId, action: 'accept' } });
      } else {
        createNotification({
          userId: targetId,
          actorId: me.id,
          type: 'follow',
          targetId: me.id,
          targetType: 'user',
          message: `Nom: ${me.fullName}`,
        });
      }
      saveDb();
    } else if (db.follows.some((f) => f.followerId === targetId && f.followingId === me.id)) {
      const [userA, userB] = me.id < targetId ? [me.id, targetId] : [targetId, me.id];
      if (!db.friends.some((f) => f.userA === userA && f.userB === userB)) {
        db.friends.push({ id: generateId(), userA, userB, createdAt: now });
        saveDb();
      }
      isMutualFriend = true;
    }
    res.json({
      following: true,
      isMutualFriend,
      followersCount: db.follows.filter((f) => f.followingId === targetId).length,
    });
  });

  api.delete('/follows/:userId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const targetId = String(req.params.userId);
    db.follows = db.follows.filter((f) => !(f.followerId === me.id && f.followingId === targetId));
    saveDb();
    res.json({ following: false, followersCount: db.follows.filter((f) => f.followingId === targetId).length });
  });

  // ---------------------------------------------------------------------------
  // MESSENGER — REAL-TIME PRIVATE MESSAGING
  // ---------------------------------------------------------------------------
  api.get('/chats', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chats = db.chats
      .filter((c) => c.participants.includes(me.id) && !c.deletedBy[me.id] && c.requestStatus !== 'declined')
      .map((c) => {
        const otherId = c.participants.find((id) => id !== me.id) || me.id;
        const other = db.users.find((u) => u.id === otherId);
        const unreadCount = db.messages.filter(
          (m) => m.chatId === c.id && m.senderId !== me.id && m.status !== 'read',
        ).length;
        return {
          ...c,
          otherUser: other ? toPublicUser(other, me.id) : undefined,
          unreadCount,
        };
      })
      .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
    res.json({ chats });
  });

  api.post('/chats/open', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const recipientId = typeof req.body?.recipientId === 'string' ? req.body.recipientId : '';
    if (!recipientId || recipientId === me.id) return res.status(400).json({ error: 'Invalid recipient.' });
    const other = db.users.find((u) => u.id === recipientId && !u.suspended);
    if (!other) return res.status(404).json({ error: 'User not found.' });
    if (isBlockedForScope(me.id, recipientId, 'mp')) {
      return res.status(403).json({ error: 'Messages privés bloqués entre ces comptes.' });
    }
    const pair: [string, string] = me.id < recipientId ? [me.id, recipientId] : [recipientId, me.id];
    let chat = db.chats.find((c) => c.participants[0] === pair[0] && c.participants[1] === pair[1]);
    if (!chat) {
      const friends = areFriends(me.id, recipientId);
      const now = new Date().toISOString();
      chat = {
        id: generateId(),
        participants: pair,
        isRequest: !friends,
        requestRecipientId: friends ? null : recipientId,
        requestStatus: friends ? 'accepted' : 'pending',
        deletedBy: {},
        lastMessageText: '',
        lastMessageAt: now,
        lastMessageSenderId: null,
        createdAt: now,
        updatedAt: now,
      };
      db.chats.unshift(chat);
      saveDb();
    } else if (chat.deletedBy[me.id]) {
      delete chat.deletedBy[me.id];
      saveDb();
    }
    res.json({
      chat: {
        ...chat,
        otherUser: toPublicUser(other, me.id),
        unreadCount: db.messages.filter((m) => m.chatId === chat!.id && m.senderId !== me.id && m.status !== 'read').length,
      },
    });
  });

  api.get('/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || !chat.participants.includes(me.id)) {
      return res.status(403).json({ error: 'Access denied to this conversation.' });
    }
    const messages = db.messages
      .filter((m) => m.chatId === chat.id)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    res.json({ messages });
  });

  api.post('/chats/:chatId/messages', requireAuth, rateLimit(80, 60_000, 'send-msg'), (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || !chat.participants.includes(me.id)) {
      return res.status(403).json({ error: 'Access denied to this conversation.' });
    }
    const otherId = chat.participants.find((id) => id !== me.id)!;
    if (isBlockedForScope(me.id, otherId, 'mp')) {
      return res.status(403).json({ error: 'Messages privés bloqués avec cet utilisateur.' });
    }
    if (chat.requestStatus === 'declined') {
      return res.status(403).json({ error: 'This message request was declined.' });
    }
    const { text, mediaUrl, mediaType, replyToStoryId } = req.body ?? {};
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 2000) : '';
    const cleanMediaUrl = typeof mediaUrl === 'string' && isValidSafeUrl(mediaUrl) ? mediaUrl : null;
    if (!cleanText && !cleanMediaUrl) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }
    const now = new Date().toISOString();
    const otherOnline = getOnlineUserIds().has(otherId);
    const message = {
      id: generateId(),
      chatId: chat.id,
      senderId: me.id,
      text: cleanText,
      mediaUrl: cleanMediaUrl,
      mediaType: (cleanMediaUrl ? (mediaType === 'video' ? 'video' : 'image') : null) as 'image' | 'video' | null,
      replyToStoryId: typeof replyToStoryId === 'string' ? replyToStoryId : null,
      status: otherOnline ? ('delivered' as const) : ('sent' as const),
      readAt: null,
      createdAt: now,
    };
    db.messages.push(message);
    chat.lastMessageText = cleanText || (message.mediaType === 'video' ? '[Video]' : '[Photo]');
    chat.lastMessageAt = now;
    chat.lastMessageSenderId = me.id;
    chat.updatedAt = now;
    delete chat.deletedBy[me.id];
    delete chat.deletedBy[otherId];
    saveDb();

    emitToUser(otherId, { type: 'message:new', data: { chatId: chat.id, message } });
    emitToUser(me.id, { type: 'message:new', data: { chatId: chat.id, message } });
    createNotification({
      userId: otherId,
      actorId: me.id,
      type: 'message',
      targetId: chat.id,
      targetType: 'chat',
      message: `${me.fullName}: ${chat.lastMessageText.slice(0, 90)}`,
    });

    res.status(201).json({ message });
  });

  api.post('/chats/:chatId/read', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || !chat.participants.includes(me.id)) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const readAt = new Date().toISOString();
    let changed = false;
    for (const m of db.messages) {
      if (m.chatId === chat.id && m.senderId !== me.id && m.status !== 'read') {
        m.status = 'read';
        m.readAt = readAt;
        changed = true;
      }
    }
    if (changed) {
      saveDb();
      const otherId = chat.participants.find((id) => id !== me.id);
      if (otherId) emitToUser(otherId, { type: 'message:read', data: { chatId: chat.id, readAt, readerId: me.id } });
    }
    res.json({ ok: true, readAt });
  });

  api.post('/chats/:chatId/typing', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || !chat.participants.includes(me.id)) return res.status(403).json({ error: 'Access denied.' });
    const otherId = chat.participants.find((id) => id !== me.id);
    if (otherId) {
      emitToUser(otherId, {
        type: 'typing',
        data: { chatId: chat.id, userId: me.id, isTyping: Boolean(req.body?.isTyping) },
      });
    }
    res.json({ ok: true });
  });

  // WebRTC audio/video call signaling over existing SSE stream
  api.post('/calls/signal', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { targetUserId, callId, callType, signalType, sdp, candidate } = req.body ?? {};
    if (typeof targetUserId !== 'string' || !targetUserId || targetUserId === me.id) {
      return res.status(400).json({ error: 'Invalid call recipient.' });
    }
    const target = db.users.find((u) => u.id === targetUserId && !u.suspended);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const allowedSignals = new Set(['offer', 'answer', 'ice', 'reject', 'end']);
    if (typeof signalType !== 'string' || !allowedSignals.has(signalType)) {
      return res.status(400).json({ error: 'Invalid signal type.' });
    }
    if (signalType === 'offer' && isBlockedForScope(me.id, target.id, 'mp')) {
      return res.status(403).json({ error: 'Impossible d’appeler cet utilisateur (bloqué sur MP).' });
    }
    const safeCallType = callType === 'video' ? 'video' : 'audio';
    const safeCallId = typeof callId === 'string' && callId.trim() ? callId.trim().slice(0, 80) : generateId();

    emitToUser(target.id, {
      type: 'call:signal',
      data: {
        callId: safeCallId,
        fromUserId: me.id,
        fromUser: toPublicUser(me, target.id),
        callType: safeCallType,
        signalType,
        sdp: sdp && typeof sdp === 'object' ? sdp : undefined,
        candidate: candidate && typeof candidate === 'object' ? candidate : undefined,
      },
    });
    res.json({ ok: true, callId: safeCallId });
  });

  api.post('/chats/:chatId/request-action', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || chat.requestRecipientId !== me.id) return res.status(404).json({ error: 'Request not found.' });
    const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
    chat.requestStatus = action;
    chat.isRequest = false;
    chat.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ ok: true, requestStatus: action });
  });

  api.delete('/chats/:chatId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chat = db.chats.find((c) => c.id === req.params.chatId);
    if (!chat || !chat.participants.includes(me.id)) return res.status(403).json({ error: 'Access denied.' });
    chat.deletedBy[me.id] = new Date().toISOString();
    saveDb();
    res.json({ ok: true });
  });

  // SSRF-safe YouTube / TikTok oEmbed lookup for optional Story music
  api.get('/music/oembed', requireAuth, rateLimit(30, 60_000, 'music-oembed'), async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsed = parseMusicLink(rawUrl);
    if (!parsed) {
      return res.status(400).json({ error: 'Collez un lien YouTube ou TikTok valide.' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const oembedEndpoint =
        parsed.source === 'youtube'
          ? `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`
          : `https://www.tiktok.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}`;
      const upstream = await fetch(oembedEndpoint, { signal: controller.signal });
      if (!upstream.ok) {
        return res.json({
          source: parsed.source,
          embedId: parsed.embedId,
          url: parsed.canonicalUrl,
          title: parsed.source === 'youtube' ? 'Musique YouTube' : 'Son TikTok',
          artist: '',
        });
      }
      const data = (await upstream.json()) as { title?: string; author_name?: string };
      return res.json({
        source: parsed.source,
        embedId: parsed.embedId,
        url: parsed.canonicalUrl,
        title: (data.title || (parsed.source === 'youtube' ? 'Musique YouTube' : 'Son TikTok')).slice(0, 140),
        artist: (data.author_name || '').slice(0, 80),
      });
    } catch {
      return res.json({
        source: parsed.source,
        embedId: parsed.embedId,
        url: parsed.canonicalUrl,
        title: parsed.source === 'youtube' ? 'Musique YouTube' : 'Son TikTok',
        artist: '',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // ---------------------------------------------------------------------------
  // STORIES (24-hour expiration + optional YouTube/TikTok/Audio music)
  // ---------------------------------------------------------------------------
  api.get('/stories', optionalAuth, (req: AuthedRequest, res) => {
    pruneExpiredStoriesAndSessions();
    const viewer = req.user;
    const stories = db.stories
      .filter((s) => {
        const owner = db.users.find((u) => u.id === s.authorId);
        if (!owner) return false;
        return canViewUserContent(viewer?.id, viewer?.role, owner, owner.isPrivate ? 'friends' : 'public');
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((s) => {
        const author = db.users.find((u) => u.id === s.authorId)!;
        const isOwner = viewer?.id === s.authorId;
        return {
          id: s.id,
          authorId: s.authorId,
          author: toPublicUser(author, viewer?.id),
          mediaUrl: s.mediaUrl,
          mediaType: s.mediaType,
          text: s.text,
          bgGradient: s.bgGradient,
          caption: s.caption,
          viewersCount: s.viewers.length,
          viewers: isOwner
            ? s.viewers
                .map((vid) => db.users.find((u) => u.id === vid))
                .filter((u): u is DBUser => Boolean(u))
                .map((u) => toPublicUser(u, viewer?.id))
            : undefined,
          viewedByMe: viewer ? s.viewers.includes(viewer.id) : false,
          reactions: isOwner ? s.reactions : {},
          myReaction: viewer ? s.reactions[viewer.id] || null : null,
          musicTitle: s.musicTitle ?? null,
          musicArtist: s.musicArtist ?? null,
          musicSource: s.musicSource ?? null,
          musicUrl: s.musicUrl ?? null,
          musicEmbedId: s.musicEmbedId ?? null,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
        };
      });
    res.json({ stories });
  });

  api.post('/stories', requireAuth, rateLimit(20, 60_000, 'story'), (req: AuthedRequest, res) => {
    const me = req.user!;
    const {
      mediaUrl,
      mediaType,
      text,
      caption,
      bgGradient,
      musicTitle,
      musicArtist,
      musicSource,
      musicUrl,
      musicEmbedId,
    } = req.body ?? {};
    const cleanUrl = typeof mediaUrl === 'string' && isValidSafeUrl(mediaUrl) ? mediaUrl : '';
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 280) : '';
    const cleanCaption = typeof caption === 'string' ? caption.trim().slice(0, 200) : '';
    if (!cleanUrl && !cleanText) {
      return res.status(400).json({ error: 'Story requires media or text.' });
    }

    let safeMusicSource: 'youtube' | 'tiktok' | 'audio' | null = null;
    let safeMusicUrl: string | null = null;
    let safeMusicEmbedId: string | null = null;
    if (typeof musicUrl === 'string' && musicUrl.trim()) {
      const parsedLink = parseMusicLink(musicUrl);
      if (parsedLink) {
        safeMusicSource = parsedLink.source;
        safeMusicUrl = parsedLink.canonicalUrl;
        safeMusicEmbedId = parsedLink.embedId || (typeof musicEmbedId === 'string' ? musicEmbedId.slice(0, 40) : null);
      } else if (musicSource === 'audio' && isValidSafeUrl(musicUrl)) {
        safeMusicSource = 'audio';
        safeMusicUrl = musicUrl.trim();
      }
    }

    const now = new Date();
    const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const story = {
      id: generateId(),
      authorId: me.id,
      mediaUrl: cleanUrl,
      mediaType: (cleanUrl ? (mediaType === 'video' ? 'video' : 'image') : 'text') as 'image' | 'video' | 'text',
      text: cleanText,
      bgGradient: typeof bgGradient === 'string' ? bgGradient.slice(0, 120) : 'from-[#0A1628] via-[#122D5B] to-[#1D6FFF]',
      caption: cleanCaption,
      viewers: [],
      reactions: {},
      musicTitle: safeMusicUrl && typeof musicTitle === 'string' ? musicTitle.trim().slice(0, 140) : null,
      musicArtist: safeMusicUrl && typeof musicArtist === 'string' ? musicArtist.trim().slice(0, 80) : null,
      musicSource: safeMusicSource,
      musicUrl: safeMusicUrl,
      musicEmbedId: safeMusicEmbedId,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    };
    db.stories.unshift(story);
    saveDb();
    emitBroadcast({ type: 'story:new', data: { storyId: story.id, authorId: me.id } });
    res.status(201).json({ story: { ...story, author: toPublicUser(me, me.id), viewersCount: 0, viewedByMe: false } });
  });

  api.post('/stories/:id/view', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const story = db.stories.find((s) => s.id === req.params.id);
    if (!story) return res.status(404).json({ error: 'Story expired or not found.' });
    if (story.authorId !== me.id && !story.viewers.includes(me.id)) {
      story.viewers.push(me.id);
      saveDb();
    }
    res.json({ viewersCount: story.viewers.length });
  });

  api.post('/stories/:id/react', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const story = db.stories.find((s) => s.id === req.params.id);
    if (!story) return res.status(404).json({ error: 'Story expired or not found.' });
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 8) : '❤️';
    story.reactions[me.id] = emoji;
    saveDb();
    createNotification({
      userId: story.authorId,
      actorId: me.id,
      type: 'story',
      targetId: story.id,
      targetType: 'story',
      message: `${me.fullName} reacted ${emoji} to your story.`,
    });
    res.json({ reaction: emoji });
  });

  api.delete('/stories/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const story = db.stories.find((s) => s.id === req.params.id);
    if (!story) return res.status(404).json({ error: 'Story not found.' });
    if (story.authorId !== me.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'Cannot delete this story.' });
    }
    db.stories = db.stories.filter((s) => s.id !== story.id);
    saveDb();
    emitBroadcast({ type: 'story:delete', data: { storyId: story.id } });
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // SHORT VIDEOS (TikTok-style)
  // ---------------------------------------------------------------------------
  api.get('/videos', optionalAuth, (req: AuthedRequest, res) => {
    const viewer = req.user;
    const authorId = typeof req.query.authorId === 'string' ? req.query.authorId : '';
    const videos = db.videos
      .filter((v) => {
        if (authorId && v.authorId !== authorId) return false;
        const owner = db.users.find((u) => u.id === v.authorId);
        if (!owner) return false;
        return canViewUserContent(viewer?.id, viewer?.role, owner, v.visibility);
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((v) => enrichVideo(v, viewer?.id));
    res.json({ videos });
  });

  api.post('/videos', requireAuth, rateLimit(15, 60_000, 'upload-video'), (req: AuthedRequest, res) => {
    const me = req.user!;
    if (isUserRestricted(me)) {
      return res.status(403).json({ error: 'Your account is temporarily restricted from uploading videos.' });
    }
    const { videoUrl, thumbnailUrl, caption, visibility } = req.body ?? {};
    if (typeof videoUrl !== 'string' || !isValidSafeUrl(videoUrl)) {
      return res.status(400).json({ error: 'A valid uploaded video URL is required.' });
    }
    const cleanCaption = typeof caption === 'string' ? caption.trim().slice(0, 500) : '';
    const now = new Date().toISOString();
    const video: DBVideo = {
      id: generateId(),
      authorId: me.id,
      videoUrl,
      thumbnailUrl: typeof thumbnailUrl === 'string' && isValidSafeUrl(thumbnailUrl) ? thumbnailUrl : '',
      caption: cleanCaption,
      hashtags: extractHashtags(cleanCaption),
      viewsCount: 0,
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      visibility: validateVisibility(visibility),
      createdAt: now,
      updatedAt: now,
    };
    db.videos.unshift(video);
    saveDb();
    emitBroadcast({ type: 'video:new', data: { videoId: video.id } });
    res.status(201).json({ video: enrichVideo(video, me.id) });
  });

  api.post('/videos/:id/view', optionalAuth, (req: AuthedRequest, res) => {
    const video = db.videos.find((v) => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    video.viewsCount += 1;
    saveDb();
    res.json({ viewsCount: video.viewsCount });
  });

  api.post('/videos/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const video = db.videos.find((v) => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    const idx = db.likes.findIndex((l) => l.userId === me.id && l.targetType === 'video' && l.targetId === video.id);
    let liked = false;
    if (idx >= 0) {
      db.likes.splice(idx, 1);
      video.likesCount = Math.max(0, video.likesCount - 1);
    } else {
      db.likes.push({ id: generateId(), userId: me.id, targetType: 'video', targetId: video.id, createdAt: new Date().toISOString() });
      video.likesCount += 1;
      liked = true;
      createNotification({
        userId: video.authorId,
        actorId: me.id,
        type: 'video',
        targetId: video.id,
        targetType: 'video',
        message: `${me.fullName} liked your short video.`,
      });
    }
    saveDb();
    res.json({ liked, likesCount: video.likesCount });
  });

  api.post('/videos/:id/share', requireAuth, (req: AuthedRequest, res) => {
    const video = db.videos.find((v) => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    video.sharesCount += 1;
    saveDb();
    res.json({ sharesCount: video.sharesCount });
  });

  api.delete('/videos/:id', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const video = db.videos.find((v) => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    if (video.authorId !== me.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'Cannot delete this video.' });
    }
    db.videos = db.videos.filter((v) => v.id !== video.id);
    db.comments = db.comments.filter((c) => !(c.targetType === 'video' && c.targetId === video.id));
    db.likes = db.likes.filter((l) => !(l.targetType === 'video' && l.targetId === video.id));
    if (me.role === 'admin' && video.authorId !== me.id) {
      addAdminLog(me.id, 'DELETE_VIDEO', 'video', video.id, 'Removed short video during moderation');
    }
    saveDb();
    emitBroadcast({ type: 'video:delete', data: { videoId: video.id } });
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // NOTIFICATIONS
  // ---------------------------------------------------------------------------
  api.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const items = db.notifications
      .filter((n) => n.userId === me.id)
      .slice(0, 60)
      .map((n) => {
        const actor = db.users.find((u) => u.id === n.actorId);
        return { ...n, actor: actor ? toPublicUser(actor, me.id) : undefined };
      });
    res.json({
      notifications: items,
      unreadCount: db.notifications.filter((n) => n.userId === me.id && !n.read).length,
    });
  });

  api.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const item = db.notifications.find((n) => n.id === req.params.id && n.userId === me.id);
    if (item) {
      item.read = true;
      saveDb();
    }
    res.json({ ok: true });
  });

  api.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    for (const n of db.notifications) {
      if (n.userId === me.id) n.read = true;
    }
    saveDb();
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // SEARCH & DISCOVERY (never exposes private info)
  // ---------------------------------------------------------------------------
  api.get('/search', optionalAuth, (req: AuthedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const viewer = req.user;
    if (!q) return res.json({ users: [], posts: [], videos: [], hashtags: [] });

    const cleanTag = q.replace(/^#/, '');
    const cleanUserNeedle = q.replace(/^@/, '');
    const users = db.users
      .filter((u) => {
        if (u.suspended) return false;
        if (viewer && (getBlockScope(viewer.id, u.id) === 'all' || getBlockScope(u.id, viewer.id) === 'all')) {
          return false;
        }
        return (
          u.fullName.toLowerCase().includes(cleanUserNeedle) ||
          u.username.toLowerCase().includes(cleanUserNeedle)
        );
      })
      .slice(0, 30)
      .map((u) => toPublicUser(u, viewer?.id));

    const posts = db.posts
      .filter((p) => {
        const owner = db.users.find((u) => u.id === p.authorId);
        if (!owner || owner.isPrivate || p.visibility !== 'public') {
          if (!owner || !canViewUserContent(viewer?.id, viewer?.role, owner, p.visibility)) return false;
        }
        if (owner.isPrivate && viewer?.id !== owner.id && (!viewer || !areFriends(viewer.id, owner.id))) return false;
        return p.text.toLowerCase().includes(q) || p.hashtags.includes(cleanTag);
      })
      .slice(0, 20)
      .map((p) => enrichPost(p, viewer?.id));

    const videos = db.videos
      .filter((v) => {
        const owner = db.users.find((u) => u.id === v.authorId);
        if (!owner || owner.isPrivate || v.visibility !== 'public') return false;
        if (viewer && isBlockedForScope(viewer.id, owner.id, 'posts')) return false;
        return v.caption.toLowerCase().includes(q) || v.hashtags.includes(cleanTag);
      })
      .slice(0, 20)
      .map((v) => enrichVideo(v, viewer?.id));

    const tagCounts = new Map<string, number>();
    for (const p of db.posts) {
      if (p.visibility !== 'public') continue;
      for (const t of p.hashtags) {
        if (t.includes(cleanTag)) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    for (const v of db.videos) {
      if (v.visibility !== 'public') continue;
      for (const t of v.hashtags) {
        if (t.includes(cleanTag)) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    const hashtags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    res.json({ users, posts, videos, hashtags });
  });

  api.get('/discover', optionalAuth, (req: AuthedRequest, res) => {
    const viewer = req.user;
    const tagCounts = new Map<string, number>();
    for (const p of db.posts) {
      if (p.visibility !== 'public') continue;
      for (const t of p.hashtags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    for (const v of db.videos) {
      if (v.visibility !== 'public') continue;
      for (const t of v.hashtags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    const hashtags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const publicPosts = db.posts
      .filter((p) => {
        const owner = db.users.find((u) => u.id === p.authorId);
        if (!owner || owner.suspended || owner.isPrivate || p.visibility !== 'public') return false;
        if (viewer && isBlockedForScope(viewer.id, owner.id, 'posts')) return false;
        return true;
      })
      .sort((a, b) => b.likesCount + b.commentsCount - (a.likesCount + a.commentsCount))
      .slice(0, 8)
      .map((p) => enrichPost(p, viewer?.id));

    const discoverUsers = db.users
      .filter((u) => {
        if (u.suspended) return false;
        if (viewer && u.id === viewer.id) return false;
        if (viewer && (getBlockScope(viewer.id, u.id) === 'all' || getBlockScope(u.id, viewer.id) === 'all')) {
          return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime())
      .slice(0, 24)
      .map((u) => toPublicUser(u, viewer?.id));

    res.json({ hashtags, posts: publicPosts, users: discoverUsers });
  });

  // ---------------------------------------------------------------------------
  // REPORTS
  // ---------------------------------------------------------------------------
  api.post('/reports', requireAuth, rateLimit(20, 60_000, 'report'), (req: AuthedRequest, res) => {
    const me = req.user!;
    const { targetType, targetId, reason, details } = req.body ?? {};
    if (!['post', 'video', 'user', 'chat', 'comment'].includes(targetType)) {
      return res.status(400).json({ error: 'Invalid report target type.' });
    }
    if (typeof targetId !== 'string' || !targetId) {
      return res.status(400).json({ error: 'Target ID is required.' });
    }
    const report = {
      id: generateId(),
      reporterId: me.id,
      targetType: targetType as 'post' | 'video' | 'user' | 'chat' | 'comment',
      targetId,
      reason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 100) : 'Inappropriate content',
      details: typeof details === 'string' ? details.trim().slice(0, 500) : '',
      status: 'open' as const,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: new Date().toISOString(),
    };
    db.reports.unshift(report);
    saveDb();
    res.status(201).json({ report });
  });

  // ---------------------------------------------------------------------------
  // ADMINISTRATION (Strict server-side RBAC)
  // ---------------------------------------------------------------------------
  api.get('/admin/overview', requireAdmin, (_req: AuthedRequest, res) => {
    pruneExpiredStoriesAndSessions();
    const onlineIds = getOnlineUserIds();
    const overview = {
      stats: {
        totalUsers: db.users.length,
        onlineUsers: onlineIds.size,
        suspendedUsers: db.users.filter((u) => u.suspended).length,
        totalPosts: db.posts.length,
        totalVideos: db.videos.length,
        totalStories: db.stories.length,
        totalMessages: db.messages.length,
        openReports: db.reports.filter((r) => r.status === 'open').length,
      },
      users: db.users.map((u) => toPrivateUser(u)),
      reports: db.reports.map((r) => {
        const reporter = db.users.find((u) => u.id === r.reporterId);
        return { ...r, reporter: reporter ? toPublicUser(reporter) : undefined };
      }),
      adminLogs: db.adminLogs.slice(0, 100).map((l) => {
        const admin = db.users.find((u) => u.id === l.adminId);
        return { ...l, admin: admin ? toPublicUser(admin) : undefined };
      }),
      settings: db.settings,
    };
    res.json(overview);
  });

  api.patch('/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
    const admin = req.user!;
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const { suspended, suspendedReason, restrictedHours, role } = req.body ?? {};
    if (typeof suspended === 'boolean' && target.id !== admin.id) {
      target.suspended = suspended;
      target.suspendedReason = suspended
        ? typeof suspendedReason === 'string'
          ? suspendedReason.trim().slice(0, 200)
          : 'Policy violation'
        : '';
      if (suspended) {
        db.sessions = db.sessions.filter((s) => s.userId !== target.id);
      }
      addAdminLog(admin.id, suspended ? 'SUSPEND_USER' : 'UNSUSPEND_USER', 'user', target.id, target.username);
    }
    if (typeof restrictedHours === 'number') {
      target.restrictedUntil = restrictedHours > 0 ? new Date(Date.now() + restrictedHours * 3600 * 1000).toISOString() : null;
      addAdminLog(admin.id, 'RESTRICT_USER', 'user', target.id, `${restrictedHours}h restriction on @${target.username}`);
    }
    if ((role === 'admin' || role === 'user') && target.id !== admin.id) {
      target.role = role;
      addAdminLog(admin.id, 'CHANGE_ROLE', 'user', target.id, `Role set to ${role} for @${target.username}`);
    }
    target.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ user: toPrivateUser(target) });
  });

  api.patch('/admin/reports/:id', requireAdmin, (req: AuthedRequest, res) => {
    const admin = req.user!;
    const report = db.reports.find((r) => r.id === req.params.id);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const status = req.body?.status;
    if (!['open', 'reviewed', 'resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    report.status = status;
    report.resolvedBy = admin.id;
    report.resolvedAt = new Date().toISOString();
    addAdminLog(admin.id, 'UPDATE_REPORT', 'report', report.id, `Status changed to ${status}`);
    saveDb();
    res.json({ report });
  });

  api.delete('/admin/content/:targetType/:targetId', requireAdmin, (req: AuthedRequest, res) => {
    const admin = req.user!;
    const { targetType, targetId } = req.params;
    if (targetType === 'post') {
      db.posts = db.posts.filter((p) => p.id !== targetId);
      db.comments = db.comments.filter((c) => !(c.targetType === 'post' && c.targetId === targetId));
      emitBroadcast({ type: 'post:delete', data: { postId: targetId } });
    } else if (targetType === 'video') {
      db.videos = db.videos.filter((v) => v.id !== targetId);
      db.comments = db.comments.filter((c) => !(c.targetType === 'video' && c.targetId === targetId));
      emitBroadcast({ type: 'video:delete', data: { videoId: targetId } });
    } else if (targetType === 'story') {
      db.stories = db.stories.filter((s) => s.id !== targetId);
      emitBroadcast({ type: 'story:delete', data: { storyId: targetId } });
    } else {
      return res.status(400).json({ error: 'Unsupported content type.' });
    }
    addAdminLog(admin.id, `DELETE_${targetType.toUpperCase()}`, targetType, targetId, 'Removed by admin');
    saveDb();
    res.json({ ok: true });
  });

  api.patch('/admin/settings', requireAdmin, (req: AuthedRequest, res) => {
    const admin = req.user!;
    const { allowPublicRegistration, minAgeYears, maintenanceMode, slogan } = req.body ?? {};
    if (typeof allowPublicRegistration === 'boolean') db.settings.allowPublicRegistration = allowPublicRegistration;
    if (typeof minAgeYears === 'number' && minAgeYears >= 13 && minAgeYears <= 21) db.settings.minAgeYears = minAgeYears;
    if (typeof maintenanceMode === 'boolean') db.settings.maintenanceMode = maintenanceMode;
    if (typeof slogan === 'string' && slogan.trim()) db.settings.slogan = slogan.trim().slice(0, 80);
    db.settings.updatedAt = new Date().toISOString();
    addAdminLog(admin.id, 'UPDATE_SETTINGS', 'settings', 'global', 'Updated platform settings');
    saveDb();
    res.json({ settings: db.settings });
  });
}
