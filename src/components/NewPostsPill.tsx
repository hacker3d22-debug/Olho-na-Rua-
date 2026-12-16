import React, { useMemo, useState } from 'react';
import { ArrowUp } from 'lucide-react';

export interface NewPostAuthorPreview {
  id: string;
  authorId?: string;
  name?: string;
  photoUrl?: string;
}

interface NewPostsPillProps {
  count: number;
  authors: NewPostAuthorPreview[];
  onClick: () => void;
  ariaLabel?: string;
}

function getInitial(name?: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'M';
  return clean.charAt(0).toUpperCase();
}

const AVATAR_TONES = [
  'bg-emerald-700 text-white',
  'bg-teal-700 text-emerald-100',
  'bg-amber-700 text-amber-50',
];

export const NewPostsPill: React.FC<NewPostsPillProps> = ({
  count,
  authors,
  onClick,
  ariaLabel,
}) => {
  const [failedPhotoKeys, setFailedPhotoKeys] = useState<Record<string, boolean>>({});

  const previewAuthors = useMemo(() => {
    const seen = new Set<string>();
    const unique: Array<{ key: string; name?: string; photoUrl?: string }> = [];
    for (const item of authors) {
      const dedupeKey =
        (item.authorId && item.authorId.trim()) ||
        (item.name && item.name.trim().toLowerCase()) ||
        item.id;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      unique.push({
        key: dedupeKey,
        name: item.name,
        photoUrl: item.photoUrl && !item.photoUrl.startsWith('data:') ? item.photoUrl : undefined,
      });
      if (unique.length >= 3) break;
    }
    return unique;
  }, [authors]);

  if (count <= 0) return null;

  const label =
    count === 1
      ? 'Nova publicação'
      : count >= 15
        ? '15+ novas publicações'
        : `${count} novas publicações`;

  return (
    <div className="sticky top-[62px] lg:top-[74px] z-20 flex justify-center pointer-events-none py-1">
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel || `Mostrar ${label}`}
        className="pointer-events-auto min-h-[40px] px-3.5 py-1.5 rounded-full bg-teal-900 hover:bg-teal-950 text-white border border-teal-700/80 shadow-lg shadow-teal-950/25 inline-flex items-center gap-2 text-xs font-semibold transition-transform duration-150 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer whitespace-nowrap"
      >
        <ArrowUp size={14} className="text-emerald-300 shrink-0" aria-hidden="true" />

        {previewAuthors.length > 0 && (
          <span className="flex items-center shrink-0" aria-hidden="true">
            {previewAuthors.map((author, idx) => {
              const showPhoto = Boolean(author.photoUrl) && !failedPhotoKeys[author.key];
              const tone = AVATAR_TONES[idx % AVATAR_TONES.length];
              return (
                <span
                  key={author.key}
                  className={`w-6 h-6 rounded-full ring-2 ring-teal-900 overflow-hidden inline-flex items-center justify-center text-[10px] font-bold shrink-0 ${
                    idx > 0 ? '-ml-2' : ''
                  } ${showPhoto ? 'bg-teal-800' : tone}`}
                >
                  {showPhoto ? (
                    <img
                      src={author.photoUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={() =>
                        setFailedPhotoKeys((prev) =>
                          prev[author.key] ? prev : { ...prev, [author.key]: true }
                        )
                      }
                    />
                  ) : (
                    <span>{getInitial(author.name)}</span>
                  )}
                </span>
              );
            })}
          </span>
        )}

        <span className="tabular-nums">{label}</span>
      </button>
    </div>
  );
};
