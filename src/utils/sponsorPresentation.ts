import { getEffectiveSponsorScope } from '../services/sponsorService';
import { LocalSponsor } from '../types/report';

export function getSafeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
  } catch {
    // Reject malformed URLs or unsafe schemes
  }
  return null;
}

export function isWhatsAppExternalUrl(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.replace(/^www\./, '').toLowerCase();
    return (
      host === 'wa.me' ||
      host === 'api.whatsapp.com' ||
      host.endsWith('.whatsapp.com') ||
      host === 'whatsapp.com'
    );
  } catch {
    return false;
  }
}

export function getSocialButtonLabel(urlStr: string): string {
  try {
    const host = new URL(urlStr).hostname.replace(/^www\./, '').toLowerCase();
    if (host.includes('instagram.com')) return 'Instagram';
    if (host.includes('facebook.com') || host === 'fb.com') return 'Facebook';
    if (host.includes('tiktok.com')) return 'TikTok';
    if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
    if (host.includes('linkedin.com')) return 'LinkedIn';
    if (host === 'x.com' || host.includes('twitter.com')) return 'X';
    if (host.includes('threads.net')) return 'Threads';
  } catch {
    // Fallback below
  }
  return 'Rede social';
}

export function getVideoEmbedInfo(
  raw?: string
): { kind: 'iframe' | 'video'; src: string } | null {
  const safeUrl = getSafeExternalUrl(raw);
  if (!safeUrl) return null;

  try {
    const url = new URL(safeUrl);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (url.pathname.startsWith('/shorts/')) {
        const id = url.pathname.split('/shorts/')[1]?.split('/')[0];
        if (id) return { kind: 'iframe', src: `https://www.youtube.com/embed/${id}` };
      }
      if (url.pathname.startsWith('/embed/')) {
        return { kind: 'iframe', src: safeUrl };
      }
      const v = url.searchParams.get('v');
      if (v) return { kind: 'iframe', src: `https://www.youtube.com/embed/${v}` };
    }

    if (host === 'youtu.be') {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      if (id) return { kind: 'iframe', src: `https://www.youtube.com/embed/${id}` };
    }

    if (host === 'vimeo.com') {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^\d+$/.test(id)) {
        return { kind: 'iframe', src: `https://player.vimeo.com/video/${id}` };
      }
    }

    if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url.pathname)) {
      return { kind: 'video', src: safeUrl };
    }
  } catch {
    return null;
  }

  return null;
}

function formatCompactUfs(ufs: string[]): string {
  if (ufs.length <= 3) return ufs.join(', ');
  return `${ufs.slice(0, 3).join(', ')} +${ufs.length - 3}`;
}

export function getSponsorScopePresentation(sponsor: LocalSponsor): {
  label: string;
  coverageLabel: string;
  isBroad: boolean;
} {
  const scope = getEffectiveSponsorScope(sponsor);
  if (scope === 'national') {
    const hasSpecificUfs = Boolean(sponsor.targetStateUFs?.length);
    const ufs = hasSpecificUfs
      ? formatCompactUfs(sponsor.targetStateUFs!)
      : 'Todo o Brasil';
    return {
      label: hasSpecificUfs ? 'Apoiador' : 'Apoiador Nacional',
      coverageLabel: ufs,
      isBroad: true,
    };
  }
  if (scope === 'state') {
    const ufs = sponsor.targetStateUFs?.length
      ? formatCompactUfs(sponsor.targetStateUFs)
      : sponsor.cityState || 'Estadual';
    return {
      label: 'Apoiador Estadual',
      coverageLabel: ufs,
      isBroad: true,
    };
  }
  if (scope === 'neighborhood') {
    const neighborhoods = sponsor.targetNeighborhoods?.length
      ? sponsor.targetNeighborhoods.join(', ')
      : sponsor.neighborhood;
    return {
      label: 'Apoiador Local',
      coverageLabel: neighborhoods,
      isBroad: false,
    };
  }
  return {
    label: 'Apoiador Local',
    coverageLabel: sponsor.neighborhood,
    isBroad: false,
  };
}

export function getBrandInitials(businessName: string): string {
  const clean = businessName.trim();
  if (!clean) return 'PO';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
