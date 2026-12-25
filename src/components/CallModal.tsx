import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { t } from '../lib/i18n';
import type { CallSignalPayload, Language, PublicUser } from '../types';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callId: string;
  peer: PublicUser;
  callType: 'audio' | 'video';
  direction: 'outgoing' | 'incoming';
  initialOffer?: RTCSessionDescriptionInit;
}

interface CallModalProps {
  session: ActiveCallSession;
  lang: Language;
  incomingSignal: CallSignalPayload | null;
  onClose: (toastMsg?: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function CallModal({ session, lang, incomingSignal, onClose }: CallModalProps) {
  const [status, setStatus] = useState<'ringing' | 'connecting' | 'connected'>(
    session.direction === 'incoming' ? 'ringing' : 'connecting',
  );
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(session.callType === 'audio');
  const [elapsed, setElapsed] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const timerRef = useRef<number | null>(null);
  const closedRef = useRef(false);

  function cleanup() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((tr) => tr.stop());
      localStreamRef.current = null;
    }
  }

  function sendSignal(signalType: CallSignalPayload['signalType'], extra?: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) {
    return apiRequest('/calls/signal', {
      method: 'POST',
      body: JSON.stringify({
        targetUserId: session.peer.id,
        callId: session.callId,
        callType: session.callType,
        signalType,
        ...extra,
      }),
    }).catch(() => {});
  }

  function finish(msg?: string, notifyPeer = true) {
    if (closedRef.current) return;
    closedRef.current = true;
    if (notifyPeer) {
      sendSignal(session.direction === 'incoming' && status === 'ringing' ? 'reject' : 'end');
    }
    cleanup();
    onClose(msg);
  }

  function startTimer() {
    if (timerRef.current !== null) return;
    timerRef.current = window.setInterval(() => {
      setElapsed((s) => s + 1);
    }, 1000);
  }

  async function initPeerConnection(stream: MediaStream) {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal('ice', { candidate: event.candidate.toJSON() });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (!remoteStream) return;
      if (session.callType === 'video' && remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      } else if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
      }
      setStatus('connected');
      startTimer();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setStatus('connected');
        startTimer();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        finish(t(lang, 'callEnded'), false);
      }
    };

    return pc;
  }

  async function flushPendingIce(pc: RTCPeerConnection) {
    while (pendingIceRef.current.length > 0) {
      const cand = pendingIceRef.current.shift();
      if (cand) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore malformed ICE
        }
      }
    }
  }

  async function getLocalMedia(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices?.getUserMedia) {
      finish(t(lang, 'callUnavailable'), true);
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: session.callType === 'video' ? { facingMode: 'user' } : false,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch {
      finish(t(lang, 'callUnavailable'), true);
      return null;
    }
  }

  // Outgoing call auto-starts offer
  useEffect(() => {
    if (session.direction !== 'outgoing') return;
    let cancelled = false;
    (async () => {
      const stream = await getLocalMedia();
      if (!stream || cancelled || closedRef.current) return;
      const pc = await initPeerConnection(stream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await apiRequest('/calls/signal', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: session.peer.id,
          callId: session.callId,
          callType: session.callType,
          signalType: 'offer',
          sdp: offer,
        }),
      }).catch((err) => {
        finish(err instanceof Error ? err.message : t(lang, 'error'), false);
      });
    })();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);

  // Cleanup on unmount for incoming
  useEffect(() => {
    if (session.direction !== 'incoming') return;
    return () => cleanup();
  }, []);

  // Handle incoming signaling messages for this callId
  useEffect(() => {
    if (!incomingSignal || incomingSignal.callId !== session.callId) return;
    const { signalType, sdp, candidate } = incomingSignal;
    if (signalType === 'reject' || signalType === 'end') {
      finish(t(lang, 'callEnded'), false);
      return;
    }
    const pc = pcRef.current;
    if (signalType === 'answer' && sdp && pc) {
      pc.setRemoteDescription(new RTCSessionDescription(sdp))
        .then(() => flushPendingIce(pc))
        .catch(() => {});
    } else if (signalType === 'ice' && candidate) {
      if (pc && pc.remoteDescription) {
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(candidate);
      }
    }
  }, [incomingSignal]);

  async function acceptIncomingCall() {
    if (!session.initialOffer) {
      finish(t(lang, 'callEnded'), false);
      return;
    }
    setStatus('connecting');
    const stream = await getLocalMedia();
    if (!stream || closedRef.current) return;
    const pc = await initPeerConnection(stream);
    await pc.setRemoteDescription(new RTCSessionDescription(session.initialOffer));
    await flushPendingIce(pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await sendSignal('answer', { sdp: answer });
  }

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micMuted;
    stream.getAudioTracks().forEach((tr) => {
      tr.enabled = !next;
    });
    setMicMuted(next);
  }

  function toggleCam() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !camOff;
    stream.getVideoTracks().forEach((tr) => {
      tr.enabled = !next;
    });
    setCamOff(next);
  }

  return (
    <div className="fixed inset-0 z-[70] bg-[#05080F]/95 backdrop-blur-md flex flex-col items-center justify-between p-6 text-white">
      {/* Remote audio element for audio-only calls */}
      {session.callType === 'audio' && <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />}

      {/* Remote video background (video call) */}
      {session.callType === 'video' && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`absolute inset-0 w-full h-full object-cover ${status === 'connected' ? 'opacity-100' : 'opacity-20'}`}
        />
      )}

      {/* Local PiP preview (video call) */}
      {session.callType === 'video' && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="absolute top-5 right-5 z-20 w-24 h-36 sm:w-32 sm:h-44 rounded-2xl object-cover border border-white/25 bg-black shadow-2xl"
        />
      )}

      {/* Top info */}
      <div className="relative z-10 text-center mt-10 sm:mt-16 space-y-3">
        <div className="flex justify-center">
          <div className={`rounded-full p-1 ${status === 'ringing' || status === 'connecting' ? 'ring-4 ring-[#1D6FFF]/50 animate-pulse' : 'ring-2 ring-emerald-400/70'}`}>
            <Avatar src={session.peer.avatarUrl} name={session.peer.fullName} size="xl" />
          </div>
        </div>
        <h2 className="font-display text-2xl font-bold">{session.peer.fullName}</h2>
        <p className="text-sm text-white/75 tabular-nums">
          {status === 'connected'
            ? formatDuration(elapsed)
            : session.direction === 'incoming'
            ? `${t(lang, 'incomingCall')} · ${session.callType === 'video' ? t(lang, 'videoCall') : t(lang, 'audioCall')}`
            : t(lang, 'calling')}
        </p>
      </div>

      {/* Controls */}
      <div className="relative z-10 flex items-center justify-center gap-4 mb-6">
        {session.direction === 'incoming' && status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={() => finish(t(lang, 'callEnded'), true)}
              className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-xl"
              aria-label={t(lang, 'declineCall')}
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <button
              type="button"
              onClick={acceptIncomingCall}
              className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-xl animate-bounce"
              aria-label={t(lang, 'acceptCall')}
            >
              {session.callType === 'video' ? <Video className="w-7 h-7" /> : <Phone className="w-7 h-7" />}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                micMuted ? 'bg-white text-[#0A1628]' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
              aria-label="Toggle microphone"
            >
              {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>
            {session.callType === 'video' && (
              <button
                type="button"
                onClick={toggleCam}
                className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                  camOff ? 'bg-white text-[#0A1628]' : 'bg-white/15 hover:bg-white/25 text-white'
                }`}
                aria-label="Toggle camera"
              >
                {camOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => finish(t(lang, 'callEnded'), true)}
              className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-xl"
              aria-label={t(lang, 'endCall')}
            >
              <PhoneOff className="w-7 h-7" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
