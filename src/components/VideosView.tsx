import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  Film,
  Flag,
  Globe,
  Heart,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Send,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, formatCount, uploadMediaFile, validateSafeMediaSrc } from '../lib/api';
import { t } from '../lib/i18n';
import type { CommentItem, Language, PrivateUser, VideoItem, Visibility } from '../types';
import { Avatar } from './Avatar';

interface WorldVideoItem {
  id: string;
  youtubeId: string;
  title: string;
  creator: string;
  category: string;
}

// Verified via YouTube oEmbed (public & embeddable)
const WORLD_VIDEOS: WorldVideoItem[] = [
  {
    id: 'w-tana-food',
    youtubeId: 'riRlW_DUFJQ',
    title: 'Madagascar Street Food — 14 Hours Ultimate Food Tour in Antananarivo',
    creator: 'Mark Wiens',
    category: 'Travel · Madagascar',
  },
  {
    id: 'w-baobab-bbq',
    youtubeId: '1jXMCTerqGk',
    title: 'Huge Shrimp BBQ & Avenue of the Baobabs in Madagascar',
    creator: 'Mark Wiens',
    category: 'Travel · Madagascar',
  },
  {
    id: 'w-football-skills',
    youtubeId: 'dMnFfZel4a8',
    title: 'Freestyle Football Skills & Rainbow Flicks',
    creator: 'Chef Playing Football',
    category: 'Sport · Short',
  },
  {
    id: 'w-paris-streets',
    youtubeId: 'uwlWQhbANmg',
    title: 'Paris Walking Tour 4K — The Most Beautiful Streets of Paris',
    creator: 'Luckygirl From the Islands',
    category: 'Travel · France',
  },
  {
    id: 'w-paris-fashion',
    youtubeId: 'ViinUXdB22A',
    title: 'Paris France 4K — Pont Alexandre III, Cafés & Fashion',
    creator: 'PixelPulse Travels',
    category: 'Travel · France',
  },
  {
    id: 'w-london-west-end',
    youtubeId: 'r9UocNb9uoo',
    title: 'Central London Walk — St James’s & West End 4K HDR',
    creator: 'Watched Walker',
    category: 'Travel · UK',
  },
  {
    id: 'w-london-guide',
    youtubeId: 'ZeOIS_tL1Zc',
    title: 'London Walking Tour 4K — Big Ben to Buckingham Palace',
    creator: 'Aeolyn Travel',
    category: 'Travel · UK',
  },
  {
    id: 'w-london-historic',
    youtubeId: 'hAz0gRsDXHs',
    title: 'Exploring the Heart of Historic London 4K HDR',
    creator: 'LONDON CITY WALK',
    category: 'Travel · UK',
  },
  {
    id: 'w-lofi-radio',
    youtubeId: '5qap5aO4i9A',
    title: 'Lofi Hip Hop Radio — Beats to Relax / Study to',
    creator: 'Lofi Girl',
    category: 'Music · Live',
  },
];

function extractYouTubeId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    let candidate = '';
    if (host === 'youtu.be') {
      candidate = parsed.pathname.slice(1).split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') {
        candidate = parsed.searchParams.get('v') || '';
      } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
        candidate = parsed.pathname.split('/')[2] || '';
      }
    }
    return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

interface VideosViewProps {
  currentUser: PrivateUser;
  lang: Language;
  onOpenProfile: (usernameOrId: string) => void;
  onReport: (targetType: 'video', targetId: string) => void;
  onToast: (msg: string) => void;
}

export function VideosView({ currentUser, lang, onOpenProfile, onReport, onToast }: VideosViewProps) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedTab, setFeedTab] = useState<'local' | 'world'>('world');
  const [userChoseTab, setUserChoseTab] = useState(false);
  const [playingWorldId, setPlayingWorldId] = useState<string | null>(null);
  const [worldVideos, setWorldVideos] = useState<WorldVideoItem[]>(WORLD_VIDEOS);
  const [ytLinkInput, setYtLinkInput] = useState('');
  const [muted, setMuted] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [uploading, setUploading] = useState(false);
  const [commentsFor, setCommentsFor] = useState<VideoItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const viewedIds = useRef<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  async function loadVideos() {
    setLoading(true);
    try {
      const res = await apiRequest<{ videos: VideoItem[] }>('/videos');
      setVideos(res.videos);
      if (!userChoseTab && res.videos.length > 0) {
        setFeedTab('local');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadVideos();
  }, []);

  function handlePlayCustomYouTube(e: FormEvent) {
    e.preventDefault();
    const ytId = extractYouTubeId(ytLinkInput);
    if (!ytId) {
      onToast(t(lang, 'invalidYoutubeUrl'));
      return;
    }
    const existing = worldVideos.find((v) => v.youtubeId === ytId);
    if (existing) {
      setPlayingWorldId(existing.id);
      setYtLinkInput('');
      return;
    }
    const newItem: WorldVideoItem = {
      id: `custom-${ytId}`,
      youtubeId: ytId,
      title: 'YouTube Video',
      creator: 'YouTube',
      category: 'Monde',
    };
    setWorldVideos((prev) => [newItem, ...prev]);
    setPlayingWorldId(newItem.id);
    setYtLinkInput('');
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!videoFile) return;
    setUploading(true);
    try {
      const up = await uploadMediaFile(videoFile);
      if (up.mediaType !== 'video') {
        throw new Error('Veuillez sélectionner une vidéo valide.');
      }
      const res = await apiRequest<{ video: VideoItem }>('/videos', {
        method: 'POST',
        body: JSON.stringify({ videoUrl: up.url, caption, visibility }),
      });
      setVideos((prev) => [res.video, ...prev]);
      setUserChoseTab(true);
      setFeedTab('local');
      setUploadOpen(false);
      setVideoFile(null);
      setCaption('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setUploading(false);
    }
  }

  async function toggleLike(video: VideoItem) {
    try {
      const res = await apiRequest<{ liked: boolean; likesCount: number }>(`/videos/${video.id}/like`, {
        method: 'POST',
      });
      setVideos((prev) =>
        prev.map((v) => (v.id === video.id ? { ...v, likedByMe: res.liked, likesCount: res.likesCount } : v)),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function toggleFollow(video: VideoItem) {
    if (!video.author || video.authorId === currentUser.id) return;
    try {
      const method = video.followingAuthor ? 'DELETE' : 'POST';
      const res = await apiRequest<{ following: boolean }>(`/follows/${video.authorId}`, { method });
      setVideos((prev) =>
        prev.map((v) => (v.authorId === video.authorId ? { ...v, followingAuthor: res.following } : v)),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleShare(video: VideoItem) {
    try {
      const res = await apiRequest<{ sharesCount: number }>(`/videos/${video.id}/share`, { method: 'POST' });
      setVideos((prev) => prev.map((v) => (v.id === video.id ? { ...v, sharesCount: res.sharesCount } : v)));
      await navigator.clipboard.writeText(`${window.location.origin}/?video=${encodeURIComponent(video.id)}`).catch(() => {});
      onToast(t(lang, 'linkCopied'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleDelete(videoId: string) {
    try {
      await apiRequest(`/videos/${videoId}`, { method: 'DELETE' });
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function openComments(video: VideoItem) {
    setCommentsFor(video);
    try {
      const res = await apiRequest<{ comments: CommentItem[] }>(`/comments/video/${video.id}`);
      setComments(res.comments);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!commentsFor || !commentText.trim()) return;
    try {
      const res = await apiRequest<{ comment: CommentItem }>(`/comments/video/${commentsFor.id}`, {
        method: 'POST',
        body: JSON.stringify({ text: commentText.trim() }),
      });
      setComments((prev) => [...prev, res.comment]);
      setVideos((prev) =>
        prev.map((v) => (v.id === commentsFor.id ? { ...v, commentsCount: v.commentsCount + 1 } : v)),
      );
      setCommentText('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  function handleVideoInView(videoId: string) {
    if (viewedIds.current.has(videoId)) return;
    viewedIds.current.add(videoId);
    apiRequest<{ viewsCount: number }>(`/videos/${videoId}/view`, { method: 'POST' })
      .then((res) => {
        setVideos((prev) => prev.map((v) => (v.id === videoId ? { ...v, viewsCount: res.viewsCount } : v)));
      })
      .catch(() => {});
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">{t(lang, 'videosTitle')}</h2>
        <div className="flex items-center gap-2">
          {feedTab === 'local' && (
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#1D6FFF]" />}
              <span className="hidden sm:inline">{muted ? t(lang, 'tapForSound') : t(lang, 'mute')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="h-10 px-4 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t(lang, 'uploadVideo')}
          </button>
        </div>
      </div>

      {/* Reels Source Tabs: Monde (International) vs Vibe Mada (Members) */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => {
            setUserChoseTab(true);
            setFeedTab('world');
          }}
          className={`h-10 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
            feedTab === 'world'
              ? 'bg-[#1D6FFF] text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span>{t(lang, 'worldVideosTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setUserChoseTab(true);
            setFeedTab('local');
          }}
          className={`h-10 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
            feedTab === 'local'
              ? 'bg-[#1D6FFF] text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
          }`}
        >
          <Film className="w-4 h-4" />
          <span>
            {t(lang, 'localVideosTab')}
            {videos.length > 0 ? ` (${videos.length})` : ''}
          </span>
        </button>
      </div>

      {feedTab === 'world' ? (
        <div className="space-y-4">
          {/* Paste any YouTube link to play directly inside Vibe Mada */}
          <form
            onSubmit={handlePlayCustomYouTube}
            className="flex items-center gap-2 p-2 rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800"
          >
            <input
              type="text"
              value={ytLinkInput}
              onChange={(e) => setYtLinkInput(e.target.value)}
              placeholder={t(lang, 'pasteYoutubePlaceholder')}
              className="flex-1 h-9 px-3 rounded-xl bg-slate-100 dark:bg-[#05080F] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
            />
            <button
              type="submit"
              className="h-9 px-3.5 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-xs font-semibold shrink-0"
            >
              {t(lang, 'watchVideo')}
            </button>
          </form>

          <p className="text-xs text-slate-500 dark:text-slate-400 px-1">{t(lang, 'worldVideosHint')}</p>

          <div className="grid grid-cols-1 gap-4">
            {worldVideos.map((item) => {
              const isPlaying = playingWorldId === item.id;
              const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(item.youtubeId)}/hqdefault.jpg`;
              const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.youtubeId)}?autoplay=1&rel=0`;
              const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(item.youtubeId)}`;
              return (
                <article
                  key={item.id}
                  className="rounded-2xl overflow-hidden bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 shadow-sm"
                >
                  <div className="relative aspect-video bg-black">
                    {isPlaying ? (
                      <iframe
                        src={embedUrl}
                        title={item.title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPlayingWorldId(item.id)}
                        className="group relative w-full h-full block text-left"
                        aria-label={item.title}
                      >
                        <img
                          src={thumbUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                        <div className="absolute inset-0 flex items-center justify-center">
                          <span className="w-14 h-14 rounded-full bg-[#1D6FFF]/95 group-hover:bg-[#1356D6] text-white flex items-center justify-center shadow-xl transition-transform group-hover:scale-105">
                            <Play className="w-6 h-6 fill-white ml-0.5" />
                          </span>
                        </div>
                        <span className="absolute top-3 left-3 text-[11px] font-semibold text-white bg-black/60 backdrop-blur-sm px-2.5 py-1 rounded-md">
                          {item.category}
                        </span>
                      </button>
                    )}
                  </div>
                  <div className="p-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold leading-snug line-clamp-2 text-[#0A1628] dark:text-slate-100">
                        {item.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.creator}</p>
                    </div>
                    <a
                      href={watchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140] inline-flex items-center gap-1 shrink-0"
                    >
                      <span>{t(lang, 'openOnYouTube')}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : loading ? (
        <div className="h-[68vh] rounded-3xl bg-slate-200/70 dark:bg-[#0A1628] animate-pulse" />
      ) : videos.length === 0 ? (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] py-20 px-6 text-center">
          <p className="font-display text-lg font-semibold">{t(lang, 'noVideosYet')}</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-sm mx-auto">
            {t(lang, 'noVideosSub')}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-11 px-5 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              {t(lang, 'uploadVideo')}
            </button>
            <button
              type="button"
              onClick={() => {
                setUserChoseTab(true);
                setFeedTab('world');
              }}
              className="h-11 px-5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-[#0F2140]"
            >
              <Globe className="w-4 h-4" />
              {t(lang, 'worldVideosTab')}
            </button>
          </div>
        </div>
      ) : (
        <div className="snap-video-feed h-[74vh] max-w-md mx-auto rounded-3xl bg-black overflow-hidden shadow-2xl border border-slate-800">
          {videos.map((video) => (
            <ShortVideoSlide
              key={video.id}
              video={video}
              muted={muted}
              lang={lang}
              currentUser={currentUser}
              onToggleMute={() => setMuted((m) => !m)}
              onVisible={() => handleVideoInView(video.id)}
              onLike={() => toggleLike(video)}
              onFollow={() => toggleFollow(video)}
              onComment={() => openComments(video)}
              onShare={() => handleShare(video)}
              onDelete={() => handleDelete(video.id)}
              onReport={() => onReport('video', video.id)}
              onOpenProfile={onOpenProfile}
            />
          ))}
        </div>
      )}

      {/* Upload Video Modal */}
      {uploadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">{t(lang, 'uploadVideo')}</h3>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpload} className="space-y-4">
              <input
                ref={fileRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full h-32 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center gap-2 text-slate-600 dark:text-slate-300 hover:border-[#1D6FFF]"
              >
                <Plus className="w-6 h-6 text-[#1D6FFF]" />
                <span className="text-xs font-medium px-4 truncate max-w-full">
                  {videoFile ? videoFile.name : 'Choisir une vidéo (toutes tailles)'}
                </span>
              </button>
              <textarea
                rows={3}
                maxLength={500}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={t(lang, 'videoCaption')}
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
              />
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as Visibility)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm"
              >
                <option value="public">{t(lang, 'public')}</option>
                <option value="friends">{t(lang, 'friendsOnly')}</option>
                <option value="private">{t(lang, 'private')}</option>
              </select>
              <button
                type="submit"
                disabled={uploading || !videoFile}
                className="w-full h-11 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {uploading && <Loader2 className="w-4 h-4 animate-spin" />}
                {t(lang, 'publish')}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Video Comments Drawer */}
      {commentsFor && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md max-h-[75vh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-bold">
                {t(lang, 'comment')} ({commentsFor.commentsCount})
              </h3>
              <button
                type="button"
                onClick={() => setCommentsFor(null)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {comments.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">{t(lang, 'writeComment')}</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="flex items-start gap-2.5">
                    <Avatar src={c.author?.avatarUrl} name={c.author?.fullName || 'U'} size="xs" />
                    <div className="flex-1 rounded-2xl bg-slate-100 dark:bg-[#0F2140] px-3.5 py-2 space-y-1.5">
                      <p className="text-xs font-semibold">{c.author?.fullName}</p>
                      {c.text && <p className="text-sm">{c.text}</p>}
                      {c.imageUrl && (
                        <img
                          src={validateSafeMediaSrc(c.imageUrl)}
                          alt="Comment"
                          className="rounded-xl max-h-52 object-contain bg-black/5"
                        />
                      )}
                      {c.audioUrl && (
                        <audio src={validateSafeMediaSrc(c.audioUrl)} controls className="w-full h-9" />
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={t(lang, 'writeComment')}
                className="flex-1 h-10 px-4 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="w-10 h-10 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

interface SlideProps {
  video: VideoItem;
  muted: boolean;
  lang: Language;
  currentUser: PrivateUser;
  onToggleMute: () => void;
  onVisible: () => void;
  onLike: () => void;
  onFollow: () => void;
  onComment: () => void;
  onShare: () => void;
  onDelete: () => void;
  onReport: () => void;
  onOpenProfile: (username: string) => void;
}

function ShortVideoSlide({
  video,
  muted,
  lang,
  currentUser,
  onToggleMute,
  onVisible,
  onLike,
  onFollow,
  onComment,
  onShare,
  onDelete,
  onReport,
  onOpenProfile,
}: SlideProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    const vid = videoRef.current;
    if (!el || !vid) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            onVisible();
            vid.play().then(() => setPaused(false)).catch(() => setPaused(true));
          } else {
            vid.pause();
            setPaused(true);
          }
        }
      },
      { threshold: 0.65 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function togglePlay() {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().then(() => setPaused(false)).catch(() => {});
    } else {
      vid.pause();
      setPaused(true);
    }
  }

  const safeSrc = validateSafeMediaSrc(video.videoUrl);

  return (
    <div ref={containerRef} className="snap-video-item relative w-full h-[74vh] bg-black flex items-center justify-center">
      {safeSrc ? (
        <video
          ref={videoRef}
          src={safeSrc}
          muted={muted}
          loop
          playsInline
          preload="metadata"
          onClick={togglePlay}
          className="w-full h-full object-cover cursor-pointer"
        />
      ) : (
        <div className="text-white/60 text-sm">Video unavailable</div>
      )}

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25" />

      {paused && (
        <button
          type="button"
          onClick={togglePlay}
          className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-black/50 text-white flex items-center justify-center"
          aria-label="Play"
        >
          <Play className="w-7 h-7 fill-white ml-0.5" />
        </button>
      )}

      {/* Top controls */}
      <div className="absolute top-4 right-4 flex items-center gap-2 z-10">
        <button
          type="button"
          onClick={togglePlay}
          className="w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center"
          aria-label={paused ? 'Play' : 'Pause'}
        >
          {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          className="w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center"
          aria-label={muted ? t(lang, 'tapForSound') : t(lang, 'mute')}
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Right Action Rail */}
      <div className="absolute right-3 bottom-20 flex flex-col items-center gap-4 text-white z-10">
        <button type="button" onClick={onLike} className="flex flex-col items-center gap-1">
          <div className={`w-11 h-11 rounded-full flex items-center justify-center ${video.likedByMe ? 'bg-[#1D6FFF]' : 'bg-black/45'}`}>
            <Heart className={`w-5 h-5 ${video.likedByMe ? 'fill-white' : ''}`} />
          </div>
          <span className="text-[11px] font-semibold tabular-nums">{formatCount(video.likesCount)}</span>
        </button>
        <button type="button" onClick={onComment} className="flex flex-col items-center gap-1">
          <div className="w-11 h-11 rounded-full bg-black/45 flex items-center justify-center">
            <MessageCircle className="w-5 h-5" />
          </div>
          <span className="text-[11px] font-semibold tabular-nums">{formatCount(video.commentsCount)}</span>
        </button>
        <button type="button" onClick={onShare} className="flex flex-col items-center gap-1">
          <div className="w-11 h-11 rounded-full bg-black/45 flex items-center justify-center">
            <Share2 className="w-5 h-5" />
          </div>
          <span className="text-[11px] font-semibold tabular-nums">{formatCount(video.sharesCount)}</span>
        </button>
        {(video.authorId === currentUser.id || currentUser.role === 'admin') ? (
          <button type="button" onClick={onDelete} className="w-10 h-10 rounded-full bg-black/45 flex items-center justify-center hover:bg-red-600/80">
            <Trash2 className="w-4 h-4" />
          </button>
        ) : (
          <button type="button" onClick={onReport} className="w-10 h-10 rounded-full bg-black/45 flex items-center justify-center">
            <Flag className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Bottom Metadata */}
      <div className="absolute left-4 right-16 bottom-5 text-white z-10 space-y-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => video.author && onOpenProfile(video.author.username)}
            className="flex items-center gap-2.5 text-left"
          >
            <Avatar src={video.author?.avatarUrl} name={video.author?.fullName || 'U'} size="sm" />
            <span className="text-sm font-semibold">@{video.author?.username}</span>
          </button>
          {video.authorId !== currentUser.id && (
            <button
              type="button"
              onClick={onFollow}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                video.followingAuthor ? 'bg-white/20 text-white' : 'bg-[#1D6FFF] text-white'
              }`}
            >
              {t(lang, video.followingAuthor ? 'following' : 'follow')}
            </button>
          )}
        </div>
        {video.caption && <p className="text-sm text-white/95 leading-snug line-clamp-3">{video.caption}</p>}
        <p className="text-[11px] text-white/70 tabular-nums">
          {formatCount(video.viewsCount)} {t(lang, 'views')}
        </p>
      </div>
    </div>
  );
}
