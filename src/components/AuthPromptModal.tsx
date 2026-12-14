import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  completeVerifiedEmailSession,
  registerWithEmail,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogleAccountPicker,
  signOutUser,
} from '../services/authService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { CityInfo, UserProfile } from '../types/report';
import { LegalTab } from './LegalModal';
import { OlhoNaRuaLogo } from './OlhoNaRuaLogo';

type AuthModalMode = 'signin' | 'signup' | 'reset' | 'verify';

interface AuthPromptModalProps {
  isOpen: boolean;
  currentCity?: CityInfo;
  actionReason?: string | null;
  pendingVerificationEmail?: string | null;
  onClearPendingVerification?: () => void;
  onOpenLegal?: (tab: LegalTab) => void;
  onClose: () => void;
  onSuccess: (profile: UserProfile) => void;
}

function detectInAppBrowserName(): string | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return 'Facebook / Messenger';
  if (/TikTok|BytedanceWebview/i.test(ua)) return 'TikTok';
  if (/; wv\)/i.test(ua)) return 'navegador interno do aplicativo';
  return null;
}

function getFriendlyAuthError(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Seleção cancelada. Escolha uma conta Google ou entre com seu e-mail abaixo.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela do Google. Permita pop-ups ou use E-mail e Senha abaixo.';
    case 'auth/unauthorized-domain':
      return 'Domínio ainda não autorizado para login no Firebase Authentication.';
    case 'auth/operation-not-allowed':
      return 'Este método de login ainda não está habilitado no painel do Firebase.';
    case 'auth/email-already-in-use':
      return 'Já existe uma conta com este e-mail. Use a aba "Entrar" ou recupere sua senha.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/weak-password':
      return 'A senha precisa ter pelo menos 6 caracteres.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos. Confira os dados ou clique em "Esqueci minha senha".';
    case 'auth/too-many-requests':
      return 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.';
    case 'auth/user-disabled':
      return 'Esta conta foi desativada. Entre em contato com a administração.';
    case 'auth/network-request-failed':
      return 'Sem conexão com a internet. Verifique sua rede e tente novamente.';
    default:
      return getFriendlyErrorMessage(err, fallback);
  }
}

export const AuthPromptModal: React.FC<AuthPromptModalProps> = ({
  isOpen,
  currentCity,
  actionReason,
  pendingVerificationEmail,
  onClearPendingVerification,
  onOpenLegal,
  onClose,
  onSuccess,
}) => {
  const [mode, setMode] = useState<AuthModalMode>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isLoadingGoogle, setIsLoadingGoogle] = useState(false);
  const [isLoadingForm, setIsLoadingForm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [copiedAppLink, setCopiedAppLink] = useState(false);

  const inAppBrowserName = useMemo(() => detectInAppBrowserName(), []);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setCopiedAppLink(false);

    if (pendingVerificationEmail) {
      setVerificationEmail(pendingVerificationEmail);
      setEmail(pendingVerificationEmail);
      setMode('verify');
    } else {
      setMode('signin');
    }
  }, [isOpen, pendingVerificationEmail]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  if (!isOpen) return null;

  const isBusy = isLoadingGoogle || isLoadingForm;
  const cityPayload = currentCity ? { id: currentCity.id, state: currentCity.state } : undefined;

  const handleCopyAppLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2500);
    } catch {
      setInfoMessage('Copie o endereço na barra superior e abra no Chrome ou Safari.');
    }
  };

  const handleGoogleSignIn = async () => {
    setIsLoadingGoogle(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const profile = await signInWithGoogleAccountPicker(cityPayload);
      onSuccess(profile);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code !== 'auth/popup-closed-by-user' &&
        code !== 'auth/cancelled-popup-request' &&
        code !== 'auth/popup-blocked'
      ) {
        console.warn('Falha no login Google:', err);
      }
      setErrorMessage(
        getFriendlyAuthError(
          err,
          'Não foi possível entrar com Google agora. Tente novamente ou use E-mail e Senha.'
        )
      );
    } finally {
      setIsLoadingGoogle(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage('Informe seu e-mail.');
      return;
    }

    if (mode === 'reset') {
      setIsLoadingForm(true);
      setErrorMessage(null);
      setInfoMessage(null);
      try {
        await sendPasswordReset(cleanEmail);
        setInfoMessage(
          'Se existir uma conta com este e-mail, enviamos as instruções para redefinir sua senha. Confira a caixa de entrada e o spam.'
        );
      } catch (err) {
        setErrorMessage(
          getFriendlyAuthError(err, 'Não foi possível enviar o e-mail de recuperação agora.')
        );
      } finally {
        setIsLoadingForm(false);
      }
      return;
    }

    if (mode === 'signup' && displayName.trim().length < 2) {
      setErrorMessage('Informe seu nome (mínimo de 2 caracteres).');
      return;
    }

    if (password.length < 6) {
      setErrorMessage('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    setIsLoadingForm(true);
    setErrorMessage(null);
    setInfoMessage(null);

    try {
      const result =
        mode === 'signup'
          ? await registerWithEmail(
              { displayName: displayName.trim(), email: cleanEmail, password },
              cityPayload
            )
          : await signInWithEmail(cleanEmail, password, cityPayload);

      if (result.status === 'authenticated') {
        onSuccess(result.profile);
        return;
      }

      setVerificationEmail(result.email);
      setResendCooldown(60);
      setMode('verify');
      setInfoMessage(
        mode === 'signup'
          ? 'Enviamos um link de confirmação para o seu e-mail.'
          : 'Seu e-mail ainda precisa ser confirmado antes de publicar ou apoiar.'
      );
    } catch (err) {
      setErrorMessage(
        getFriendlyAuthError(
          err,
          mode === 'signup'
            ? 'Não foi possível criar a conta agora.'
            : 'Não foi possível entrar agora.'
        )
      );
    } finally {
      setIsLoadingForm(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    setIsLoadingForm(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = await completeVerifiedEmailSession(cityPayload);
      if (!result) {
        setMode('signin');
        setErrorMessage('Sessão expirada. Entre novamente com seu e-mail e senha.');
        return;
      }
      if (result.status === 'authenticated') {
        onClearPendingVerification?.();
        onSuccess(result.profile);
        return;
      }
      setErrorMessage(
        'Confirmação ainda não detectada. Abra o link enviado ao seu e-mail (confira também o spam) e tente novamente.'
      );
    } catch (err) {
      setErrorMessage(
        getFriendlyAuthError(err, 'Não foi possível validar a confirmação agora.')
      );
    } finally {
      setIsLoadingForm(false);
    }
  };

  const handleResendVerification = async () => {
    if (resendCooldown > 0) return;
    setIsLoadingForm(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      await resendVerificationEmail();
      setResendCooldown(60);
      setInfoMessage('Novo link de confirmação enviado! Confira sua caixa de entrada e o spam.');
    } catch (err) {
      setErrorMessage(
        getFriendlyAuthError(err, 'Não foi possível reenviar o link agora.')
      );
    } finally {
      setIsLoadingForm(false);
    }
  };

  const handleSwitchAccountFromVerify = async () => {
    setIsLoadingForm(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      await signOutUser();
      onClearPendingVerification?.();
      setPassword('');
      setMode('signin');
    } finally {
      setIsLoadingForm(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-prompt-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <OlhoNaRuaLogo className="w-6 h-6 shrink-0" />
            <h2 id="auth-prompt-title" className="text-base font-bold text-slate-900">
              {mode === 'verify'
                ? 'Confirme seu e-mail'
                : mode === 'reset'
                ? 'Recuperar senha'
                : mode === 'signup'
                ? 'Criar conta no Olho na Rua'
                : 'Entrar para participar'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar login"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {mode === 'verify' ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 space-y-2">
                <div className="flex items-center gap-2 text-teal-800 font-semibold text-sm">
                  <Mail size={17} className="shrink-0" />
                  <span>Verificação necessária</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Enviamos um link de confirmação para{' '}
                  <strong className="text-slate-900 break-all">
                    {verificationEmail || email}
                  </strong>
                  . Abra a mensagem, toque no link e volte aqui para concluir.
                </p>
              </div>

              {infoMessage && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
                  {infoMessage}
                </div>
              )}

              {errorMessage && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                  {errorMessage}
                </div>
              )}

              <button
                type="button"
                onClick={handleCheckEmailVerified}
                disabled={isBusy}
                className="w-full min-h-[46px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-70 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {isLoadingForm ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Verificando...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Já confirmei meu e-mail — Entrar</span>
                  </>
                )}
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={isBusy || resendCooldown > 0}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw size={13} />
                  <span>
                    {resendCooldown > 0 ? `Reenviar em ${resendCooldown}s` : 'Reenviar link'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleSwitchAccountFromVerify}
                  disabled={isBusy}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-600 inline-flex items-center justify-center gap-1.5"
                >
                  <ArrowLeft size={13} />
                  <span>Usar outra conta</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">
                  {actionReason || 'Identifique-se para participar da zeladoria do bairro'}
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Visualizar o feed e o mapa é livre. Entre para publicar ocorrências, apoiar ou comentar.
                </p>
              </div>

              {inAppBrowserName && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-950 leading-relaxed">
                    <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      Você abriu pelo <strong>{inAppBrowserName}</strong>. O login com Google pode ser bloqueado dentro deste navegador. Use <strong>E-mail e Senha</strong> abaixo ou abra o link no Chrome/Safari.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyAppLink}
                    className="min-h-[34px] px-3 rounded-lg bg-white border border-amber-300 hover:bg-amber-100/50 text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1.5"
                  >
                    {copiedAppLink ? (
                      <>
                        <Check size={13} className="text-emerald-700" />
                        <span>Link copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={13} />
                        <span>Copiar link para abrir no navegador</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {mode !== 'reset' && (
                <>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isBusy}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-70 text-white text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors shadow-xs"
                  >
                    {isLoadingGoogle ? (
                      <>
                        <Loader2 size={17} className="animate-spin" />
                        <span>Abrindo seletor de contas...</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#EA4335"
                            d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.6 2.6 12 2.6 6.8 2.6 2.6 6.8 2.6 12s4.2 9.4 9.4 9.4c5.4 0 9-3.8 9-9.1 0-.6-.1-1.1-.2-1.6H12z"
                          />
                        </svg>
                        <span>Continuar com Google</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="h-px bg-slate-200 flex-1" />
                    <span className="text-[11px] font-medium text-slate-400">
                      ou com e-mail e senha
                    </span>
                    <div className="h-px bg-slate-200 flex-1" />
                  </div>
                </>
              )}

              <div className="relative rounded-2xl">
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden"
                >
                  <OlhoNaRuaLogo className="w-56 h-56 opacity-[0.07]" />
                </div>

                <div className="relative z-10 space-y-3">
                  {mode !== 'reset' && (
                    <div
                      role="tablist"
                      aria-label="Modo de acesso por e-mail"
                      className="grid grid-cols-2 p-1 bg-slate-100/85 rounded-xl gap-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'signin'}
                        onClick={() => {
                          setMode('signin');
                          setErrorMessage(null);
                          setInfoMessage(null);
                        }}
                        className={`min-h-[38px] rounded-lg text-xs font-semibold transition-all ${
                          mode === 'signin'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Já tenho conta
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'signup'}
                        onClick={() => {
                          setMode('signup');
                          setErrorMessage(null);
                          setInfoMessage(null);
                        }}
                        className={`min-h-[38px] rounded-lg text-xs font-semibold transition-all ${
                          mode === 'signup'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Criar conta
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
                    {mode === 'signup' && (
                      <div className="space-y-1">
                        <label
                          htmlFor="auth-display-name"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Nome de exibição
                        </label>
                        <input
                          id="auth-display-name"
                          type="text"
                          required
                          maxLength={80}
                          autoComplete="name"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="Ex: Maria Silva"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white/80 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label
                        htmlFor="auth-email"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        E-mail
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        required
                        maxLength={160}
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="voce@exemplo.com"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white/80 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
                      />
                    </div>

                    {mode !== 'reset' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="auth-password"
                            className="block text-[11px] font-semibold text-slate-700"
                          >
                            Senha
                          </label>
                          {mode === 'signin' && (
                            <button
                              type="button"
                              onClick={() => {
                                setMode('reset');
                                setErrorMessage(null);
                                setInfoMessage(null);
                              }}
                              className="text-[11px] font-semibold text-teal-700 hover:underline"
                            >
                              Esqueci minha senha
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Mínimo 6 caracteres"
                            className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 bg-white/80 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 flex items-center justify-center"
                          >
                            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    )}

                    {infoMessage && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
                        {infoMessage}
                      </div>
                    )}

                    {errorMessage && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                        {errorMessage}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isBusy}
                      className="w-full min-h-[46px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-70 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      {isLoadingForm ? (
                        <>
                          <Loader2 size={17} className="animate-spin" />
                          <span>
                            {mode === 'signup'
                              ? 'Criando conta...'
                              : mode === 'reset'
                              ? 'Enviando...'
                              : 'Entrando...'}
                          </span>
                        </>
                      ) : (
                        <>
                          <Mail size={16} />
                          <span>
                            {mode === 'signup'
                              ? 'Criar conta com e-mail'
                              : mode === 'reset'
                              ? 'Enviar link de recuperação'
                              : 'Entrar com e-mail'}
                          </span>
                        </>
                      )}
                    </button>

                    {mode === 'reset' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('signin');
                          setErrorMessage(null);
                          setInfoMessage(null);
                        }}
                        className="w-full min-h-[40px] text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center justify-center gap-1.5"
                      >
                        <ArrowLeft size={13} />
                        <span>Voltar para o login</span>
                      </button>
                    )}
                  </form>
                </div>
              </div>

              <ul className="space-y-1.5 text-[11px] text-slate-600 bg-slate-50 rounded-2xl border border-slate-200/80 p-3">
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-teal-700 shrink-0" />
                  <span>Seu e-mail fica privado e protegido apenas no seu perfil</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-teal-700 shrink-0" />
                  <span>Evita votos duplicados e fortalece a cobrança real no bairro</span>
                </li>
              </ul>

              {onOpenLegal && (
                <p className="text-[11px] text-center text-slate-500 leading-relaxed px-2">
                  Ao continuar ou criar conta, você concorda com os{' '}
                  <button
                    type="button"
                    onClick={() => onOpenLegal('terms')}
                    className="font-semibold text-teal-700 hover:underline"
                  >
                    Termos de Uso
                  </button>{' '}
                  e a{' '}
                  <button
                    type="button"
                    onClick={() => onOpenLegal('privacy')}
                    className="font-semibold text-teal-700 hover:underline"
                  >
                    Política de Privacidade (LGPD)
                  </button>
                  .
                </p>
              )}

              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[40px] text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Continuar apenas visualizando
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
