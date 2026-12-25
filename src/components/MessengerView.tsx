import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Image as ImageIcon,
  Loader2,
  Phone,
  Search,
  Send,
  Trash2,
  Video,
} from 'lucide-react';
import { apiRequest, formatRelativeTime, uploadMediaFile, validateSafeMediaSrc } from '../lib/api';
import { t } from '../lib/i18n';
import type { BlockScope, ChatItem, Language, MessageItem, PrivateUser, PublicUser, SSEEventPayload } from '../types';
import { Avatar } from './Avatar';
import { BlockScopeModal } from './BlockScopeModal';

interface MessengerViewProps {
  currentUser: PrivateUser;
  lang: Language;
  initialChatId?: string | null;
  initialDraft?: string;
  initialStoryId?: string;
  latestEvent: SSEEventPayload | null;
  onlineUserIds: Set<string>;
  onReport: (targetType: 'chat' | 'user', targetId: string) => void;
  onOpenProfile: (username: string) => void;
  onUnreadChanged: () => void;
  onStartCall?: (peer: PublicUser, callType: 'audio' | 'video') => void;
  onToast: (msg: string) => void;
}

export function MessengerView({
  currentUser,
  lang,
  initialChatId,
  initialDraft,
  initialStoryId,
  latestEvent,
  onlineUserIds,
  onReport,
  onOpenProfile,
  onUnreadChanged,
  onStartCall,
  onToast,
}: MessengerViewProps) {
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(initialChatId || null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<'chats' | 'requests'>('chats');
  const [draft, setDraft] = useState(initialDraft || '');
  const [sending, setSending] = useState(false);
  const [typingByChat, setTypingByChat] = useState<Record<string, boolean>>({});
  const [blockTarget, setBlockTarget] = useState<PublicUser | null>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeChat = chats.find((c) => c.id === activeChatId) || null;

  async function loadChats() {
    setLoadingChats(true);
    try {
      const res = await apiRequest<{ chats: ChatItem[] }>('/chats');
      setChats(res.chats);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoadingChats(false);
    }
  }

  async function loadMessages(chatId: string) {
    setLoadingMsgs(true);
    try {
      const res = await apiRequest<{ messages: MessageItem[] }>(`/chats/${chatId}/messages`);
      setMessages(res.messages);
      await apiRequest(`/chats/${chatId}/read`, { method: 'POST' });
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c)));
      onUnreadChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setLoadingMsgs(false);
    }
  }

  useEffect(() => {
    loadChats();
  }, []);

  useEffect(() => {
    if (initialChatId) {
      setActiveChatId(initialChatId);
    }
  }, [initialChatId]);

  useEffect(() => {
    if (activeChatId) {
      loadMessages(activeChatId);
    }
  }, [activeChatId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChatId]);

  // Handle real-time SSE events
  useEffect(() => {
    if (!latestEvent) return;
    if (latestEvent.type === 'message:new') {
      const chatId = String(latestEvent.data.chatId || '');
      const msg = latestEvent.data.message as MessageItem | undefined;
      if (!msg) return;
      if (chatId === activeChatId) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderId !== currentUser.id) {
          apiRequest(`/chats/${chatId}/read`, { method: 'POST' }).catch(() => {});
        }
      }
      setChats((prev) => {
        const exists = prev.some((c) => c.id === chatId);
        if (!exists) {
          loadChats();
          return prev;
        }
        return prev
          .map((c) =>
            c.id === chatId
              ? {
                  ...c,
                  lastMessageText: msg.text || (msg.mediaType === 'video' ? '[Video]' : '[Photo]'),
                  lastMessageAt: msg.createdAt,
                  lastMessageSenderId: msg.senderId,
                  unreadCount:
                    chatId === activeChatId || msg.senderId === currentUser.id ? 0 : (c.unreadCount || 0) + 1,
                }
              : c,
          )
          .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
      });
      onUnreadChanged();
    } else if (latestEvent.type === 'message:read') {
      const chatId = String(latestEvent.data.chatId || '');
      const readAt = String(latestEvent.data.readAt || '');
      if (chatId === activeChatId) {
        setMessages((prev) =>
          prev.map((m) => (m.senderId === currentUser.id ? { ...m, status: 'read', readAt } : m)),
        );
      }
    } else if (latestEvent.type === 'typing') {
      const chatId = String(latestEvent.data.chatId || '');
      const isTyping = Boolean(latestEvent.data.isTyping);
      setTypingByChat((prev) => ({ ...prev, [chatId]: isTyping }));
    }
  }, [latestEvent]);

  function emitTyping(isTyping: boolean) {
    if (!activeChatId) return;
    apiRequest(`/chats/${activeChatId}/typing`, {
      method: 'POST',
      body: JSON.stringify({ isTyping }),
    }).catch(() => {});
  }

  async function sendMessage(e?: FormEvent, mediaUrl?: string, mediaType?: 'image' | 'video') {
    if (e) e.preventDefault();
    if (!activeChatId) return;
    if (!draft.trim() && !mediaUrl) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: MessageItem }>(`/chats/${activeChatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          text: draft.trim(),
          mediaUrl,
          mediaType,
          replyToStoryId: initialStoryId,
        }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setDraft('');
      emitTyping(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setSending(false);
    }
  }

  async function handleMediaUpload(file: File | undefined) {
    if (!file || !activeChatId) return;
    setSending(true);
    try {
      const up = await uploadMediaFile(file);
      if (up.mediaType === 'image' || up.mediaType === 'video') {
        await sendMessage(undefined, up.url, up.mediaType);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteChat(chatId: string) {
    try {
      await apiRequest(`/chats/${chatId}`, { method: 'DELETE' });
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      if (activeChatId === chatId) {
        setActiveChatId(null);
        setMessages([]);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleBlockUser(userId: string, scope: BlockScope) {
    try {
      await apiRequest(`/users/${userId}/block`, {
        method: 'POST',
        body: JSON.stringify({ scope }),
      });
      onToast(
        scope === 'mp' ? t(lang, 'blockMp') : scope === 'posts' ? t(lang, 'blockPosts') : t(lang, 'blockAll'),
      );
      setBlockTarget(null);
      loadChats();
      if (scope === 'mp' || scope === 'all') {
        setActiveChatId(null);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  async function handleRequestAction(chatId: string, action: 'accept' | 'decline') {
    try {
      await apiRequest(`/chats/${chatId}/request-action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      loadChats();
      if (action === 'decline' && activeChatId === chatId) setActiveChatId(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t(lang, 'error'));
    }
  }

  const filteredChats = chats.filter((c) => {
    const isIncomingRequest = c.isRequest && c.requestRecipientId === currentUser.id && c.requestStatus === 'pending';
    if (tab === 'requests' ? !isIncomingRequest : isIncomingRequest) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.otherUser?.fullName.toLowerCase().includes(q) ||
      c.otherUser?.username.toLowerCase().includes(q) ||
      c.lastMessageText.toLowerCase().includes(q)
    );
  });

  const requestsCount = chats.filter(
    (c) => c.isRequest && c.requestRecipientId === currentUser.id && c.requestStatus === 'pending',
  ).length;

  return (
    <div className="bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 h-[calc(100dvh-10rem)] md:h-[calc(100dvh-7.5rem)] min-h-[480px]">
      {/* Conversations Sidebar */}
      <div
        className={`md:col-span-5 lg:col-span-4 border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0 ${
          activeChatId ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold">{t(lang, 'messagesTitle')}</h2>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t(lang, 'searchConversations')}
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-100 dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
            />
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0F2140]">
            <button
              type="button"
              onClick={() => setTab('chats')}
              className={`py-1.5 text-xs font-semibold rounded-lg ${
                tab === 'chats' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-500'
              }`}
            >
              {t(lang, 'chats')}
            </button>
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`py-1.5 text-xs font-semibold rounded-lg ${
                tab === 'requests' ? 'bg-white dark:bg-[#0A1628] shadow-sm' : 'text-slate-500'
              }`}
            >
              {t(lang, 'messageRequests')}
              {requestsCount > 0 ? ` (${requestsCount})` : ''}
            </button>
          </div>
        </div>

        {/* Facebook Messenger-style Online Strip */}
        {(() => {
          const onlineChats = chats.filter(
            (c) => c.otherUser && (onlineUserIds.has(c.otherUser.id) || c.otherUser.isOnline),
          );
          if (onlineChats.length === 0) return null;
          return (
            <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800/60 flex items-center gap-3 overflow-x-auto no-scrollbar">
              {onlineChats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveChatId(c.id)}
                  className="flex flex-col items-center gap-1 shrink-0 w-14 group"
                >
                  <Avatar
                    src={c.otherUser?.avatarUrl}
                    name={c.otherUser?.fullName || 'U'}
                    size="md"
                    showOnline
                    isOnline
                  />
                  <span className="text-[11px] font-medium truncate w-full text-center text-slate-600 dark:text-slate-300 group-hover:text-[#1D6FFF]">
                    {c.otherUser?.fullName.split(' ')[0]}
                  </span>
                </button>
              ))}
            </div>
          );
        })()}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
          {loadingChats ? (
            <p className="p-6 text-sm text-slate-500 text-center">{t(lang, 'loading')}</p>
          ) : filteredChats.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold">{t(lang, 'noChatsYet')}</p>
              <p className="text-xs text-slate-500 mt-1">{t(lang, 'noChatsSub')}</p>
            </div>
          ) : (
            filteredChats.map((chat) => {
              const other = chat.otherUser;
              const isOnline = Boolean(other && (onlineUserIds.has(other.id) || other.isOnline));
              const isActive = chat.id === activeChatId;
              return (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => setActiveChatId(chat.id)}
                  className={`w-full flex items-center gap-3 p-3.5 text-left transition-colors ${
                    isActive ? 'bg-[#1D6FFF]/10 dark:bg-[#1D6FFF]/15' : 'hover:bg-slate-50 dark:hover:bg-[#0F2140]/60'
                  }`}
                >
                  <Avatar
                    src={other?.avatarUrl}
                    name={other?.fullName || 'User'}
                    size="md"
                    showOnline
                    isOnline={isOnline}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{other?.fullName || 'User'}</span>
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatRelativeTime(chat.lastMessageAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {typingByChat[chat.id] ? t(lang, 'typing') : chat.lastMessageText || t(lang, 'typeMessage')}
                      </p>
                      {(chat.unreadCount ?? 0) > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#1D6FFF] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                          {chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Chat Conversation Pane */}
      <div className={`md:col-span-7 lg:col-span-8 flex flex-col min-h-0 ${activeChatId ? 'flex' : 'hidden md:flex'}`}>
        {!activeChat ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500">
            <p className="font-display text-lg font-semibold text-[#0A1628] dark:text-slate-200">
              {t(lang, 'messagesTitle')}
            </p>
            <p className="text-sm mt-1 max-w-xs">{t(lang, 'noChatsSub')}</p>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveChatId(null)}
                  className="md:hidden w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => activeChat.otherUser && onOpenProfile(activeChat.otherUser.username)}
                  className="flex items-center gap-3 text-left min-w-0"
                >
                  <Avatar
                    src={activeChat.otherUser?.avatarUrl}
                    name={activeChat.otherUser?.fullName || 'User'}
                    size="sm"
                    showOnline
                    isOnline={Boolean(activeChat.otherUser && (onlineUserIds.has(activeChat.otherUser.id) || activeChat.otherUser.isOnline))}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{activeChat.otherUser?.fullName}</p>
                    <p className="text-xs text-slate-500">
                      {typingByChat[activeChat.id]
                        ? t(lang, 'typing')
                        : activeChat.otherUser && (onlineUserIds.has(activeChat.otherUser.id) || activeChat.otherUser.isOnline)
                        ? t(lang, 'online')
                        : t(lang, 'offline')}
                    </p>
                  </div>
                </button>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {activeChat.otherUser && onStartCall && (
                  <>
                    <button
                      type="button"
                      onClick={() => onStartCall(activeChat.otherUser!, 'audio')}
                      className="w-9 h-9 rounded-full flex items-center justify-center text-[#1D6FFF] hover:bg-[#1D6FFF]/10 transition-colors"
                      title={t(lang, 'audioCall')}
                      aria-label={t(lang, 'audioCall')}
                    >
                      <Phone className="w-[18px] h-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(activeChat.otherUser!, 'video')}
                      className="w-9 h-9 rounded-full flex items-center justify-center text-[#1D6FFF] hover:bg-[#1D6FFF]/10 transition-colors"
                      title={t(lang, 'videoCall')}
                      aria-label={t(lang, 'videoCall')}
                    >
                      <Video className="w-[18px] h-[18px]" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onReport('chat', activeChat.id)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#0F2140]"
                  title={t(lang, 'report')}
                >
                  <Flag className="w-4 h-4" />
                </button>
                {activeChat.otherUser && (
                  <button
                    type="button"
                    onClick={() => setBlockTarget(activeChat.otherUser!)}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                    title={t(lang, 'blockUser')}
                  >
                    <Ban className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteChat(activeChat.id)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                  title={t(lang, 'deleteConversation')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Incoming Message Request Banner */}
            {activeChat.isRequest &&
              activeChat.requestRecipientId === currentUser.id &&
              activeChat.requestStatus === 'pending' && (
                <div className="px-4 py-3 bg-[#1D6FFF]/10 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-xs font-medium">{t(lang, 'messageRequests')}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRequestAction(activeChat.id, 'accept')}
                      className="px-3 py-1.5 rounded-lg bg-[#1D6FFF] text-white text-xs font-semibold"
                    >
                      {t(lang, 'acceptRequest')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestAction(activeChat.id, 'decline')}
                      className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-semibold"
                    >
                      {t(lang, 'declineRequest')}
                    </button>
                  </div>
                </div>
              )}

            {/* Messages Thread */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F4F6FA]/60 dark:bg-[#05080F]/60">
              {loadingMsgs ? (
                <p className="text-xs text-slate-500 text-center py-6">{t(lang, 'loading')}</p>
              ) : (
                (() => {
                  const lastReadMineId = [...messages]
                    .reverse()
                    .find((x) => x.senderId === currentUser.id && x.status === 'read')?.id;
                  return messages.map((m) => {
                    const mine = m.senderId === currentUser.id;
                    const safeMedia = validateSafeMediaSrc(m.mediaUrl);
                    const isLastRead = mine && m.id === lastReadMineId;
                    return (
                      <div key={m.id} className="space-y-1">
                        <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[78%] rounded-2xl px-3.5 py-2 space-y-1.5 ${
                              mine
                                ? 'bg-[#1D6FFF] text-white rounded-br-md'
                                : 'bg-white dark:bg-[#0F2140] text-[#0A1628] dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-bl-md'
                            }`}
                          >
                            {safeMedia &&
                              (m.mediaType === 'video' ? (
                                <video src={safeMedia} controls muted className="rounded-xl max-h-60 w-full bg-black" />
                              ) : (
                                <img
                                  src={safeMedia}
                                  alt="Message attachment"
                                  referrerPolicy="no-referrer"
                                  className="rounded-xl max-h-60 w-full object-cover"
                                />
                              ))}
                            {m.text && <p className="text-sm leading-snug whitespace-pre-wrap break-words">{m.text}</p>}
                            <div
                              className={`flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                                mine ? 'text-white/75' : 'text-slate-400'
                              }`}
                            >
                              <span>{formatRelativeTime(m.createdAt)}</span>
                              {mine &&
                                (m.status === 'read' ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-white" aria-label={t(lang, 'seen')} />
                                ) : m.status === 'delivered' ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-white/60" aria-label={t(lang, 'delivered')} />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-white/60" aria-label={t(lang, 'sent')} />
                                ))}
                            </div>
                          </div>
                        </div>
                        {isLastRead && (
                          <div className="flex items-center justify-end gap-1 pr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <span>{t(lang, 'seen')}</span>
                            {activeChat.otherUser && (
                              <Avatar src={activeChat.otherUser.avatarUrl} name={activeChat.otherUser.fullName} size="xs" />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  });
                })()
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => sendMessage(e)}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-white dark:bg-[#0A1628]"
            >
              <input
                ref={mediaInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={(e) => handleMediaUpload(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#0F2140] shrink-0"
                aria-label="Send photo or video"
              >
                <ImageIcon className="w-5 h-5" />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  emitTyping(true);
                  if (typingTimer.current) clearTimeout(typingTimer.current);
                  typingTimer.current = setTimeout(() => emitTyping(false), 1800);
                }}
                placeholder={t(lang, 'typeMessage')}
                className="flex-1 h-10 px-4 rounded-full bg-slate-100 dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="w-10 h-10 rounded-full bg-[#1D6FFF] text-white flex items-center justify-center disabled:opacity-40 shrink-0"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
          </>
        )}
      </div>
      {blockTarget && (
        <BlockScopeModal
          lang={lang}
          userName={blockTarget.fullName}
          currentScope={blockTarget.blockScope}
          onSelect={(scope) => handleBlockUser(blockTarget.id, scope)}
          onClose={() => setBlockTarget(null)}
        />
      )}
    </div>
  );
}
