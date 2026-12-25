import { useRef, useState, type FormEvent } from 'react';
import { Globe, Image as ImageIcon, Loader2, Lock, Users, Video, X } from 'lucide-react';
import { apiRequest, uploadMediaFile } from '../lib/api';
import { t } from '../lib/i18n';
import type { Language, PostItem, PrivateUser, Visibility } from '../types';
import { Avatar } from './Avatar';

interface CreatePostModalProps {
  currentUser: PrivateUser;
  lang: Language;
  onClose: () => void;
  onCreated: (post: PostItem) => void;
  onToast: (msg: string) => void;
}

export function CreatePostModal({ currentUser, lang, onClose, onCreated, onToast }: CreatePostModalProps) {
  const [text, setText] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<{ url: string; isVideo: boolean }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);

  function addFiles(selected: FileList | null, asVideo: boolean) {
    if (!selected || selected.length === 0) return;
    const list = Array.from(selected);
    if (asVideo) {
      const f = list[0];
      setFiles([f]);
      setPreviews([{ url: URL.createObjectURL(f), isVideo: true }]);
    } else {
      const imageOnly = files.some((f) => f.type.startsWith('video/')) ? list : [...files, ...list];
      const capped = imageOnly.slice(0, 6);
      setFiles(capped);
      setPreviews(capped.map((f) => ({ url: URL.createObjectURL(f), isVideo: f.type.startsWith('video/') })));
    }
  }

  function removeFile(idx: number) {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    setPreviews((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() && files.length === 0) return;
    setError('');
    setUploading(true);
    try {
      const mediaUrls: string[] = [];
      let mediaType: 'image' | 'video' = 'image';
      for (const f of files) {
        const uploaded = await uploadMediaFile(f);
        mediaUrls.push(uploaded.url);
        if (uploaded.mediaType === 'video') mediaType = 'video';
      }
      const res = await apiRequest<{ post: PostItem }>('/posts', {
        method: 'POST',
        body: JSON.stringify({
          text: text.trim(),
          mediaUrls,
          mediaType,
          visibility,
        }),
      });
      onCreated(res.post);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : t(lang, 'error');
      setError(message);
      onToast(message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <h2 className="font-display text-lg font-bold">{t(lang, 'createFirstPost')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Avatar src={currentUser.avatarUrl} name={currentUser.fullName} size="md" />
              <div>
                <p className="text-sm font-semibold leading-tight">{currentUser.fullName}</p>
                <p className="text-xs text-slate-500">@{currentUser.username}</p>
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0F2140]">
              {(
                [
                  { id: 'public', icon: Globe, label: t(lang, 'public') },
                  { id: 'friends', icon: Users, label: t(lang, 'friendsOnly') },
                  { id: 'private', icon: Lock, label: t(lang, 'private') },
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVisibility(id)}
                  className={`px-2 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 ${
                    visibility === id ? 'bg-white dark:bg-[#0A1628] text-[#1D6FFF] shadow-sm' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={4}
            maxLength={3000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t(lang, 'whatsOnYourMind')}
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#05080F] text-[15px] focus:outline-none focus:ring-2 focus:ring-[#1D6FFF] resize-none"
          />

          {previews.length > 0 && (
            <div className={`grid gap-2 ${previews.length > 1 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1'}`}>
              {previews.map((p, idx) => (
                <div key={idx} className="relative rounded-xl overflow-hidden bg-black max-h-48">
                  {p.isVideo ? (
                    <video src={p.url} controls muted className="w-full max-h-48 object-contain" />
                  ) : (
                    <img src={p.url} alt={`Preview ${idx + 1}`} className="w-full h-36 object-cover" />
                  )}
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <input
                ref={photoRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => addFiles(e.target.files, false)}
              />
              <input
                ref={videoRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => addFiles(e.target.files, true)}
              />
              <button
                type="button"
                onClick={() => photoRef.current?.click()}
                className="h-10 px-3 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-sm font-medium inline-flex items-center gap-1.5 hover:bg-slate-200 dark:hover:bg-[#16305C]"
              >
                <ImageIcon className="w-4 h-4 text-[#1D6FFF]" />
                {t(lang, 'addPhoto')}
              </button>
              <button
                type="button"
                onClick={() => videoRef.current?.click()}
                className="h-10 px-3 rounded-xl bg-slate-100 dark:bg-[#0F2140] text-sm font-medium inline-flex items-center gap-1.5 hover:bg-slate-200 dark:hover:bg-[#16305C]"
              >
                <Video className="w-4 h-4 text-[#1D6FFF]" />
                {t(lang, 'addVideo')}
              </button>
            </div>

            <button
              type="submit"
              disabled={uploading || (!text.trim() && files.length === 0)}
              className="h-10 px-5 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              {uploading && <Loader2 className="w-4 h-4 animate-spin" />}
              {t(lang, 'publish')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
