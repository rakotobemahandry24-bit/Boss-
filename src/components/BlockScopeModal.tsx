import { Ban, Globe, MessageCircleOff, X } from 'lucide-react';
import { t } from '../lib/i18n';
import type { BlockScope, Language } from '../types';

interface BlockScopeModalProps {
  lang: Language;
  userName: string;
  currentScope?: BlockScope;
  onSelect: (scope: BlockScope) => void;
  onClose: () => void;
}

export function BlockScopeModal({ lang, userName, currentScope, onSelect, onClose }: BlockScopeModalProps) {
  const options: { scope: BlockScope; icon: typeof Ban; title: string; desc: string }[] = [
    {
      scope: 'mp',
      icon: MessageCircleOff,
      title: t(lang, 'blockMp'),
      desc: t(lang, 'blockMpDesc'),
    },
    {
      scope: 'posts',
      icon: Globe,
      title: t(lang, 'blockPosts'),
      desc: t(lang, 'blockPostsDesc'),
    },
    {
      scope: 'all',
      icon: Ban,
      title: t(lang, 'blockAll'),
      desc: t(lang, 'blockAllDesc'),
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0A1628] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-base font-bold truncate">
            {t(lang, 'blockUser')} — {userName}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#0F2140]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'blockScopePrompt')}</p>

        <div className="space-y-2">
          {options.map(({ scope, icon: Icon, title, desc }) => {
            const active = currentScope === scope;
            return (
              <button
                key={scope}
                type="button"
                onClick={() => onSelect(scope)}
                className={`w-full flex items-start gap-3 p-3.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-red-500 bg-red-50 dark:bg-red-950/30'
                    : 'border-slate-200 dark:border-slate-700 hover:border-red-400 hover:bg-red-50/60 dark:hover:bg-red-950/20'
                }`}
              >
                <Icon className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0A1628] dark:text-white">{title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-[#0F2140]"
        >
          {t(lang, 'cancel')}
        </button>
      </div>
    </div>
  );
}
