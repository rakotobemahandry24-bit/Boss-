import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bookmark,
  Check,
  Flag,
  Globe,
  Heart,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  MessageCircle,
  Mic,
  MoreHorizontal,
  Pencil,
  Send,
  Share2,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatCount, formatRelativeTime, uploadMediaFile, validateSafeMediaSrc } from '../lib/api';
import { t } from '../lib/i18n';
import type { CommentItem, Language, PostItem, PrivateUser } from '../types';
import { Avatar } from './Avatar';

interface PostCardProps {
  post: PostItem;
  currentUser: PrivateUser;
  lang: Language;
  onOpenProfile: (usernameOrId: string) => void;
  onSearchHashtag: (tag: string) => void;
  onUpdated: (post: PostItem) => void;
  onDeleted: (postId: string) => void;
  onReport: (targetType: 'post' | 'comment', targetId: string) => void;
  onToast: (msg: string) => void;
}

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

const REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '😡', '🔥'];

export function PostCard({
  post,
  currentUser,
  lang,
  onOpenProfile,
  onSearchHashtag,
  onUpdated,
  onDeleted,
  onReport,
  onToast,
}: PostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(post.text);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);

  // Top-level comment composer
  const [commentText, setCommentText] = useState('');
  const [commentImageFile, setCommentImageFile] = useState<File | null>(null);
  const [commentImagePreview, setCommentImagePreview] = useState('');
  const [commentAudioBlob, setCommentAudioBlob] = useState<Blob | null>(null);
  const [commentAudioPreview, setCommentAudioPreview] = useState('');
  const [commentAudioDuration, setCommentAudioDuration] = useState(0);
  const [submittingComment, setSubmittingComment] = useState(false);
  const commentImgRef = useRef<HTMLInputElement>(null);

  // Reply composer
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyImageFile, setReplyImageFile] = useState<File | null>(null);
  const [replyImagePreview, setReplyImagePreview] = useState('');
  const [replyAudioBlob, setReplyAudioBlob] = useState<Blob | null>(null);
  const [replyAudioPreview, setReplyAudioPreview] = useState('');
  const [replyAudioDuration, setReplyAudioDuration] = useState(0);
  const [submittingReply, setSubmittingReply] = useState(false);
  const replyImgRef = useRef<HTMLInputElement>(null);

  // Voice recording state (shared single mic recorder targeting either 'comment' or 'reply')
  const [recordingTarget, setRecordingTarget] = useState<'comment' | 'reply' | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  // Lightbox for full-resolution comment photos
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const [shareOpen, setShareOpen] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const [copied, setCopied] = useState(false);

  // Emoji reaction picker (long press on heart or hover on desktop)
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const heldRef = useRef(false);

  const isOwner = post.authorId === currentUser.id;
  const canManage = isOwner || currentUser.role === 'admin';

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (recorderStreamRef.current) {
        recorderStreamRef.current.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  function clearCommentImage() {
    if (commentImagePreview) URL.revokeObjectURL(commentImagePreview);
    setCommentImageFile(null);
    setCommentImagePreview('');
    if (commentImgRef.current) commentImgRef.current.value = '';
  }

  function clearCommentAudio() {
    if (commentAudioPreview) URL.revokeObjectURL(commentAudioPreview);
    setCommentAudioBlob(null);
    setCommentAudioPreview('');
    setCommentAudioDuration(0);
  }

  function clearReplyImage() {
    if (replyImagePreview) URL.revokeObjectURL(replyImagePreview);
    setReplyImageFile(null);
    setReplyImagePreview('');
    if (replyImgRef.current) replyImgRef.current.value = '';
  }

  function clearReplyAudio() {
    if (replyAudioPreview) URL.revokeObjectURL(replyAudioPreview);
    setReplyAudioBlob(null);
    setReplyAudioPreview('');
    setReplyAudioDuration(0);
  }

  function stopRecordingTracks() {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderStreamRef.current) {
      recorderStreamRef.current.getTracks().forEach((tr) => tr.stop());
      recorderStreamRef.current = null;
    }
  }

  async function startVoiceRecording(target: 'comment' | 'reply') {
    if (recordingTarget) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast(t(lang, 'error'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorderStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderChunksRef.current = [];
      recordStartRef.current = Date.now();
      setRecordingSeconds(0);
      setRecordingTarget(target);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recorderChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const elapsed = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const blobType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(recorderChunksRef.current, { type: blobType });
        stopRecordingTracks();
        recorderRef.current = null;
        setRecordingTarget(null);
        setRecordingSeconds(0);
        if (blob.size === 0) return;
        const preview = URL.createObjectURL(blob);
        if (target === 'comment') {
          clearCommentAudio();
          setCommentAudioBlob(blob);
          setCommentAudioPreview(preview);
          setCommentAudioDuration(elapsed);
        } else {
          clearReplyAudio();
          setReplyAudioBlob(blob);
          setReplyAudioPreview(preview);
          setReplyAudioDuration(elapsed);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 300);
    } catch {
      stopRecordingTracks();
      setRecordingTarget(null);
      onToast(lang === 'mg' ? 'Tsy afaka mampiasa micro.' : lang === 'fr' ? 'Micro inaccessible.' : 'Microphone unavailable.');
    }
  }

  function stopVoiceRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }

  function cancelVoiceRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.onstop = () => {
        stopRecordingTracks();
        recorderRef.current = null;
        recorderChunksRef.current = [];
        setRecordingTarget(null);
        setRecordingSeconds(0);
      };
      recorderRef.current.stop();
    } else {
      stopRecordingTracks();
      setRecordingTarget(null);
      setRecordingSeconds(0);
    }
  }

  function blobToAudioFile(blob: Blob, prefix: string): File {
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    return new File([blob], `${prefix}-${Date.now()}.${ext}`, { type: blob.type || `audio/${ext}` });
  }

  async function sendReaction(reaction?: string) {
    setReactionPickerOpen(false);
    try {
      const res = await apiRequest<{
        liked: boolean;
        myReaction: string | null;
        likesCount: number;
        reactionCounts: Record<string, number>;
      }>(`/posts/${post.id}/like`, {
        method: 'POST',
        body: JSON.stringify(reaction ? { reaction } : {}),
      });
      onUpdated({
        ...post,
        likedByMe: res.liked,
        myReaction: res.myReaction,
        likesCount: res.likesCount,
        reactionCounts: res.reactionCounts,
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  function startHoldReaction() {
    heldRef.current = false;
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      setReactionPickerOpen(true);
    }, 380);
  }

  function endHoldReaction() {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  async function toggleSave() {
    try {
      const res = await apiRequest<{ saved: boolean }>(`/posts/${post.id}/save`, { method: 'POST' });
      onUpdated({ ...post, savedByMe: res.saved });
      onToast(res.saved ? t(lang, 'saved') : t(lang, 'save'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ post: PostItem }>(`/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ text: editText }),
      });
      onUpdated(res.post);
      setEditing(false);
      setMenuOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleDelete() {
    setMenuOpen(false);
    try {
      await apiRequest(`/posts/${post.id}`, { method: 'DELETE' });
      onDeleted(post.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function loadComments() {
    setCommentsOpen(true);
    setLoadingComments(true);
    try {
      const res = await apiRequest<{ comments: CommentItem[] }>(`/comments/post/${post.id}`);
      setComments(res.comments);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoadingComments(false);
    }
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if ((!commentText.trim() && !commentImageFile && !commentAudioBlob) || submittingComment) return;
    setSubmittingComment(true);
    try {
      let imageUrl: string | undefined;
      let audioUrl: string | undefined;
      let audioDuration: number | undefined;
      if (commentImageFile) {
        const up = await uploadMediaFile(commentImageFile);
        imageUrl = up.url;
      }
      if (commentAudioBlob) {
        const up = await uploadMediaFile(blobToAudioFile(commentAudioBlob, 'vocal'));
        audioUrl = up.url;
        audioDuration = commentAudioDuration;
      }
      const res = await apiRequest<{ comment: CommentItem }>(`/comments/post/${post.id}`, {
        method: 'POST',
        body: JSON.stringify({
          text: commentText.trim(),
          imageUrl,
          audioUrl,
          audioDuration,
        }),
      });
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      clearCommentImage();
      clearCommentAudio();
      onUpdated({ ...post, commentsCount: post.commentsCount + 1 });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setSubmittingComment(false);
    }
  }

  async function submitReply(parentId: string) {
    if ((!replyText.trim() && !replyImageFile && !replyAudioBlob) || submittingReply) return;
    setSubmittingReply(true);
    try {
      let imageUrl: string | undefined;
      let audioUrl: string | undefined;
      let audioDuration: number | undefined;
      if (replyImageFile) {
        const up = await uploadMediaFile(replyImageFile);
        imageUrl = up.url;
      }
      if (replyAudioBlob) {
        const up = await uploadMediaFile(blobToAudioFile(replyAudioBlob, 'reply-vocal'));
        audioUrl = up.url;
        audioDuration = replyAudioDuration;
      }
      const res = await apiRequest<{ comment: CommentItem }>(`/comments/post/${post.id}`, {
        method: 'POST',
        body: JSON.stringify({
          text: replyText.trim(),
          parentCommentId: parentId,
          imageUrl,
          audioUrl,
          audioDuration,
        }),
      });
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId ? { ...c, replies: [...(c.replies || []), res.comment] } : c,
        ),
      );
      setReplyText('');
      clearReplyImage();
      clearReplyAudio();
      setReplyingTo(null);
      onUpdated({ ...post, commentsCount: post.commentsCount + 1 });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setSubmittingReply(false);
    }
  }

  async function deleteComment(commentId: string, parentId?: string | null) {
    try {
      await apiRequest(`/comments/${commentId}`, { method: 'DELETE' });
      if (parentId) {
        setComments((prev) =>
          prev.map((c) =>
            c.id === parentId ? { ...c, replies: (c.replies || []).filter((r) => r.id !== commentId) } : c,
          ),
        );
      } else {
        setComments((prev) => prev.filter((c) => c.id !== commentId));
      }
      onUpdated({ ...post, commentsCount: Math.max(0, post.commentsCount - 1) });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleShare(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ post: PostItem; sharesCount: number }>(`/posts/${post.id}/share`, {
        method: 'POST',
        body: JSON.stringify({ text: shareNote, visibility: 'public' }),
      });
      onUpdated({ ...post, sharesCount: res.sharesCount });
      setShareNote('');
      setShareOpen(false);
      onToast(t(lang, 'share'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function copyPostLink() {
    const shareUrl = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onToast(t(lang, 'linkCopied'));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast(shareUrl);
    }
  }

  function renderTextWithHashtags(content: string) {
    const parts = content.split(/(#[\p{L}\p{N}_]{2,40})/gu);
    return parts.map((part, idx) =>
      part.startsWith('#') && part.length > 2 ? (
        <button
          key={idx}
          type="button"
          onClick={() => onSearchHashtag(part.slice(1))}
          className="text-[#1D6FFF] hover:underline font-medium"
        >
          {part}
        </button>
      ) : (
        <span key={idx}>{part}</span>
      ),
    );
  }

  function renderCommentMedia(comment: CommentItem) {
    const safeImg = comment.imageUrl ? validateSafeMediaSrc(comment.imageUrl) : '';
    const safeAudio = comment.audioUrl ? validateSafeMediaSrc(comment.audioUrl) : '';
    return (
      <>
        {safeImg && (
          <button
            type="button"
            onClick={() => setLightboxSrc(safeImg)}
            className="mt-2 block rounded-xl overflow-hidden max-w-[260px] border border-slate-200 dark:border-slate-700"
          >
            <img
              src={safeImg}
              alt="Comment photo"
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full max-h-60 object-cover"
            />
          </button>
        )}
        {safeAudio && (
          <div className="mt-2 flex items-center gap-2 max-w-[280px]">
            <audio
              controls
              preload="metadata"
              src={safeAudio}
              className="w-full h-9"
            />
            {comment.audioDuration ? (
              <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                {formatSeconds(comment.audioDuration)}
              </span>
            ) : null}
          </div>
        )}
      </>
    );
  }

  const author = post.author;
  const VisibilityIcon = post.visibility === 'private' ? Lock : post.visibility === 'friends' ? Users : Globe;
  const canSendComment = Boolean(commentText.trim() || commentImageFile || commentAudioBlob) && !submittingComment;
  const canSendReply = Boolean(replyText.trim() || replyImageFile || replyAudioBlob) && !submittingReply;

  return (
    <article className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800/90 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
        <button
          type="button"
          onClick={() => author && onOpenProfile(author.username)}
          className="flex items-center gap-3 text-left min-w-0 group"
        >
          <Avatar src={author?.avatarUrl} name={author?.fullName || 'User'} size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[15px] font-semibold leading-tight group-hover:text-[#1D6FFF] transition-colors truncate">
              <span className="truncate">{author?.fullName || 'Unknown'}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="truncate">@{author?.username || 'user'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums shrink-0">{formatRelativeTime(post.createdAt)}</span>
              <span aria-hidden="true">·</span>
              <VisibilityIcon className="w-3 h-3 shrink-0" aria-label={post.visibility} />
            </div>
          </div>
        </button>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors"
            aria-label="Post options"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 mt-1 w-44 rounded-xl bg-white dark:bg-[#0F2140] border border-slate-200 dark:border-slate-700 shadow-xl py-1 z-20">
              <button
                type="button"
                onClick={() => {
                  copyPostLink();
                  setMenuOpen(false);
                }}
                className="w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-[#16305C]"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Link2 className="w-4 h-4" />}
                {t(lang, 'copyLink')}
              </button>
              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditText(post.text);
                      setEditing(true);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-[#16305C]"
                  >
                    <Pencil className="w-4 h-4" />
                    {t(lang, 'edit')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="w-full px-3.5 py-2 text-left text-sm text-red-600 dark:text-red-400 flex items-center gap-2.5 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-4 h-4" />
                    {t(lang, 'delete')}
                  </button>
                </>
              )}
              {!isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    onReport('post', post.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left text-sm text-red-600 dark:text-red-400 flex items-center gap-2.5 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Flag className="w-4 h-4" />
                  {t(lang, 'report')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Body text or editor */}
      {editing ? (
        <form onSubmit={saveEdit} className="px-4 sm:px-5 pb-3 space-y-2.5">
          <textarea
            rows={3}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-[#0F2140]"
            >
              {t(lang, 'cancel')}
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#1D6FFF] text-white"
            >
              {t(lang, 'save')}
            </button>
          </div>
        </form>
      ) : (
        post.text && (
          <p className="px-4 sm:px-5 pb-3 text-[15px] leading-relaxed whitespace-pre-wrap break-words">
            {renderTextWithHashtags(post.text)}
          </p>
        )
      )}

      {/* Media gallery */}
      {post.mediaUrls.length > 0 && (
        <div
          className={`grid gap-0.5 bg-slate-100 dark:bg-[#05080F] ${
            post.mediaUrls.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {post.mediaUrls.map((rawUrl, i) => {
            const safeUrl = validateSafeMediaSrc(rawUrl);
            if (!safeUrl) return null;
            const isVideo = post.type === 'video' || /\.(mp4|webm|mov|mkv|avi|3gp|m4v|ogv|mpg)$/i.test(safeUrl);
            return isVideo ? (
              <video
                key={i}
                src={safeUrl}
                controls
                muted
                playsInline
                preload="metadata"
                className="w-full max-h-[520px] bg-black object-contain"
              />
            ) : (
              <img
                key={i}
                src={safeUrl}
                alt={`Publication media ${i + 1}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                onClick={() => setLightboxSrc(safeUrl)}
                className={`w-full object-cover cursor-zoom-in ${
                  post.mediaUrls.length === 1 ? 'max-h-[520px]' : 'aspect-square'
                }`}
              />
            );
          })}
        </div>
      )}

      {/* Shared post embed */}
      {post.sharedPost && (
        <div className="mx-4 sm:mx-5 mb-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#05080F]">
          <div className="flex items-center gap-2 mb-2">
            <Avatar src={post.sharedPost.author?.avatarUrl} name={post.sharedPost.author?.fullName || 'User'} size="xs" />
            <span className="text-xs font-semibold">{post.sharedPost.author?.fullName}</span>
            <span className="text-xs text-slate-500">@{post.sharedPost.author?.username}</span>
          </div>
          {post.sharedPost.text && (
            <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{post.sharedPost.text}</p>
          )}
          {post.sharedPost.mediaUrls[0] && (
            <img
              src={validateSafeMediaSrc(post.sharedPost.mediaUrls[0])}
              alt="Shared media"
              referrerPolicy="no-referrer"
              className="mt-2 rounded-lg max-h-72 w-full object-cover"
            />
          )}
        </div>
      )}

      {/* Quiet metrics row with top emoji reactions */}
      {(post.likesCount > 0 || post.commentsCount > 0 || post.sharesCount > 0) && (
        <div className="flex items-center justify-between px-4 sm:px-5 py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums border-b border-slate-100 dark:border-slate-800/70">
          <span className="inline-flex items-center gap-1.5">
            {post.likesCount > 0 && (() => {
              const topEmojis = Object.entries(post.reactionCounts || {})
                .sort((a, b) => b[1] - a[1])
                .slice(0, 3)
                .map(([emoji]) => emoji);
              return topEmojis.length > 0 ? (
                <span className="inline-flex items-center -space-x-1 text-sm" aria-hidden="true">
                  {topEmojis.map((em) => (
                    <span key={em}>{em}</span>
                  ))}
                </span>
              ) : null;
            })()}
            <span>
              {formatCount(post.likesCount)} {t(lang, 'like').toLowerCase()}
            </span>
          </span>
          <div className="flex items-center gap-3">
            <button type="button" onClick={loadComments} className="hover:underline">
              {formatCount(post.commentsCount)} {t(lang, 'comment').toLowerCase()}
            </button>
            <span>
              {formatCount(post.sharesCount)} {t(lang, 'share').toLowerCase()}
            </span>
          </div>
        </div>
      )}

      {/* Action bar */}
      <div className="grid grid-cols-4 px-2 py-1.5 text-xs sm:text-sm font-medium relative">
        <div
          className="relative"
          onMouseLeave={() => setReactionPickerOpen(false)}
        >
          {reactionPickerOpen && (
            <div
              className="absolute bottom-full left-0 mb-2 flex items-center gap-1 px-2 py-1.5 rounded-full bg-white dark:bg-[#0F2140] border border-slate-200 dark:border-slate-700 shadow-2xl z-30 select-none"
              role="menu"
              aria-label={t(lang, 'holdToReact')}
            >
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => sendReaction(emoji)}
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-xl hover:scale-125 transition-transform ${
                    post.myReaction === emoji ? 'bg-[#1D6FFF]/20 ring-1 ring-[#1D6FFF]' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            title={t(lang, 'holdToReact')}
            onPointerDown={startHoldReaction}
            onPointerUp={endHoldReaction}
            onPointerCancel={endHoldReaction}
            onContextMenu={(e) => {
              e.preventDefault();
              setReactionPickerOpen(true);
            }}
            onClick={() => {
              if (heldRef.current) {
                heldRef.current = false;
                return;
              }
              sendReaction();
            }}
            className={`w-full flex items-center justify-center gap-1.5 h-10 rounded-xl transition-colors whitespace-nowrap select-none ${
              post.likedByMe
                ? 'text-[#1D6FFF] bg-[#1D6FFF]/10 font-semibold'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
            }`}
          >
            {post.likedByMe && post.myReaction ? (
              <span className="text-base leading-none">{post.myReaction}</span>
            ) : (
              <Heart className={`w-4 h-4 ${post.likedByMe ? 'fill-current' : ''}`} />
            )}
            <span className="hidden sm:inline">{t(lang, post.likedByMe ? 'liked' : 'like')}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => (commentsOpen ? setCommentsOpen(false) : loadComments())}
          className="flex items-center justify-center gap-1.5 h-10 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors whitespace-nowrap"
        >
          <MessageCircle className="w-4 h-4" />
          <span className="hidden sm:inline">{t(lang, 'comment')}</span>
        </button>
        <button
          type="button"
          onClick={() => setShareOpen((v) => !v)}
          className="flex items-center justify-center gap-1.5 h-10 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors whitespace-nowrap"
        >
          <Share2 className="w-4 h-4" />
          <span className="hidden sm:inline">{t(lang, 'share')}</span>
        </button>
        <button
          type="button"
          onClick={toggleSave}
          className={`flex items-center justify-center gap-1.5 h-10 rounded-xl transition-colors whitespace-nowrap ${
            post.savedByMe
              ? 'text-[#1D6FFF] bg-[#1D6FFF]/10'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
          }`}
        >
          <Bookmark className={`w-4 h-4 ${post.savedByMe ? 'fill-current' : ''}`} />
          <span className="hidden sm:inline">{t(lang, post.savedByMe ? 'saved' : 'save')}</span>
        </button>
      </div>

      {/* Share composer */}
      {shareOpen && (
        <form
          onSubmit={handleShare}
          className="px-4 sm:px-5 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2"
        >
          <input
            type="text"
            value={shareNote}
            onChange={(e) => setShareNote(e.target.value)}
            placeholder={t(lang, 'shareNote')}
            className="flex-1 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
          />
          <button
            type="submit"
            className="h-10 px-4 rounded-xl bg-[#1D6FFF] text-white text-xs font-semibold whitespace-nowrap"
          >
            {t(lang, 'share')}
          </button>
        </form>
      )}

      {/* Comments & replies (with original-quality Photo + Voice Note) */}
      {commentsOpen && (
        <div className="px-4 sm:px-5 pb-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <form onSubmit={submitComment} className="space-y-2">
            {/* Hidden photo picker */}
            <input
              ref={commentImgRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                clearCommentImage();
                setCommentImageFile(file);
                setCommentImagePreview(URL.createObjectURL(file));
              }}
            />

            <div className="flex items-center gap-2">
              <Avatar src={currentUser.avatarUrl} name={currentUser.fullName} size="sm" />
              <div className="flex-1 flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#05080F] pl-3.5 pr-1.5 h-10 focus-within:ring-2 focus-within:ring-[#1D6FFF]">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={t(lang, 'writeComment')}
                  className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => commentImgRef.current?.click()}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:text-[#1D6FFF] hover:bg-slate-200/60 dark:hover:bg-[#0F2140] shrink-0"
                  title={t(lang, 'addPhoto')}
                  aria-label={t(lang, 'addPhoto')}
                >
                  <ImageIcon className="w-4 h-4" />
                </button>
                {recordingTarget === 'comment' ? (
                  <button
                    type="button"
                    onClick={stopVoiceRecording}
                    className="h-7 px-2 rounded-full bg-red-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 animate-pulse"
                    title={t(lang, 'stopRecording')}
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span className="tabular-nums">{formatSeconds(recordingSeconds)}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={recordingTarget !== null}
                    onClick={() => startVoiceRecording('comment')}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:text-[#1D6FFF] hover:bg-slate-200/60 dark:hover:bg-[#0F2140] disabled:opacity-40 shrink-0"
                    title={t(lang, 'voiceNote')}
                    aria-label={t(lang, 'voiceNote')}
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={!canSendComment}
                className="w-10 h-10 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center disabled:opacity-40 shrink-0"
                aria-label={t(lang, 'comment')}
              >
                {submittingComment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </div>

            {recordingTarget === 'comment' && (
              <div className="flex items-center justify-between pl-10 pr-2 text-xs text-red-500">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                  {t(lang, 'recording')} ({formatSeconds(recordingSeconds)})
                </span>
                <button type="button" onClick={cancelVoiceRecording} className="text-slate-500 hover:underline">
                  {t(lang, 'cancel')}
                </button>
              </div>
            )}

            {(commentImagePreview || commentAudioPreview) && (
              <div className="flex flex-wrap items-center gap-2 pl-10">
                {commentImagePreview && (
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 w-20 h-20">
                    <img src={commentImagePreview} alt="Preview" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={clearCommentImage}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center"
                      aria-label={t(lang, 'cancel')}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
                {commentAudioPreview && (
                  <div className="flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-[#0F2140] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700">
                    <audio controls src={commentAudioPreview} className="h-8 w-44" />
                    <span className="text-[11px] text-slate-500 tabular-nums">{formatSeconds(commentAudioDuration)}</span>
                    <button
                      type="button"
                      onClick={clearCommentAudio}
                      className="w-6 h-6 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center"
                      aria-label={t(lang, 'cancel')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </form>

          {loadingComments ? (
            <p className="text-xs text-slate-500 py-2">{t(lang, 'loading')}</p>
          ) : (
            <div className="space-y-3 pt-1">
              {comments.map((comment) => (
                <div key={comment.id} className="space-y-2">
                  <div className="flex items-start gap-2.5">
                    <Avatar src={comment.author?.avatarUrl} name={comment.author?.fullName || 'User'} size="xs" />
                    <div className="flex-1 min-w-0">
                      <div className="rounded-2xl bg-slate-100 dark:bg-[#0F2140] px-3.5 py-2">
                        <button
                          type="button"
                          onClick={() => comment.author && onOpenProfile(comment.author.username)}
                          className="text-xs font-semibold hover:text-[#1D6FFF]"
                        >
                          {comment.author?.fullName}
                        </button>
                        {comment.text && <p className="text-sm leading-snug break-words mt-0.5">{comment.text}</p>}
                        {renderCommentMedia(comment)}
                      </div>
                      <div className="flex items-center gap-3 px-2 pt-1 text-xs text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">{formatRelativeTime(comment.createdAt)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (replyingTo === comment.id) {
                              setReplyingTo(null);
                            } else {
                              setReplyingTo(comment.id);
                              clearReplyImage();
                              clearReplyAudio();
                            }
                          }}
                          className="font-medium hover:text-[#1D6FFF]"
                        >
                          {t(lang, 'reply')}
                        </button>
                        {(comment.authorId === currentUser.id || currentUser.role === 'admin') && (
                          <button
                            type="button"
                            onClick={() => deleteComment(comment.id)}
                            className="hover:text-red-500"
                          >
                            {t(lang, 'delete')}
                          </button>
                        )}
                      </div>

                      {replyingTo === comment.id && (
                        <div className="mt-2 space-y-2">
                          <input
                            ref={replyImgRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              clearReplyImage();
                              setReplyImageFile(file);
                              setReplyImagePreview(URL.createObjectURL(file));
                            }}
                          />
                          <div className="flex items-center gap-1.5">
                            <div className="flex-1 flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#05080F] pl-3 pr-1 h-9 focus-within:ring-2 focus-within:ring-[#1D6FFF]">
                              <input
                                type="text"
                                value={replyText}
                                onChange={(e) => setReplyText(e.target.value)}
                                placeholder={t(lang, 'writeReply')}
                                className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => replyImgRef.current?.click()}
                                className="w-6 h-6 rounded-full flex items-center justify-center text-slate-500 hover:text-[#1D6FFF]"
                                aria-label={t(lang, 'addPhoto')}
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                              </button>
                              {recordingTarget === 'reply' ? (
                                <button
                                  type="button"
                                  onClick={stopVoiceRecording}
                                  className="h-6 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-semibold inline-flex items-center gap-1 animate-pulse"
                                >
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                  <span className="tabular-nums">{formatSeconds(recordingSeconds)}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={recordingTarget !== null}
                                  onClick={() => startVoiceRecording('reply')}
                                  className="w-6 h-6 rounded-full flex items-center justify-center text-slate-500 hover:text-[#1D6FFF] disabled:opacity-40"
                                  aria-label={t(lang, 'voiceNote')}
                                >
                                  <Mic className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={!canSendReply}
                              onClick={() => submitReply(comment.id)}
                              className="h-9 px-3 rounded-full bg-[#1D6FFF] text-white text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                            >
                              {submittingReply && <Loader2 className="w-3 h-3 animate-spin" />}
                              {t(lang, 'reply')}
                            </button>
                          </div>
                          {recordingTarget === 'reply' && (
                            <div className="flex items-center justify-between px-2 text-[11px] text-red-500">
                              <span>{t(lang, 'recording')} ({formatSeconds(recordingSeconds)})</span>
                              <button type="button" onClick={cancelVoiceRecording} className="text-slate-500 hover:underline">
                                {t(lang, 'cancel')}
                              </button>
                            </div>
                          )}
                          {(replyImagePreview || replyAudioPreview) && (
                            <div className="flex flex-wrap items-center gap-2 px-1">
                              {replyImagePreview && (
                                <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 w-16 h-16">
                                  <img src={replyImagePreview} alt="Reply preview" className="w-full h-full object-cover" />
                                  <button
                                    type="button"
                                    onClick={clearReplyImage}
                                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              )}
                              {replyAudioPreview && (
                                <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-[#0F2140] px-2 py-1">
                                  <audio controls src={replyAudioPreview} className="h-7 w-40" />
                                  <button type="button" onClick={clearReplyAudio}>
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {(comment.replies || []).length > 0 && (
                        <div className="mt-2 pl-3 space-y-2 border-l border-slate-200 dark:border-slate-700">
                          {comment.replies!.map((rep) => (
                            <div key={rep.id} className="flex items-start gap-2">
                              <Avatar src={rep.author?.avatarUrl} name={rep.author?.fullName || 'User'} size="xs" />
                              <div className="flex-1 min-w-0">
                                <div className="rounded-2xl bg-slate-100 dark:bg-[#0F2140] px-3 py-1.5">
                                  <span className="text-xs font-semibold">{rep.author?.fullName}</span>
                                  {rep.text && <p className="text-xs leading-snug break-words mt-0.5">{rep.text}</p>}
                                  {renderCommentMedia(rep)}
                                </div>
                                <div className="flex items-center gap-3 px-2 pt-0.5 text-[11px] text-slate-500">
                                  <span>{formatRelativeTime(rep.createdAt)}</span>
                                  {(rep.authorId === currentUser.id || currentUser.role === 'admin') && (
                                    <button
                                      type="button"
                                      onClick={() => deleteComment(rep.id, comment.id)}
                                      className="hover:text-red-500"
                                    >
                                      {t(lang, 'delete')}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Lightbox for original-quality images */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            aria-label={t(lang, 'close')}
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxSrc}
            alt="Full quality view"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </article>
  );
}

