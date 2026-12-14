import {
  PetAgeGroup,
  PetHousingType,
  PetInterestStatus,
  PetPostStatus,
  PetPostType,
  PetRescueSituation,
  PetSize,
  PetSpecies,
} from '../types/report';

export const PET_POST_TYPE_META: Record<
  PetPostType,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  adoption: {
    label: 'Adoção Responsável',
    shortLabel: 'Adoção',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  rescue: {
    label: 'Resgate / Abandono',
    shortLabel: 'Resgate',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

export const PET_SPECIES_OPTIONS: Array<{ id: PetSpecies; label: string; pluralLabel: string }> = [
  { id: 'dog', label: 'Cachorro', pluralLabel: 'Cachorros' },
  { id: 'cat', label: 'Gato', pluralLabel: 'Gatos' },
  { id: 'other', label: 'Outro', pluralLabel: 'Outros' },
];

export const PET_SPECIES_LABELS: Record<PetSpecies, string> = {
  dog: 'Cachorro',
  cat: 'Gato',
  other: 'Outro',
};

export const PET_SIZE_OPTIONS: Array<{ id: PetSize; label: string }> = [
  { id: 'small', label: 'Pequeno' },
  { id: 'medium', label: 'Médio' },
  { id: 'large', label: 'Grande' },
];

export const PET_SIZE_LABELS: Record<PetSize, string> = {
  small: 'Porte pequeno',
  medium: 'Porte médio',
  large: 'Porte grande',
};

export const PET_AGE_OPTIONS: Array<{ id: PetAgeGroup; label: string }> = [
  { id: 'puppy', label: 'Filhote' },
  { id: 'adult', label: 'Adulto' },
  { id: 'senior', label: 'Idoso' },
];

export const PET_AGE_LABELS: Record<PetAgeGroup, string> = {
  puppy: 'Filhote',
  adult: 'Adulto',
  senior: 'Idoso',
};

export const PET_RESCUE_SITUATION_OPTIONS: Array<{
  id: PetRescueSituation;
  label: string;
  description: string;
  badgeClass: string;
}> = [
  {
    id: 'abandoned',
    label: 'Abandonado',
    description: 'Animal deixado na rua ou em terreno sem tutor.',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  {
    id: 'injured',
    label: 'Ferido / Urgente',
    description: 'Precisa de atendimento veterinário ou socorro rápido.',
    badgeClass: 'bg-rose-50 text-rose-900 border-rose-200',
  },
  {
    id: 'lost',
    label: 'Perdido',
    description: 'Animal aparentemente com tutor, perdido na região.',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
  },
];

export const PET_RESCUE_SITUATION_MAP: Record<
  PetRescueSituation,
  (typeof PET_RESCUE_SITUATION_OPTIONS)[number]
> = PET_RESCUE_SITUATION_OPTIONS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PetRescueSituation, (typeof PET_RESCUE_SITUATION_OPTIONS)[number]>
);

export const PET_STATUS_META: Record<
  PetPostStatus,
  { label: string; textClass: string; badgeClass: string }
> = {
  available: {
    label: 'Disponível para adoção',
    textClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  adopted: {
    label: 'Adotado',
    textClass: 'text-slate-600',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  needs_help: {
    label: 'Precisa de ajuda',
    textClass: 'text-rose-700',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  in_care: {
    label: 'Em atendimento',
    textClass: 'text-amber-700',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  rescued: {
    label: 'Resgatado',
    textClass: 'text-teal-700',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
};

export const PET_HOUSING_OPTIONS: Array<{ id: PetHousingType; label: string }> = [
  { id: 'house_yard', label: 'Casa com quintal fechado' },
  { id: 'screened_apartment', label: 'Apartamento com telas de proteção' },
  { id: 'farm', label: 'Sítio / chácara' },
  { id: 'other', label: 'Outro ambiente seguro' },
];

export const PET_HOUSING_LABELS: Record<PetHousingType, string> = {
  house_yard: 'Casa com quintal fechado',
  screened_apartment: 'Apartamento com telas de proteção',
  farm: 'Sítio / chácara',
  other: 'Outro ambiente seguro',
};

export const PET_INTEREST_STATUS_META: Record<
  PetInterestStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'Aguardando resposta',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  accepted: {
    label: 'Contato liberado',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  declined: {
    label: 'Não selecionado',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  withdrawn: {
    label: 'Retirado por você',
    badgeClass: 'bg-slate-100 text-slate-500 border-slate-200',
  },
};

export function isClosedPetStatus(status: PetPostStatus): boolean {
  return status === 'adopted' || status === 'rescued';
}

export function buildWhatsAppHref(contact?: string): string | null {
  if (!contact) return null;
  const trimmed = contact.trim();
  if (!trimmed || trimmed.includes('@')) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) return null;
  const withCountry = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${withCountry}`;
}
