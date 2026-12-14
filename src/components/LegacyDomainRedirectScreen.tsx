import React from 'react';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { OlhoNaRuaLogo } from './OlhoNaRuaLogo';

interface LegacyDomainRedirectScreenProps {
  targetUrl: string;
  canAutoRedirectTop: boolean;
}

export const LegacyDomainRedirectScreen: React.FC<LegacyDomainRedirectScreenProps> = ({
  targetUrl,
  canAutoRedirectTop,
}) => {
  const displayHost = (() => {
    try {
      return new URL(targetUrl).hostname;
    } catch {
      return targetUrl || 'novo endereço oficial';
    }
  })();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-4">
      <main className="w-full max-w-md bg-white rounded-2xl border border-slate-200/90 shadow-lg shadow-slate-900/5 p-6 sm:p-7 space-y-5 text-center">
        <div className="flex flex-col items-center gap-3">
          <OlhoNaRuaLogo className="w-12 h-12" />
          <span className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            Novo endereço oficial
          </span>
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            O Olho na Rua mudou para {displayHost}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {canAutoRedirectTop
              ? 'Estamos redirecionando você automaticamente para o novo endereço oficial. Seus relatos, fotos e conta continuam os mesmos.'
              : 'Agora funcionamos em nosso domínio próprio, mais rápido e sem barras extras. Toque abaixo para abrir o aplicativo oficial.'}
          </p>
        </div>

        <a
          href={targetUrl}
          target="_top"
          rel="noopener noreferrer"
          className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all shadow-sm"
        >
          <span>Abrir {displayHost}</span>
          {canAutoRedirectTop ? <ArrowRight size={17} /> : <ExternalLink size={17} />}
        </a>

        <p className="text-xs text-slate-500 leading-relaxed pt-1 border-t border-slate-100">
          Usava o atalho salvo no celular? Ao abrir o novo site, salve o novo atalho em{' '}
          <strong className="font-semibold text-slate-700">{displayHost}</strong>.
        </p>
      </main>
    </div>
  );
};
