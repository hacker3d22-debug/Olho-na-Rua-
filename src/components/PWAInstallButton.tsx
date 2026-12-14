import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'default' | 'onDark';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'default' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const buttonClasses =
    variant === 'onDark'
      ? 'min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-teal-900/80 hover:bg-teal-800 border border-teal-700/80 text-emerald-100 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
      : 'min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer';
  const iconClasses =
    variant === 'onDark' ? 'text-emerald-300 shrink-0' : 'text-teal-700 shrink-0';

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        aria-label="Instalar aplicativo Olho na Rua"
        title="Instalar app"
        className={buttonClasses}
      >
        <Download size={14} className={iconClasses} />
        <span className="hidden sm:inline">Instalar app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Instalar aplicativo no iPhone ou iPad"
          title="Instalar no iOS"
          className={buttonClasses}
        >
          <Smartphone size={14} className={iconClasses} />
          <span className="hidden sm:inline">Instalar</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-pwa-title"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl border border-slate-200 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="ios-pwa-title" className="text-base font-bold text-slate-900">
                    Instalar no iPhone / iPad
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Adicione o Olho na Rua à sua tela inicial para abrir em tela cheia.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fechar instruções"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X size={16} />
                </button>
              </div>

              <ol className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                <li className="flex items-start gap-2">
                  <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-800 font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Toque no botão <strong>Compartilhar</strong>{' '}
                    <Share size={12} className="inline text-teal-700 mx-0.5" /> na barra do Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="w-5 h-5 rounded-full bg-teal-100 text-teal-800 font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Role para baixo e escolha <strong>Adicionar à Tela de Início</strong>.
                  </span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[42px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
