import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Flag,
  Heart,
  Loader2,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  PawPrint,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { AppNotification, AppNotificationType } from '../types/report';

interface NotificationsModalProps {
  isOpen: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onSelectNotification: (item: AppNotification) => void;
  onMarkAllRead: () => Promise<void>;
  onDeleteNotification: (id: string) => Promise<void>;
  onClearRead: () => Promise<void>;
  onOpenSettings: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
}

function formatNotificationTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Agora';
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 1) return 'Agora';
  if (diffMin < 60) return `${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} d`;
  return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function getNotificationMeta(type: AppNotificationType): {
  icon: React.ReactNode;
  iconBgClass: string;
} {
  switch (type) {
    case 'report_support':
      return {
        icon: <Heart size={16} className="text-orange-700" />,
        iconBgClass: 'bg-orange-50 border-orange-200',
      };
    case 'report_comment':
      return {
        icon: <MessageSquare size={16} className="text-sky-700" />,
        iconBgClass: 'bg-sky-50 border-sky-200',
      };
    case 'outage_joined':
      return {
        icon: <Zap size={16} className="text-amber-700" />,
        iconBgClass: 'bg-amber-50 border-amber-200',
      };
    case 'neighborhood_report':
      return {
        icon: <MapPin size={16} className="text-teal-700" />,
        iconBgClass: 'bg-teal-50 border-teal-200',
      };
    case 'report_resolution':
      return {
        icon: <CheckCircle2 size={16} className="text-emerald-700" />,
        iconBgClass: 'bg-emerald-50 border-emerald-200',
      };
    case 'feedback_status':
      return {
        icon: <MessageSquarePlus size={16} className="text-amber-700" />,
        iconBgClass: 'bg-amber-50 border-amber-200',
      };
    case 'admin_moderation':
      return {
        icon: <Flag size={16} className="text-rose-700" />,
        iconBgClass: 'bg-rose-50 border-rose-200',
      };
    case 'admin_feedback':
      return {
        icon: <MessageSquarePlus size={16} className="text-indigo-700" />,
        iconBgClass: 'bg-indigo-50 border-indigo-200',
      };
    case 'admin_urgent_report':
      return {
        icon: <AlertTriangle size={16} className="text-rose-700" />,
        iconBgClass: 'bg-rose-50 border-rose-200',
      };
    case 'admin_team_request':
      return {
        icon: <Users size={16} className="text-amber-700" />,
        iconBgClass: 'bg-amber-50 border-amber-200',
      };
    case 'admin_team_request_result':
      return {
        icon: <ShieldCheck size={16} className="text-teal-700" />,
        iconBgClass: 'bg-teal-50 border-teal-200',
      };
    case 'pet_interest_received':
      return {
        icon: <PawPrint size={16} className="text-teal-700" />,
        iconBgClass: 'bg-teal-50 border-teal-200',
      };
    case 'pet_interest_decision':
      return {
        icon: <Heart size={16} className="text-emerald-700" />,
        iconBgClass: 'bg-emerald-50 border-emerald-200',
      };
  }
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  notifications,
  onClose,
  onSelectNotification,
  onMarkAllRead,
  onDeleteNotification,
  onClearRead,
  onOpenSettings,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
}) => {
  const [isBusy, setIsBusy] = useState(false);

  if (!isOpen) return null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const readCount = notifications.length - unreadCount;

  const handleMarkAll = async () => {
    if (isBusy || unreadCount === 0) return;
    setIsBusy(true);
    try {
      await onMarkAllRead();
    } finally {
      setIsBusy(false);
    }
  };

  const handleClearRead = async () => {
    if (isBusy || readCount === 0) return;
    setIsBusy(true);
    try {
      await onClearRead();
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notifications-modal-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
              <Bell size={18} />
            </span>
            <div className="min-w-0">
              <h2
                id="notifications-modal-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                Central de Alertas
              </h2>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} ${unreadCount === 1 ? 'alerta não lido' : 'alertas não lidos'}`
                  : 'Tudo atualizado'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar central de alertas"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Action bar */}
        {notifications.length > 0 && (
          <div className="px-5 py-2.5 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={handleMarkAll}
              disabled={isBusy || unreadCount === 0}
              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-40 inline-flex items-center gap-1.5 transition-colors"
            >
              <CheckCheck size={14} />
              <span>Marcar todas como lidas</span>
            </button>

            {readCount > 0 && (
              <button
                type="button"
                onClick={handleClearRead}
                disabled={isBusy}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200/60 disabled:opacity-40 inline-flex items-center gap-1.5 transition-colors"
              >
                <Trash2 size={13} />
                <span>Limpar lidas</span>
              </button>
            )}
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {notifications.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                <BellOff size={22} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  Nenhum alerta por enquanto
                </p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                  Quando houver novos apoios, comentários, problemas no seu bairro ou atualizações de
                  solução, eles aparecerão aqui.
                </p>
              </div>
            </div>
          ) : (
            notifications.map((item) => {
              const meta = getNotificationMeta(item.type);
              return (
                <div
                  key={item.id}
                  className={`flex items-stretch transition-colors ${
                    item.isRead ? 'bg-white hover:bg-slate-50' : 'bg-teal-50/45 hover:bg-teal-50/75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNotification(item)}
                    className="flex-1 min-w-0 px-5 py-3.5 flex items-start gap-3 text-left"
                  >
                    <span
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${meta.iconBgClass}`}
                    >
                      {meta.icon}
                    </span>
                    <span className="flex-1 min-w-0 block">
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs truncate ${
                            item.isRead
                              ? 'font-semibold text-slate-800'
                              : 'font-bold text-slate-950'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          {formatNotificationTime(item.createdAt)}
                        </span>
                      </span>
                      <span className="block text-xs text-slate-600 mt-0.5 leading-snug line-clamp-2">
                        {item.body}
                      </span>
                      {item.isAdminAlert && (
                        <span className="inline-block mt-1 text-[10px] font-bold uppercase tracking-wide text-slate-700">
                          Alerta administrativo
                        </span>
                      )}
                    </span>
                    <ChevronRight size={16} className="text-slate-400 shrink-0 self-center" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void onDeleteNotification(item.id)}
                    aria-label="Excluir alerta"
                    title="Excluir alerta"
                    className="w-11 shrink-0 text-slate-400 hover:text-rose-700 hover:bg-rose-50/60 flex items-center justify-center transition-colors"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })
          )}

          {hasMore && onLoadMore && (
            <div className="px-5 py-3 flex justify-center bg-slate-50/60">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={isLoadingMore}
                className="min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 transition-colors"
              >
                {isLoadingMore && <Loader2 size={13} className="animate-spin text-teal-700" />}
                <span>{isLoadingMore ? 'Carregando alertas...' : 'Carregar alertas anteriores'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center justify-center gap-2 transition-colors"
          >
            <Settings size={15} className="text-teal-700" />
            <span>Configurar alertas no meu perfil</span>
          </button>
        </div>
      </div>
    </div>
  );
};
