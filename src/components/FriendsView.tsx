import { useEffect, useState } from 'react';
import { MessageCircle, UserCheck, UserMinus, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { t } from '../lib/i18n';
import type { FriendRequestItem, Language, PublicUser } from '../types';
import { Avatar } from './Avatar';

interface FriendsViewProps {
  lang: Language;
  onOpenProfile: (username: string) => void;
  onMessageUser: (userId: string) => void;
  onCountsChanged: () => void;
  onToast: (msg: string) => void;
}

export function FriendsView({ lang, onOpenProfile, onMessageUser, onCountsChanged, onToast }: FriendsViewProps) {
  const [tab, setTab] = useState<'suggestions' | 'requests' | 'friends'>('friends');
  const [friends, setFriends] = useState<PublicUser[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [suggested, setSuggested] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const [frRes, reqRes, sugRes] = await Promise.all([
        apiRequest<{ friends: PublicUser[] }>('/friends'),
        apiRequest<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }>('/friend-requests'),
        apiRequest<{ users: PublicUser[] }>('/users/suggested'),
      ]);
      setFriends(frRes.friends);
      setIncoming(reqRes.incoming);
      setOutgoing(reqRes.outgoing);
      setSuggested(sugRes.users);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function sendFriendRequest(userId: string) {
    try {
      await apiRequest('/friend-requests', { method: 'POST', body: JSON.stringify({ toUserId: userId }) });
      onToast(t(lang, 'requestSent'));
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function respondRequest(id: string, action: 'accept' | 'reject') {
    try {
      await apiRequest(`/friend-requests/${id}/respond`, { method: 'POST', body: JSON.stringify({ action }) });
      loadAll();
      onCountsChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function cancelRequest(id: string) {
    try {
      await apiRequest(`/friend-requests/${id}`, { method: 'DELETE' });
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function removeFriend(userId: string) {
    try {
      await apiRequest(`/friends/${userId}`, { method: 'DELETE' });
      loadAll();
      onCountsChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function toggleFollow(user: PublicUser) {
    try {
      await apiRequest(`/follows/${user.id}`, { method: user.isFollowing ? 'DELETE' : 'POST' });
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <h2 className="font-display text-xl font-bold">{t(lang, 'friendsTitle')}</h2>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0F2140]">
          <button
            type="button"
            onClick={() => setTab('friends')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'friends' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t(lang, 'myFriends')} ({friends.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'requests' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t(lang, 'requests')} ({incoming.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('suggestions')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'suggestions' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t(lang, 'suggestions')}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">{t(lang, 'loading')}</div>
      ) : tab === 'friends' ? (
        friends.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center text-sm text-slate-500">
            {t(lang, 'noFriendsYet')}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {friends.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800"
              >
                <button type="button" onClick={() => onOpenProfile(u.username)} className="flex items-center gap-3 min-w-0 text-left">
                  <Avatar src={u.avatarUrl} name={u.fullName} size="md" showOnline isOnline={u.isOnline} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{u.fullName}</p>
                    <p className="text-xs text-slate-500 truncate">@{u.username}</p>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onMessageUser(u.id)}
                    className="w-9 h-9 rounded-xl bg-[#1D6FFF]/10 text-[#1D6FFF] flex items-center justify-center hover:bg-[#1D6FFF]/20"
                    aria-label={t(lang, 'navMessages')}
                  >
                    <MessageCircle className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFriend(u.id)}
                    className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-slate-500 hover:text-red-500 flex items-center justify-center"
                    aria-label={t(lang, 'removeFriend')}
                  >
                    <UserMinus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === 'requests' ? (
        <div className="space-y-4">
          {incoming.length === 0 && outgoing.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center text-sm text-slate-500">
              {t(lang, 'noRequests')}
            </div>
          ) : (
            <>
              {incoming.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => r.fromUser && onOpenProfile(r.fromUser.username)}
                    className="flex items-center gap-3 min-w-0 text-left"
                  >
                    <Avatar src={r.fromUser?.avatarUrl} name={r.fromUser?.fullName || 'U'} size="md" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{r.fromUser?.fullName}</p>
                      <p className="text-xs text-slate-500 truncate">@{r.fromUser?.username}</p>
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => respondRequest(r.id, 'accept')}
                      className="h-9 px-3.5 rounded-xl bg-[#1D6FFF] text-white text-xs font-semibold"
                    >
                      {t(lang, 'accept')}
                    </button>
                    <button
                      type="button"
                      onClick={() => respondRequest(r.id, 'reject')}
                      className="h-9 px-3 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-xs font-semibold"
                    >
                      {t(lang, 'reject')}
                    </button>
                  </div>
                </div>
              ))}
              {outgoing.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={r.toUser?.avatarUrl} name={r.toUser?.fullName || 'U'} size="md" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{r.toUser?.fullName}</p>
                      <p className="text-xs text-slate-500">{t(lang, 'requestSent')}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => cancelRequest(r.id)}
                    className="h-9 px-3 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-xs font-semibold"
                  >
                    {t(lang, 'cancelRequest')}
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      ) : suggested.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center text-sm text-slate-500">
          {t(lang, 'noSuggestions')}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {suggested.map((u) => (
            <div
              key={u.id}
              className="p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 flex flex-col gap-3"
            >
              <button type="button" onClick={() => onOpenProfile(u.username)} className="flex items-center gap-3 text-left">
                <Avatar src={u.avatarUrl} name={u.fullName} size="md" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{u.fullName}</p>
                  <p className="text-xs text-slate-500 truncate">
                    @{u.username}
                    {(u.mutualFriendsCount ?? 0) > 0 && ` · ${u.mutualFriendsCount} ${t(lang, 'mutualFriends')}`}
                  </p>
                </div>
              </button>
              <div className="flex items-center gap-2">
                {u.relationship === 'request_sent' ? (
                  <button
                    type="button"
                    disabled
                    className="flex-1 h-9 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-xs font-semibold text-slate-500 inline-flex items-center justify-center gap-1.5"
                  >
                    <UserCheck className="w-3.5 h-3.5" /> {t(lang, 'requestSent')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => sendFriendRequest(u.id)}
                    className="flex-1 h-9 rounded-xl bg-[#1D6FFF] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" /> {t(lang, 'addFriend')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleFollow(u)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  {t(lang, u.isFollowing ? 'following' : 'follow')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
