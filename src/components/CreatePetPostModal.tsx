import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  HeartHandshake,
  ImagePlus,
  Loader2,
  LocateFixed,
  Lock,
  MapPin,
  PawPrint,
  Pencil,
  Send,
  ShieldAlert,
  Siren,
  Trash2,
  X,
} from 'lucide-react';
import {
  PET_AGE_OPTIONS,
  PET_RESCUE_SITUATION_OPTIONS,
  PET_SIZE_OPTIONS,
  PET_SPECIES_OPTIONS,
} from '../constants/pets';
import { getFriendlyErrorMessage } from '../services/firebase';
import {
  DetectedLocationResult,
  getBrowserCoordinates,
  getGeolocationPermissionState,
  isCoarseCoordinates,
  reverseGeocodeCoordinates,
  startHighAccuracyPositionRefinement,
} from '../services/geocodingService';
import { uploadImageAsset, validateImageFile } from '../services/imageService';
import { CreatePetPostInput, UpdatePetPostInput } from '../services/petService';
import { calculateHaversineMeters } from '../services/storageService';
import {
  CityInfo,
  PetAgeGroup,
  PetPost,
  PetPostType,
  PetRescueSituation,
  PetSize,
  PetSpecies,
} from '../types/report';
import { LocationPinPicker } from './LocationPinPicker';

interface CreatePetPostModalProps {
  isOpen: boolean;
  initialMode?: PetPostType;
  currentCity: CityInfo;
  userCoords?: { lat: number; lng: number; accuracyMeters?: number } | null;
  userId?: string;
  authorName?: string;
  onUserCoordsDetected?: (coords: { lat: number; lng: number; accuracyMeters?: number }) => void;
  onClose: () => void;
  onSubmit: (input: CreatePetPostInput) => Promise<void>;
  editingPost?: PetPost | null;
  onUpdate?: (post: PetPost, input: UpdatePetPostInput) => Promise<void>;
}

export const CreatePetPostModal: React.FC<CreatePetPostModalProps> = ({
  isOpen,
  initialMode = 'adoption',
  currentCity,
  userCoords = null,
  userId,
  onUserCoordsDetected,
  onClose,
  onSubmit,
  editingPost = null,
  onUpdate,
}) => {
  const isEditMode = Boolean(editingPost);
  const [postType, setPostType] = useState<PetPostType>(initialMode);
  const [species, setSpecies] = useState<PetSpecies>('dog');
  const [size, setSize] = useState<PetSize>('medium');
  const [ageGroup, setAgeGroup] = useState<PetAgeGroup>('adult');
  const [title, setTitle] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [description, setDescription] = useState('');
  const [vaccinated, setVaccinated] = useState(false);
  const [neutered, setNeutered] = useState(false);

  // Rescue-only fields (strictly omitted for adoption under Option B)
  const [situation, setSituation] = useState<PetRescueSituation>('abandoned');
  const [referencePoint, setReferencePoint] = useState('');
  const isReferencePointManualRef = useRef(false);
  const [lastMapStreet, setLastMapStreet] = useState('');
  const [rescueCoords, setRescueCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [pickerFallbackCenter, setPickerFallbackCenter] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
  } | null>(null);
  const [resolvedCity, setResolvedCity] = useState<CityInfo | null>(null);
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
  const [isAddressEditorOpen, setIsAddressEditorOpen] = useState(false);
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Photo state
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (!editingPost) {
      setPostType(initialMode);
      setSpecies('dog');
      setSize('medium');
      setAgeGroup('adult');
      setTitle('');
      setNeighborhood('');
      setDescription('');
      setVaccinated(false);
      setNeutered(false);
      setSituation('abandoned');
      setReferencePoint('');
      isReferencePointManualRef.current = false;
      setLastMapStreet('');
      setRescueCoords(null);
      setPickerFallbackCenter(null);
      setResolvedCity(null);
      setIsMapPickerOpen(false);
      setIsAddressEditorOpen(false);
      setGpsStatus(null);
      setGpsError(null);
      setPhotoFile(null);
      setPhotoPreviewUrl(undefined);
      setFormError(null);
      return;
    }

    setPostType(editingPost.postType);
    setSpecies(editingPost.species);
    setSize(editingPost.size);
    setAgeGroup(editingPost.ageGroup);
    setTitle(editingPost.title);
    setNeighborhood(editingPost.neighborhood);
    setDescription(editingPost.description);
    setVaccinated(Boolean(editingPost.vaccinated));
    setNeutered(Boolean(editingPost.neutered));
    setSituation(editingPost.situation ?? 'abandoned');
    setReferencePoint(editingPost.referencePoint ?? '');
    isReferencePointManualRef.current = Boolean(editingPost.referencePoint?.trim());
    setLastMapStreet('');
    const hasRescueCoords =
      editingPost.postType === 'rescue' &&
      typeof editingPost.lat === 'number' &&
      typeof editingPost.lng === 'number';
    setRescueCoords(
      hasRescueCoords ? { lat: editingPost.lat!, lng: editingPost.lng! } : null
    );
    setPickerFallbackCenter(
      hasRescueCoords
        ? { lat: editingPost.lat!, lng: editingPost.lng!, zoom: 17 }
        : null
    );
    setResolvedCity(null);
    setIsMapPickerOpen(false);
    setIsAddressEditorOpen(false);
    setGpsStatus(null);
    setGpsError(null);
    setPhotoFile(null);
    setPhotoPreviewUrl(editingPost.photoUrl || undefined);
    setFormError(null);
  }, [isOpen, initialMode, editingPost?.id]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  const editingCity = useMemo<CityInfo | null>(() => {
    if (!editingPost) return null;
    if (editingPost.cityId === currentCity.id) return currentCity;
    return {
      id: editingPost.cityId,
      name: editingPost.cityName,
      state: editingPost.cityState,
      lat: editingPost.lat ?? currentCity.lat,
      lng: editingPost.lng ?? currentCity.lng,
    };
  }, [editingPost, currentCity]);

  const effectiveCity =
    editingCity ?? (postType === 'rescue' && resolvedCity ? resolvedCity : currentCity);

  const rescueFallbackCenter = useMemo(() => {
    if (pickerFallbackCenter) return pickerFallbackCenter;
    if (
      userCoords &&
      calculateHaversineMeters(
        userCoords.lat,
        userCoords.lng,
        effectiveCity.lat,
        effectiveCity.lng
      ) <= 65_000
    ) {
      return {
        lat: userCoords.lat,
        lng: userCoords.lng,
        zoom: isCoarseCoordinates(userCoords.accuracyMeters) ? 15 : 17,
      };
    }
    return null;
  }, [
    pickerFallbackCenter,
    userCoords?.lat,
    userCoords?.lng,
    userCoords?.accuracyMeters,
    effectiveCity.lat,
    effectiveCity.lng,
  ]);

  // Keep Rescue map picker centered on exact user GPS when opened without a manual pin
  useEffect(() => {
    if (!isOpen || postType !== 'rescue' || !isMapPickerOpen || rescueCoords) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;

    const needsInitial = !userCoords;
    const needsRefine =
      Boolean(userCoords) &&
      (isCoarseCoordinates(userCoords?.accuracyMeters) ||
        userCoords?.accuracyMeters === undefined);

    if (!needsInitial && !needsRefine) return;

    let cancelled = false;
    let stopRefinement: (() => void) | null = null;

    const syncRescuePickerLocation = async () => {
      const permState = await getGeolocationPermissionState();
      if (cancelled) return;
      if (permState === 'denied') return;
      if (permState === 'prompt' && !needsInitial) return;

      if (needsInitial && (permState === 'granted' || permState === 'unknown')) {
        try {
          const coords = await getBrowserCoordinates();
          if (cancelled) return;
          onUserCoordsDetected?.(coords);
          if (
            calculateHaversineMeters(
              coords.lat,
              coords.lng,
              effectiveCity.lat,
              effectiveCity.lng
            ) <= 65_000
          ) {
            setPickerFallbackCenter({
              lat: coords.lat,
              lng: coords.lng,
              zoom: isCoarseCoordinates(coords.accuracyMeters) ? 15 : 17,
            });
          }
          if (isCoarseCoordinates(coords.accuracyMeters)) {
            stopRefinement = startHighAccuracyPositionRefinement(
              (refined) => {
                if (cancelled) return;
                onUserCoordsDetected?.(refined);
                if (
                  calculateHaversineMeters(
                    refined.lat,
                    refined.lng,
                    effectiveCity.lat,
                    effectiveCity.lng
                  ) <= 65_000
                ) {
                  setPickerFallbackCenter({
                    lat: refined.lat,
                    lng: refined.lng,
                    zoom: 17,
                  });
                }
              },
              { currentAccuracyMeters: coords.accuracyMeters }
            );
          }
        } catch {
          // Silent fallback to city center
        }
        return;
      }

      if (needsRefine && (permState === 'granted' || permState === 'unknown')) {
        stopRefinement = startHighAccuracyPositionRefinement(
          (refined) => {
            if (cancelled) return;
            onUserCoordsDetected?.(refined);
            if (
              calculateHaversineMeters(
                refined.lat,
                refined.lng,
                effectiveCity.lat,
                effectiveCity.lng
              ) <= 65_000
            ) {
              setPickerFallbackCenter({
                lat: refined.lat,
                lng: refined.lng,
                zoom: 17,
              });
            }
          },
          { currentAccuracyMeters: userCoords?.accuracyMeters }
        );
      }
    };

    void syncRescuePickerLocation();
    return () => {
      cancelled = true;
      stopRefinement?.();
    };
  }, [
    isOpen,
    postType,
    isMapPickerOpen,
    rescueCoords,
    userCoords?.lat,
    userCoords?.lng,
    userCoords?.accuracyMeters,
    effectiveCity.lat,
    effectiveCity.lng,
  ]);

  if (!isOpen) return null;

  const clearPhotoSelection = () => {
    if (photoPreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(null);
    setPhotoPreviewUrl(undefined);
  };

  const resetForm = () => {
    setPostType(initialMode);
    setSpecies('dog');
    setSize('medium');
    setAgeGroup('adult');
    setTitle('');
    setNeighborhood('');
    setDescription('');
    setVaccinated(false);
    setNeutered(false);
    setSituation('abandoned');
    setReferencePoint('');
    isReferencePointManualRef.current = false;
    setLastMapStreet('');
    setRescueCoords(null);
    setPickerFallbackCenter(null);
    setResolvedCity(null);
    setIsMapPickerOpen(false);
    setIsAddressEditorOpen(false);
    setGpsStatus(null);
    setGpsError(null);
    clearPhotoSelection();
    setFormError(null);
  };

  const handleClose = () => {
    if (isSubmitting) return;
    resetForm();
    onClose();
  };

  const handleSwitchMode = (nextMode: PetPostType) => {
    setPostType(nextMode);
    setFormError(null);
    if (nextMode === 'adoption') {
      // Clear any rescue location state when switching to adoption (Option B privacy)
      setRescueCoords(null);
      setPickerFallbackCenter(null);
      setResolvedCity(null);
      setIsMapPickerOpen(false);
      setIsAddressEditorOpen(false);
      setGpsStatus(null);
      setGpsError(null);
      setReferencePoint('');
      isReferencePointManualRef.current = false;
      setLastMapStreet('');
    }
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    try {
      validateImageFile(file);
      if (photoPreviewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
      setPhotoFile(file);
      setPhotoPreviewUrl(URL.createObjectURL(file));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Não foi possível selecionar a foto.');
    } finally {
      e.target.value = '';
    }
  };

  const applyRescueLocation = (result: DetectedLocationResult, source: 'gps' | 'map') => {
    setRescueCoords({ lat: result.lat, lng: result.lng });
    setPickerFallbackCenter(null);
    setResolvedCity(
      isEditMode || result.city.id === currentCity.id ? null : result.city
    );
    if (result.neighborhood && result.neighborhood.trim()) {
      setNeighborhood(result.neighborhood.trim());
    }
    const rawStreet = result.street?.trim() || '';
    const nextStreet =
      rawStreet && rawStreet !== 'Localização no mapa'
        ? rawStreet.slice(0, 140)
        : '';
    setLastMapStreet(nextStreet);
    if (!isReferencePointManualRef.current) {
      setReferencePoint(nextStreet);
    }
    setGpsError(null);
    setGpsStatus(
      source === 'gps'
        ? `Ponto aproximado obtido via GPS (${result.city.name} - ${result.city.state}).`
        : `Ponto marcado no mapa: ${nextStreet ? `${nextStreet} · ` : ''}${result.neighborhood || result.city.name}.`
    );
  };

  const handleRescueGps = async () => {
    setIsDetectingGps(true);
    setGpsError(null);
    setGpsStatus(null);
    try {
      const coords = await getBrowserCoordinates();
      onUserCoordsDetected?.(coords);
      setRescueCoords({ lat: coords.lat, lng: coords.lng });
      try {
        const result = await reverseGeocodeCoordinates(
          coords.lat,
          coords.lng,
          coords.accuracyMeters
        );
        applyRescueLocation(result, 'gps');
        if (isCoarseCoordinates(coords.accuracyMeters)) {
          setIsMapPickerOpen(true);
          setGpsError(
            `Sinal do GPS com precisão baixa (~${coords.accuracyMeters} m). Ajuste o pino verde no mapa se precisar.`
          );
        }
      } catch {
        setPickerFallbackCenter({ lat: coords.lat, lng: coords.lng, zoom: 16 });
        setIsMapPickerOpen(true);
        setIsAddressEditorOpen(true);
        setGpsError(
          'Coordenadas capturadas no mapa, mas não foi possível preencher o bairro automaticamente.'
        );
      }
    } catch (err) {
      setIsAddressEditorOpen(true);
      setGpsError(
        err instanceof Error
          ? err.message
          : 'Não foi possível obter GPS agora. Preencha o bairro ou use o mapa.'
      );
    } finally {
      setIsDetectingGps(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanNeighborhood = neighborhood.trim();
    const cleanDescription = description.trim();
    const existingPhotoUrl = !photoFile ? photoPreviewUrl?.trim() : undefined;

    if (!photoFile && !existingPhotoUrl) {
      setFormError(
        isEditMode
          ? 'Mantenha a foto atual ou envie uma nova foto do animal.'
          : 'Adicione uma foto do animal para ajudar na identificação ou adoção.'
      );
      return;
    }
    if (cleanTitle.length < 3) {
      setFormError('Informe um título com pelo menos 3 caracteres.');
      return;
    }
    if (cleanDescription.length < 5) {
      setFormError('Descreva o animal e os cuidados ou situação (mínimo 5 caracteres).');
      return;
    }
    if (cleanNeighborhood.length < 2) {
      if (postType === 'rescue') {
        setIsAddressEditorOpen(true);
      }
      setFormError('Informe o bairro onde o animal está.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      let finalPhotoUrl = existingPhotoUrl || '';
      if (photoFile) {
        const uploaded = await uploadImageAsset(photoFile, {
          folder: 'pets',
          userId,
        });
        finalPhotoUrl = uploaded.url;
      }

      if (isEditMode && editingPost && onUpdate) {
        const updatePayload: UpdatePetPostInput = {
          neighborhood: cleanNeighborhood,
          species,
          size,
          ageGroup,
          title: cleanTitle,
          description: cleanDescription,
          photoUrl: finalPhotoUrl,
          ...(editingPost.postType === 'adoption'
            ? {
                vaccinated,
                neutered,
              }
            : {
                situation,
                referencePoint: referencePoint.trim(),
                ...(rescueCoords ? { lat: rescueCoords.lat, lng: rescueCoords.lng } : {}),
              }),
        };
        await onUpdate(editingPost, updatePayload);
      } else {
        const payload: CreatePetPostInput = {
          postType,
          city: effectiveCity,
          neighborhood: cleanNeighborhood,
          species,
          size,
          ageGroup,
          title: cleanTitle,
          description: cleanDescription,
          photoUrl: finalPhotoUrl,
          ...(postType === 'adoption'
            ? {
                vaccinated,
                neutered,
              }
            : {
                situation,
                ...(referencePoint.trim() ? { referencePoint: referencePoint.trim() } : {}),
                ...(rescueCoords ? { lat: rescueCoords.lat, lng: rescueCoords.lng } : {}),
              }),
        };
        await onSubmit(payload);
      }

      resetForm();
      onClose();
    } catch (err) {
      setFormError(
        getFriendlyErrorMessage(
          err,
          isEditMode
            ? 'Não foi possível salvar as alterações agora.'
            : 'Não foi possível publicar na Causa Animal agora.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const isAdoption = postType === 'adoption';
  const hasRescueSummary = Boolean(neighborhood.trim() || referencePoint.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-pet-modal-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />

        {/* Compact Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="create-pet-modal-title"
              className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2 leading-tight"
            >
              <PawPrint size={18} className="text-teal-700 shrink-0" />
              <span>{isEditMode ? 'Editar Publicação · Causa Animal' : 'Causa Animal'}</span>
            </h2>
            <p className="text-xs text-slate-600 truncate mt-0.5 flex items-center gap-1">
              <MapPin size={12} className="text-teal-700 shrink-0" />
              <span className="truncate">
                {effectiveCity.name} - {effectiveCity.state}
                {!isEditMode && resolvedCity && resolvedCity.id !== currentCity.id
                  ? ' · ajustada pelo mapa'
                  : ''}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Fechar formulário"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 flex items-center justify-center shrink-0 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
            {/* 1. Compact Segmented Mode Switcher (locked in edit mode) */}
            <div className="space-y-2">
              {isEditMode ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-800">
                  <span className="inline-flex items-center gap-1.5">
                    {isAdoption ? (
                      <HeartHandshake size={15} className="text-teal-700 shrink-0" />
                    ) : (
                      <Siren size={15} className="text-rose-600 shrink-0" />
                    )}
                    <span>{isAdoption ? 'Para Adoção' : 'Resgate / Abandono'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Lock size={12} />
                    <span>Tipo fixo</span>
                  </span>
                </div>
              ) : (
                <div
                  role="tablist"
                  aria-label="Tipo de publicação"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isAdoption}
                    onClick={() => handleSwitchMode('adoption')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                      isAdoption
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-700 hover:text-slate-950'
                    }`}
                  >
                    <HeartHandshake size={15} className="shrink-0" />
                    <span>Para Adoção</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isAdoption}
                    onClick={() => handleSwitchMode('rescue')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                      !isAdoption
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'text-slate-700 hover:text-slate-950'
                    }`}
                  >
                    <Siren size={15} className="shrink-0" />
                    <span>Resgate / Abandono</span>
                  </button>
                </div>
              )}

              {isAdoption ? (
                <p className="text-[11px] text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 flex items-center gap-2 leading-snug">
                  <Lock size={13} className="text-teal-700 shrink-0" />
                  <span>
                    Privacidade ativa: exibimos só o bairro e seu contato fica privado. Proibida venda.
                  </span>
                </p>
              ) : (
                <p className="text-[11px] text-amber-950 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2 leading-snug">
                  <ShieldAlert size={13} className="text-amber-700 shrink-0" />
                  <span>
                    Informe o local aproximado para socorro. Não exponha rostos ou placas sem necessidade.
                  </span>
                </p>
              )}
            </div>

            {/* 2. Animal Photo (Required) */}
            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-slate-800">
                Foto do animal <span className="text-red-600">*</span>
              </span>

              {photoPreviewUrl ? (
                <div className="relative rounded-xl overflow-hidden border border-slate-300 bg-slate-100">
                  <img
                    src={photoPreviewUrl}
                    alt="Pré-visualização do animal"
                    className="w-full max-h-52 object-cover"
                  />
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={clearPhotoSelection}
                    className="absolute top-2.5 right-2.5 min-h-[38px] px-3 rounded-xl bg-slate-950/80 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-950 disabled:opacity-50"
                  >
                    <Trash2 size={14} />
                    <span>Trocar / Remover</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <label
                    className={`min-h-[44px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                      isSubmitting ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <Camera size={16} className="shrink-0" />
                    <span>Tirar foto</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={isSubmitting}
                      onChange={handlePhotoChange}
                      className="sr-only"
                    />
                  </label>

                  <label
                    className={`min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                      isSubmitting ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <ImagePlus size={16} className="text-teal-700 shrink-0" />
                    <span>Galeria</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isSubmitting}
                      onChange={handlePhotoChange}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* 3. Título + Descrição */}
            <div className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="pet-title" className="block text-xs font-bold text-slate-800">
                  Título <span className="text-red-600">*</span>
                </label>
                <input
                  id="pet-title"
                  type="text"
                  maxLength={100}
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    isAdoption
                      ? 'Ex: Luna, filhote fêmea dócil para adoção'
                      : 'Ex: Cachorro ferido perto da praça'
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pet-desc" className="block text-xs font-bold text-slate-800">
                  Descrição <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <textarea
                    id="pet-desc"
                    rows={3}
                    maxLength={1000}
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={
                      isAdoption
                        ? 'Temperamento, convivência e cuidados. Não informe telefone aqui...'
                        : 'Porte, sinais visíveis, se está assustado ou precisando de socorro...'
                    }
                    className="w-full p-3 pb-6 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 resize-none"
                  />
                  <span className="pointer-events-none absolute bottom-2 right-3 text-[11px] font-medium text-slate-400 tabular-nums">
                    {description.length}/1000
                  </span>
                </div>
              </div>
            </div>

            {/* 4. Tactile Characteristics Chips */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="space-y-1.5">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Espécie
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {PET_SPECIES_OPTIONS.map((opt) => {
                    const active = species === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSpecies(opt.id)}
                        className={`min-h-[36px] px-2 rounded-lg border text-xs font-semibold transition-colors ${
                          active
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Porte
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PET_SIZE_OPTIONS.map((opt) => {
                      const active = size === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSize(opt.id)}
                          className={`min-h-[36px] px-2 rounded-lg border text-xs font-semibold transition-colors ${
                            active
                              ? 'border-teal-700 bg-teal-50 text-teal-950 ring-1 ring-teal-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Idade estimada
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PET_AGE_OPTIONS.map((opt) => {
                      const active = ageGroup === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAgeGroup(opt.id)}
                          className={`min-h-[36px] px-2 rounded-lg border text-xs font-semibold transition-colors ${
                            active
                              ? 'border-teal-700 bg-teal-50 text-teal-950 ring-1 ring-teal-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {isAdoption ? (
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <label className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={vaccinated}
                      onChange={(e) => setVaccinated(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span className="text-xs font-semibold text-slate-800">Vacinado(a)</span>
                  </label>

                  <label className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={neutered}
                      onChange={(e) => setNeutered(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span className="text-xs font-semibold text-slate-800">Castrado(a)</span>
                  </label>
                </div>
              ) : (
                <div className="space-y-1.5 pt-0.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Situação encontrada *
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PET_RESCUE_SITUATION_OPTIONS.map((opt) => {
                      const active = situation === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSituation(opt.id)}
                          title={opt.description}
                          className={`min-h-[38px] px-2 rounded-lg border text-xs font-semibold transition-colors ${
                            active
                              ? 'border-rose-700 bg-rose-50 text-rose-950 ring-1 ring-rose-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 5. Location (Privacy-preserving neighborhood only for Adoption; GPS/Map + compact editor for Rescue) */}
            {isAdoption ? (
              <div className="space-y-1">
                <label htmlFor="pet-neighborhood" className="block text-xs font-bold text-slate-800">
                  Bairro <span className="text-red-600">*</span>
                </label>
                <input
                  id="pet-neighborhood"
                  type="text"
                  maxLength={80}
                  required
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  placeholder="Ex: Centro, Vila Mariana, Realengo"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-800">
                  Localização do resgate <span className="text-red-600">*</span>
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleRescueGps}
                    disabled={isDetectingGps}
                    className="min-h-[44px] px-3 rounded-xl bg-teal-50 border border-teal-700/30 text-xs sm:text-sm font-semibold text-teal-950 hover:bg-teal-100 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    {isDetectingGps ? (
                      <Loader2 size={15} className="animate-spin shrink-0" />
                    ) : (
                      <LocateFixed size={15} className="text-teal-700 shrink-0" />
                    )}
                    <span>{isDetectingGps ? 'Buscando...' : 'Usar localização'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsMapPickerOpen((prev) => !prev)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      isMapPickerOpen
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin size={15} className="shrink-0" />
                    <span>{isMapPickerOpen ? 'Ocultar mapa' : 'Apontar no mapa'}</span>
                  </button>
                </div>

                {isMapPickerOpen && (
                  <LocationPinPicker
                    city={effectiveCity}
                    selectedCoords={rescueCoords}
                    fallbackCenter={rescueFallbackCenter}
                    onUserCoordsDetected={onUserCoordsDetected}
                    onLocationResolved={(res) => applyRescueLocation(res, 'map')}
                    onError={(msg) => setGpsError(msg)}
                  />
                )}

                <button
                  type="button"
                  onClick={() => setIsAddressEditorOpen((prev) => !prev)}
                  className={`w-full min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                    hasRescueSummary
                      ? 'border-teal-200 bg-teal-50/40 hover:bg-teal-50/70'
                      : 'border-slate-300 bg-slate-50/70 hover:bg-slate-100/80'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin
                      size={15}
                      className={
                        hasRescueSummary ? 'text-teal-700 shrink-0' : 'text-slate-400 shrink-0'
                      }
                    />
                    <span
                      className={`text-xs truncate ${
                        hasRescueSummary ? 'font-semibold text-slate-900' : 'text-slate-500'
                      }`}
                    >
                      {hasRescueSummary
                        ? `${neighborhood.trim() || 'Bairro não informado'}${
                            referencePoint.trim() ? ` · ${referencePoint.trim()}` : ''
                          }`
                        : 'Nenhum bairro informado — toque para digitar'}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 shrink-0">
                    <Pencil size={12} />
                    <span>
                      {isAddressEditorOpen ? 'Fechar' : hasRescueSummary ? 'Editar' : 'Digitar'}
                    </span>
                  </span>
                </button>

                {isAddressEditorOpen && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                    <div className="space-y-1">
                      <label htmlFor="pet-neighborhood" className="block text-xs font-semibold text-slate-800">
                        Bairro *
                      </label>
                      <input
                        id="pet-neighborhood"
                        type="text"
                        maxLength={80}
                        value={neighborhood}
                        onChange={(e) => setNeighborhood(e.target.value)}
                        placeholder="Ex: Centro, Vila Mariana, Realengo"
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                      />
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="pet-ref" className="block text-xs font-semibold text-slate-800">
                        Ponto de referência público (opcional)
                      </label>
                      <input
                        id="pet-ref"
                        type="text"
                        maxLength={160}
                        value={referencePoint}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setReferencePoint(nextVal);
                          isReferencePointManualRef.current = nextVal.trim().length > 0;
                        }}
                        placeholder="Ex: Em frente à praça ou ponto de ônibus"
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                      />
                      {lastMapStreet && lastMapStreet !== referencePoint.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            isReferencePointManualRef.current = false;
                            setReferencePoint(lastMapStreet);
                          }}
                          className="text-[11px] font-semibold text-teal-800 hover:underline text-left"
                        >
                          Usar rua atual do mapa: {lastMapStreet}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {gpsStatus && (
                  <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2">
                    {gpsStatus}
                  </p>
                )}
                {gpsError && (
                  <p
                    role="alert"
                    className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2"
                  >
                    {gpsError}
                  </p>
                )}
              </div>
            )}
          </div>

          {formError && (
            <div
              role="alert"
              className="mx-4 mt-2 rounded-xl bg-red-50 border border-red-300 px-3.5 py-2 text-xs font-medium text-red-950 shrink-0"
            >
              {formError}
            </div>
          )}

          {/* Single Full-Width Primary Footer CTA */}
          <div className="p-4 border-t border-slate-200 bg-white rounded-b-2xl shrink-0">
            <button
              type="submit"
              disabled={isSubmitting}
              className={`w-full min-h-[48px] px-4 rounded-xl disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors shadow-xs ${
                isAdoption
                  ? 'bg-teal-700 hover:bg-teal-800'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={17} className="animate-spin" />
                  <span>{isEditMode ? 'Salvando alterações...' : 'Publicando...'}</span>
                </>
              ) : (
                <>
                  <Send size={16} />
                  <span>
                    {isEditMode
                      ? 'Salvar Alterações'
                      : isAdoption
                        ? 'Publicar para Adoção'
                        : 'Publicar Alerta de Resgate'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
