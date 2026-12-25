import { useEffect, useState } from 'react';
import { Bell, CheckCheck, Hash, Search, UserCheck, UserPlus } from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api';
import { t } from '../lib/i18n';
import type { Language, NotificationItem, PostItem, PrivateUser, PublicUser, SearchResults } from '../types';
import { Avatar } from './Avatar';
import { PostCard } from './PostCard';

interface SearchViewProps {
  currentUser: PrivateUser;
  lang: Language;
  initialQuery?: string;
  onOpenProfile: (username: string) => void;
  onReport: (targetType: 'post' | 'comment', targetId: string) => void;
  onToast: (msg: string) => void;
}

export function SearchView({ currentUser, lang, initialQuery = '', onOpenProfile, onReport, onToast }: SearchViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [discoverTags, setDiscoverTags] = useState<{ tag: string; count: number }[]>([]);
  const [discoverPosts, setDiscoverPosts] = useState<PostItem[]>([]);
  const [discoverUsers, setDiscoverUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiRequest<{ hashtags: { tag: string; count: number }[]; posts: PostItem[]; users?: PublicUser[] }>('/discover')
      .then((res) => {
        setDiscoverTags(res.hashtags);
        setDiscoverPosts(res.posts);
        setDiscoverUsers(res.users || []);
      })
      .catch(() => {});
  }, []);

  async function toggleFollowUser(target: PublicUser) {
    try {
      const method = target.isFollowing ? 'DELETE' : 'POST';
      const res = await apiRequest<{ following: boolean; isMutualFriend?: boolean }>(`/follows/${target.id}`, { method });
      const update = (u: PublicUser) =>
        u.id === target.id
          ? {
              ...u,
              isFollowing: res.following,
              relationship: res.isMutualFriend ? ('friend' as const) : u.relationship,
            }
          : u;
      setDiscoverUsers((prev) => prev.map(update));
      setResults((prev) => (prev ? { ...prev, users: prev.users.map(update) } : prev));
      if (res.isMutualFriend) {
        onToast(`${target.fullName} — ${t(lang, 'nowFriends')} !`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiRequest<SearchResults>(`/search?q=${encodeURIComponent(trimmed)}`);
        setResults(res);
      } catch (err) {
        onToast(err instanceof Error ? err.message : t(lang, 'error'));
      } finally {
        setLoading(false);
      }
    }, 260);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-5">
      <div className="relative">
        <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(lang, 'searchPlaceholder')}
          className="w-full h-12 pl-12 pr-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
        />
      </div>

      {loading && <p className="text-xs text-slate-500">{t(lang, 'loading')}</p>}

      {!results ? (
        <div className="space-y-5">
          {/* Registered Vibe Mada Members Discovery */}
          <section className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-display text-sm font-bold">{t(lang, 'searchPeopleVibeMada')}</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'searchFacebookNote')}</p>
            {discoverUsers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">{t(lang, 'noSuggestions')}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {discoverUsers.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1D6FFF] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfile(u.username)}
                      className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                    >
                      <Avatar src={u.avatarUrl} name={u.fullName} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{u.fullName}</p>
                        <p className="text-xs text-slate-500 truncate">@{u.username}</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFollowUser(u)}
                      className={`h-8 px-3 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                        u.relationship === 'friend'
                          ? 'bg-emerald-600/15 text-emerald-600'
                          : u.isFollowing
                          ? 'bg-slate-100 dark:bg-[#0F2140] text-slate-600 dark:text-slate-300'
                          : 'bg-[#1D6FFF] text-white hover:bg-[#1356D6]'
                      }`}
                    >
                      {u.relationship === 'friend'
                        ? t(lang, 'nowFriends')
                        : u.isFollowing
                        ? t(lang, 'following')
                        : t(lang, 'follow')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {discoverTags.length > 0 && (
            <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <h3 className="font-display text-sm font-bold mb-3">{t(lang, 'trending')}</h3>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {discoverTags.map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => setQuery(`#${item.tag}`)}
                    className="inline-flex items-center gap-1 text-sm text-[#1D6FFF] hover:underline font-medium"
                  >
                    <Hash className="w-3.5 h-3.5" />
                    {item.tag}
                    <span className="text-xs text-slate-400 tabular-nums">({item.count})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4">
            {discoverPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUser={currentUser}
                lang={lang}
                onOpenProfile={onOpenProfile}
                onSearchHashtag={(tag) => setQuery(`#${tag}`)}
                onUpdated={(updated) => setDiscoverPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
                onDeleted={(id) => setDiscoverPosts((prev) => prev.filter((p) => p.id !== id))}
                onReport={onReport}
                onToast={onToast}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {results.users.length === 0 &&
            results.posts.length === 0 &&
            results.videos.length === 0 &&
            results.hashtags.length === 0 && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center text-sm text-slate-500">
                {t(lang, 'noResults')}
              </div>
            )}

          {results.users.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="font-display text-sm font-bold text-slate-600 dark:text-slate-300">{t(lang, 'people')}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {results.users.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 hover:border-[#1D6FFF] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfile(u.username)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <Avatar src={u.avatarUrl} name={u.fullName} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{u.fullName}</p>
                        <p className="text-xs text-slate-500 truncate">@{u.username}</p>
                      </div>
                    </button>
                    {u.relationship !== 'self' && (
                      <button
                        type="button"
                        onClick={() => toggleFollowUser(u)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                          u.relationship === 'friend'
                            ? 'bg-emerald-600/15 text-emerald-600'
                            : u.isFollowing
                            ? 'bg-slate-100 dark:bg-[#0F2140] text-slate-600 dark:text-slate-300'
                            : 'bg-[#1D6FFF] text-white hover:bg-[#1356D6]'
                        }`}
                      >
                        {u.relationship === 'friend'
                          ? t(lang, 'nowFriends')
                          : u.isFollowing
                          ? t(lang, 'following')
                          : t(lang, 'follow')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {results.hashtags.length > 0 && (
            <section className="space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-600 dark:text-slate-300">{t(lang, 'hashtags')}</h3>
              <div className="flex flex-wrap gap-4">
                {results.hashtags.map((h) => (
                  <button
                    key={h.tag}
                    type="button"
                    onClick={() => setQuery(`#${h.tag}`)}
                    className="text-sm font-medium text-[#1D6FFF] hover:underline"
                  >
                    #{h.tag} · {h.count}
                  </button>
                ))}
              </div>
            </section>
          )}

          {results.posts.length > 0 && (
            <section className="space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-600 dark:text-slate-300">{t(lang, 'posts')}</h3>
              {results.posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUser={currentUser}
                  lang={lang}
                  onOpenProfile={onOpenProfile}
                  onSearchHashtag={(tag) => setQuery(`#${tag}`)}
                  onUpdated={(updated) =>
                    setResults((prev) =>
                      prev ? { ...prev, posts: prev.posts.map((p) => (p.id === updated.id ? updated : p)) } : prev,
                    )
                  }
                  onDeleted={(id) =>
                    setResults((prev) => (prev ? { ...prev, posts: prev.posts.filter((p) => p.id !== id) } : prev))
                  }
                  onReport={onReport}
                  onToast={onToast}
                />
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

interface NotificationsViewProps {
  lang: Language;
  onOpenProfile: (username: string) => void;
  onOpenChat: (chatId: string) => void;
  onUnreadChanged: () => void;
  onToast: (msg: string) => void;
}

export function NotificationsView({ lang, onOpenProfile, onOpenChat, onUnreadChanged, onToast }: NotificationsViewProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/notifications');
      setItems(res.notifications);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function markAll() {
    try {
      await apiRequest('/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      onUnreadChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function openNotification(n: NotificationItem) {
    if (!n.read) {
      apiRequest(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
      setItems((prev) => prev.map((item) => (item.id === n.id ? { ...item, read: true } : item)));
      onUnreadChanged();
    }
    if (n.type === 'message' && n.targetId) onOpenChat(n.targetId);
    else if (n.actor?.username) onOpenProfile(n.actor.username);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">{t(lang, 'notificationsTitle')}</h2>
        {items.some((n) => !n.read) && (
          <button
            type="button"
            onClick={markAll}
            className="text-xs font-semibold text-[#1D6FFF] hover:underline inline-flex items-center gap-1"
          >
            <CheckCheck className="w-4 h-4" />
            {t(lang, 'markAllRead')}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800/70">
        {loading ? (
          <p className="p-8 text-sm text-slate-500 text-center">{t(lang, 'loading')}</p>
        ) : items.length === 0 ? (
          <div className="p-12 text-center text-slate-500 space-y-2">
            <Bell className="w-7 h-7 mx-auto opacity-40" />
            <p className="text-sm">{t(lang, 'noNotifications')}</p>
          </div>
        ) : (
          items.map((n) => {
            const isFollowNotif = n.type === 'follow' && n.actor;
            const alreadyMutual = n.actor?.relationship === 'friend' || n.actor?.isFollowing;
            return (
              <div
                key={n.id}
                className={`w-full flex items-center gap-3 p-4 transition-colors ${
                  n.read ? 'hover:bg-slate-50 dark:hover:bg-[#0F2140]/50' : 'bg-[#1D6FFF]/5 dark:bg-[#1D6FFF]/10'
                }`}
              >
                <button
                  type="button"
                  onClick={() => openNotification(n)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left"
                >
                  <Avatar src={n.actor?.avatarUrl} name={n.actor?.fullName || 'M'} size="md" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium leading-snug">
                      {isFollowNotif ? `Nom: ${n.actor!.fullName}` : n.message}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">{formatRelativeTime(n.createdAt)}</p>
                  </div>
                </button>

                {isFollowNotif && (
                  <button
                    type="button"
                    disabled={alreadyMutual}
                    onClick={async () => {
                      try {
                        const res = await apiRequest<{ following: boolean; isMutualFriend?: boolean }>(
                          `/follows/${n.actor!.id}`,
                          { method: 'POST' },
                        );
                        setItems((prev) =>
                          prev.map((item) =>
                            item.actor?.id === n.actor!.id
                              ? {
                                  ...item,
                                  read: true,
                                  actor: item.actor
                                    ? {
                                        ...item.actor,
                                        isFollowing: true,
                                        relationship: res.isMutualFriend ? 'friend' : item.actor.relationship,
                                      }
                                    : item.actor,
                                }
                              : item,
                          ),
                        );
                        apiRequest(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
                        onUnreadChanged();
                        onToast(`${n.actor!.fullName} — ${t(lang, 'nowFriends')} !`);
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : t(lang, 'error'));
                      }
                    }}
                    className={`h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                      alreadyMutual
                        ? 'bg-emerald-600/15 text-emerald-600'
                        : 'bg-[#1D6FFF] hover:bg-[#1356D6] text-white'
                    }`}
                  >
                    {alreadyMutual ? (
                      <>
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{t(lang, 'nowFriends')}</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t(lang, 'followBack')}</span>
                      </>
                    )}
                  </button>
                )}

                {!n.read && !isFollowNotif && <span className="w-2.5 h-2.5 rounded-full bg-[#1D6FFF] shrink-0" />}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
