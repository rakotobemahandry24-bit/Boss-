export type Language = 'fr' | 'mg' | 'en';
export type UserRole = 'user' | 'admin';
export type Visibility = 'public' | 'friends' | 'private';
export type PostType = 'text' | 'photo' | 'photos' | 'video';
export type BlockScope = 'mp' | 'posts' | 'all';

export interface PublicUser {
  id: string;
  fullName: string;
  username: string;
  bio: string;
  avatarUrl: string;
  coverUrl: string;
  isPrivate: boolean;
  role: UserRole;
  emailVerified: boolean;
  suspended: boolean;
  suspendedReason?: string;
  restrictedUntil?: string | null;
  createdAt: string;
  lastSeenAt: string;
  isOnline?: boolean;
  friendsCount?: number;
  followersCount?: number;
  followingCount?: number;
  postsCount?: number;
  videosCount?: number;
  mutualFriendsCount?: number;
  relationship?: 'self' | 'friend' | 'request_sent' | 'request_received' | 'none' | 'blocked' | 'blocked_by';
  blockScope?: BlockScope;
  isFollowing?: boolean;
  requestId?: string;
}

export interface PrivateUser extends PublicUser {
  phone?: string;
  email?: string;
  dateOfBirth?: string;
  authProvider: 'phone' | 'facebook';
  facebookId?: string | null;
  preferredLang: Language;
  updatedAt: string;
}

export interface PostItem {
  id: string;
  authorId: string;
  author?: PublicUser;
  type: PostType;
  text: string;
  mediaUrls: string[];
  hashtags: string[];
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  visibility: Visibility;
  sharedFromPostId?: string | null;
  sharedPost?: PostItem | null;
  likedByMe?: boolean;
  myReaction?: string | null;
  reactionCounts?: Record<string, number>;
  savedByMe?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommentItem {
  id: string;
  targetType: 'post' | 'video';
  targetId: string;
  authorId: string;
  author?: PublicUser;
  parentCommentId?: string | null;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
  audioDuration?: number | null;
  likesCount: number;
  likedByMe?: boolean;
  replies?: CommentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface FriendRequestItem {
  id: string;
  fromUserId: string;
  toUserId: string;
  fromUser?: PublicUser;
  toUser?: PublicUser;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface ChatItem {
  id: string;
  participants: string[];
  otherUser?: PublicUser;
  isRequest: boolean;
  requestRecipientId?: string | null;
  requestStatus: 'accepted' | 'pending' | 'declined';
  lastMessageText: string;
  lastMessageAt: string;
  lastMessageSenderId?: string | null;
  unreadCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageItem {
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  mediaUrl?: string | null;
  mediaType?: 'image' | 'video' | null;
  replyToStoryId?: string | null;
  status: 'sent' | 'delivered' | 'read';
  readAt?: string | null;
  createdAt: string;
}

export interface StoryItem {
  id: string;
  authorId: string;
  author?: PublicUser;
  mediaUrl: string;
  mediaType: 'image' | 'video' | 'text';
  text: string;
  bgGradient?: string;
  caption: string;
  viewersCount: number;
  viewers?: PublicUser[];
  viewedByMe?: boolean;
  reactions: Record<string, string>;
  myReaction?: string | null;
  musicTitle?: string | null;
  musicArtist?: string | null;
  musicSource?: 'youtube' | 'tiktok' | 'audio' | null;
  musicUrl?: string | null;
  musicEmbedId?: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface VideoItem {
  id: string;
  authorId: string;
  author?: PublicUser;
  videoUrl: string;
  thumbnailUrl?: string;
  caption: string;
  hashtags: string[];
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  visibility: Visibility;
  likedByMe?: boolean;
  followingAuthor?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  actorId: string;
  actor?: PublicUser;
  type:
    | 'message'
    | 'friend_request'
    | 'friend_accept'
    | 'like'
    | 'comment'
    | 'reply'
    | 'follow'
    | 'story'
    | 'video'
    | 'system';
  targetId?: string | null;
  targetType?: string | null;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface ReportItem {
  id: string;
  reporterId: string;
  reporter?: PublicUser;
  targetType: 'post' | 'video' | 'user' | 'chat' | 'comment';
  targetId: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export interface AdminLogItem {
  id: string;
  adminId: string;
  admin?: PublicUser;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export interface PlatformSettings {
  appName: string;
  slogan: string;
  allowPublicRegistration: boolean;
  minAgeYears: number;
  maxImageMB: number;
  maxVideoMB: number;
  maintenanceMode: boolean;
  adminClaimed: boolean;
  requiresSetupCode: boolean;
  updatedAt: string;
}

export interface AdminOverview {
  stats: {
    totalUsers: number;
    onlineUsers: number;
    suspendedUsers: number;
    totalPosts: number;
    totalVideos: number;
    totalStories: number;
    totalMessages: number;
    openReports: number;
  };
  users: PrivateUser[];
  reports: ReportItem[];
  adminLogs: AdminLogItem[];
  settings: PlatformSettings;
}

export interface SearchResults {
  users: PublicUser[];
  posts: PostItem[];
  videos: VideoItem[];
  hashtags: { tag: string; count: number }[];
}

export interface AuthSession {
  token: string;
  user: PrivateUser;
  unreadNotifications: number;
  unreadMessages: number;
  pendingFriendRequests: number;
  adminSetupAvailable: boolean;
  requiresSetupCode: boolean;
}

export interface SSEEventPayload {
  type:
    | 'connected'
    | 'message:new'
    | 'message:read'
    | 'typing'
    | 'presence'
    | 'post:new'
    | 'post:update'
    | 'post:delete'
    | 'video:new'
    | 'video:update'
    | 'video:delete'
    | 'story:new'
    | 'story:delete'
    | 'notification:new'
    | 'friend:update'
    | 'call:signal';
  data: Record<string, unknown>;
}

export interface CallSignalPayload {
  callId: string;
  fromUserId: string;
  fromUser?: PublicUser;
  callType: 'audio' | 'video';
  signalType: 'offer' | 'answer' | 'ice' | 'reject' | 'end';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}
