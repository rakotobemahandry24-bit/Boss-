import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, Globe, Info, Loader2, Moon, Phone, Sun } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { LANG_LABELS, LANG_NAMES, t } from '../lib/i18n';
import type { AuthSession, Language } from '../types';

const HERO_IMG = '/src/assets/images/auth_hero_madagascar_1798198415503.jpg';
const LOGO_IMG = '/src/assets/images/vibemada_maki_logo_1798204545578.jpg';

interface AuthScreenProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  dark: boolean;
  onToggleDark: () => void;
  onAuthenticated: (session: AuthSession) => void;
  onCancel?: () => void;
}

export function AuthScreen({ lang, onChangeLang, dark, onToggleDark, onAuthenticated, onCancel }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [fbConnecting, setFbConnecting] = useState(false);
  const [fbConfigured, setFbConfigured] = useState<boolean | null>(null);
  const [fbUrl, setFbUrl] = useState<string | null>(null);
  const [fbCallbackUrl, setFbCallbackUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback',
  );
  const [showFbSetup, setShowFbSetup] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [error, setError] = useState('');

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const fbLoadedAtRef = useRef<number>(0);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const loadFacebookAuthUrl = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/facebook/url', { credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        url?: string | null;
        callbackUrl?: string;
      };
      if (data.callbackUrl) {
        setFbCallbackUrl(data.callbackUrl);
      }
      if (data.configured && data.url) {
        setFbConfigured(true);
        setFbUrl(data.url);
        setShowFbSetup(false);
        fbLoadedAtRef.current = Date.now();
        return data;
      }
      setFbConfigured(false);
      setFbUrl(null);
      return data;
    } catch {
      return null;
    }
  }, []);

  async function finalizeFacebookSession() {
    try {
      const res = await fetch('/api/auth/facebook/session', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Impossible de finaliser la connexion Facebook.');
      }
      onAuthenticated(data as AuthSession);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de connexion Facebook.');
      loadFacebookAuthUrl();
    }
  }

  useEffect(() => {
    loadFacebookAuthUrl();
    const refreshIfStale = () => {
      if (document.visibilityState === 'visible' && Date.now() - fbLoadedAtRef.current > 8 * 60 * 1000) {
        loadFacebookAuthUrl();
      }
    };
    const refreshTimer = window.setInterval(() => {
      if (fbConfigured && Date.now() - fbLoadedAtRef.current > 8 * 60 * 1000) {
        loadFacebookAuthUrl();
      }
    }, 60 * 1000);
    document.addEventListener('visibilitychange', refreshIfStale);
    return () => {
      window.clearInterval(refreshTimer);
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [loadFacebookAuthUrl, fbConfigured]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setFbConnecting(false);
        setError('');
        finalizeFacebookSession();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setFbConnecting(false);
        setError(event.data.error || 'Connexion Facebook refusée.');
        loadFacebookAuthUrl();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [loadFacebookAuthUrl]);

  function openFacebookPopup(url: string) {
    // Must execute synchronously inside user tap gesture to prevent mobile popup blocking
    const popup = window.open(url, 'facebook_oauth_popup', 'width=600,height=700');
    if (!popup) {
      setFbConnecting(false);
      setError(t(lang, 'facebookPopupBlocked'));
      loadFacebookAuthUrl();
      return;
    }

    setFbConnecting(true);
    setFbUrl(null);
    popupRef.current = popup;
    stopPolling();
    pollTimerRef.current = window.setInterval(async () => {
      if (!popup.closed) return;
      stopPolling();
      popupRef.current = null;
      setFbConnecting(false);
      try {
        const statusRes = await fetch('/api/auth/facebook/status', { credentials: 'include' });
        if (statusRes.ok) {
          const statusData = (await statusRes.json()) as { connected?: boolean };
          if (statusData.connected) {
            finalizeFacebookSession();
            return;
          }
        }
      } catch {
        // Ignore transient close check error
      }
      loadFacebookAuthUrl();
    }, 500);
  }

  async function handleContinueFacebook() {
    setError('');
    if (fbConfigured === true && fbUrl && Date.now() - fbLoadedAtRef.current < 9 * 60 * 1000) {
      openFacebookPopup(fbUrl);
      return;
    }
    if (fbConfigured === false) {
      setShowFbSetup(true);
      return;
    }

    setFbConnecting(true);
    const data = await loadFacebookAuthUrl();
    if (data?.configured && data.url) {
      openFacebookPopup(data.url);
    } else {
      setFbConnecting(false);
      setShowFbSetup(true);
    }
  }

  async function handleCopyCallbackUrl() {
    try {
      await navigator.clipboard.writeText(fbCallbackUrl);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted context
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await apiRequest<AuthSession>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: phone, password }),
      });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await apiRequest<AuthSession>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          password,
          preferredLang: lang,
        }),
      });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inscription impossible.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col lg:grid lg:grid-cols-12 bg-[#F4F6FA] dark:bg-[#05080F] text-[#0A1628] dark:text-slate-100">
      {/* Left Hero Panel with Madagascar Map Vibemada Logo */}
      <div className="relative lg:col-span-6 xl:col-span-7 min-h-[260px] lg:min-h-dvh overflow-hidden flex flex-col justify-between p-6 sm:p-10 lg:p-12 bg-[#05080F]">
        <img
          src={HERO_IMG}
          alt="Vibemada Madagascar twilight"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-75"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#05080F] via-[#0A1628]/70 to-[#05080F]/55" />

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img
              src={LOGO_IMG}
              alt="Vibe Mada — Maki"
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-2xl object-cover shadow-lg ring-1 ring-white/15"
            />
            <span className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap">
              {t(lang, 'brand')}
            </span>
          </div>
          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2.5 rounded-xl bg-white/10 text-white hover:bg-white/20 transition-colors"
              aria-label="Toggle theme"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="relative z-10 mt-10 lg:mt-auto max-w-xl">
          <p className="text-xs font-medium tracking-wider text-[#6BA6FF] mb-3">
            {t(lang, 'slogan')}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl xl:text-5xl font-bold text-white leading-[1.12] tracking-tight text-balance">
            {t(lang, 'welcomeHeadline')}
          </h1>
          <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-lg">
            {t(lang, 'welcomeSub')}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3 text-xs text-slate-300/90">
            <span>{t(lang, 'publicRegistration')}</span>
            <span aria-hidden="true">·</span>
            <span>{LANG_NAMES.fr} / {LANG_NAMES.mg} / {LANG_NAMES.en}</span>
          </div>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-6 py-8 sm:px-12 lg:px-14 bg-white dark:bg-[#0A1628]">
        <div className="w-full max-w-md mx-auto">
          {/* Utilities: Language & Theme */}
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0F2140]" role="group" aria-label="Language">
              <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 ml-1.5 mr-0.5" />
              {(['fr', 'mg', 'en'] as Language[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onChangeLang(code)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    lang === code
                      ? 'bg-[#1D6FFF] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0A1628] dark:hover:text-white'
                  }`}
                >
                  {LANG_LABELS[code]}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors whitespace-nowrap"
                >
                  {t(lang, 'cancel')}
                </button>
              )}
              <button
                type="button"
                onClick={onToggleDark}
                className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0F2140] transition-colors"
                aria-label="Toggle theme"
              >
                {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Centered Brand Logo Card on Form */}
          <div className="flex flex-col items-center text-center mb-6">
            <img
              src={LOGO_IMG}
              alt="Vibe Mada"
              referrerPolicy="no-referrer"
              className="w-24 h-24 rounded-2xl object-cover shadow-xl ring-1 ring-slate-200 dark:ring-slate-700 mb-3"
            />
            <h2 className="font-display text-2xl font-bold tracking-tight">{t(lang, 'brand')}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{t(lang, 'slogan')}</p>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {showFbSetup && fbConfigured === false && (
            <div className="mb-4 rounded-xl border border-[#1D6FFF]/30 bg-[#1D6FFF]/10 dark:bg-[#0F2140] px-4 py-3 text-xs text-slate-700 dark:text-slate-200 space-y-2">
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 text-[#1D6FFF] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold text-[#0A1628] dark:text-white">
                    {t(lang, 'facebookSetupTitle')}
                  </p>
                  <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {t(lang, 'facebookSetupDesc')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 rounded-lg bg-white/80 dark:bg-[#05080F] border border-slate-200 dark:border-slate-700 px-2.5 py-1.5">
                <code className="flex-1 text-[11px] truncate text-slate-700 dark:text-slate-300">
                  {fbCallbackUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyCallbackUrl}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-[11px] font-semibold shrink-0 transition-colors"
                >
                  {copiedCallback ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCallback ? t(lang, 'facebookCallbackCopied') : t(lang, 'facebookCopyCallback')}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t(lang, 'facebookUsePhoneNote')}
              </p>
            </div>
          )}

          {/* Continue with Facebook Primary Button */}
          <button
            type="button"
            onClick={handleContinueFacebook}
            disabled={fbConnecting}
            className="w-full h-12 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-65 text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm transition-colors"
          >
            {fbConnecting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <svg className="w-5 h-5 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
              </svg>
            )}
            <span>{fbConnecting ? t(lang, 'facebookConnecting') : t(lang, 'continueWithFacebook')}</span>
          </button>

          {/* Divider */}
          <div className="flex items-center gap-3 my-5">
            <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            <span className="text-xs font-medium text-slate-400">{t(lang, 'orDivider')}</span>
            <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
          </div>

          {/* Toggle Sign In / Phone Registration */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0F2140] mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#0A1628] text-[#0A1628] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t(lang, 'signIn')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#0A1628] text-[#0A1628] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t(lang, 'signUp')}
            </button>
          </div>

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t(lang, 'phoneOrUsername')}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t(lang, 'phonePlaceholder')}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t(lang, 'password')}
                </label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Show password"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {t(lang, 'signIn')}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t(lang, 'phoneNumber')}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t(lang, 'phonePlaceholder')}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {t(lang, 'password')}
                </label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 6"
                    className="w-full h-11 px-3.5 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#05080F] text-sm focus:outline-none focus:ring-2 focus:ring-[#1D6FFF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Show password"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {t(lang, 'signUp')}
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
                {t(lang, 'noInviteRequired')}
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
