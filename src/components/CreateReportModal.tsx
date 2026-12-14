import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Info,
  Loader2,
  LocateFixed,
  Lock,
  MapPin,
  Pencil,
  Send,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  Trash2,
  Waves,
  X,
  ZapOff,
} from 'lucide-react';
import {
  CATEGORY_MAP,
  getOutageCoverageOptionsForCategory,
  isUtilityOutageCategory,
  OUTAGE_COVERAGE_OPTIONS,
  REPORT_CATEGORIES,
} from '../constants/categories';
import {
  CityLocationSuggestion,
  cleanStreetForGeocoding,
  DetectedLocationResult,
  extractPhotoGpsCoords,
  geocodeAddressInCity,
  geocodeNeighborhoodCenter,
  getBrowserCoordinates,
  getGeolocationPermissionState,
  isCoarseCoordinates,
  reverseGeocodeCoordinates,
  searchLocationsInCity,
  startHighAccuracyPositionRefinement,
} from '../services/geocodingService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { uploadImageAsset, validateImageFile } from '../services/imageService';
import {
  calculateHaversineMeters,
  CreateReportInput,
  getReportAffectedStreetsCount,
  storageService,
  UpdateReportInput,
} from '../services/storageService';
import {
  CityInfo,
  CivicReport,
  JoinOutageOutcome,
  OutageCoverageScope,
  ReportCategory,
  StreetParticipantEntry,
} from '../types/report';
import { assessReportUrgency, UrgencyRiskFactors } from '../utils/urgencyEngine';
import {
  findSimilarNearbyReports,
  formatApproximateDistance,
} from '../utils/searchFilter';
import { CategoryIcon } from './CategoryIcon';
import { LocationPinPicker } from './LocationPinPicker';

interface CreateReportModalProps {
  isOpen: boolean;
  currentCity: CityInfo;
  userCoords?: { lat: number; lng: number; accuracyMeters?: number } | null;
  authorName?: string;
  currentUserId?: string;
  allReports: CivicReport[];
  confirmedIds?: string[];
  onUserCoordsDetected?: (coords: { lat: number; lng: number; accuracyMeters?: number }) => void;
  onClose: () => void;
  onSubmit: (input: CreateReportInput) => Promise<void> | void;
  editingReport?: CivicReport | null;
  onUpdate?: (report: CivicReport, input: UpdateReportInput) => Promise<void> | void;
  onJoinPowerOutage: (
    report: CivicReport,
    payload: {
      address: string;
      neighborhood?: string;
      lat?: number;
      lng?: number;
      coverageScope?: OutageCoverageScope;
    }
  ) => Promise<JoinOutageOutcome | void> | JoinOutageOutcome | void;
  onOpenExistingReport?: (report: CivicReport) => void;
}

const INITIAL_RISK_FACTORS: UrgencyRiskFactors = {
  immediateDanger: false,
  blocksAccessOrEssential: false,
  widespreadImpact: false,
};

function buildAutoReportTitle(
  category: ReportCategory,
  description: string,
  address: string,
  neighborhood: string
): string {
  const cleanDesc = description.trim().replace(/\s+/g, ' ');
  if (cleanDesc.length >= 3) {
    const firstClause = cleanDesc.split(/[.!?\n]/)[0]?.trim() || cleanDesc;
    if (firstClause.length >= 3) {
      return firstClause.slice(0, 90);
    }
  }
  const loc = address.trim() || neighborhood.trim() || 'Via pública';
  return `${category} — ${loc}`.slice(0, 90);
}

function splitEditableAddress(rawAddress: string): { street: string; number: string } {
  const trimmed = rawAddress.trim();
  const match = trimmed.match(/^(.*?),\s*([a-zA-Z0-9\-\/]{1,12})$/);
  if (match) {
    return {
      street: match[1].trim(),
      number: match[2].trim(),
    };
  }
  return { street: trimmed, number: '' };
}

export const CreateReportModal: React.FC<CreateReportModalProps> = ({
  isOpen,
  currentCity,
  userCoords = null,
  authorName,
  currentUserId,
  allReports,
  confirmedIds = [],
  onUserCoordsDetected,
  onClose,
  onSubmit,
  editingReport = null,
  onUpdate,
  onJoinPowerOutage,
  onOpenExistingReport,
}) => {
  const isEditMode = Boolean(editingReport);
  const isCategoryLocked = Boolean(editingReport && editingReport.confirmations > 1);
  const [category, setCategory] = useState<ReportCategory>('Buraco no Asfalto');
  const [description, setDescription] = useState('');
  const [streetName, setStreetName] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [outageCoverage, setOutageCoverage] =
    useState<OutageCoverageScope>('partial_street');
  const [riskFactors, setRiskFactors] = useState<UrgencyRiskFactors>(INITIAL_RISK_FACTORS);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | undefined>(undefined);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoExifCoords, setPhotoExifCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [detectedCoords, setDetectedCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [coordsSource, setCoordsSource] = useState<
    'gps' | 'map' | 'photo' | 'autocomplete' | null
  >(null);
  const [pickerFallbackCenter, setPickerFallbackCenter] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
  } | null>(null);
  const [streetSuggestions, setStreetSuggestions] = useState<CityLocationSuggestion[]>([]);
  const [isSearchingStreet, setIsSearchingStreet] = useState(false);
  const [showStreetSuggestions, setShowStreetSuggestions] = useState(false);
  const [resolvedCity, setResolvedCity] = useState<CityInfo | null>(null);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
  const [isAddressEditorOpen, setIsAddressEditorOpen] = useState(false);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [activeOutageIgnored, setActiveOutageIgnored] = useState(false);
  const [cloudActiveOutage, setCloudActiveOutage] = useState<CivicReport | null>(null);
  const [existingOutageParticipant, setExistingOutageParticipant] =
    useState<StreetParticipantEntry | null>(null);
  const [dismissedSimilarIds, setDismissedSimilarIds] = useState<string[]>([]);
  const [isCategoryMenuOpen, setIsCategoryMenuOpen] = useState(false);
  const [isTriageExpanded, setIsTriageExpanded] = useState(false);
  const outageAlertRef = useRef<HTMLDivElement | null>(null);
  const wasJoiningOutageRef = useRef(false);
  const streetSearchSeqRef = useRef(0);
  const streetAutocompleteTimerRef = useRef<number | null>(null);

  const address = useMemo(() => {
    const cleanStreet = streetName.trim();
    const cleanNum = houseNumber.trim();
    if (!cleanStreet) return '';
    if (!cleanNum) return cleanStreet;
    const escaped = cleanNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:,|\\s)${escaped}$`, 'i').test(cleanStreet)) {
      return cleanStreet;
    }
    return `${cleanStreet}, ${cleanNum}`;
  }, [streetName, houseNumber]);

  const editingCity = useMemo<CityInfo | null>(() => {
    if (!editingReport) return null;
    if (editingReport.cityId === currentCity.id) return currentCity;
    return {
      id: editingReport.cityId,
      name: editingReport.cityName,
      state: editingReport.cityState,
      lat: editingReport.lat,
      lng: editingReport.lng,
    };
  }, [editingReport, currentCity]);

  const effectiveCity = editingCity ?? resolvedCity ?? currentCity;

  const effectivePickerFallbackCenter = useMemo(() => {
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

  const isUtilityOutage = isUtilityOutageCategory(category);
  const isWaterOutage = category === 'Sem Água';
  const isFloodOutage = category === 'Alagamento';

  const localActiveOutage = useMemo(() => {
    if (
      isEditMode ||
      isSubmitting ||
      !isUtilityOutage ||
      activeOutageIgnored ||
      (!neighborhood.trim() && !detectedCoords)
    ) {
      return null;
    }
    return storageService.findActivePowerOutage(
      effectiveCity.id,
      neighborhood,
      allReports,
      detectedCoords,
      category
    );
  }, [
    isEditMode,
    isSubmitting,
    isUtilityOutage,
    category,
    neighborhood,
    effectiveCity.id,
    allReports,
    activeOutageIgnored,
    detectedCoords,
  ]);

  useEffect(() => {
    if (
      !isOpen ||
      isEditMode ||
      isSubmitting ||
      !isUtilityOutage ||
      activeOutageIgnored ||
      (!neighborhood.trim() && !detectedCoords)
    ) {
      setCloudActiveOutage(null);
      return;
    }

    if (localActiveOutage) {
      setCloudActiveOutage(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void storageService
        .findActivePowerOutageCloud(
          effectiveCity.id,
          neighborhood,
          allReports,
          detectedCoords,
          category
        )
        .then((match) => {
          if (!cancelled) {
            setCloudActiveOutage(match);
          }
        })
        .catch(() => {
          // Non-blocking lookup
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isOpen,
    isEditMode,
    isSubmitting,
    isUtilityOutage,
    category,
    activeOutageIgnored,
    neighborhood,
    detectedCoords,
    effectiveCity.id,
    allReports,
    localActiveOutage,
  ]);

  const activeOutage =
    isEditMode || isSubmitting || activeOutageIgnored
      ? null
      : localActiveOutage ?? cloudActiveOutage;
  const isJoiningExistingOutage =
    !isEditMode && !isSubmitting && isUtilityOutage && Boolean(activeOutage) && !activeOutageIgnored;

  useEffect(() => {
    if (
      !isOpen ||
      !isJoiningExistingOutage ||
      !activeOutage ||
      !currentUserId ||
      streetName.trim().length < 3
    ) {
      setExistingOutageParticipant(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void storageService
        .hasUserJoinedOutageStreet(
          activeOutage.id,
          currentUserId,
          address.trim() || streetName.trim(),
          neighborhood.trim() || activeOutage.neighborhood,
          Boolean(activeOutage.isSeed)
        )
        .then((match) => {
          if (!cancelled) setExistingOutageParticipant(match);
        })
        .catch(() => {
          if (!cancelled) setExistingOutageParticipant(null);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isOpen,
    isJoiningExistingOutage,
    activeOutage?.id,
    activeOutage?.isSeed,
    activeOutage?.neighborhood,
    currentUserId,
    address,
    streetName,
    neighborhood,
  ]);

  const similarNearbyReports = useMemo(() => {
    if (!isOpen || isEditMode || isUtilityOutage) return [];
    return findSimilarNearbyReports({
      cityId: effectiveCity.id,
      category,
      streetName,
      houseNumber,
      neighborhood,
      coords: detectedCoords,
      allReports,
      maxResults: 2,
    }).filter((match) => !dismissedSimilarIds.includes(match.report.id));
  }, [
    isOpen,
    isEditMode,
    isUtilityOutage,
    category,
    effectiveCity.id,
    streetName,
    houseNumber,
    neighborhood,
    detectedCoords,
    allReports,
    dismissedSimilarIds,
  ]);

  useEffect(() => {
    if (isJoiningExistingOutage && !wasJoiningOutageRef.current) {
      const timer = window.setTimeout(() => {
        outageAlertRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 90);
      wasJoiningOutageRef.current = true;
      return () => window.clearTimeout(timer);
    }
    if (!isJoiningExistingOutage) {
      wasJoiningOutageRef.current = false;
    }
    return undefined;
  }, [isJoiningExistingOutage]);

  useEffect(() => {
    return () => {
      if (streetAutocompleteTimerRef.current !== null) {
        window.clearTimeout(streetAutocompleteTimerRef.current);
      }
      streetSearchSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (!editingReport) {
      setCategory('Buraco no Asfalto');
      setDescription('');
      setStreetName('');
      setHouseNumber('');
      setNeighborhood('');
      setOutageCoverage('partial_street');
      setRiskFactors(INITIAL_RISK_FACTORS);
      setPhotoFile(null);
      setPhotoPreviewUrl(undefined);
      setPhotoRemoved(false);
      setPhotoExifCoords(null);
      setDetectedCoords(null);
      setCoordsSource(null);
      setPickerFallbackCenter(null);
      setResolvedCity(null);
      setGpsAccuracyMeters(null);
      setIsMapPickerOpen(false);
      setIsAddressEditorOpen(false);
      setIsCategoryMenuOpen(false);
      setIsTriageExpanded(false);
      setFormError(null);
      setGpsError(null);
      setGpsStatus(null);
      return;
    }

    const parsedAddress = splitEditableAddress(editingReport.address);
    setCategory(editingReport.category);
    setDescription(editingReport.description || editingReport.title || '');
    setStreetName(parsedAddress.street);
    setHouseNumber(parsedAddress.number);
    setNeighborhood(editingReport.neighborhood || '');
    setOutageCoverage(editingReport.outageCoverage ?? 'partial_street');
    setRiskFactors({
      immediateDanger:
        editingReport.urgency === 'Alta/Risco' ||
        (editingReport.urgencyReason || '').includes('risco imediato'),
      blocksAccessOrEssential: (editingReport.urgencyReason || '').includes(
        'bloqueio de via'
      ),
      widespreadImpact: (editingReport.urgencyReason || '').includes('impacto coletivo'),
    });
    setPhotoFile(null);
    setPhotoPreviewUrl(editingReport.photoUrl);
    setPhotoRemoved(false);
    setPhotoExifCoords(null);
    setDetectedCoords({ lat: editingReport.lat, lng: editingReport.lng });
    setCoordsSource('map');
    setPickerFallbackCenter({ lat: editingReport.lat, lng: editingReport.lng, zoom: 17 });
    setResolvedCity(null);
    setGpsAccuracyMeters(null);
    setIsMapPickerOpen(false);
    setIsAddressEditorOpen(false);
    setIsCategoryMenuOpen(false);
    setIsTriageExpanded(false);
    setFormError(null);
    setGpsError(null);
    setGpsStatus(null);
  }, [isOpen, editingReport?.id]);

  useEffect(() => {
    if (!isOpen || !isMapPickerOpen || detectedCoords) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;

    const needsInitial = !userCoords;
    const needsRefine =
      Boolean(userCoords) &&
      (isCoarseCoordinates(userCoords?.accuracyMeters) ||
        userCoords?.accuracyMeters === undefined);

    if (!needsInitial && !needsRefine) return;

    let cancelled = false;
    let stopRefinement: (() => void) | null = null;

    const syncPickerLocation = async () => {
      const permState = await getGeolocationPermissionState();
      if (cancelled) return;
      if (permState === 'denied') return;
      // Avoid triggering unexpected OS prompts unless user clicked or browser doesn't expose Permissions API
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
          // Silent fallback to city/neighborhood center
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

    void syncPickerLocation();
    return () => {
      cancelled = true;
      stopRefinement?.();
    };
  }, [
    isOpen,
    isMapPickerOpen,
    detectedCoords,
    userCoords?.lat,
    userCoords?.lng,
    userCoords?.accuracyMeters,
    effectiveCity.lat,
    effectiveCity.lng,
  ]);

  const urgencyAssessment = useMemo(() => {
    const effectiveTitle = buildAutoReportTitle(
      category,
      description,
      address,
      neighborhood
    );
    return assessReportUrgency({
      category,
      title: effectiveTitle,
      description,
      factors: riskFactors,
    });
  }, [category, description, address, neighborhood, riskFactors]);

  if (!isOpen) return null;

  const clearPhotoSelection = () => {
    if (photoPreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(null);
    setPhotoPreviewUrl(undefined);
    setPhotoExifCoords(null);
    if (isEditMode) {
      setPhotoRemoved(true);
    }
  };

  const resetForm = () => {
    if (streetAutocompleteTimerRef.current !== null) {
      window.clearTimeout(streetAutocompleteTimerRef.current);
      streetAutocompleteTimerRef.current = null;
    }
    streetSearchSeqRef.current += 1;
    setCategory('Buraco no Asfalto');
    setDescription('');
    setStreetName('');
    setHouseNumber('');
    setNeighborhood('');
    setOutageCoverage('partial_street');
    setRiskFactors(INITIAL_RISK_FACTORS);
    clearPhotoSelection();
    setPhotoRemoved(false);
    setDetectedCoords(null);
    setCoordsSource(null);
    setPickerFallbackCenter(null);
    setStreetSuggestions([]);
    setIsSearchingStreet(false);
    setShowStreetSuggestions(false);
    setResolvedCity(null);
    setGpsAccuracyMeters(null);
    setIsMapPickerOpen(false);
    setIsAddressEditorOpen(false);
    setIsCategoryMenuOpen(false);
    setIsTriageExpanded(false);
    setFormError(null);
    setGpsError(null);
    setGpsStatus(null);
    setActiveOutageIgnored(false);
    setCloudActiveOutage(null);
    setExistingOutageParticipant(null);
    setDismissedSimilarIds([]);
    wasJoiningOutageRef.current = false;
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const applyResolvedLocation = (
    result: DetectedLocationResult,
    sourceLabel: 'gps' | 'map' | 'photo'
  ) => {
    const nextStreet = (result.street || result.address).trim();
    const norm = (v: string) =>
      v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const keepTypedNumber =
      !result.houseNumber &&
      Boolean(houseNumber.trim()) &&
      Boolean(streetName.trim()) &&
      norm(nextStreet) === norm(streetName);

    setStreetName(nextStreet);
    setHouseNumber(keepTypedNumber ? houseNumber : result.houseNumber || '');
    setNeighborhood(result.neighborhood);
    setDetectedCoords({ lat: result.lat, lng: result.lng });
    setCoordsSource(sourceLabel);
    setPickerFallbackCenter(null);
    setStreetSuggestions([]);
    setShowStreetSuggestions(false);
    setGpsAccuracyMeters(result.accuracyMeters ?? null);
    setResolvedCity(
      isEditMode || result.city.id === currentCity.id ? null : result.city
    );
    setActiveOutageIgnored(false);
    setDismissedSimilarIds([]);
    setGpsError(null);

    const cityNote =
      result.city.id !== currentCity.id
        ? `Cidade detectada: ${result.city.name} - ${result.city.state}`
        : `${result.city.name} - ${result.city.state}`;

    if (sourceLabel === 'gps') {
      const accText =
        typeof result.accuracyMeters === 'number'
          ? ` · precisão ~${result.accuracyMeters} m`
          : '';
      const numberHint = result.houseNumber
        ? ''
        : ' Confira ou informe o número se necessário.';
      setGpsStatus(`Local preenchido via GPS (${cityNote}${accText}).${numberHint}`);
    } else if (sourceLabel === 'photo') {
      setGpsStatus(`Local extraído da foto (${cityNote}).`);
    } else {
      setGpsStatus(`Ponto marcado no mapa: ${result.address} · ${result.neighborhood} (${cityNote}).`);
    }
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressingPhoto(true);
    setFormError(null);
    setPhotoExifCoords(null);
    try {
      validateImageFile(file);
      if (photoPreviewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
      setPhotoFile(file);
      setPhotoPreviewUrl(URL.createObjectURL(file));
      setPhotoRemoved(false);

      void extractPhotoGpsCoords(file).then((coords) => {
        if (coords) {
          setPhotoExifCoords(coords);
        }
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao processar a foto.');
    } finally {
      setIsCompressingPhoto(false);
      e.target.value = '';
    }
  };

  const handleApplyPhotoCoords = async () => {
    if (!photoExifCoords) return;
    setIsDetectingGps(true);
    setFormError(null);
    try {
      const result = await reverseGeocodeCoordinates(
        photoExifCoords.lat,
        photoExifCoords.lng
      );
      applyResolvedLocation(result, 'photo');
      setIsMapPickerOpen(true);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Não foi possível converter a localização da foto.'
      );
    } finally {
      setIsDetectingGps(false);
    }
  };

  const handleFillFromGps = async () => {
    setIsDetectingGps(true);
    setFormError(null);
    setGpsError(null);
    setGpsStatus(null);
    try {
      const coords = await getBrowserCoordinates();
      onUserCoordsDetected?.(coords);
      try {
        const result = await reverseGeocodeCoordinates(
          coords.lat,
          coords.lng,
          coords.accuracyMeters
        );
        applyResolvedLocation(result, 'gps');
        if (typeof result.accuracyMeters === 'number' && result.accuracyMeters > 150) {
          setIsMapPickerOpen(true);
          setGpsError(
            `Sinal do GPS com precisão baixa (~${result.accuracyMeters} m). Confirme ou ajuste o pino verde no mapa antes de publicar.`
          );
        }
      } catch {
        setDetectedCoords(null);
        setCoordsSource(null);
        setGpsAccuracyMeters(coords.accuracyMeters ?? null);
        setPickerFallbackCenter({ lat: coords.lat, lng: coords.lng, zoom: 16 });
        setIsMapPickerOpen(true);
        setIsAddressEditorOpen(true);
        setGpsError(
          'Não foi possível identificar o endereço pelo GPS. Toque no mapa ou digite a rua abaixo.'
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível obter o endereço pelo GPS. Use "Apontar no mapa" ou digite manualmente.';
      setGpsError(msg);
      setIsMapPickerOpen(true);
      setIsAddressEditorOpen(true);
    } finally {
      setIsDetectingGps(false);
    }
  };

  const handleToggleMapPicker = () => {
    const nextOpen = !isMapPickerOpen;
    setIsMapPickerOpen(nextOpen);
    if (!nextOpen || detectedCoords || pickerFallbackCenter) return;

    const cleanNeigh = neighborhood.trim();
    if (!effectivePickerFallbackCenter && cleanNeigh.length >= 2) {
      void geocodeNeighborhoodCenter(cleanNeigh, effectiveCity)
        .then((center) => {
          if (center) {
            setPickerFallbackCenter({ lat: center.lat, lng: center.lng, zoom: 15 });
          }
        })
        .catch(() => {
          // Optional neighborhood centering
        });
    }
  };

  const handlePinLocationResolved = (result: DetectedLocationResult) => {
    setFormError(null);
    setGpsError(null);
    applyResolvedLocation(result, 'map');
  };

  const triggerStreetAutocomplete = (rawStreetValue: string) => {
    if (streetAutocompleteTimerRef.current !== null) {
      window.clearTimeout(streetAutocompleteTimerRef.current);
      streetAutocompleteTimerRef.current = null;
    }
    const clean = rawStreetValue.trim();
    if (clean.length < 3) {
      streetSearchSeqRef.current += 1;
      setStreetSuggestions([]);
      setIsSearchingStreet(false);
      setShowStreetSuggestions(false);
      return;
    }

    const reqId = ++streetSearchSeqRef.current;
    streetAutocompleteTimerRef.current = window.setTimeout(async () => {
      setIsSearchingStreet(true);
      try {
        const trimmedNeighborhood = neighborhood.trim();
        const norm = (v: string) =>
          v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const searchText =
          trimmedNeighborhood.length >= 2 && !norm(clean).includes(norm(trimmedNeighborhood))
            ? `${clean}, ${trimmedNeighborhood}`
            : clean;
        const results = await searchLocationsInCity(
          searchText,
          effectiveCity,
          pickerFallbackCenter ?? undefined
        );
        if (streetSearchSeqRef.current !== reqId) return;
        const streetFirst = results.filter(
          (item) =>
            Boolean(item.road) ||
            !['suburb', 'neighbourhood', 'quarter', 'city_district', 'city'].includes(
              (item.addressType || '').toLowerCase()
            )
        );
        setStreetSuggestions(streetFirst);
        setShowStreetSuggestions(streetFirst.length > 0);
      } finally {
        if (streetSearchSeqRef.current === reqId) {
          setIsSearchingStreet(false);
        }
      }
    }, 450);
  };

  const handleSelectStreetSuggestion = (item: CityLocationSuggestion) => {
    if (streetAutocompleteTimerRef.current !== null) {
      window.clearTimeout(streetAutocompleteTimerRef.current);
      streetAutocompleteTimerRef.current = null;
    }
    streetSearchSeqRef.current += 1;
    setIsSearchingStreet(false);
    setStreetSuggestions([]);
    setShowStreetSuggestions(false);
    const chosenStreet = (item.road || item.displayName.split(',')[0] || streetName).trim();
    setStreetName(chosenStreet);
    if (item.houseNumber && !houseNumber.trim()) {
      setHouseNumber(item.houseNumber);
    }
    if (item.neighborhood) {
      setNeighborhood(item.neighborhood);
    }
    setDetectedCoords({ lat: item.lat, lng: item.lng });
    setCoordsSource('autocomplete');
    setPickerFallbackCenter(null);
    setGpsAccuracyMeters(null);
    setFormError(null);
    setGpsError(null);
    setGpsStatus(
      `Rua localizada no mapa: ${chosenStreet}${item.neighborhood ? ` · ${item.neighborhood}` : ''}.`
    );
  };

  const resolveSubmissionCoords = async (
    targetStreet: string,
    targetNumber: string,
    targetNeighborhood: string,
    targetCity: CityInfo
  ): Promise<{ lat: number; lng: number } | null> => {
    const isLowAccuracyGps =
      coordsSource === 'gps' &&
      typeof gpsAccuracyMeters === 'number' &&
      gpsAccuracyMeters > 150;

    if (detectedCoords && !isLowAccuracyGps) {
      return detectedCoords;
    }

    const cleanStreet = targetStreet.trim();
    const cleanNumber = targetNumber.trim();
    const trimmedNeighborhood = targetNeighborhood.trim();

    if (cleanNumber && trimmedNeighborhood.length >= 2) {
      const byFull = await geocodeAddressInCity(
        `${cleanStreet}, ${cleanNumber}, ${trimmedNeighborhood}`,
        targetCity,
        { requireStreetMatch: true, expectedStreet: cleanStreet }
      );
      if (byFull) return byFull;
    }

    if (cleanNumber) {
      const byStreetAndNum = await geocodeAddressInCity(
        `${cleanStreet}, ${cleanNumber}`,
        targetCity,
        { requireStreetMatch: true, expectedStreet: cleanStreet }
      );
      if (byStreetAndNum) return byStreetAndNum;
    }

    const strippedStreet = cleanStreetForGeocoding(cleanStreet);
    const streetQueries = Array.from(
      new Set([cleanStreet, strippedStreet].filter((s) => s.length >= 3))
    );

    for (const candidateStreet of streetQueries) {
      if (trimmedNeighborhood.length >= 2) {
        const byStreetAndNeigh = await geocodeAddressInCity(
          `${candidateStreet}, ${trimmedNeighborhood}`,
          targetCity,
          { requireStreetMatch: true, expectedStreet: candidateStreet }
        );
        if (byStreetAndNeigh) return byStreetAndNeigh;
      }

      const byStreetOnly = await geocodeAddressInCity(candidateStreet, targetCity, {
        requireStreetMatch: true,
        expectedStreet: candidateStreet,
      });
      if (byStreetOnly) return byStreetOnly;
    }

    return null;
  };

  const handleJoinActiveOutage = async () => {
    if (!activeOutage) return;
    const cleanAddress = address.trim();
    const cleanNeighborhood = neighborhood.trim();
    if (cleanAddress.length < 2) {
      setIsAddressEditorOpen(true);
      setFormError('Informe a rua ou marque o ponto no mapa antes de juntar ao alerta.');
      return;
    }
    if (cleanNeighborhood.length < 2) {
      setIsAddressEditorOpen(true);
      setFormError('Informe o bairro onde está o problema (ou marque no mapa/GPS).');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const coords = await resolveSubmissionCoords(
        streetName,
        houseNumber,
        cleanNeighborhood,
        effectiveCity
      );
      const outcome = await onJoinPowerOutage(activeOutage, {
        address: cleanAddress,
        neighborhood: cleanNeighborhood,
        lat: coords?.lat,
        lng: coords?.lng,
        coverageScope: outageCoverage,
      });

      if (outcome?.status === 'requires_auth') {
        setFormError('Entre com sua conta Google para confirmar a união desta rua.');
        return;
      }

      if (outcome?.status === 'already_joined') {
        setFormError(
          outcome.coverageScope === 'full_street'
            ? 'Você já confirmou esta rua como toda a rua neste alerta.'
            : 'Você já confirmou esta rua neste alerta. Se o problema piorou, mude a abrangência acima para "Toda a rua" (a contagem não é duplicada).'
        );
        return;
      }

      if (outcome?.status === 'unavailable') {
        setFormError('Este alerta não está mais disponível para receber novas ruas.');
        return;
      }

      resetForm();
      onClose();
    } catch (err) {
      setFormError(
        getFriendlyErrorMessage(err, 'Não foi possível juntar sua rua ao alerta.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDescription = description.trim();
    const cleanAddress = address.trim();
    const cleanNeighborhood = neighborhood.trim();

    if (!cleanAddress) {
      setIsAddressEditorOpen(true);
      setFormError(
        'Informe a rua, puxe pelo GPS ou toque em "Apontar no mapa" para localizar o problema.'
      );
      return;
    }
    if (cleanAddress.length < 2) {
      setIsAddressEditorOpen(true);
      setFormError('A rua ou ponto de referência deve ter pelo menos 2 caracteres.');
      return;
    }
    if (!cleanNeighborhood || cleanNeighborhood.length < 2) {
      setIsAddressEditorOpen(true);
      setFormError(
        'Informe o bairro onde está o problema (ou use o GPS / "Apontar no mapa").'
      );
      return;
    }

    // Smart redirect: join active power outage before validating creation-only fields
    if (isJoiningExistingOutage) {
      await handleJoinActiveOutage();
      return;
    }

    if (cleanDescription.length < 3) {
      setFormError('Escreva uma breve descrição do problema (mínimo 3 caracteres).');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      const coords = await resolveSubmissionCoords(
        streetName,
        houseNumber,
        cleanNeighborhood,
        effectiveCity
      );

      if (!coords) {
        const neighCenter = await geocodeNeighborhoodCenter(
          cleanNeighborhood,
          effectiveCity
        ).catch(() => null);
        if (neighCenter) {
          setPickerFallbackCenter({
            lat: neighCenter.lat,
            lng: neighCenter.lng,
            zoom: 15,
          });
        } else if (detectedCoords) {
          setPickerFallbackCenter({
            lat: detectedCoords.lat,
            lng: detectedCoords.lng,
            zoom: 15,
          });
        }
        setIsMapPickerOpen(true);
        setIsAddressEditorOpen(true);
        setFormError(
          `Não conseguimos confirmar o ponto exato de "${cleanAddress}" no mapa automaticamente. Toque no mapa acima para marcar a rua em ${cleanNeighborhood} e toque em Publicar novamente.`
        );
        return;
      }

      let uploadedPhotoUrl: string | undefined;
      if (photoFile) {
        const uploaded = await uploadImageAsset(photoFile, { folder: 'reports' });
        uploadedPhotoUrl = uploaded.url;
      }

      const effectiveCategory =
        isCategoryLocked && editingReport ? editingReport.category : category;

      const finalTitle = buildAutoReportTitle(
        effectiveCategory,
        cleanDescription,
        cleanAddress,
        cleanNeighborhood
      );

      if (isEditMode && editingReport && onUpdate) {
        await onUpdate(editingReport, {
          title: finalTitle,
          description: cleanDescription,
          category: effectiveCategory,
          urgency: urgencyAssessment.urgency,
          urgencyReason: urgencyAssessment.reason,
          address: cleanAddress,
          neighborhood: cleanNeighborhood,
          lat: coords.lat,
          lng: coords.lng,
          ...(uploadedPhotoUrl ? { photoUrl: uploadedPhotoUrl } : {}),
          ...(photoRemoved && !uploadedPhotoUrl ? { removePhoto: true } : {}),
          ...(isUtilityOutageCategory(effectiveCategory) ? { outageCoverage } : {}),
        });
      } else {
        await onSubmit({
          city: effectiveCity,
          title: finalTitle,
          description: cleanDescription,
          category: effectiveCategory,
          urgency: urgencyAssessment.urgency,
          urgencyReason: urgencyAssessment.reason,
          address: cleanAddress,
          neighborhood: cleanNeighborhood,
          lat: coords.lat,
          lng: coords.lng,
          photoUrl: uploadedPhotoUrl,
          ...(isUtilityOutage ? { outageCoverage } : {}),
        });
      }

      resetForm();
      onClose();
    } catch (err) {
      setFormError(
        getFriendlyErrorMessage(
          err,
          isEditMode
            ? 'Não foi possível salvar as alterações agora.'
            : 'Não foi possível publicar sua ocorrência.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedCategoryMeta = CATEGORY_MAP[category];
  const selectedCategoryInfo = REPORT_CATEGORIES.find((item) => item.id === category);
  const categoryCoverageOptions = getOutageCoverageOptionsForCategory(category);
  const selectedCoverageLabel =
    categoryCoverageOptions.find((o) => o.id === outageCoverage)?.shortLabel ?? 'alerta';
  const hasSecondaryRiskFactors =
    riskFactors.blocksAccessOrEssential || riskFactors.widespreadImpact;
  const hasLocationSummary = Boolean(address.trim() || neighborhood.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-report-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />

        {/* Compact Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id="create-report-title" className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
              {isEditMode ? 'Editar Ocorrência' : 'Nova Ocorrência'}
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
            aria-label="Fechar formulário"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center shrink-0 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
            {/* 1. Tipo de problema */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Tipo de problema <span className="text-red-600">*</span>
              </label>
              <button
                type="button"
                disabled={isCategoryLocked}
                onClick={() => {
                  if (!isCategoryLocked) {
                    setIsCategoryMenuOpen((prev) => !prev);
                  }
                }}
                aria-expanded={isCategoryMenuOpen}
                className={`w-full min-h-[50px] px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2.5 ${
                  isCategoryLocked
                    ? 'border-slate-200 bg-slate-50 cursor-not-allowed'
                    : isCategoryMenuOpen
                      ? 'border-teal-700 bg-teal-50/60 ring-2 ring-teal-700/15'
                      : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                    <CategoryIcon
                      category={category}
                      size={18}
                      className={selectedCategoryMeta.iconTextClass}
                    />
                  </span>
                  <span className="text-sm font-bold text-slate-900 truncate">
                    {selectedCategoryInfo?.label ?? category}
                  </span>
                </div>
                {isCategoryLocked ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 shrink-0 whitespace-nowrap">
                    <Lock size={13} />
                    <span>Bloqueada</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 shrink-0 whitespace-nowrap">
                    <span>{isCategoryMenuOpen ? 'Fechar' : 'Trocar'}</span>
                    {isCategoryMenuOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </span>
                )}
              </button>

              {isCategoryLocked && (
                <p className="text-[11px] text-slate-600 leading-snug">
                  A categoria não pode mais ser alterada porque outros moradores já confirmaram este relato, mas você ainda pode ajustar descrição, foto e local.
                </p>
              )}

              {!isCategoryLocked && isCategoryMenuOpen && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {REPORT_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    const meta = CATEGORY_MAP[cat.id];
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setCategory(cat.id);
                          setActiveOutageIgnored(false);
                          setDismissedSimilarIds([]);
                          setIsCategoryMenuOpen(false);
                        }}
                        className={`min-h-[56px] p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-1 ${
                          selected
                            ? 'border-teal-700 bg-teal-50 ring-1 ring-teal-700'
                            : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        <CategoryIcon
                          category={cat.id}
                          size={17}
                          className={selected ? 'text-teal-700' : meta.iconTextClass}
                        />
                        <span className="text-xs font-semibold text-slate-900 leading-tight">
                          {cat.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Automatic Privacy Warning for Security Alerts */}
            {category === 'Alerta de Segurança' && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-red-950"
              >
                <ShieldAlert size={16} className="text-red-700 shrink-0 mt-0.5" />
                <p className="leading-snug">
                  <strong>Privacidade:</strong> não publique rostos identificáveis ou placas de veículos.
                </p>
              </div>
            )}

            {/* 2. O que está acontecendo? */}
            {!isJoiningExistingOutage && (
              <div className="space-y-1.5">
                <label htmlFor="report-desc" className="block text-xs font-bold text-slate-800">
                  O que está acontecendo? <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <textarea
                    id="report-desc"
                    rows={3}
                    maxLength={500}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Descreva brevemente o problema..."
                    className="w-full p-3 pb-6 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 resize-none"
                  />
                  <span className="pointer-events-none absolute bottom-2 right-3 text-[11px] font-medium text-slate-400 tabular-nums">
                    {description.length}/500
                  </span>
                </div>
              </div>
            )}

            {/* 3. Adicionar foto (opcional) */}
            {!isJoiningExistingOutage && (
              <div className="space-y-1.5">
                <span className="block text-xs font-bold text-slate-800">
                  Adicionar foto <span className="font-normal text-slate-500">(opcional)</span>
                </span>

                {photoPreviewUrl ? (
                  <div className="space-y-2">
                    <div className="relative rounded-xl overflow-hidden border border-slate-300 bg-slate-100">
                      <img
                        src={photoPreviewUrl}
                        alt="Pré-visualização da ocorrência"
                        className="w-full max-h-52 object-cover"
                      />
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={clearPhotoSelection}
                        className="absolute top-2.5 right-2.5 min-h-[38px] px-3 rounded-xl bg-slate-950/80 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-950 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                        <span>Remover</span>
                      </button>
                    </div>
                    {photoExifCoords && (
                      <button
                        type="button"
                        disabled={isDetectingGps}
                        onClick={() => void handleApplyPhotoCoords()}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-teal-50 border border-teal-300 text-teal-950 hover:bg-teal-100 text-xs font-semibold flex items-center justify-center gap-2"
                      >
                        <Sparkles size={14} className="text-teal-700 shrink-0" />
                        <span>Esta foto tem localização GPS — usar endereço</span>
                      </button>
                    )}
                  </div>
                ) : isCompressingPhoto ? (
                  <div className="min-h-[46px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700">
                    <Loader2 size={16} className="text-teal-700 animate-spin" />
                    <span>Otimizando imagem...</span>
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
            )}

            {/* 4. Localização da ocorrência */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Localização da ocorrência <span className="text-red-600">*</span>
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleFillFromGps}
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
                  onClick={handleToggleMapPicker}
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
                <div className="pt-0.5">
                  <LocationPinPicker
                    city={effectiveCity}
                    selectedCoords={detectedCoords}
                    fallbackCenter={effectivePickerFallbackCenter}
                    onUserCoordsDetected={onUserCoordsDetected}
                    onLocationResolved={handlePinLocationResolved}
                    onError={(msg) => setGpsError(msg)}
                  />
                </div>
              )}

              {/* Compact 1-line address summary + toggleable manual fields */}
              <button
                type="button"
                onClick={() => setIsAddressEditorOpen((prev) => !prev)}
                className={`w-full min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                  hasLocationSummary
                    ? 'border-teal-200 bg-teal-50/40 hover:bg-teal-50/70'
                    : 'border-slate-300 bg-slate-50/70 hover:bg-slate-100/80'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin
                    size={15}
                    className={
                      hasLocationSummary ? 'text-teal-700 shrink-0' : 'text-slate-400 shrink-0'
                    }
                  />
                  <span
                    className={`text-xs truncate ${
                      hasLocationSummary
                        ? 'font-semibold text-slate-900'
                        : 'text-slate-500'
                    }`}
                  >
                    {hasLocationSummary
                      ? `${address.trim() || 'Rua não informada'}${
                          neighborhood.trim() ? `, ${neighborhood.trim()}` : ''
                        }`
                      : 'Nenhum endereço informado — toque para digitar'}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 shrink-0">
                  <Pencil size={12} />
                  <span>{isAddressEditorOpen ? 'Fechar' : hasLocationSummary ? 'Editar' : 'Digitar'}</span>
                </span>
              </button>

              {isAddressEditorOpen && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_116px] gap-2.5">
                    <div className="relative space-y-1">
                      <label htmlFor="report-address" className="block text-xs font-semibold text-slate-800">
                        Rua, avenida ou referência *
                      </label>
                      <div className="relative">
                        <input
                          id="report-address"
                          type="text"
                          minLength={2}
                          autoComplete="off"
                          value={streetName}
                          onFocus={() => {
                            if (streetSuggestions.length > 0) setShowStreetSuggestions(true);
                          }}
                          onBlur={() => {
                            window.setTimeout(() => setShowStreetSuggestions(false), 150);
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStreetName(val);
                            setDetectedCoords(null);
                            setCoordsSource(null);
                            setGpsAccuracyMeters(null);
                            setGpsStatus(null);
                            if (gpsError) setGpsError(null);
                            if (formError) setFormError(null);
                            triggerStreetAutocomplete(val);
                          }}
                          placeholder="Ex: Rua das Flores"
                          className="w-full h-11 px-3 pr-8 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                        />
                        {isSearchingStreet && (
                          <Loader2
                            size={14}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-teal-700 animate-spin pointer-events-none"
                          />
                        )}
                      </div>
                      {showStreetSuggestions && streetSuggestions.length > 0 && (
                        <div
                          role="listbox"
                          aria-label="Sugestões de endereço"
                          className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100 max-h-44 overflow-y-auto"
                        >
                          {streetSuggestions.map((item, idx) => (
                            <button
                              key={`${item.lat}-${item.lng}-${idx}`}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleSelectStreetSuggestion(item)}
                              className="w-full px-3 py-2 text-left hover:bg-teal-50 flex items-start gap-2 text-xs"
                            >
                              <MapPin size={13} className="text-teal-700 shrink-0 mt-0.5" />
                              <span className="text-slate-800 leading-snug line-clamp-2">
                                {item.label}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="report-number" className="block text-xs font-semibold text-slate-800">
                        Nº aprox.
                      </label>
                      <input
                        id="report-number"
                        type="text"
                        maxLength={24}
                        value={houseNumber}
                        onChange={(e) => setHouseNumber(e.target.value)}
                        placeholder="Ex: 120"
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="report-neighborhood" className="block text-xs font-semibold text-slate-800">
                      Bairro *
                    </label>
                    <input
                      id="report-neighborhood"
                      type="text"
                      minLength={2}
                      maxLength={80}
                      value={neighborhood}
                      onChange={(e) => {
                        setNeighborhood(e.target.value);
                        if (coordsSource !== 'map') {
                          setDetectedCoords(null);
                          setCoordsSource(null);
                          setGpsAccuracyMeters(null);
                          setGpsStatus(null);
                        }
                        if (gpsError) setGpsError(null);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Ex: Realengo, Centro, Jardim América"
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                    />
                  </div>
                </div>
              )}

              {gpsStatus && (
                <div className="rounded-xl bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-950 font-medium leading-snug">
                  {gpsStatus}
                  {typeof gpsAccuracyMeters === 'number' && gpsAccuracyMeters > 150
                    ? ' Precisão aproximada — ajuste o pino no mapa se necessário.'
                    : ''}
                </div>
              )}

              {gpsError && (
                <div
                  role="alert"
                  className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 font-medium leading-snug"
                >
                  {gpsError}
                </div>
              )}
            </div>

            {/* Non-blocking suggestion when similar open report exists nearby */}
            {!isJoiningExistingOutage && similarNearbyReports.length > 0 && (
              <div
                role="region"
                aria-label="Ocorrências parecidas por perto"
                className="rounded-xl border border-teal-200 bg-teal-50/70 p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <Info size={16} className="text-teal-700 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">
                        {similarNearbyReports.length === 1
                          ? 'Já existe uma ocorrência parecida por perto'
                          : 'Já existem ocorrências parecidas por perto'}
                      </p>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        Se for o mesmo problema, apoiar o relato já aberto soma força mais rápido.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDismissedSimilarIds((prev) => [
                        ...prev,
                        ...similarNearbyReports.map((m) => m.report.id),
                      ])
                    }
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-white/70 whitespace-nowrap shrink-0"
                  >
                    Ignorar
                  </button>
                </div>

                <div className="space-y-1.5">
                  {similarNearbyReports.map((match) => {
                    const distText = formatApproximateDistance(match.distanceMeters);
                    const alreadyConfirmed = confirmedIds.includes(match.report.id);
                    return (
                      <div
                        key={match.report.id}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {match.report.title}
                          </p>
                          <p className="text-[11px] text-slate-600 tabular-nums truncate">
                            {match.report.address}
                            {distText ? ` · ${distText}` : ''}
                            {' · '}
                            {match.report.confirmations}{' '}
                            {match.report.confirmations === 1 ? 'apoio' : 'apoios'}
                          </p>
                        </div>
                        {onOpenExistingReport && (
                          <button
                            type="button"
                            onClick={() => {
                              const target = match.report;
                              resetForm();
                              onClose();
                              onOpenExistingReport(target);
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <ThumbsUp size={13} />
                            <span>
                              {alreadyConfirmed ? 'Ver relato' : 'Ver e apoiar'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Utility Outage / Linear Street Coverage Scope (Sem Energia / Sem Água / Alagamento) */}
            {isUtilityOutage && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-2">
                  {isWaterOutage ? (
                    <Waves size={16} className="text-sky-700 shrink-0" />
                  ) : isFloodOutage ? (
                    <Waves size={16} className="text-teal-700 shrink-0" />
                  ) : (
                    <ZapOff size={16} className="text-amber-700 shrink-0" />
                  )}
                  <span className="text-xs font-bold text-slate-900">
                    {isWaterOutage
                      ? 'Abrangência da falta de água *'
                      : isFloodOutage
                        ? 'Abrangência do alagamento *'
                        : 'Abrangência da falta de energia *'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {categoryCoverageOptions.map((option) => {
                    const selected = outageCoverage === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setOutageCoverage(option.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all space-y-0.5 ${
                          selected
                            ? isWaterOutage
                              ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600'
                              : isFloodOutage
                                ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600'
                                : 'border-amber-600 bg-amber-50 ring-1 ring-amber-600'
                            : isWaterOutage
                              ? 'border-slate-300 bg-white hover:border-sky-400'
                              : isFloodOutage
                                ? 'border-slate-300 bg-white hover:border-teal-400'
                                : 'border-slate-300 bg-white hover:border-amber-400'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900">
                          {option.shortLabel}
                        </div>
                        <p className="text-[11px] text-slate-600 leading-snug">
                          {option.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Glowing Active Outage Smart Redirect Banner */}
            {isJoiningExistingOutage && activeOutage && (
              <div
                ref={outageAlertRef}
                role="alert"
                aria-live="polite"
                className={`olho-outage-attention rounded-2xl border-2 p-4 space-y-2.5 ${
                  isWaterOutage
                    ? 'bg-sky-50 border-sky-500'
                    : isFloodOutage
                      ? 'bg-teal-50 border-teal-500'
                      : 'bg-amber-50 border-amber-500'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 ${
                      isWaterOutage
                        ? 'bg-sky-600'
                        : isFloodOutage
                          ? 'bg-teal-600'
                          : 'bg-amber-600'
                    }`}
                  >
                    {isWaterOutage || isFloodOutage ? (
                      <Waves size={18} />
                    ) : (
                      <AlertTriangle size={18} />
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-slate-950 leading-snug">
                      {isWaterOutage
                        ? `Já existe um alerta de Falta de Água em ${activeOutage.neighborhood}`
                        : isFloodOutage
                          ? `Já existe um alerta de Alagamento em ${activeOutage.neighborhood}`
                          : `Já existe um alerta de Falta de Energia em ${activeOutage.neighborhood}`}
                    </p>
                    <p className="text-xs text-slate-700 leading-snug tabular-nums">
                      {activeOutage.confirmations} apoios · {getReportAffectedStreetsCount(activeOutage)} rua(s). Toque em{' '}
                      <strong>Juntar minha rua</strong> abaixo para somar força.
                    </p>
                  </div>
                </div>
                {existingOutageParticipant && (
                  <p className="text-xs font-semibold rounded-xl border bg-white px-3 py-2 text-slate-900 leading-snug">
                    {existingOutageParticipant.coverageScope === 'full_street'
                      ? 'Você já confirmou esta rua como toda a rua neste alerta.'
                      : 'Você já confirmou esta rua anteriormente. Altere a abrangência para "Toda a rua" se o problema se espalhou.'}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveOutageIgnored(true);
                    setFormError(null);
                  }}
                  className="w-full sm:w-auto min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Não é o mesmo problema (criar novo alerta)
                </button>
              </div>
            )}

            {/* 5. Risco imediato (Switch direto + detalhamento opcional discreto) */}
            {!isJoiningExistingOutage && (
              <div className="space-y-1.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">
                        Existe risco imediato?
                      </p>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        Ex.: choque elétrico, queda, bloqueio de via ou acidente.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={riskFactors.immediateDanger}
                    aria-label="Existe risco imediato?"
                    onClick={() =>
                      setRiskFactors((prev) => ({
                        ...prev,
                        immediateDanger: !prev.immediateDanger,
                      }))
                    }
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                      riskFactors.immediateDanger ? 'bg-red-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                        riskFactors.immediateDanger ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setIsTriageExpanded((prev) => !prev)}
                    aria-expanded={isTriageExpanded}
                    className="text-[11px] font-medium text-slate-500 hover:text-teal-800 inline-flex items-center gap-1 py-0.5"
                  >
                    <span>
                      {hasSecondaryRiskFactors
                        ? 'Detalhes adicionais marcados'
                        : 'Detalhar bloqueio de via ou impacto coletivo'}
                    </span>
                    {isTriageExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>

                {isTriageExpanded && (
                  <div className="space-y-1.5">
                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={riskFactors.blocksAccessOrEssential}
                        onChange={(e) =>
                          setRiskFactors((prev) => ({
                            ...prev,
                            blocksAccessOrEssential: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-400 text-teal-700 focus:ring-teal-700 shrink-0"
                      />
                      <span className="text-xs text-slate-800 leading-snug">
                        <strong>Bloqueio de passagem:</strong> interdita rua, calçada de escola ou posto de saúde.
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={riskFactors.widespreadImpact}
                        onChange={(e) =>
                          setRiskFactors((prev) => ({
                            ...prev,
                            widespreadImpact: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-400 text-teal-700 focus:ring-teal-700 shrink-0"
                      />
                      <span className="text-xs text-slate-800 leading-snug">
                        <strong>Impacto coletivo:</strong> atinge várias famílias ou o quarteirão inteiro.
                      </span>
                    </label>
                  </div>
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
          <div
            className={`p-4 border-t rounded-b-2xl space-y-1.5 shrink-0 ${
              isJoiningExistingOutage
                ? isWaterOutage
                  ? 'border-sky-300 bg-sky-50/70'
                  : isFloodOutage
                    ? 'border-teal-300 bg-teal-50/70'
                    : 'border-amber-300 bg-amber-50/70'
                : 'border-slate-200 bg-white'
            }`}
          >
            {isJoiningExistingOutage && (
              <p
                className={`text-xs font-semibold text-center ${
                  isWaterOutage
                    ? 'text-sky-950'
                    : isFloodOutage
                      ? 'text-teal-950'
                      : 'text-amber-950'
                }`}
              >
                Modo união ativo — sua rua será somada ao alerta do bairro
              </p>
            )}
            <button
              type="submit"
              disabled={isSubmitting || isCompressingPhoto}
              className={`w-full min-h-[48px] px-4 rounded-xl disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors shadow-xs ${
                isJoiningExistingOutage
                  ? isWaterOutage
                    ? 'bg-sky-600 hover:bg-sky-700 olho-outage-attention'
                    : isFloodOutage
                      ? 'bg-teal-700 hover:bg-teal-800 olho-outage-attention'
                      : 'bg-amber-600 hover:bg-amber-700 olho-outage-attention'
                  : 'bg-orange-600 hover:bg-orange-700'
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={17} className="animate-spin" />
                  <span>
                    {isEditMode
                      ? 'Salvando alterações...'
                      : isJoiningExistingOutage
                        ? 'Unindo ao alerta...'
                        : 'Publicando...'}
                  </span>
                </>
              ) : (
                <>
                  <Send size={16} />
                  <span>
                    {isEditMode
                      ? 'Salvar Alterações'
                      : isJoiningExistingOutage
                        ? `Juntar minha rua (${selectedCoverageLabel})`
                        : 'Publicar Ocorrência'}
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
