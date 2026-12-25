import { useEffect, useState } from 'react';
import {
  Bell,
  Film,
  Globe,
  Home,
  MessageCircle,
  Moon,
  PlusSquare,
  RefreshCw,
  Search,
  Shield,
  Sun,
  User,
  Users,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { CallModal, type ActiveCallSession } from './components/CallModal';
import { CreatePostModal } from './components/CreatePostModal';
import { FriendsView } from './components/FriendsView';
import { MessengerView } from './components/MessengerView';
import { PostCard } from './components/PostCard';
import { ProfileView } from './components/ProfileView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportModal } from './components/ReportModal';
import { NotificationsView, SearchView } from './components/SearchAndNotifications';
import { StoriesBar } from './components/StoriesBar';
import { VideosView } from './components/VideosView';
import { apiRequest, connectRealtimeEvents, setAuthToken } from './lib/api';
import { LANG_LABELS, t } from './lib/i18n';
import type {
  AuthSession,
  CallSignalPayload,
  ChatItem,
  Language,
  PostItem,
  PrivateUser,
  PublicUser,
  SSEEventPayload,
  StoryItem,
} from './types';

type ViewKey = 'home' | 'friends' | 'videos' | 'messages' | 'profile' | 'search' | 'notifications' | 'admin';

const EMBLEM_IMG = '/src/assets/images/vibemada_maki_logo_1798204545578.jpg';

export default function App() {
  const [dark, setDark] = useState(true);
  const [lang, setLang] = useState<Language>('fr');
  const [user, setUser] = useState<PrivateUser | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<AuthSession[]>([]);
  const [addingAccount, setAddingAccount] = useState(false);
  const [adminSetupAvailable, setAdminSetupAvailable] = useState(false);
  const [requiresSetupCode, setRequiresSetupCode] = useState(false);

  const [view, setView] = useState<ViewKey>('home');
  const [profileTarget, setProfileTarget] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    type: 'post' | 'video' | 'user' | 'chat' | 'comment';
    id: string;
  } | null>(null);

  // Feed & stories state
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [suggestedUsers, setSuggestedUsers] = useState<PublicUser[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(false);

  // Messaging context
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [chatStoryId, setChatStoryId] = useState<string | undefined>();

  // Badges & live events
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [latestEvent, setLatestEvent] = useState<SSEEventPayload | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [incomingCallSignal, setIncomingCallSignal] = useState<CallSignalPayload | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }

  async function refreshCounts() {
    if (!user) return;
    try {
      const me = await apiRequest<{
        user: PrivateUser;
        unreadNotifications: number;
        unreadMessages: number;
        pendingFriendRequests: number;
        adminSetupAvailable: boolean;
        requiresSetupCode: boolean;
      }>('/auth/me');
      setUser(me.user);
      setUnreadNotifications(me.unreadNotifications);
      setUnreadMessages(me.unreadMessages);
      setPendingRequests(me.pendingFriendRequests);
      setAdminSetupAvailable(me.adminSetupAvailable);
      setRequiresSetupCode(me.requiresSetupCode);
    } catch {
      // ignore transient refresh failure
    }
  }

  async function loadFeed(reset = true) {
    setLoadingFeed(true);
    try {
      const offset = reset ? 0 : posts.length;
      const [postRes, storyRes, sugRes] = await Promise.all([
        apiRequest<{ posts: PostItem[]; hasMore: boolean }>(`/posts?limit=15&offset=${offset}`),
        reset ? apiRequest<{ stories: StoryItem[] }>('/stories') : Promise.resolve({ stories }),
        reset ? apiRequest<{ users: PublicUser[] }>('/users/suggested') : Promise.resolve({ users: suggestedUsers }),
      ]);
      setPosts((prev) => (reset ? postRes.posts : [...prev, ...postRes.posts]));
      setHasMorePosts(postRes.hasMore);
      if (reset) {
        setStories(storyRes.stories);
        setSuggestedUsers(sugRes.users.slice(0, 5));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoadingFeed(false);
    }
  }

  function applySession(session: AuthSession) {
    setAuthToken(session.token);
    setUser(session.user);
    setLang(session.user.preferredLang || lang);
    setUnreadNotifications(session.unreadNotifications);
    setUnreadMessages(session.unreadMessages);
    setPendingRequests(session.pendingFriendRequests);
    setAdminSetupAvailable(session.adminSetupAvailable);
    setRequiresSetupCode(session.requiresSetupCode);
    setProfileTarget(session.user.username);
    setActiveChatId(null);
    setAddingAccount(false);
    setView('home');
  }

  function handleAuthenticated(session: AuthSession) {
    setSavedAccounts((prev) => {
      const filtered = prev.filter((item) => item.user.id !== session.user.id);
      return [session, ...filtered];
    });
    applySession(session);
  }

  function handleSwitchAccount(session: AuthSession) {
    if (user && session.user.id === user.id) return;
    setPosts([]);
    setStories([]);
    applySession(session);
    apiRequest<{
      user: PrivateUser;
      unreadNotifications: number;
      unreadMessages: number;
      pendingFriendRequests: number;
      adminSetupAvailable: boolean;
      requiresSetupCode: boolean;
    }>('/auth/me')
      .then((me) => {
        setUser(me.user);
        setUnreadNotifications(me.unreadNotifications);
        setUnreadMessages(me.unreadMessages);
        setPendingRequests(me.pendingFriendRequests);
        setAdminSetupAvailable(me.adminSetupAvailable);
        setRequiresSetupCode(me.requiresSetupCode);
        setSavedAccounts((prev) =>
          prev.map((a) => (a.user.id === me.user.id ? { ...a, user: me.user } : a)),
        );
      })
      .catch(() => {
        showToast(t(lang, 'error'));
      });
  }

  function handleUserUpdated(updated: PrivateUser) {
    setUser(updated);
    setSavedAccounts((prev) =>
      prev.map((a) => (a.user.id === updated.id ? { ...a, user: updated } : a)),
    );
  }

  async function handleLogout() {
    const leavingId = user?.id;
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    const remaining = savedAccounts.filter((a) => a.user.id !== leavingId);
    setSavedAccounts(remaining);
    setPosts([]);
    setStories([]);
    setActiveChatId(null);
    setAddingAccount(false);
    if (remaining.length > 0) {
      applySession(remaining[0]);
    } else {
      setAuthToken(null);
      setUser(null);
    }
  }

  useEffect(() => {
    if (!user) return;
    loadFeed(true);
    const disconnect = connectRealtimeEvents((event) => {
      setLatestEvent(event);
      if (event.type === 'connected') {
        const list = (event.data.onlineUsers as string[]) || [];
        setOnlineUserIds(new Set(list));
      } else if (event.type === 'presence') {
        const uid = String(event.data.userId || '');
        const isOnline = Boolean(event.data.isOnline);
        setOnlineUserIds((prev) => {
          const next = new Set(prev);
          if (isOnline) next.add(uid);
          else next.delete(uid);
          return next;
        });
      } else if (event.type === 'notification:new') {
        setUnreadNotifications((n) => n + 1);
      } else if (event.type === 'message:new') {
        refreshCounts();
      } else if (event.type === 'friend:update') {
        refreshCounts();
      } else if (event.type === 'post:update') {
        const pid = String(event.data.postId || '');
        const likesCount = typeof event.data.likesCount === 'number' ? event.data.likesCount : undefined;
        const reactionCounts = event.data.reactionCounts as Record<string, number> | undefined;
        setPosts((prev) =>
          prev.map((p) =>
            p.id === pid
              ? {
                  ...p,
                  likesCount: likesCount ?? p.likesCount,
                  reactionCounts: reactionCounts ?? p.reactionCounts,
                }
              : p,
          ),
        );
      } else if (event.type === 'post:delete') {
        const id = String(event.data.postId || '');
        setPosts((prev) => prev.filter((p) => p.id !== id));
      } else if (event.type === 'story:new' || event.type === 'story:delete') {
        apiRequest<{ stories: StoryItem[] }>('/stories').then((r) => setStories(r.stories)).catch(() => {});
      } else if (event.type === 'call:signal') {
        const sig = event.data as unknown as CallSignalPayload;
        if (sig.signalType === 'offer' && sig.fromUser && sig.sdp) {
          setActiveCall((prev) =>
            prev
              ? prev
              : {
                  callId: sig.callId,
                  peer: sig.fromUser!,
                  callType: sig.callType,
                  direction: 'incoming',
                  initialOffer: sig.sdp,
                },
          );
        }
        setIncomingCallSignal(sig);
      }
    });
    return () => disconnect();
  }, [user?.id]);

  function startCall(peer: PublicUser, callType: 'audio' | 'video') {
    const callId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setIncomingCallSignal(null);
    setActiveCall({
      callId,
      peer,
      callType,
      direction: 'outgoing',
    });
  }

  function openProfile(usernameOrId: string) {
    setProfileTarget(usernameOrId);
    setView('profile');
  }

  async function openChatWithUser(recipientId: string, replyToStoryId?: string, initialText?: string) {
    try {
      const res = await apiRequest<{ chat: ChatItem }>('/chats/open', {
        method: 'POST',
        body: JSON.stringify({ recipientId }),
      });
      setActiveChatId(res.chat.id);
      setChatStoryId(replyToStoryId);
      setChatDraft(initialText || '');
      setView('messages');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  function handleSearchHashtag(tag: string) {
    setSearchQuery(`#${tag}`);
    setView('search');
  }

  if (!user || addingAccount) {
    return (
      <AuthScreen
        lang={lang}
        onChangeLang={setLang}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onAuthenticated={handleAuthenticated}
        onCancel={user ? () => setAddingAccount(false) : undefined}
      />
    );
  }

  const navItems: { id: ViewKey; label: string; icon: typeof Home; badge?: number }[] = [
    { id: 'home', label: t(lang, 'navHome'), icon: Home },
    { id: 'videos', label: t(lang, 'navVideos'), icon: Film },
    { id: 'friends', label: t(lang, 'navFriends'), icon: Users, badge: pendingRequests },
    { id: 'messages', label: t(lang, 'navMessages'), icon: MessageCircle, badge: unreadMessages },
    { id: 'notifications', label: t(lang, 'navNotifications'), icon: Bell, badge: unreadNotifications },
    { id: 'search', label: t(lang, 'navSearch'), icon: Search },
    { id: 'profile', label: t(lang, 'navProfile'), icon: User },
    { id: 'admin', label: t(lang, 'navAdmin'), icon: Shield },
  ];

  return (
    <div className="min-h-dvh bg-[#F4F6FA] dark:bg-[#05080F] text-[#0A1628] dark:text-slate-100 pb-20 lg:pb-6">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/90 dark:bg-[#0A1628]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/90">
        <div className="max-w-[1380px] h-full mx-auto px-4 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setView('home')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <img
              src={EMBLEM_IMG}
              alt="Vibe Mada"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover"
            />
            <span className="font-display text-base font-bold tracking-tight">
              {t(lang, 'brand')}
            </span>
          </button>

          {/* Inline Header Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setView('search');
            }}
            className="hidden sm:flex flex-1 max-w-md relative"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setView('search')}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (view !== 'search') setView('search');
              }}
              placeholder={t(lang, 'searchPlaceholder')}
              className="w-full h-9 pl-9 pr-3.5 rounded-full bg-slate-100 dark:bg-[#05080F] border border-slate-200 dark:border-slate-700/80 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
            />
          </form>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton lang={lang} />
            <button
              type="button"
              onClick={() => setView('videos')}
              className={`lg:hidden w-9 h-9 rounded-xl flex items-center justify-center ${
                view === 'videos' ? 'bg-[#1D6FFF]/15 text-[#1D6FFF]' : 'text-slate-600 dark:text-slate-300'
              }`}
              aria-label={t(lang, 'navVideos')}
              title={t(lang, 'navVideos')}
            >
              <Film className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setView('search')}
              className={`sm:hidden w-9 h-9 rounded-xl flex items-center justify-center ${
                view === 'search' ? 'bg-[#1D6FFF]/15 text-[#1D6FFF]' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
              }`}
              aria-label={t(lang, 'navSearch')}
            >
              <Search className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setView('notifications')}
              className={`relative w-9 h-9 rounded-xl flex items-center justify-center ${
                view === 'notifications' ? 'bg-[#1D6FFF]/15 text-[#1D6FFF]' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
              }`}
              aria-label={t(lang, 'navNotifications')}
            >
              <Bell className="w-5 h-5" />
              {unreadNotifications > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#1D6FFF]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                const next: Language = lang === 'fr' ? 'mg' : lang === 'mg' ? 'en' : 'fr';
                setLang(next);
                apiRequest('/users/me', { method: 'PATCH', body: JSON.stringify({ preferredLang: next }) }).catch(() => {});
              }}
              className="hidden sm:inline-flex items-center gap-1 h-9 px-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              aria-label="Switch language"
            >
              <Globe className="w-3.5 h-3.5" />
              {LANG_LABELS[lang]}
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              aria-label="Toggle dark mode"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Shell */}
      <div className="max-w-[1380px] mx-auto px-3 sm:px-4 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:block lg:col-span-3 xl:col-span-2">
          <div className="sticky top-[4.75rem] space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'profile') setProfileTarget(user.username);
                    setView(item.id);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1D6FFF]/12 text-[#1D6FFF] font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-[#0F2140]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5 shrink-0" />
                    {item.label}
                  </span>
                  {(item.badge ?? 0) > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#1D6FFF] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="w-full mt-3 h-11 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <PlusSquare className="w-4 h-4" />
              {t(lang, 'navCreate')}
            </button>
          </div>
        </aside>

        {/* Center Content Column */}
        <main
          className={
            view === 'messages' || view === 'admin'
              ? 'lg:col-span-9 xl:col-span-10 min-w-0'
              : 'lg:col-span-6 xl:col-span-7 min-w-0'
          }
        >
          {view === 'home' && (
            <div className="space-y-5">
              <StoriesBar
                stories={stories}
                currentUser={user}
                lang={lang}
                onRefresh={() => apiRequest<{ stories: StoryItem[] }>('/stories').then((r) => setStories(r.stories)).catch(() => {})}
                onOpenChatWithUser={openChatWithUser}
                onToast={showToast}
              />

              {/* Facebook-style Active / Online Users Strip */}
              {suggestedUsers.some((u) => onlineUserIds.has(u.id) || u.isOnline) && (
                <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 flex items-center gap-3 overflow-x-auto no-scrollbar">
                  <span className="text-[11px] font-semibold text-emerald-500 whitespace-nowrap shrink-0 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    {t(lang, 'onlineNow')}
                  </span>
                  {suggestedUsers
                    .filter((u) => onlineUserIds.has(u.id) || u.isOnline)
                    .map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => openChatWithUser(u.id)}
                        className="flex items-center gap-2 shrink-0 pr-2.5 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors"
                      >
                        <Avatar src={u.avatarUrl} name={u.fullName} size="xs" showOnline isOnline />
                        <span className="text-xs font-medium truncate max-w-[90px]">{u.fullName.split(' ')[0]}</span>
                      </button>
                    ))}
                </div>
              )}

              {/* Quick Composer Trigger */}
              <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-3">
                <button type="button" onClick={() => openProfile(user.username)} className="shrink-0">
                  <Avatar src={user.avatarUrl} name={user.fullName} size="md" />
                </button>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="flex-1 h-11 px-4 rounded-full bg-slate-100 dark:bg-[#05080F] text-left text-sm text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-[#0F2140] transition-colors truncate"
                >
                  {t(lang, 'whatsOnYourMind')}
                </button>
                <button
                  type="button"
                  onClick={() => loadFeed(true)}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#0F2140] shrink-0"
                  aria-label={t(lang, 'refresh')}
                >
                  <RefreshCw className={`w-4 h-4 ${loadingFeed ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Feed Posts */}
              {loadingFeed && posts.length === 0 ? (
                <div className="space-y-4">
                  <div className="h-44 rounded-2xl bg-slate-200/70 dark:bg-[#0A1628] animate-pulse" />
                  <div className="h-44 rounded-2xl bg-slate-200/70 dark:bg-[#0A1628] animate-pulse" />
                </div>
              ) : posts.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] py-16 px-6 text-center space-y-3">
                  <p className="font-display text-lg font-bold">{t(lang, 'noPostsYet')}</p>
                  <p className="text-sm text-slate-500 max-w-sm mx-auto">{t(lang, 'noPostsSub')}</p>
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="mt-2 h-11 px-5 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold inline-flex items-center gap-2"
                  >
                    <PlusSquare className="w-4 h-4" />
                    {t(lang, 'createFirstPost')}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {posts.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      currentUser={user}
                      lang={lang}
                      onOpenProfile={openProfile}
                      onSearchHashtag={handleSearchHashtag}
                      onUpdated={(updated) => setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
                      onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                      onReport={(type, id) => setReportTarget({ type, id })}
                      onToast={showToast}
                    />
                  ))}
                  {hasMorePosts && (
                    <button
                      type="button"
                      onClick={() => loadFeed(false)}
                      disabled={loadingFeed}
                      className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] text-sm font-semibold hover:border-[#1D6FFF]"
                    >
                      {loadingFeed ? t(lang, 'loading') : t(lang, 'loadMore')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {view === 'videos' && (
            <VideosView
              currentUser={user}
              lang={lang}
              onOpenProfile={openProfile}
              onReport={(type, id) => setReportTarget({ type, id })}
              onToast={showToast}
            />
          )}

          {view === 'friends' && (
            <FriendsView
              lang={lang}
              onOpenProfile={openProfile}
              onMessageUser={openChatWithUser}
              onCountsChanged={refreshCounts}
              onToast={showToast}
            />
          )}

          {view === 'messages' && (
            <MessengerView
              currentUser={user}
              lang={lang}
              initialChatId={activeChatId}
              initialDraft={chatDraft}
              initialStoryId={chatStoryId}
              latestEvent={latestEvent}
              onlineUserIds={onlineUserIds}
              onReport={(type, id) => setReportTarget({ type, id })}
              onOpenProfile={openProfile}
              onUnreadChanged={refreshCounts}
              onStartCall={startCall}
              onToast={showToast}
            />
          )}

          {view === 'profile' && (
            <ProfileView
              usernameOrId={profileTarget || user.username}
              currentUser={user}
              lang={lang}
              savedAccounts={savedAccounts}
              onSwitchAccount={handleSwitchAccount}
              onAddAccount={() => setAddingAccount(true)}
              onUserUpdated={handleUserUpdated}
              onOpenProfile={openProfile}
              onMessageUser={openChatWithUser}
              onSearchHashtag={handleSearchHashtag}
              onReport={(type, id) => setReportTarget({ type, id })}
              onOpenAdmin={() => setView('admin')}
              onLogout={handleLogout}
              onToast={showToast}
            />
          )}

          {view === 'search' && (
            <SearchView
              currentUser={user}
              lang={lang}
              initialQuery={searchQuery}
              onOpenProfile={openProfile}
              onReport={(type, id) => setReportTarget({ type, id })}
              onToast={showToast}
            />
          )}

          {view === 'notifications' && (
            <NotificationsView
              lang={lang}
              onOpenProfile={openProfile}
              onOpenChat={(chatId) => {
                setActiveChatId(chatId);
                setView('messages');
              }}
              onUnreadChanged={refreshCounts}
              onToast={showToast}
            />
          )}

          {view === 'admin' && (
            <AdminDashboard
              currentUser={user}
              lang={lang}
              adminSetupAvailable={adminSetupAvailable}
              requiresSetupCode={requiresSetupCode}
              onUserUpdated={(updated) => {
                handleUserUpdated(updated);
                setAdminSetupAvailable(false);
              }}
              onToast={showToast}
            />
          )}
        </main>

        {/* Desktop Right Utility Rail (Feed/Friends/Profile/Search) */}
        {view !== 'messages' && view !== 'admin' && (
          <aside className="hidden lg:block lg:col-span-3 space-y-4">
            <div className="sticky top-[4.75rem] space-y-4">
              <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar src={user.avatarUrl} name={user.fullName} size="md" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{user.fullName}</p>
                    <p className="text-xs text-slate-500 truncate">@{user.username}</p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center text-xs tabular-nums">
                  <div>
                    <p className="font-bold">{user.friendsCount ?? 0}</p>
                    <p className="text-slate-500">{t(lang, 'friends')}</p>
                  </div>
                  <div>
                    <p className="font-bold">{user.followersCount ?? 0}</p>
                    <p className="text-slate-500">{t(lang, 'followers')}</p>
                  </div>
                  <div>
                    <p className="font-bold">{user.postsCount ?? 0}</p>
                    <p className="text-slate-500">{t(lang, 'posts')}</p>
                  </div>
                </div>
              </div>

              {suggestedUsers.length > 0 && (
                <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                  <h3 className="font-display text-sm font-bold">{t(lang, 'suggestions')}</h3>
                  <div className="space-y-3">
                    {suggestedUsers.map((su) => (
                      <button
                        key={su.id}
                        type="button"
                        onClick={() => openProfile(su.username)}
                        className="w-full flex items-center gap-2.5 text-left hover:opacity-85"
                      >
                        <Avatar src={su.avatarUrl} name={su.fullName} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold truncate">{su.fullName}</p>
                          <p className="text-[11px] text-slate-500 truncate">@{su.username}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500 px-1">
                {t(lang, 'brand')} · {t(lang, 'slogan')}
              </p>
            </div>
          </aside>
        )}
      </div>

      {/* Mobile Fixed Bottom Navigation (5 sections: HOME, FRIENDS, CREATE, MESSAGES, PROFILE) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 dark:bg-[#0A1628]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center">
        <button
          type="button"
          onClick={() => setView('home')}
          className={`flex flex-col items-center justify-center h-full ${view === 'home' ? 'text-[#1D6FFF]' : 'text-slate-500 dark:text-slate-400'}`}
        >
          <Home className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">{t(lang, 'navHome')}</span>
        </button>
        <button
          type="button"
          onClick={() => setView('friends')}
          className={`relative flex flex-col items-center justify-center h-full ${view === 'friends' ? 'text-[#1D6FFF]' : 'text-slate-500 dark:text-slate-400'}`}
        >
          <Users className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">{t(lang, 'navFriends')}</span>
          {pendingRequests > 0 && <span className="absolute top-2.5 right-4 w-2 h-2 rounded-full bg-[#1D6FFF]" />}
        </button>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="flex flex-col items-center justify-center h-full text-[#1D6FFF]"
          aria-label={t(lang, 'navCreate')}
        >
          <div className="w-10 h-10 rounded-xl bg-[#1D6FFF] text-white flex items-center justify-center shadow-md">
            <PlusSquare className="w-5 h-5" />
          </div>
        </button>
        <button
          type="button"
          onClick={() => setView('messages')}
          className={`relative flex flex-col items-center justify-center h-full ${view === 'messages' ? 'text-[#1D6FFF]' : 'text-slate-500 dark:text-slate-400'}`}
        >
          <MessageCircle className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">{t(lang, 'navMessages')}</span>
          {unreadMessages > 0 && <span className="absolute top-2.5 right-4 w-2 h-2 rounded-full bg-[#1D6FFF]" />}
        </button>
        <button
          type="button"
          onClick={() => {
            setProfileTarget(user.username);
            setView('profile');
          }}
          className={`flex flex-col items-center justify-center h-full ${view === 'profile' ? 'text-[#1D6FFF]' : 'text-slate-500 dark:text-slate-400'}`}
        >
          <User className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">{t(lang, 'navProfile')}</span>
        </button>
      </nav>

      {/* Modals */}
      {createOpen && (
        <CreatePostModal
          currentUser={user}
          lang={lang}
          onClose={() => setCreateOpen(false)}
          onCreated={(post) => {
            setPosts((prev) => [post, ...prev]);
            setView('home');
          }}
          onToast={showToast}
        />
      )}

      {reportTarget && (
        <ReportModal
          lang={lang}
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          onClose={() => setReportTarget(null)}
          onSubmitted={() => showToast(t(lang, 'reportSent'))}
        />
      )}

      {/* Global WebRTC Audio / Video Call Overlay */}
      {activeCall && (
        <CallModal
          session={activeCall}
          lang={lang}
          incomingSignal={incomingCallSignal}
          onClose={(msg) => {
            setActiveCall(null);
            setIncomingCallSignal(null);
            if (msg) showToast(msg);
          }}
        />
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#0A1628] dark:bg-white text-white dark:text-[#0A1628] text-sm font-medium shadow-xl border border-slate-700/40 dark:border-slate-200 max-w-sm text-center">
          {toast}
        </div>
      )}
    </div>
  );
}
