# MAHANDRY SOCIAL — Setup, Deployment & Android APK Guide

## 1. Current Backend Architecture
Because Firebase setup was declined during project initialization, MAHANDRY SOCIAL is running on a **real, full-stack Express + TypeScript backend** (`server.ts`, `server/db.ts`, `server/routes.ts`):
- **Persistent storage**: `data/db.json` containing all 16 collections (`users`, `posts`, `comments`, `likes`, `friends`, `friendRequests`, `follows`, `chats`, `messages`, `stories`, `videos`, `notifications`, `reports`, `blocks`, `savedPosts`, `adminLogs`) plus `sessions` and `settings`.
- **Media uploads**: Validated & saved to `data/uploads/` with MIME/magic-byte verification, size limits (5 MB images, 25 MB videos), and safe path confinement.
- **Authentication**: Password hashing with Node `crypto.scryptSync` + per-user random salt, timing-safe comparison, and Bearer tokens held in memory on the client.
- **Real-time updates**: Server-Sent Events (`/api/events`) syncing private messages, read receipts, typing indicators, online presence, notifications, stories, and feed updates across devices.

## 2. Administrator Setup
1. Open the app and register your first account freely (no invitation code required).
2. Open **Profile → Administration** (or the **Administration** tab on desktop).
3. **One-time claim**: When `ADMIN_SETUP_CODE` is empty and no admin exists yet, click **Claim administrator access**. Once claimed, the one-time setup locks automatically.
4. For production hosting, set `ADMIN_SETUP_CODE` as a secret environment variable to protect additional admin promotions.

## 3. Optional Email Configuration (SMTP)
To deliver real email verification codes and password-reset links instead of preview mode, configure:
```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your-user
SMTP_PASS=your-password
SMTP_FROM="MAHANDRY SOCIAL <no-reply@example.com>"
```

## 4. Public Web Deployment
Build and run in production mode:
```bash
npm run build
NODE_ENV=production PORT=3000 npm start
```
To connect a custom domain, point an HTTPS reverse proxy (or Cloud Run custom domain mapping) to port `3000`.

## 5. Android APK Build (Capacitor + Android Studio)
Install Capacitor packages locally in your build environment:
```bash
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
```
Set your deployed public HTTPS URL in `capacitor.config.ts` (`server.url`), then build and sync:
```bash
npm run build
npx cap sync android
npx cap open android
```
In **Android Studio**:
- **Development APK**: *Build → Build Bundle(s) / APK(s) → Build APK(s)*.
- **Signed Release APK**: *Build → Generate Signed Bundle / APK*, select your keystore (keep your keystore password private), and choose `release`.
- **Android permissions**: Add `CAMERA`, `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `INTERNET`, and `POST_NOTIFICATIONS` inside `android/app/src/main/AndroidManifest.xml` as needed.

## 6. Testing Multi-Account Real-Time Messaging
1. Register Account A in a normal browser window.
2. Register Account B in an incognito/private browser window.
3. From Account A, open **Friends → Suggestions** or **Search**, send a friend request or open a chat with Account B.
4. Accept the request in Account B and exchange messages — verify instant delivery, typing indicator, online presence, and read receipts (`✓✓`).
