import React, { useEffect, useState } from 'react';
import { CheckCircle2, Gift, Loader2, Sparkles, X } from 'lucide-react';
import {
  affiliateService,
  isValidAffiliateCodeFormat,
  normalizeAffiliateCode,
} from '../services/affiliateService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { AffiliateAccount, CityInfo, UserProfile } from '../types/report';

interface AffiliateReferralModalProps {
  isOpen: boolean;
  currentUser: UserProfile | null;
  currentCity: CityInfo;
  prefilledCode?: string;
  onSuccess: (affiliateCode: string) => void;
  onDismiss: () => void;
}

export const AffiliateReferralModal: React.FC<AffiliateReferralModalProps> = ({
  isOpen,
  currentUser,
  currentCity,
  prefilledCode = '',
  onSuccess,
  onDismiss,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [prefilledPreview, setPrefilledPreview] = useState<AffiliateAccount | null>(null);
  const [isCheckingPreview, setIsCheckingPreview] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedCode, setConfirmedCode] = useState<string | null>(null);

  const normalizedPrefill = normalizeAffiliateCode(prefilledCode);
  const wasPrefilledFromLink = isValidAffiliateCodeFormat(normalizedPrefill);

  useEffect(() => {
    if (!isOpen) return;
    setCodeInput(normalizedPrefill);
    setPrefilledPreview(null);
    setError(null);
    setConfirmedCode(null);

    if (!wasPrefilledFromLink || !currentUser) return;

    let cancelled = false;
    setIsCheckingPreview(true);
    void affiliateService
      .lookupActiveAffiliateCode(normalizedPrefill)
      .then((found) => {
        if (!cancelled) {
          setPrefilledPreview(found);
        }
      })
      .catch(() => {
        // Silently ignore preview lookup error; validation happens on submit
      })
      .finally(() => {
        if (!cancelled) {
          setIsCheckingPreview(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, normalizedPrefill, wasPrefilledFromLink, currentUser?.uid]);

  if (!isOpen || !currentUser) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || confirmedCode) return;

    const cleanCode = normalizeAffiliateCode(codeInput);
    if (!isValidAffiliateCodeFormat(cleanCode)) {
      setError('Digite um código válido (3 a 24 caracteres com letras ou números).');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const source: 'link' | 'manual' =
        wasPrefilledFromLink && cleanCode === normalizedPrefill ? 'link' : 'manual';
      const created = await affiliateService.redeemAffiliateCode({
        user: currentUser,
        code: cleanCode,
        cityId: currentCity.id,
        source,
      });
      setConfirmedCode(created.affiliateCode);
      window.setTimeout(() => {
        onSuccess(created.affiliateCode);
      }, 950);
    } catch (err) {
      setError(
        getFriendlyErrorMessage(err, 'Não foi possível validar esse código de indicação.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="affiliate-referral-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-teal-50/80 to-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Gift size={18} />
            </span>
            <div className="min-w-0">
              <h2
                id="affiliate-referral-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 truncate"
              >
                {wasPrefilledFromLink
                  ? 'Código de indicação detectado'
                  : 'Você tem um código de indicação?'}
              </h2>
              <p className="text-[11px] text-slate-600 truncate">
                Boas-vindas, {currentUser.displayName.split(' ')[0]}!
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onDismiss}
            aria-label="Fechar"
            className="min-h-[38px] min-w-[38px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center transition-colors disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        {confirmedCode ? (
          <div className="p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 size={26} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">Código confirmado!</p>
              <p className="text-xs text-slate-600">
                Sua conta foi vinculada ao código{' '}
                <span className="font-mono font-bold text-teal-800">{confirmedCode}</span>.
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">
              {wasPrefilledFromLink
                ? 'Você entrou por um link de convite de lançamento. Confira o código abaixo e toque em confirmar para registrar a indicação.'
                : 'Se alguém te convidou para testar o Olho na Rua neste lançamento, informe o código abaixo. Caso contrário, é só tocar em "Não tenho código".'}
            </p>

            {wasPrefilledFromLink && (
              <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-950 flex items-center gap-2">
                {isCheckingPreview ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-teal-700 shrink-0" />
                    <span>Verificando código do link...</span>
                  </>
                ) : prefilledPreview ? (
                  <>
                    <Sparkles size={14} className="text-teal-700 shrink-0" />
                    <span>
                      Convite de <strong>{prefilledPreview.affiliateName}</strong> pronto para confirmar.
                    </span>
                  </>
                ) : (
                  <>
                    <Gift size={14} className="text-teal-700 shrink-0" />
                    <span>Código preenchido automaticamente pelo seu link de acesso.</span>
                  </>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="affiliate-referral-code-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Código de indicação
              </label>
              <input
                id="affiliate-referral-code-input"
                type="text"
                value={codeInput}
                onChange={(e) => {
                  setCodeInput(normalizeAffiliateCode(e.target.value));
                  if (error) setError(null);
                }}
                maxLength={24}
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="Ex: JOAO-4K9P"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-teal-600 focus:outline-none font-mono text-sm font-bold tracking-wider text-slate-900 uppercase"
              />
            </div>

            {error && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onDismiss}
                className="w-full sm:flex-1 min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50"
              >
                Não tenho código
              </button>

              <button
                type="submit"
                disabled={isSubmitting || codeInput.trim().length < 3}
                className="w-full sm:flex-1 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Validando...</span>
                  </>
                ) : (
                  <span>Confirmar código</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
