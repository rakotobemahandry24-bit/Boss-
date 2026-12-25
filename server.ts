import 'dotenv/config';
import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  createSession,
  db,
  generateId,
  getUnreadCounts,
  hashPassword,
  normalizeUsername,
  pruneExpiredStoriesAndSessions,
  saveDb,
  toPrivateUser,
  type DBUser,
} from './server/db';
import {
  OAUTH_SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteOAuthHandoffSession,
  getOAuthHandoffSession,
  getRedirectUri,
  renderOAuthCallbackHtml,
  saveOAuthHandoffSession,
} from './server/oauthHelpers';
import { registerRoutes } from './server/routes';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const DEFAULT_COVER = '/src/assets/images/cover_default_horizon_1798198416421.jpg';

const FB_OAUTH_DIALOG = 'https://www.facebook.com/v21.0/dialog/oauth';
const FB_TOKEN_URL = 'https://graph.facebook.com/v21.0/oauth/access_token';
const FB_ME_URL = 'https://graph.facebook.com/v21.0/me';

const OAUTH_STATE_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const OAUTH_SESSION_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

function makeUniqueUsernameFromName(name: string): string {
  const base = normalizeUsername(name.replace(/\s+/g, '.')).slice(0, 20) || 'vibemada';
  let candidate = base.length >= 3 ? base : `vibe_${base}`;
  let attempts = 0;
  while (db.users.some((u) => u.username === candidate) && attempts < 20) {
    candidate = `${base.slice(0, 22)}${crypto.randomInt(100, 999)}`;
    attempts += 1;
  }
  return candidate;
}

async function bootstrap() {
  const app = express();
  // Required behind AI Studio Nginx reverse proxy for Secure cookies
  app.set('trust proxy', 1);
  app.use(cookieParser());

  // Baseline security headers (compatible with AI Studio iframe preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Skip JSON parsing for raw streaming uploads so large videos pipe straight to disk
  app.use('/api/upload', (req, res, next) => {
    if (req.path === '/raw') return next();
    return express.json({ limit: '250mb' })(req, res, next);
  });
  app.use('/api', (req, res, next) => {
    if (req.path === '/upload/raw') return next();
    return express.json({ limit: '2mb' })(req, res, next);
  });

  // ---------------------------------------------------------------------------
  // FACEBOOK OAUTH 2.0 (Popup Flow with Browser-Bound CSRF State)
  // ---------------------------------------------------------------------------
  app.get('/api/auth/facebook/url', (_req, res) => {
    const callbackUrl = getRedirectUri('/auth/callback');
    const appId = (process.env['FACEBOOK_APP_ID'] || '').trim();
    const appSecret = (process.env['FACEBOOK_APP_SECRET'] || '').trim();
    if (!appId || !appSecret) {
      res.json({
        configured: false,
        url: null,
        callbackUrl,
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...OAUTH_STATE_COOKIE_OPTS,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'public_profile',
      state,
    });
    res.json({
      configured: true,
      url: `${FB_OAUTH_DIALOG}?${params.toString()}`,
      callbackUrl,
    });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_OPTS);

    if (error || !code || !consumeOAuthState(state, stateNonce)) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
      return;
    }

    const appId = (process.env['FACEBOOK_APP_ID'] || '').trim();
    const appSecret = (process.env['FACEBOOK_APP_SECRET'] || '').trim();
    if (!appId || !appSecret) {
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Facebook OAuth is not configured on the server.'));
      return;
    }

    try {
      const tokenUrl = new URL(FB_TOKEN_URL);
      tokenUrl.searchParams.set('client_id', appId);
      tokenUrl.searchParams.set('client_secret', appSecret);
      tokenUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback'));
      tokenUrl.searchParams.set('code', code);

      const tokenResp = await fetch(tokenUrl.toString(), { method: 'GET' });
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error?.message || 'Facebook token exchange failed');
      }

      const meUrl = new URL(FB_ME_URL);
      meUrl.searchParams.set('fields', 'id,name,picture.type(large)');
      meUrl.searchParams.set('access_token', tokenData.access_token);
      const profileResp = await fetch(meUrl.toString(), { method: 'GET' });
      const profile = (await profileResp.json()) as {
        id?: string;
        name?: string;
        picture?: { data?: { url?: string } };
        error?: { message?: string };
      };
      if (!profileResp.ok || !profile.id || !profile.name) {
        throw new Error(profile.error?.message || 'Could not load Facebook profile');
      }

      const now = new Date().toISOString();
      const fbAvatar = profile.picture?.data?.url || '';
      let user = db.users.find((u) => u.facebookId === profile.id);
      if (!user) {
        // Generate an unreachable random password hash for Facebook-only accounts
        const randomSecret = crypto.randomBytes(32).toString('hex');
        const { hash, salt } = hashPassword(randomSecret);
        user = {
          id: generateId(),
          fullName: profile.name.trim().slice(0, 80),
          username: makeUniqueUsernameFromName(profile.name),
          authProvider: 'facebook',
          facebookId: profile.id,
          passwordHash: hash,
          passwordSalt: salt,
          bio: '',
          avatarUrl: fbAvatar,
          coverUrl: DEFAULT_COVER,
          isPrivate: false,
          role: 'user',
          emailVerified: true,
          suspended: false,
          restrictedUntil: null,
          preferredLang: 'fr',
          createdAt: now,
          updatedAt: now,
          lastSeenAt: now,
        } satisfies DBUser;
        db.users.push(user);
      } else {
        user.fullName = profile.name.trim().slice(0, 80);
        if (fbAvatar) user.avatarUrl = fbAvatar;
        user.lastSeenAt = now;
        user.updatedAt = now;
      }
      saveDb(true);

      const handoffId = crypto.randomBytes(32).toString('hex');
      saveOAuthHandoffSession(handoffId, user.id, tokenData.access_token);
      res.cookie(OAUTH_SESSION_COOKIE_NAME, handoffId, {
        ...OAUTH_SESSION_COOKIE_OPTS,
        maxAge: 10 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Facebook OAuth callback error:', err);
      // Avoid 502/503/504 (intercepted by AI Studio Nginx warmup.html)
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Facebook authentication failed'));
    }
  });

  app.get('/api/auth/facebook/status', (req, res) => {
    const sid = req.cookies?.[OAUTH_SESSION_COOKIE_NAME] as string | undefined;
    const entry = getOAuthHandoffSession(sid);
    res.json({
      configured: Boolean(process.env['FACEBOOK_APP_ID'] && process.env['FACEBOOK_APP_SECRET']),
      connected: Boolean(entry),
    });
  });

  app.get('/api/auth/facebook/session', (req, res) => {
    const sid = req.cookies?.[OAUTH_SESSION_COOKIE_NAME] as string | undefined;
    const entry = getOAuthHandoffSession(sid);
    if (!entry) {
      res.status(401).json({ error: 'No pending Facebook login session.' });
      return;
    }
    deleteOAuthHandoffSession(sid);
    res.clearCookie(OAUTH_SESSION_COOKIE_NAME, OAUTH_SESSION_COOKIE_OPTS);

    const user = db.users.find((u) => u.id === entry.userId);
    if (!user || user.suspended) {
      res.status(403).json({ error: 'Account unavailable or suspended.' });
      return;
    }
    const token = createSession(user.id, String(req.headers['user-agent'] || ''));
    const hasAdmin = db.users.some((u) => u.role === 'admin');
    res.json({
      token,
      user: toPrivateUser(user),
      ...getUnreadCounts(user.id),
      adminSetupAvailable: !hasAdmin && !db.settings.adminClaimed,
      requiresSetupCode: Boolean(process.env['ADMIN_SETUP_CODE']?.trim()),
    });
  });

  const apiRouter = express.Router();
  registerRoutes(apiRouter);
  app.use('/api', apiRouter);

  // 404 fallback for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Periodic cleanup of expired 24h stories and expired sessions
  setInterval(() => pruneExpiredStoriesAndSessions(), 10 * 60 * 1000);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vibemada running on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Vibemada server:', err);
  process.exit(1);
});
