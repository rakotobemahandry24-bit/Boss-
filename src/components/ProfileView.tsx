import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  Bookmark,
  Camera,
  CheckCircle2,
  Download,
  Flag,
  Lock,
  LogOut,
  MessageCircle,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest, formatCount, uploadMediaFile, validateSafeMediaSrc } from '../lib/api';
import { t } from '../lib/i18n';
import type { AuthSession, BlockScope, Language, PostItem, PrivateUser, PublicUser, VideoItem } from '../types';
import { Avatar } from './Avatar';
import { BlockScopeModal } from './BlockScopeModal';
import { PostCard } from './PostCard';

const DEFAULT_COVER = '/src/assets/images/cover_default_horizon_1798198416421.jpg';

interface ProfileViewProps {
  usernameOrId: string;
  currentUser: PrivateUser;
  lang: Language;
  savedAccounts?: AuthSession[];
  onSwitchAccount?: (session: AuthSession) => void;
  onAddAccount?: () => void;
  onUserUpdated: (user: PrivateUser) => void;
  onOpenProfile: (username: string) => void;
  onMessageUser: (userId: string) => void;
  onSearchHashtag: (tag: string) => void;
  onReport: (targetType: 'user' | 'post' | 'comment', targetId: string) => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

export function ProfileView({
  usernameOrId,
  currentUser,
  lang,
  savedAccounts = [],
  onSwitchAccount,
  onAddAccount,
  onUserUpdated,
  onOpenProfile,
  onMessageUser,
  onSearchHashtag,
  onReport,
  onOpenAdmin,
  onLogout,
  onToast,
}: ProfileViewProps) {
  const [profile, setProfile] = useState<PublicUser | null>(null);
  const [canViewContent, setCanViewContent] = useState(true);
  const [tab, setTab] = useState<'posts' | 'videos' | 'saved' | 'friends' | 'settings'>('posts');
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [savedPosts, setSavedPosts] = useState<PostItem[]>([]);
  const [friendsList, setFriendsList] = useState<PublicUser[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);

  // Edit modal
  const [editOpen, setEditOpen] = useState(false);
  const [fullName, setFullName] = useState(currentUser.fullName);
  const [bio, setBio] = useState(currentUser.bio);
  const [isPrivate, setIsPrivate] = useState(currentUser.isPrivate);

  // Account security forms
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [blockModalOpen, setBlockModalOpen] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const isOwn = Boolean(profile && profile.id === currentUser.id);

  async function loadProfile() {
    setLoading(true);
    try {
      const res = await apiRequest<{ user: PublicUser; canViewContent: boolean }>(
        `/users/${encodeURIComponent(usernameOrId)}`,
      );
      setProfile(res.user);
      setCanViewContent(res.canViewContent);
      if (res.canViewContent) {
        const [pRes, vRes, fRes] = await Promise.all([
          apiRequest<{ posts: PostItem[] }>(`/posts?authorId=${encodeURIComponent(res.user.id)}&limit=30`),
          apiRequest<{ videos: VideoItem[] }>(`/videos?authorId=${encodeURIComponent(res.user.id)}`),
          apiRequest<{ users: PublicUser[] }>(`/users/${encodeURIComponent(res.user.id)}/friends`).catch(() => ({ users: [] })),
        ]);
        setPosts(pRes.posts);
        setVideos(vRes.videos);
        setFriendsList(fRes.users);
      } else {
        setPosts([]);
        setVideos([]);
        setFriendsList([]);
      }
      if (res.user.id === currentUser.id) {
        const [sRes, bRes] = await Promise.all([
          apiRequest<{ posts: PostItem[] }>('/posts?saved=1&limit=30'),
          apiRequest<{ users: PublicUser[] }>('/users/me/blocks'),
        ]);
        setSavedPosts(sRes.posts);
        setBlockedUsers(bRes.users);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setTab('posts');
    loadProfile();
  }, [usernameOrId]);

  async function handleAvatarUpload(file: File | undefined) {
    if (!file) return;
    try {
      const up = await uploadMediaFile(file);
      const res = await apiRequest<{ user: PrivateUser }>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: up.url }),
      });
      onUserUpdated(res.user);
      setProfile(res.user);
      onToast(t(lang, 'save'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleCoverUpload(file: File | undefined) {
    if (!file) return;
    try {
      const up = await uploadMediaFile(file);
      const res = await apiRequest<{ user: PrivateUser }>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ coverUrl: up.url }),
      });
      onUserUpdated(res.user);
      setProfile(res.user);
      onToast(t(lang, 'save'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function saveProfileEdits(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ user: PrivateUser }>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, bio, isPrivate }),
      });
      onUserUpdated(res.user);
      setProfile(res.user);
      setEditOpen(false);
      onToast(t(lang, 'save'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleRelationshipAction() {
    if (!profile) return;
    try {
      if (profile.relationship === 'none') {
        await apiRequest('/friend-requests', { method: 'POST', body: JSON.stringify({ toUserId: profile.id }) });
      } else if (profile.relationship === 'request_sent' && profile.requestId) {
        await apiRequest(`/friend-requests/${profile.requestId}`, { method: 'DELETE' });
      } else if (profile.relationship === 'request_received' && profile.requestId) {
        await apiRequest(`/friend-requests/${profile.requestId}/respond`, {
          method: 'POST',
          body: JSON.stringify({ action: 'accept' }),
        });
      } else if (profile.relationship === 'friend') {
        await apiRequest(`/friends/${profile.id}`, { method: 'DELETE' });
      }
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function toggleFollow() {
    if (!profile) return;
    try {
      await apiRequest(`/follows/${profile.id}`, { method: profile.isFollowing ? 'DELETE' : 'POST' });
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleUnblockProfile() {
    if (!profile) return;
    try {
      await apiRequest(`/users/${profile.id}/block`, { method: 'DELETE' });
      onToast(t(lang, 'unblockUser'));
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleBlockWithScope(scope: BlockScope) {
    if (!profile) return;
    setBlockModalOpen(false);
    try {
      await apiRequest(`/users/${profile.id}/block`, {
        method: 'POST',
        body: JSON.stringify({ scope }),
      });
      const label = scope === 'mp' ? t(lang, 'blockMp') : scope === 'posts' ? t(lang, 'blockPosts') : t(lang, 'blockAll');
      onToast(label);
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function updateBlockedUserScope(userId: string, scope: BlockScope) {
    try {
      await apiRequest(`/users/${userId}/block`, {
        method: 'POST',
        body: JSON.stringify({ scope }),
      });
      setBlockedUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, blockScope: scope } : u)));
      const label = scope === 'mp' ? t(lang, 'blockMp') : scope === 'posts' ? t(lang, 'blockPosts') : t(lang, 'blockAll');
      onToast(label);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function submitPasswordChange(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onToast('Password updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleExportData() {
    try {
      const data = await apiRequest('/auth/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vibemada-${currentUser.username}-data.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleDeleteAccount(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      onLogout();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  if (loading) {
    return <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-[#0A1628] animate-pulse" />;
  }

  if (!profile) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center text-sm text-slate-500">
        {t(lang, 'noResults')}
      </div>
    );
  }

  const coverSrc = validateSafeMediaSrc(profile.coverUrl) || DEFAULT_COVER;

  return (
    <div className="space-y-5">
      {/* Cover + Identity Card */}
      <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="relative h-44 sm:h-56 bg-[#05080F]">
          <img
            src={coverSrc}
            alt="Cover"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          {isOwn && (
            <>
              <input
                ref={coverInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleCoverUpload(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => coverInputRef.current?.click()}
                className="absolute bottom-3 right-3 h-9 px-3 rounded-xl bg-black/60 hover:bg-black/80 text-white text-xs font-medium inline-flex items-center gap-1.5 backdrop-blur-sm"
              >
                <Camera className="w-3.5 h-3.5" />
                {t(lang, 'changeCover')}
              </button>
            </>
          )}
        </div>

        <div className="px-5 pb-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-12 sm:-mt-14 mb-4">
            <div className="relative inline-block">
              <Avatar
                src={profile.avatarUrl}
                name={profile.fullName}
                size="xl"
                className="ring-4 ring-white dark:ring-[#0A1628] rounded-full"
              />
              {isOwn && (
                <>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleAvatarUpload(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center shadow-lg border-2 border-white dark:border-[#0A1628]"
                    aria-label={t(lang, 'changePhoto')}
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isOwn ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setFullName(currentUser.fullName);
                      setBio(currentUser.bio);
                      setIsPrivate(currentUser.isPrivate);
                      setEditOpen(true);
                    }}
                    className="h-9 px-4 rounded-xl bg-[#1D6FFF] text-white text-xs sm:text-sm font-semibold whitespace-nowrap"
                  >
                    {t(lang, 'editProfile')}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Shield className="w-4 h-4 text-[#1D6FFF]" />
                    {t(lang, 'navAdmin')}
                  </button>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300"
                  >
                    <LogOut className="w-4 h-4" />
                    <span className="hidden sm:inline">{t(lang, 'logout')}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleRelationshipAction}
                    className="h-9 px-4 rounded-xl bg-[#1D6FFF] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {profile.relationship === 'friend' ? (
                      <>
                        <UserMinus className="w-4 h-4" /> {t(lang, 'friends')}
                      </>
                    ) : profile.relationship === 'request_sent' ? (
                      <>
                        <UserCheck className="w-4 h-4" /> {t(lang, 'requestSent')}
                      </>
                    ) : profile.relationship === 'request_received' ? (
                      <>
                        <UserCheck className="w-4 h-4" /> {t(lang, 'accept')}
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-4 h-4" /> {t(lang, 'addFriend')}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={toggleFollow}
                    className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold whitespace-nowrap"
                  >
                    {t(lang, profile.isFollowing ? 'following' : 'follow')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMessageUser(profile.id)}
                    className="h-9 px-3.5 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    {t(lang, 'navMessages')}
                  </button>
                  {profile.relationship === 'blocked' ? (
                    <button
                      type="button"
                      onClick={handleUnblockProfile}
                      className="h-9 px-3 rounded-xl border border-red-300 dark:border-red-800 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                    >
                      {t(lang, 'unblockUser')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setBlockModalOpen(true)}
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      profile.relationship === 'blocked'
                        ? 'border-red-400 text-red-500 bg-red-50 dark:bg-red-950/30'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-500'
                    }`}
                    title={t(lang, 'blockUser')}
                    aria-label={t(lang, 'blockUser')}
                  >
                    <Ban className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onReport('user', profile.id)}
                    className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-red-500"
                    title={t(lang, 'report')}
                  >
                    <Flag className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-2xl font-bold">{profile.fullName}</h1>
              {profile.emailVerified && <CheckCircle2 className="w-4 h-4 text-[#1D6FFF]" aria-label={t(lang, 'verified')} />}
              {profile.isPrivate && <Lock className="w-4 h-4 text-slate-400" aria-label={t(lang, 'privateAccount')} />}
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              @{profile.username}
              {profile.role === 'admin' && ' · Admin'}
            </p>
            {profile.bio && <p className="text-sm pt-2 max-w-2xl leading-relaxed">{profile.bio}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 text-sm tabular-nums">
            <span>
              <strong>{formatCount(profile.friendsCount)}</strong>{' '}
              <span className="text-slate-500">{t(lang, 'friends')}</span>
            </span>
            <span>
              <strong>{formatCount(profile.followersCount)}</strong>{' '}
              <span className="text-slate-500">{t(lang, 'followers')}</span>
            </span>
            <span>
              <strong>{formatCount(profile.followingCount)}</strong>{' '}
              <span className="text-slate-500">{t(lang, 'followingLabel')}</span>
            </span>
            <span>
              <strong>{formatCount(profile.postsCount)}</strong>{' '}
              <span className="text-slate-500">{t(lang, 'posts')}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0F2140] overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setTab('posts')}
          className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap ${
            tab === 'posts' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t(lang, 'posts')}
        </button>
        <button
          type="button"
          onClick={() => setTab('videos')}
          className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap ${
            tab === 'videos' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t(lang, 'navVideos')}
        </button>
        <button
          type="button"
          onClick={() => setTab('friends')}
          className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap ${
            tab === 'friends' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t(lang, 'friends')}
        </button>
        {isOwn && (
          <>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'saved' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" /> {t(lang, 'savedPosts')}
            </button>
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'settings' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Settings className="w-3.5 h-3.5" /> {t(lang, 'settings')}
            </button>
          </>
        )}
      </div>

      {/* Content Area */}
      {!canViewContent && tab !== 'settings' ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-12 text-center space-y-2">
          <Lock className="w-7 h-7 mx-auto text-slate-400" />
          <p className="text-sm text-slate-500">{t(lang, 'profilePrivateNotice')}</p>
        </div>
      ) : tab === 'posts' ? (
        <div className="space-y-4">
          {posts.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-10 text-center text-sm text-slate-500">
              {t(lang, 'noPostsYet')}
            </div>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUser={currentUser}
                lang={lang}
                onOpenProfile={onOpenProfile}
                onSearchHashtag={onSearchHashtag}
                onUpdated={(updated) => setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
                onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                onReport={(type, id) => onReport(type, id)}
                onToast={onToast}
              />
            ))
          )}
        </div>
      ) : tab === 'videos' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {videos.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-10 text-center text-sm text-slate-500">
              {t(lang, 'noVideosYet')}
            </div>
          ) : (
            videos.map((v) => (
              <div key={v.id} className="rounded-2xl overflow-hidden bg-black aspect-[9/16] relative">
                <video src={validateSafeMediaSrc(v.videoUrl)} controls muted preload="metadata" className="w-full h-full object-cover" />
              </div>
            ))
          )}
        </div>
      ) : tab === 'friends' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {friendsList.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-10 text-center text-sm text-slate-500">
              {t(lang, 'noFriendsYet')}
            </div>
          ) : (
            friendsList.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onOpenProfile(f.username)}
                className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 text-left hover:border-[#1D6FFF]"
              >
                <Avatar src={f.avatarUrl} name={f.fullName} size="md" />
                <div>
                  <p className="text-sm font-semibold">{f.fullName}</p>
                  <p className="text-xs text-slate-500">@{f.username}</p>
                </div>
              </button>
            ))
          )}
        </div>
      ) : tab === 'saved' && isOwn ? (
        <div className="space-y-4">
          {savedPosts.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] p-10 text-center text-sm text-slate-500">
              {t(lang, 'noPostsYet')}
            </div>
          ) : (
            savedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUser={currentUser}
                lang={lang}
                onOpenProfile={onOpenProfile}
                onSearchHashtag={onSearchHashtag}
                onUpdated={(updated) => setSavedPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
                onDeleted={(id) => setSavedPosts((prev) => prev.filter((p) => p.id !== id))}
                onReport={(type, id) => onReport(type, id)}
                onToast={onToast}
              />
            ))
          )}
        </div>
      ) : tab === 'settings' && isOwn ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Connected Account Identity (Facebook or Phone) */}
          <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {currentUser.authProvider === 'facebook' ? 'Facebook' : t(lang, 'phoneNumber')}
              </h3>
              <span className="text-xs font-semibold text-emerald-600">{t(lang, 'verified')}</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">
              {currentUser.authProvider === 'facebook'
                ? `${currentUser.fullName} (Profil Facebook synchronisé)`
                : currentUser.phone || currentUser.username}
            </p>
          </div>

          {/* Change Password (only for phone/password accounts) */}
          {currentUser.authProvider !== 'facebook' && (
            <form
              onSubmit={submitPasswordChange}
              className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
            >
              <h3 className="font-display text-base font-bold">{t(lang, 'changePassword')}</h3>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={t(lang, 'currentPassword')}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t(lang, 'newPassword')}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
              />
              <button type="submit" className="h-10 px-4 rounded-xl bg-[#1D6FFF] text-white text-xs font-semibold">
                {t(lang, 'save')}
              </button>
            </form>
          )}

          {/* Account Switcher ("Changer de compte / Ajouter un compte") */}
          <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 md:col-span-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-display text-base font-bold flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-[#1D6FFF]" />
                {t(lang, 'switchAccount')}
              </h3>
              {onAddAccount && (
                <button
                  type="button"
                  onClick={onAddAccount}
                  className="h-9 px-3.5 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t(lang, 'addAccount')}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(savedAccounts.length > 0 ? savedAccounts : [{ user: currentUser } as AuthSession]).map((sess) => {
                const isActive = sess.user.id === currentUser.id;
                return (
                  <button
                    key={sess.user.id}
                    type="button"
                    disabled={isActive || !onSwitchAccount}
                    onClick={() => onSwitchAccount && onSwitchAccount(sess)}
                    className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                      isActive
                        ? 'border-[#1D6FFF] bg-[#1D6FFF]/10'
                        : 'border-slate-200 dark:border-slate-700 hover:border-[#1D6FFF] hover:bg-slate-50 dark:hover:bg-[#0F2140]'
                    }`}
                  >
                    <Avatar src={sess.user.avatarUrl} name={sess.user.fullName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{sess.user.fullName}</p>
                      <p className="text-xs text-slate-500 truncate">@{sess.user.username}</p>
                    </div>
                    {isActive && (
                      <span className="text-[11px] font-semibold text-[#1D6FFF] shrink-0">
                        {t(lang, 'activeAccount')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blocked Users (with MP / Posts / All scope control) */}
          <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-base font-bold">{t(lang, 'blockedUsers')}</h3>
            {blockedUsers.length === 0 ? (
              <p className="text-xs text-slate-500">—</p>
            ) : (
              blockedUsers.map((bu) => {
                const scope: BlockScope = bu.blockScope || 'all';
                return (
                  <div key={bu.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-[#05080F] border border-slate-200 dark:border-slate-800 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{bu.fullName}</p>
                      <p className="text-xs text-slate-500 truncate">@{bu.username}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={scope}
                        onChange={(e) => updateBlockedUserScope(bu.id, e.target.value as BlockScope)}
                        className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0A1628] text-xs font-medium"
                        aria-label={t(lang, 'blockScopePrompt')}
                      >
                        <option value="mp">MP</option>
                        <option value="posts">Publications</option>
                        <option value="all">Tout</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/users/${bu.id}/block`, { method: 'DELETE' });
                          setBlockedUsers((prev) => prev.filter((item) => item.id !== bu.id));
                        }}
                        className="h-8 px-2.5 rounded-lg text-xs font-semibold text-[#1D6FFF] hover:bg-[#1D6FFF]/10"
                      >
                        {t(lang, 'unblockUser')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Data Export & Account Deletion */}
          <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <button
              type="button"
              onClick={handleExportData}
              className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-[#0F2140]"
            >
              <Download className="w-4 h-4" />
              {t(lang, 'exportData')}
            </button>
            <form onSubmit={handleDeleteAccount} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-red-600 dark:text-red-400">{t(lang, 'deleteAccount')}</p>
              <div className="flex gap-2">
                <input
                  type={currentUser.authProvider === 'facebook' ? 'text' : 'password'}
                  required
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder={currentUser.authProvider === 'facebook' ? 'DELETE / SUPPRIMER' : t(lang, 'password')}
                  className="flex-1 h-9 px-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#05080F] text-xs"
                />
                <button
                  type="submit"
                  className="h-9 px-3.5 rounded-xl bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> {t(lang, 'delete')}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Profile Modal */}
      {editOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">{t(lang, 'editProfile')}</h3>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={saveProfileEdits} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  {t(lang, 'fullName')}
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  {t(lang, 'bio')}
                </label>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
                />
              </div>
              <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#05080F] border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(e) => setIsPrivate(e.target.checked)}
                  className="mt-0.5 accent-[#1D6FFF]"
                />
                <div>
                  <p className="text-sm font-semibold">{t(lang, 'privateAccount')}</p>
                  <p className="text-xs text-slate-500">{t(lang, 'privateAccountDesc')}</p>
                </div>
              </label>
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold"
              >
                {t(lang, 'save')}
              </button>
            </form>
          </div>
        </div>
      )}
      {/* Block Scope Modal (MP / Posts / All) */}
      {blockModalOpen && profile && (
        <BlockScopeModal
          lang={lang}
          userName={profile.fullName}
          currentScope={profile.blockScope}
          onSelect={handleBlockWithScope}
          onClose={() => setBlockModalOpen(false)}
        />
      )}
    </div>
  );
}
