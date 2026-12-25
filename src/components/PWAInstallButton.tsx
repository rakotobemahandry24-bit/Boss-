import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { t } from '../lib/i18n';
import type { Language } from '../types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PWAInstallButtonProps {
  lang: Language;
}

export function PWAInstallButton({ lang }: PWAInstallButtonProps) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowGuide(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  if (isInstalled) return null;

  async function handleClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
      return;
    }
    setShowGuide(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`h-8 w-8 md:w-auto md:px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 shrink-0 transition-colors ${
          deferredPrompt
            ? 'bg-[#1D6FFF] hover:bg-[#1356D6] text-white'
            : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#0F2140]'
        }`}
        aria-label={t(lang, 'installApp')}
        title={t(lang, 'installApp')}
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden md:inline">{t(lang, 'installApp')}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#0A1628] dark:text-white">
                {t(lang, 'installGuideTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label={t(lang, 'close')}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(lang, 'installGuideDesc')}
            </p>
            {isIOS ? (
              <ol className="text-xs text-slate-700 dark:text-slate-200 space-y-1.5 list-decimal pl-4 leading-relaxed">
                <li>{t(lang, 'installStepIOS1')}</li>
                <li>{t(lang, 'installStepIOS2')}</li>
              </ol>
            ) : (
              <ol className="text-xs text-slate-700 dark:text-slate-200 space-y-1.5 list-decimal pl-4 leading-relaxed">
                <li>{t(lang, 'installStepAndroid1')}</li>
                <li>{t(lang, 'installStepAndroid2')}</li>
                <li>{t(lang, 'installStepAndroid3')}</li>
              </ol>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {t(lang, 'installNoteApk')}
            </p>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full h-10 rounded-xl bg-[#1D6FFF] hover:bg-[#1356D6] text-white text-xs font-semibold transition-colors"
            >
              {t(lang, 'close')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

