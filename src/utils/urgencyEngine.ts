import { ReportCategory, UrgencyLevel } from '../types/report';

export interface UrgencyRiskFactors {
  immediateDanger: boolean;
  blocksAccessOrEssential: boolean;
  widespreadImpact: boolean;
}

export interface UrgencyAssessment {
  urgency: UrgencyLevel;
  score: number;
  reason: string;
}

const CATEGORY_BASE_SCORE: Record<ReportCategory, number> = {
  'Alerta de Segurança': 4,
  Alagamento: 3,
  'Árvore Caída': 3,
  'Sem Energia': 3,
  'Sem Água': 2,
  'Buraco no Asfalto': 1,
  'Iluminação Pública': 1,
  'Lixo/Entulho': 0,
};

const CRITICAL_HAZARD_TERMS = [
  'fio caido',
  'fio solto',
  'faisca',
  'choque',
  'curto circuito',
  'curto-circuito',
  'incendio',
  'pegando fogo',
  'desabamento',
  'desmoronamento',
  'desmoron',
  'cratera',
  'bueiro aberto',
  'tampa aberta',
  'sem tampa',
  'esgoto estourado',
  'afundamento',
  'tiroteio',
  'assalto',
  'violencia',
  'vazamento de gas',
  'risco de queda',
  'poste quebrado',
  'poste inclinado',
  'arvore sobre',
  'caiu sobre',
];

const VULNERABLE_CONTEXT_TERMS = [
  'escola',
  'creche',
  'hospital',
  'upa',
  'posto de saude',
  'ubs',
  'idoso',
  'cadeirante',
  'crianca',
  'avenida',
  'rodovia',
  'cruzamento',
  'sem acesso',
  'dentro de casa',
  'invadiu casa',
  'transporte escolar',
];

function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function assessReportUrgency(input: {
  category: ReportCategory;
  title: string;
  description: string;
  factors: UrgencyRiskFactors;
}): UrgencyAssessment {
  const base = CATEGORY_BASE_SCORE[input.category] ?? 1;
  let score = base;
  const reasons: string[] = [];

  if (input.factors.immediateDanger) {
    score += 5;
    reasons.push('risco imediato sinalizado');
  }
  if (input.factors.blocksAccessOrEssential) {
    score += 3;
    reasons.push('bloqueio de via ou acesso essencial');
  }
  if (input.factors.widespreadImpact) {
    score += 2;
    reasons.push('impacto coletivo em múltiplas famílias');
  }

  const combinedText = normalizeForMatch(`${input.title} ${input.description}`);
  if (combinedText.trim()) {
    const hasCriticalTerm = CRITICAL_HAZARD_TERMS.some((term) =>
      combinedText.includes(term)
    );
    if (hasCriticalTerm) {
      score += 3;
      reasons.push('sinais críticos detectados no relato');
    }

    const hasContextTerm = VULNERABLE_CONTEXT_TERMS.some((term) =>
      combinedText.includes(term)
    );
    if (hasContextTerm) {
      score += 2;
      reasons.push('local sensível ou via de alto fluxo');
    }
  }

  const urgency: UrgencyLevel =
    score >= 7 ? 'Alta/Risco' : score >= 4 ? 'Média' : 'Baixa';

  const rawReason =
    reasons.length > 0
      ? `Triagem automática (${input.category}): ${reasons.join('; ')}.`
      : `Classificação padrão para ${input.category} sem agravantes sinalizados.`;

  return {
    urgency,
    score,
    reason: rawReason.slice(0, 160),
  };
}
