import React, { useEffect, useState } from 'react';
import { FileText, Mail, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'terms' | 'privacy';

export const OFFICIAL_SUPPORT_EMAIL = 'olhonaruasuport@gmail.com';

interface LegalModalProps {
  isOpen: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  initialTab = 'terms',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {activeTab === 'terms' ? (
              <FileText size={18} className="text-teal-700 shrink-0" />
            ) : (
              <ShieldCheck size={18} className="text-teal-700 shrink-0" />
            )}
            <h2 id="legal-modal-title" className="text-base font-bold text-slate-900">
              {activeTab === 'terms' ? 'Termos de Uso' : 'Política de Privacidade (LGPD)'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar documentos legais"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-5 pt-3 pb-2 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div
            role="tablist"
            aria-label="Documentos legais do Olho na Rua"
            className="grid grid-cols-2 p-1 bg-slate-200/70 rounded-xl gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'terms'}
              onClick={() => setActiveTab('terms')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'terms'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Termos de Uso
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'privacy'}
              onClick={() => setActiveTab('privacy')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'privacy'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Política de Privacidade (LGPD)
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed flex-1">
          {activeTab === 'terms' ? (
            <>
              <p className="text-[11px] text-slate-500">
                Última atualização: novembro de 2026 · Plataforma colaborativa <strong>Olho na Rua</strong>
              </p>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">1. Objetivo e natureza não governamental</h3>
                <p>
                  O <strong>Olho na Rua</strong> é uma plataforma cívica independente de registro colaborativo de
                  problemas urbanos e comunitários (como buracos, falta de energia ou água, iluminação pública,
                  alagamentos e descarte irregular). O aplicativo <strong>não é um canal oficial de prefeituras ou órgãos públicos</strong> e{' '}
                  <strong>não substitui serviços de emergência</strong> (190 Polícia, 192 SAMU, 193 Bombeiros ou Defesa Civil).
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">2. Cadastro, acesso e uso responsável</h3>
                <p>
                  A visualização do feed e do mapa é livre. Para publicar ocorrências, confirmar apoios, enviar
                  comentários ou registrar evidências de resolução, é necessário autenticar-se via conta Google ou
                  e-mail verificado. Cada usuário é responsável pela veracidade das informações, fotos e endereços que publica.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">3. Conteúdos proibidos e privacidade de terceiros</h3>
                <p>É estritamente proibido publicar:</p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>Fotos ou descrições que exponham rostos identificáveis, menores de idade, documentos pessoais ou placas de veículos sem necessidade;</li>
                  <li>Calúnias, difamações, acusações criminosas contra pessoas físicas, discurso de ódio ou conteúdo ofensivo;</li>
                  <li>Spam, propaganda não autorizada nos relatos ou informações sabidamente falsas;</li>
                  <li>Tentativas de burlar limites de envio, votos duplicados ou manipulação das estatísticas da cidade.</li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">4. Licença de exibição e exclusão de conteúdo</h3>
                <p>
                  Você mantém a titularidade do conteúdo que cria. Ao publicar uma ocorrência ou comentário, você concede
                  ao Olho na Rua uma licença gratuita e não exclusiva para exibir esse conteúdo no feed, no mapa e nas
                  métricas agregadas da cidade enquanto sua publicação estiver ativa. Ao excluir sua conta em{' '}
                  <strong>Meu Perfil</strong>, todas as ocorrências e fotos publicadas por você são permanentemente removidas.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">5. Moderação e apoiadores locais</h3>
                <p>
                  A equipe de moderação pode alterar o status ou remover ocorrências e comentários que violem estes
                  Termos. A plataforma pode exibir destaques identificados de comércios e apoiadores locais da cidade,
                  sem compartilhar ou vender dados pessoais dos moradores com anunciantes.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">6. Contato</h3>
                <p>
                  Dúvidas, solicitações ou relatos sobre estes Termos podem ser enviados para{' '}
                  <a
                    href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
                    className="font-semibold text-teal-700 hover:underline break-all"
                  >
                    {OFFICIAL_SUPPORT_EMAIL}
                  </a>
                  .
                </p>
              </section>
            </>
          ) : (
            <>
              <p className="text-[11px] text-slate-500">
                Em conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018)
              </p>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">1. Quais dados coletamos e como protegemos</h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong>Perfil público:</strong> nome de exibição, foto de perfil (quando fornecida pelo Google),
                    bairro opcional e cidade/UF base. Esses dados aparecem associados às suas ocorrências no feed.
                  </li>
                  <li>
                    <strong>Dados privados isolados:</strong> seu endereço de e-mail fica armazenado em coleção privada
                    acessível somente à sua própria conta, nunca exposto publicamente no feed, além de contadores técnicos antispam.
                  </li>
                  <li>
                    <strong>Conteúdo das ocorrências:</strong> título, descrição, categoria, urgência, rua/bairro aproximado,
                    coordenadas do ponto no mapa, fotos enviadas, apoios e comentários publicados.
                  </li>
                  <li>
                    <strong>Localização (GPS):</strong> solicitada apenas quando você autoriza no navegador para identificar
                    sua cidade atual ou posicionar uma ocorrência no mapa. Você pode alterar a cidade manualmente a qualquer momento.
                  </li>
                  <li>
                    <strong>Armazenamento local (PWA):</strong> guardamos localmente no seu aparelho a cidade selecionada e
                    preferências de navegação offline.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">2. Finalidade e base legal</h3>
                <p>
                  Tratamos esses dados para executar as funcionalidades cívicas solicitadas por você, validar sua identidade
                  (via Google ou confirmação de e-mail), evitar votos duplicados e proteger a plataforma contra abuso e spam.
                  Não vendemos, alugamos nem comercializamos dados pessoais com terceiros ou patrocinadores.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">3. Compartilhamento com provedores técnicos</h3>
                <p>
                  Para funcionar, o aplicativo utiliza infraestrutura em nuvem do Google Firebase (autenticação, banco de dados
                  e armazenamento de imagens) e serviços de mapa/geocodificação para converter coordenadas em nomes de ruas e cidades.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">4. Seus direitos e exclusão definitiva da conta</h3>
                <p>
                  Nos termos da LGPD, você pode editar seu nome e bairro a qualquer momento em <strong>Meu Perfil</strong>{' '}
                  e pode exercer a exclusão completa diretamente pelo botão{' '}
                  <strong>&ldquo;Excluir minha conta e dados&rdquo;</strong> em <strong>Meu Perfil</strong>.
                </p>
                <p>
                  Ao confirmar a exclusão, seu usuário de autenticação, seu perfil público, seu e-mail privado, seus apoios
                  e <strong>todas as ocorrências e fotos publicadas por sua conta</strong> são removidos permanentemente.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-bold text-slate-900">5. Canal do Encarregado (LGPD) e Suporte</h3>
                <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-3.5 flex items-start gap-2.5">
                  <Mail size={16} className="text-teal-700 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-700">
                    Para solicitações de privacidade, remoção de conteúdo com dados pessoais de terceiros ou dúvidas
                    sobre a LGPD, escreva para{' '}
                    <a
                      href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
                      className="font-bold text-teal-800 hover:underline break-all"
                    >
                      {OFFICIAL_SUPPORT_EMAIL}
                    </a>
                    .
                  </p>
                </div>
              </section>
            </>
          )}
        </div>

        <div className="p-4 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
          >
            Entendi e fechar
          </button>
        </div>
      </div>
    </div>
  );
};
