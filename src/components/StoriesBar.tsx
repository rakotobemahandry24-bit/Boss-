import { useRef, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Loader2,
  Music,
  Plus,
  Send,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, formatRelativeTime, uploadMediaFile, validateSafeMediaSrc } from '../lib/api';
import { t } from '../lib/i18n';
import type { Language, PrivateUser, StoryItem } from '../types';
import { Avatar } from './Avatar';

interface StoriesBarProps {
  stories: StoryItem[];
  currentUser: PrivateUser;
  lang: Language;
  onRefresh: () => void;
  onOpenChatWithUser: (userId: string, replyToStoryId?: string, initialText?: string) => void;
  onToast: (msg: string) => void;
}

const GRADIENTS = [
  'from-[#05080F] via-[#0F2140] to-[#1D6FFF]',
  'from-[#0A1628] via-[#133A7C] to-[#3B8BFF]',
  'from-[#090D16] via-[#1E293B] to-[#0F2140]',
];

interface SelectedStoryMusic {
  source: 'youtube' | 'tiktok' | 'audio';
  title: string;
  artist?: string;
  url: string;
  embedId?: string;
}

function getSafeExternalUrl(raw?: string | null): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return '';
  } catch {
    return '';
  }
}

export function StoriesBar({
  stories,
  currentUser,
  lang,
  onRefresh,
  onOpenChatWithUser,
  onToast,
}: StoriesBarProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [activeStory, setActiveStory] = useState<StoryItem | null>(null);
  const [musicMuted, setMusicMuted] = useState(false);

  const [storyMode, setStoryMode] = useState<'text' | 'media'>('text');
  const [storyText, setStoryText] = useState('');
  const [caption, setCaption] = useState('');
  const [gradientIdx, setGradientIdx] = useState(0);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState('');

  // Optional Story Music state
  const [musicEnabled, setMusicEnabled] = useState(false);
  const [musicUrlInput, setMusicUrlInput] = useState('');
  const [loadingMusic, setLoadingMusic] = useState(false);
  const [selectedMusic, setSelectedMusic] = useState<SelectedStoryMusic | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [replyText, setReplyText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  function resetCreateModal() {
    setStoryText('');
    setCaption('');
    setMediaFile(null);
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaPreview('');
    setMusicEnabled(false);
    setMusicUrlInput('');
    setSelectedMusic(null);
    setAudioFile(null);
    if (audioInputRef.current) audioInputRef.current.value = '';
    setCreateOpen(false);
  }

  async function openStory(story: StoryItem) {
    setActiveStory(story);
    setMusicMuted(false);
    setReplyText('');
    try {
      await apiRequest(`/stories/${story.id}/view`, { method: 'POST' });
    } catch {
      // ignore view count failure
    }
  }

  async function handleLoadMusicLink() {
    const url = musicUrlInput.trim();
    if (!url) return;
    setLoadingMusic(true);
    try {
      const data = await apiRequest<{
        source: 'youtube' | 'tiktok';
        embedId?: string;
        url: string;
        title: string;
        artist?: string;
      }>(`/music/oembed?url=${encodeURIComponent(url)}`);
      setAudioFile(null);
      setSelectedMusic({
        source: data.source,
        title: data.title,
        artist: data.artist,
        url: data.url,
        embedId: data.embedId,
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoadingMusic(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      let mediaUrl = '';
      let mediaType: 'image' | 'video' | 'text' = 'text';
      if (storyMode === 'media' && mediaFile) {
        const up = await uploadMediaFile(mediaFile);
        mediaUrl = up.url;
        mediaType = up.mediaType === 'video' ? 'video' : 'image';
      }

      let musicPayload: Record<string, string | undefined> = {};
      if (musicEnabled) {
        if (audioFile) {
          const upAudio = await uploadMediaFile(audioFile);
          musicPayload = {
            musicSource: 'audio',
            musicTitle: selectedMusic?.title || audioFile.name.replace(/\.[^.]+$/, ''),
            musicArtist: currentUser.fullName,
            musicUrl: upAudio.url,
          };
        } else if (selectedMusic) {
          musicPayload = {
            musicSource: selectedMusic.source,
            musicTitle: selectedMusic.title,
            musicArtist: selectedMusic.artist,
            musicUrl: selectedMusic.url,
            musicEmbedId: selectedMusic.embedId,
          };
        }
      }

      await apiRequest('/stories', {
        method: 'POST',
        body: JSON.stringify({
          mediaUrl,
          mediaType,
          text: storyText,
          caption,
          bgGradient: GRADIENTS[gradientIdx],
          ...musicPayload,
        }),
      });
      resetCreateModal();
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReact(storyId: string, emoji: string) {
    try {
      await apiRequest(`/stories/${storyId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      onToast(emoji);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleDelete(storyId: string) {
    try {
      await apiRequest(`/stories/${storyId}`, { method: 'DELETE' });
      setActiveStory(null);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  function handleReplySubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeStory || !replyText.trim()) return;
    const text = replyText.trim();
    const storyAuthorId = activeStory.authorId;
    const storyId = activeStory.id;
    setActiveStory(null);
    setReplyText('');
    onOpenChatWithUser(storyAuthorId, storyId, text);
  }

  const activeHasMusic = Boolean(activeStory && (activeStory.musicTitle || activeStory.musicUrl));
  const activeSafeAudioUrl = activeStory?.musicSource === 'audio' ? validateSafeMediaSrc(activeStory.musicUrl) : '';
  const activeSafeExtUrl = getSafeExternalUrl(activeStory?.musicUrl);

  return (
    <>
      <section className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
        {/* Create Story Card */}
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="relative shrink-0 w-24 h-36 sm:w-28 sm:h-40 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0A1628] flex flex-col items-center justify-center gap-2 hover:border-[#1D6FFF] transition-colors group"
        >
          <div className="w-10 h-10 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center group-hover:scale-105 transition-transform">
            <Plus className="w-5 h-5" />
          </div>
          <span className="text-xs font-semibold px-2 text-center leading-tight">{t(lang, 'addStory')}</span>
        </button>

        {stories.map((story) => {
          const safeUrl = validateSafeMediaSrc(story.mediaUrl);
          return (
            <button
              key={story.id}
              type="button"
              onClick={() => openStory(story)}
              className={`relative shrink-0 w-24 h-36 sm:w-28 sm:h-40 rounded-2xl overflow-hidden text-left group ${
                story.viewedByMe ? 'ring-1 ring-slate-300 dark:ring-slate-700' : 'ring-2 ring-[#1D6FFF]'
              }`}
            >
              {story.mediaType === 'image' && safeUrl ? (
                <img
                  src={safeUrl}
                  alt={story.caption || story.author?.fullName || 'Story'}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : story.mediaType === 'video' && safeUrl ? (
                <video
                  src={safeUrl}
                  muted
                  preload="metadata"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div
                  className={`absolute inset-0 bg-gradient-to-br ${story.bgGradient || GRADIENTS[0]} p-2.5 flex items-center justify-center`}
                >
                  <p className="text-[11px] font-semibold text-white text-center line-clamp-4 leading-snug">
                    {story.text}
                  </p>
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30" />
              <div className="absolute top-2 left-2">
                <Avatar src={story.author?.avatarUrl} name={story.author?.fullName || 'U'} size="xs" ring={!story.viewedByMe} />
              </div>
              {(story.musicTitle || story.musicUrl) && (
                <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center">
                  <Music className="w-3 h-3" />
                </div>
              )}
              <span className="absolute bottom-2 left-2 right-2 text-[11px] font-semibold text-white truncate">
                {story.author?.fullName}
              </span>
            </button>
          );
        })}

        {stories.length === 0 && (
          <div className="flex-1 min-w-[180px] h-36 sm:h-40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700/80 flex flex-col items-center justify-center px-4 text-center">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{t(lang, 'noStoriesYet')}</p>
            <p className="text-[11px] text-slate-500 mt-1">{t(lang, 'storyExpires24h')}</p>
          </div>
        )}
      </section>

      {/* Create Story Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 p-6 my-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">{t(lang, 'addStory')}</h3>
              <button
                type="button"
                onClick={resetCreateModal}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0F2140] mb-4">
              <button
                type="button"
                onClick={() => setStoryMode('text')}
                className={`py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 ${
                  storyMode === 'text' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-500'
                }`}
              >
                <Type className="w-3.5 h-3.5" /> Text
              </button>
              <button
                type="button"
                onClick={() => setStoryMode('media')}
                className={`py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 ${
                  storyMode === 'media' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-500'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" /> Photo / Video
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5">
              {storyMode === 'text' ? (
                <>
                  <div className={`rounded-2xl bg-gradient-to-br ${GRADIENTS[gradientIdx]} p-6 min-h-[160px] flex items-center justify-center`}>
                    <textarea
                      rows={4}
                      maxLength={280}
                      required
                      value={storyText}
                      onChange={(e) => setStoryText(e.target.value)}
                      placeholder={t(lang, 'storyTextPlaceholder')}
                      className="w-full bg-transparent text-white placeholder-white/60 text-center text-lg font-display font-semibold focus:outline-none resize-none"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {GRADIENTS.map((g, i) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGradientIdx(i)}
                        className={`w-8 h-8 rounded-full bg-gradient-to-br ${g} ${
                          i === gradientIdx ? 'ring-2 ring-[#1D6FFF] ring-offset-2 dark:ring-offset-[#0A1628]' : ''
                        }`}
                        aria-label={`Gradient ${i + 1}`}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
                      setMediaFile(f);
                      setMediaPreview(URL.createObjectURL(f));
                    }}
                  />
                  {mediaPreview ? (
                    <div className="relative rounded-2xl overflow-hidden bg-black max-h-60 flex items-center justify-center">
                      {mediaFile?.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|3gp|m4v|ogv|mpg)$/i.test(mediaFile?.name || '') ? (
                        <video src={mediaPreview} controls muted className="max-h-60 w-full object-contain" />
                      ) : (
                        <img src={mediaPreview} alt="Story preview" className="max-h-60 w-full object-cover" />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (mediaPreview) URL.revokeObjectURL(mediaPreview);
                          setMediaFile(null);
                          setMediaPreview('');
                        }}
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="w-full h-36 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center gap-2 text-slate-500 hover:border-[#1D6FFF]"
                    >
                      <ImageIcon className="w-6 h-6" />
                      <span className="text-xs font-medium">Photo / Vidéo</span>
                    </button>
                  )}
                </div>
              )}

              <input
                type="text"
                maxLength={200}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={t(lang, 'storyCaption')}
                className="w-full h-10 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
              />

              {/* Optional Story Music (YouTube / TikTok / Audio file) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#05080F] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Music className="w-3.5 h-3.5 text-[#1D6FFF]" />
                    {t(lang, 'storyMusicOptional')}
                  </span>
                  <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-[#0F2140] p-0.5 rounded-lg text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setMusicEnabled(false);
                        setSelectedMusic(null);
                        setAudioFile(null);
                      }}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        !musicEnabled ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-500'
                      }`}
                    >
                      {t(lang, 'noMusic')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMusicEnabled(true)}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        musicEnabled ? 'bg-[#1D6FFF] text-white shadow-sm' : 'text-slate-500'
                      }`}
                    >
                      {t(lang, 'addMusic')}
                    </button>
                  </div>
                </div>

                {musicEnabled && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={musicUrlInput}
                        onChange={(e) => setMusicUrlInput(e.target.value)}
                        placeholder={t(lang, 'musicLinkPlaceholder')}
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0A1628] text-xs focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                      />
                      <button
                        type="button"
                        disabled={loadingMusic || !musicUrlInput.trim()}
                        onClick={handleLoadMusicLink}
                        className="h-9 px-3 rounded-lg bg-[#1D6FFF] text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1 shrink-0"
                      >
                        {loadingMusic && <Loader2 className="w-3 h-3 animate-spin" />}
                        {t(lang, 'musicLoad')}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <a
                        href="https://www.youtube.com/results?search_query=madagascar+music"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-600/10 text-red-600 dark:text-red-400 font-semibold hover:bg-red-600/20"
                      >
                        YouTube <ExternalLink className="w-3 h-3" />
                      </a>
                      <a
                        href="https://www.tiktok.com/search?q=hira%20malagasy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold hover:opacity-80"
                      >
                        TikTok <ExternalLink className="w-3 h-3" />
                      </a>
                      <input
                        ref={audioInputRef}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setAudioFile(f);
                          setSelectedMusic({
                            source: 'audio',
                            title: f.name.replace(/\.[^.]+$/, ''),
                            artist: currentUser.fullName,
                            url: '',
                          });
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => audioInputRef.current?.click()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1D6FFF]/10 text-[#1D6FFF] font-semibold hover:bg-[#1D6FFF]/20"
                      >
                        <Upload className="w-3 h-3" /> Audio (MP3/M4A)
                      </button>
                    </div>

                    {selectedMusic && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-[#0A1628] border border-[#1D6FFF]/30 px-2.5 py-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{selectedMusic.title}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {selectedMusic.source.toUpperCase()}
                            {selectedMusic.artist ? ` · ${selectedMusic.artist}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMusic(null);
                            setAudioFile(null);
                            setMusicUrlInput('');
                          }}
                          className="w-6 h-6 rounded-full hover:bg-slate-100 dark:hover:bg-[#0F2140] flex items-center justify-center shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <p className="text-xs text-slate-500">{t(lang, 'storyExpires24h')}</p>
              <button
                type="submit"
                disabled={submitting || (storyMode === 'media' && !mediaFile)}
                className="w-full h-11 rounded-xl bg-[#1D6FFF] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {t(lang, 'publish')}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen Story Viewer */}
      {activeStory && (
        <div className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-0 sm:p-6">
          <div className="relative w-full h-full sm:max-w-sm sm:h-[85vh] sm:rounded-3xl overflow-hidden bg-[#05080F] flex flex-col">
            {/* Progress bar */}
            <div className="absolute top-2.5 left-3 right-3 h-1 bg-white/25 rounded-full overflow-hidden z-20">
              <div className="h-full w-full bg-white rounded-full" />
            </div>
            {/* Header */}
            <div className="absolute top-6 left-3 right-3 flex items-center justify-between z-20">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar src={activeStory.author?.avatarUrl} name={activeStory.author?.fullName || 'U'} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white leading-tight truncate">{activeStory.author?.fullName}</p>
                  <p className="text-[11px] text-white/70">{formatRelativeTime(activeStory.createdAt)}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeHasMusic && (
                  <button
                    type="button"
                    onClick={() => setMusicMuted((m) => !m)}
                    className="w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-white/20"
                    aria-label={musicMuted ? t(lang, 'tapForSound') : t(lang, 'mute')}
                  >
                    {musicMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                )}
                {(activeStory.authorId === currentUser.id || currentUser.role === 'admin') && (
                  <button
                    type="button"
                    onClick={() => handleDelete(activeStory.id)}
                    className="w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-red-600/80"
                    aria-label={t(lang, 'delete')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveStory(null)}
                  className="w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-white/20"
                  aria-label={t(lang, 'close')}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 flex items-center justify-center relative overflow-hidden">
              {activeStory.mediaType === 'image' && validateSafeMediaSrc(activeStory.mediaUrl) ? (
                <img
                  src={validateSafeMediaSrc(activeStory.mediaUrl)}
                  alt={activeStory.caption || 'Story'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : activeStory.mediaType === 'video' && validateSafeMediaSrc(activeStory.mediaUrl) ? (
                <video
                  src={validateSafeMediaSrc(activeStory.mediaUrl)}
                  controls
                  autoPlay
                  muted={musicMuted}
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className={`w-full h-full bg-gradient-to-br ${activeStory.bgGradient || GRADIENTS[0]} flex items-center justify-center p-8`}>
                  <p className="font-display text-2xl font-bold text-white text-center leading-snug">
                    {activeStory.text}
                  </p>
                </div>
              )}

              {/* Story Music Badge & Player */}
              {activeHasMusic && (
                <div className="absolute bottom-3 left-3 right-3 z-20 space-y-2">
                  <div className="flex items-center gap-2 bg-black/65 backdrop-blur-md text-white rounded-full px-3 py-1.5 max-w-full">
                    <Music className={`w-3.5 h-3.5 text-[#6BA6FF] shrink-0 ${musicMuted ? '' : 'animate-spin'}`} />
                    <span className="text-xs font-medium truncate flex-1">
                      {activeStory.musicTitle || 'Music'}
                      {activeStory.musicArtist ? ` · ${activeStory.musicArtist}` : ''}
                    </span>
                    {activeSafeExtUrl && activeStory.musicSource !== 'audio' && (
                      <a
                        href={activeSafeExtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-semibold text-[#6BA6FF] hover:underline shrink-0 inline-flex items-center gap-0.5"
                      >
                        {activeStory.musicSource === 'tiktok' ? 'TikTok' : 'YouTube'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  {!musicMuted && activeStory.musicSource === 'audio' && activeSafeAudioUrl && (
                    <audio src={activeSafeAudioUrl} autoPlay loop controls className="w-full h-9 opacity-90" />
                  )}

                  {!musicMuted && activeStory.musicSource === 'youtube' && activeStory.musicEmbedId && (
                    <div className="rounded-xl overflow-hidden bg-black h-[72px] border border-white/15">
                      <iframe
                        title={activeStory.musicTitle || 'YouTube music'}
                        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(activeStory.musicEmbedId)}?autoplay=1&loop=1&playlist=${encodeURIComponent(activeStory.musicEmbedId)}&controls=1`}
                        allow="autoplay; encrypted-media"
                        className="w-full h-full border-0"
                      />
                    </div>
                  )}

                  {!musicMuted && activeStory.musicSource === 'tiktok' && activeStory.musicEmbedId && (
                    <div className="rounded-xl overflow-hidden bg-black h-[110px] border border-white/15">
                      <iframe
                        title={activeStory.musicTitle || 'TikTok music'}
                        src={`https://www.tiktok.com/embed/v2/${encodeURIComponent(activeStory.musicEmbedId)}`}
                        allow="autoplay; encrypted-media"
                        className="w-full h-full border-0"
                      />
                    </div>
                  )}
                </div>
              )}

              {activeStory.caption && (
                <div
                  className={`absolute left-4 right-4 bg-black/50 backdrop-blur-sm text-white text-sm rounded-xl px-3.5 py-2 text-center ${
                    activeHasMusic ? 'bottom-28' : 'bottom-6'
                  }`}
                >
                  {activeStory.caption}
                </div>
              )}
            </div>

            {/* Footer: Viewers for owner, Reply/React for others */}
            <div className="p-3.5 bg-black/80 border-t border-white/10">
              {activeStory.authorId === currentUser.id ? (
                <div className="text-white">
                  <div className="flex items-center gap-2 text-xs text-white/80 mb-2">
                    <Eye className="w-4 h-4" />
                    <span className="tabular-nums">
                      {activeStory.viewersCount} {t(lang, 'viewers')}
                    </span>
                  </div>
                  {(activeStory.viewers || []).length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                      {activeStory.viewers!.map((v) => (
                        <div key={v.id} className="flex items-center gap-1.5 shrink-0 text-xs bg-white/10 rounded-full px-2.5 py-1">
                          <Avatar src={v.avatarUrl} name={v.fullName} size="xs" />
                          <span>{v.fullName}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-center gap-2">
                    {['❤️', '🔥', '😂', '👏', '😮'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleReact(activeStory.id, emoji)}
                        className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/25 text-lg flex items-center justify-center transition-colors"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <form onSubmit={handleReplySubmit} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={t(lang, 'replyPrivately')}
                      className="flex-1 h-10 px-4 rounded-full bg-white/10 border border-white/20 text-white placeholder-white/60 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                    />
                    <button
                      type="submit"
                      disabled={!replyText.trim()}
                      className="w-10 h-10 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center disabled:opacity-40"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

