import React, { useState } from 'react';
import {
  Bug,
  CheckCircle2,
  Heart,
  Lightbulb,
  Loader2,
  LogIn,
  Mail,
  Send,
  Star,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { feedbackService } from '../services/feedbackService';
import { getFriendlyErrorMessage } from '../services/firebase';
import {
  AppTab,
  BetaFeedbackType,
  BetaRecommendation,
  CityInfo,
  UserProfile,
} from '../types/report';
import { OFFICIAL_SUPPORT_EMAIL } from './LegalModal';

interface BetaFeedbackModalProps {
  isOpen: boolean;
  currentUser: UserProfile | null;
  currentCity: CityInfo;
  activeTab: AppTab;
  isLaunchBannerEnabled?: boolean;
  onClose: () => void;
  onRequireAuth: (reason: string, onAuthenticated: (user: UserProfile) => void) => void;
}

const TAB_LABELS: Record<AppTab, string> = {
  feed: 'Feed',
  map: 'Mapa',
  pets: 'Pets',
  resolved: 'Resolvidos',
  stats: 'Estatísticas',
};

const RATING_LABELS: Record<number, string> = {
  1: 'Muito ruim',
  2: 'Precisa melhorar',
  3: 'Regular',
  4: 'Bom',
  5: 'Excelente',
};

export const BetaFeedbackModal: React.FC<BetaFeedbackModalProps> = ({
  isOpen,
  currentUser,
  currentCity,
  activeTab,
  isLaunchBannerEnabled = true,
  onClose,
  onRequireAuth,
}) => {
  const [feedbackType, setFeedbackType] = useState<BetaFeedbackType>('bug');
  const [rating, setRating] = useState<number>(4);
  const [wouldRecommend, setWouldRecommend] = useState<BetaRecommendation>('yes');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  if (!isOpen) return null;

  const isMobileViewport =
    typeof window !== 'undefined' && window.innerWidth < 768;

  const resetForm = () => {
    setFeedbackType('bug');
    setRating(4);
    setWouldRecommend('yes');
    setMessage('');
    setError(null);
    setSubmitted(false);
  };

  const handleClose = () => {
    if (isSubmitting) return;
    if (submitted) {
      resetForm();
    }
    onClose();
  };

  const executeSubmit = async (user: UserProfile) => {
    setIsSubmitting(true);
    setError(null);
    try {
      await feedbackService.submitBetaFeedback(
        {
          type: feedbackType,
          rating,
          wouldRecommend,
          message,
          cityId: currentCity.id,
          cityName: `${currentCity.name} - ${currentCity.state}`,
          activeTab,
        },
        user
      );
      setSubmitted(true);
    } catch (err) {
      setError(
        getFriendlyErrorMessage(
          err,
          'Não foi possível enviar seu feedback agora. Tente novamente.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = message.trim();
    if (clean.length < 5) {
      setError('Conte com pelo menos 5 caracteres o problema encontrado, sugestão ou motivo da nota.');
      return;
    }

    if (!currentUser) {
      onRequireAuth(
        'Entre com sua conta para enviar seu relato ou avaliação sobre o aplicativo',
        (authenticatedUser) => {
          void executeSubmit(authenticatedUser);
        }
      );
      return;
    }

    void executeSubmit(currentUser);
  };

  const messagePlaceholder =
    feedbackType === 'bug'
      ? 'Ex: Ao tentar anexar foto no celular a tela travou; ou o botão X não abriu no mapa...'
      : feedbackType === 'suggestion'
        ? 'Ex: Gostaria de poder filtrar por bairro ou receber aviso quando resolverem...'
        : 'Conte o que funcionou bem e por que recomendaria (ou não) o Olho na Rua...';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="beta-feedback-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 id="beta-feedback-title" className="text-base font-bold text-slate-900">
              {isLaunchBannerEnabled
                ? 'Testes de Lançamento · Feedback'
                : 'Feedback · Olho na Rua'}
            </h2>
            <p className="text-xs text-slate-500">
              Ajude a melhorar o Olho na Rua reportando erros, sugestões e avaliação
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Fechar janela de feedback"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50 flex items-center justify-center shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">
          {submitted ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 size={24} />
              </div>
              <div className="space-y-1.5 max-w-sm mx-auto">
                <h3 className="text-base font-bold text-slate-900">
                  Feedback recebido com sucesso
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Obrigado por testar o Olho na Rua. Sua opinião e o registro do que você
                  encontrou vão direto para a equipe responsável corrigir e evoluir o app.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Enviar outro relato
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
                >
                  Voltar para o app
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {!currentUser && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
                  <p className="text-xs text-amber-950 leading-relaxed">
                    Para evitar envios automáticos, pedimos que entre na sua conta antes de
                    registrar o feedback. Caso o erro esteja justamente no login, use o e-mail
                    direto abaixo.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onRequireAuth(
                          'Entre com sua conta para enviar seu relato ou avaliação sobre o aplicativo',
                          () => undefined
                        )
                      }
                      className="min-h-[40px] px-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <LogIn size={14} />
                      <span>Entrar com minha conta</span>
                    </button>
                    <a
                      href={`mailto:${OFFICIAL_SUPPORT_EMAIL}?subject=${encodeURIComponent(
                        isLaunchBannerEnabled
                          ? 'Erro ou feedback — Testes de Lançamento Olho na Rua'
                          : 'Erro ou feedback — Olho na Rua'
                      )}`}
                      className="min-h-[40px] px-3 rounded-xl border border-amber-300 bg-white hover:bg-amber-50 text-amber-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Mail size={14} />
                      <span>Enviar por e-mail</span>
                    </a>
                  </div>
                </div>
              )}

              {/* 1. Type selector */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">
                  O que você quer compartilhar?
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setFeedbackType('bug')}
                    className={`min-h-[48px] px-2.5 py-2 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                      feedbackType === 'bug'
                        ? 'border-amber-600 bg-amber-50 text-amber-950'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Bug size={16} className={feedbackType === 'bug' ? 'text-amber-700' : 'text-slate-400'} />
                    <span className="whitespace-nowrap">Encontrei erro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFeedbackType('suggestion')}
                    className={`min-h-[48px] px-2.5 py-2 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                      feedbackType === 'suggestion'
                        ? 'border-teal-700 bg-teal-50 text-teal-950'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Lightbulb
                      size={16}
                      className={feedbackType === 'suggestion' ? 'text-teal-700' : 'text-slate-400'}
                    />
                    <span className="whitespace-nowrap">Sugestão</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFeedbackType('praise')}
                    className={`min-h-[48px] px-2.5 py-2 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                      feedbackType === 'praise'
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Heart
                      size={16}
                      className={feedbackType === 'praise' ? 'text-emerald-700' : 'text-slate-400'}
                    />
                    <span className="whitespace-nowrap">Elogio</span>
                  </button>
                </div>
              </div>

              {/* 2. Star rating */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Como está sua experiência até agora?
                  </span>
                  <span className="text-xs font-medium text-teal-700 tabular-nums">
                    {rating}/5 · {RATING_LABELS[rating]}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {[1, 2, 3, 4, 5].map((starValue) => {
                    const active = starValue <= rating;
                    return (
                      <button
                        key={starValue}
                        type="button"
                        onClick={() => setRating(starValue)}
                        aria-label={`Nota ${starValue} de 5`}
                        aria-pressed={rating === starValue}
                        className={`min-h-[44px] rounded-xl border flex items-center justify-center transition-colors ${
                          active
                            ? 'border-amber-300 bg-amber-50 text-amber-500'
                            : 'border-slate-200 bg-white text-slate-300 hover:text-amber-400'
                        }`}
                      >
                        <Star
                          size={19}
                          fill={active ? 'currentColor' : 'none'}
                          strokeWidth={2}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Would recommend */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">
                  Você recomendaria o Olho na Rua para vizinhos e amigos?
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setWouldRecommend('yes')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      wouldRecommend === 'yes'
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <ThumbsUp size={14} />
                    <span>Sim</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWouldRecommend('maybe')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      wouldRecommend === 'maybe'
                        ? 'border-amber-600 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span>Talvez</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWouldRecommend('no')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      wouldRecommend === 'no'
                        ? 'border-rose-700 bg-rose-50 text-rose-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <ThumbsDown size={14} />
                    <span>Não</span>
                  </button>
                </div>
              </div>

              {/* 4. Explanation / Why */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="beta-feedback-message"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Conte os detalhes e o porquê da sua resposta
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {message.length}/800
                  </span>
                </div>
                <textarea
                  id="beta-feedback-message"
                  rows={4}
                  maxLength={800}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={messagePlaceholder}
                  disabled={isSubmitting}
                  className="w-full p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 leading-relaxed resize-y"
                />
              </div>

              {/* Silent context transparency */}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Contexto enviado junto para facilitar correções: {currentCity.name} -{' '}
                {currentCity.state} · Aba {TAB_LABELS[activeTab]} ·{' '}
                {isMobileViewport ? 'Celular' : 'Computador'}.
              </p>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                  {error}
                </div>
              )}

              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Enviando feedback...</span>
                    </>
                  ) : (
                    <>
                      <Send size={14} />
                      <span>Enviar avaliação e relato</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
