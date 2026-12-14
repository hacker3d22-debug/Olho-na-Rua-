import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, LocateFixed } from 'lucide-react';
import L from '../utils/leafletSetup';
import 'leaflet.markercluster';
import {
  CATEGORY_MAP,
  computeStreetHeatIntensity,
  HEAT_CATEGORY_PALETTES,
  HeatIntensityLevel,
  isUtilityOutageCategory,
  OUTAGE_COVERAGE_MAP,
  REPORT_CATEGORIES,
  StreetHeatStyle,
} from '../constants/categories';
import {
  fetchStreetGeometry,
  getBrowserCoordinates,
  getGeolocationPermissionState,
  isCoarseCoordinates,
  startHighAccuracyPositionRefinement,
} from '../services/geocodingService';
import {
  getReportAffectedStreetsCount,
  normalizeStreetKey,
  storageService,
} from '../services/storageService';
import {
  AffectedStreetEntry,
  CityInfo,
  CivicReport,
  OutageCoverageScope,
  ReportCategory,
} from '../types/report';
import { CategoryIcon } from './CategoryIcon';
import {
  boundsContainBounds,
  expandGeoBounds,
  GeoBounds,
  isCoordInsideBounds,
} from '../utils/geohash';
import { isFirestoreBlocked } from '../services/firestoreGuard';

interface MapViewCoords {
  lat: number;
  lng: number;
  accuracyMeters?: number;
}

interface MapViewProps {
  city: CityInfo;
  reports: CivicReport[];
  userCoords?: MapViewCoords | null;
  isLoadingResolved?: boolean;
  onUserCoordsDetected?: (coords: MapViewCoords) => void;
  onRequestResolvedReports?: () => void;
  onSelectReport: (report: CivicReport) => void;
}

const MAX_AUTO_CENTER_DISTANCE_METERS = 65_000;
const MAX_USER_PIN_DISTANCE_METERS = 100_000;

export const MapView: React.FC<MapViewProps> = ({
  city,
  reports,
  userCoords = null,
  isLoadingResolved = false,
  onUserCoordsDetected,
  onRequestResolvedReports,
  onSelectReport,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const clusterLayerRef = useRef<L.MarkerClusterGroup | null>(null);
  const heatLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocationLayerRef = useRef<L.LayerGroup | null>(null);
  const onSelectReportRef = useRef(onSelectReport);
  const onUserCoordsDetectedRef = useRef(onUserCoordsDetected);
  const hasUserInteractedRef = useRef(false);
  const autoCenteredCityIdRef = useRef<string | null>(null);
  const autoCenteredIsCoarseRef = useRef(false);
  const prevCityIdRef = useRef<string>(city.id);
  const [categoryFilter, setCategoryFilter] = useState<ReportCategory | 'Todos'>('Todos');
  const [showResolved, setShowResolved] = useState(false);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [outageStreetsByReportId, setOutageStreetsByReportId] = useState<
    Record<string, { countKey: number; streets: AffectedStreetEntry[] }>
  >({});
  const [streetGeometriesByKey, setStreetGeometriesByKey] = useState<
    Record<string, Array<Array<[number, number]>>>
  >({});
  const [viewportReports, setViewportReports] = useState<CivicReport[]>([]);
  const [viewportBounds, setViewportBounds] = useState<GeoBounds | null>(null);
  const coveredBoundsRef = useRef<{ key: string; bounds: GeoBounds } | null>(null);
  const viewportDebounceTimerRef = useRef<number | null>(null);
  const fetchedOutageStreetKeysRef = useRef<Map<string, number>>(new Map());
  const cityIdRef = useRef(city.id);
  cityIdRef.current = city.id;
  const showResolvedRef = useRef(showResolved);
  showResolvedRef.current = showResolved;

  useEffect(() => {
    onSelectReportRef.current = onSelectReport;
  }, [onSelectReport]);

  useEffect(() => {
    onUserCoordsDetectedRef.current = onUserCoordsDetected;
  }, [onUserCoordsDetected]);

  // Reset viewport cache cleanly when switching cities
  useEffect(() => {
    setViewportReports([]);
    coveredBoundsRef.current = null;
    fetchedOutageStreetKeysRef.current.clear();
  }, [city.id]);

  // Merge live feed reports (preferred) with viewport-queried reports for the active city
  const mergedReports = useMemo(() => {
    const byId = new Map<string, CivicReport>();
    for (const r of reports) {
      if (r.cityId === city.id) {
        byId.set(r.id, r);
      }
    }
    for (const r of viewportReports) {
      if (r.cityId === city.id && !byId.has(r.id)) {
        byId.set(r.id, r);
      }
    }
    return Array.from(byId.values());
  }, [reports, viewportReports, city.id]);

  const scheduleViewportQuery = useMemo(
    () => (delayMs = 400) => {
      if (viewportDebounceTimerRef.current !== null) {
        window.clearTimeout(viewportDebounceTimerRef.current);
      }
      viewportDebounceTimerRef.current = window.setTimeout(() => {
        viewportDebounceTimerRef.current = null;
        const map = mapInstanceRef.current;
        if (!map || !isMountedRef.current) return;

        const boundsObj = map.getBounds();
        const currentBounds: GeoBounds = {
          south: boundsObj.getSouth(),
          west: boundsObj.getWest(),
          north: boundsObj.getNorth(),
          east: boundsObj.getEast(),
        };
        setViewportBounds(currentBounds);

        const targetCityId = cityIdRef.current;
        const targetScope: 'all' | 'open' = showResolvedRef.current ? 'all' : 'open';
        const scopeKey = `${targetCityId}:${targetScope}`;

        // Skip Firestore query when previously fetched expanded bounds still cover the current viewport
        if (
          coveredBoundsRef.current &&
          coveredBoundsRef.current.key === scopeKey &&
          boundsContainBounds(coveredBoundsRef.current.bounds, currentBounds)
        ) {
          return;
        }

        const paddedBounds = expandGeoBounds(currentBounds, 0.25);
        void storageService
          .fetchReportsInViewport({
            cityId: targetCityId,
            bounds: paddedBounds,
            statusScope: targetScope,
            maxItems: 60,
          })
          .then((fetched) => {
            if (!isMountedRef.current || cityIdRef.current !== targetCityId) return;
            if (!isFirestoreBlocked()) {
              coveredBoundsRef.current = { key: scopeKey, bounds: paddedBounds };
            }
            if (fetched.length > 0) {
              setViewportReports((prev) => {
                const mapById = new Map<string, CivicReport>();
                for (const item of prev) {
                  if (item.cityId === targetCityId) mapById.set(item.id, item);
                }
                for (const item of fetched) {
                  mapById.set(item.id, item);
                }
                return Array.from(mapById.values());
              });
            }
          });
      }, delayMs);
    },
    []
  );

  // Fetch affected_streets ONLY for active utility outages inside the visible viewport
  useEffect(() => {
    const paddedViewport = viewportBounds ? expandGeoBounds(viewportBounds, 0.25) : null;
    const activeCloudOutages = mergedReports.filter((r) => {
      if (r.isSeed || !isUtilityOutageCategory(r.category) || r.status === 'Resolvido') {
        return false;
      }
      if (paddedViewport) {
        return isCoordInsideBounds(r.lat, r.lng, paddedViewport);
      }
      return true;
    });

    const pending = activeCloudOutages
      .filter((r) => {
        const countKey = getReportAffectedStreetsCount(r);
        const fetchedCount = fetchedOutageStreetKeysRef.current.get(r.id);
        return fetchedCount === undefined || fetchedCount !== countKey;
      })
      .slice(0, 12);

    if (pending.length === 0) return;

    pending.forEach((r) => {
      fetchedOutageStreetKeysRef.current.set(r.id, getReportAffectedStreetsCount(r));
    });

    let cancelled = false;
    void Promise.all(
      pending.map(async (r) => {
        try {
          const streets = await storageService.fetchAffectedStreetsForReport(r.id, 120);
          return { id: r.id, countKey: getReportAffectedStreetsCount(r), streets };
        } catch {
          return {
            id: r.id,
            countKey: getReportAffectedStreetsCount(r),
            streets: [] as AffectedStreetEntry[],
          };
        }
      })
    ).then((results) => {
      if (cancelled || !isMountedRef.current) return;
      setOutageStreetsByReportId((prev) => {
        const next = { ...prev };
        for (const item of results) {
          next[item.id] = { countKey: item.countKey, streets: item.streets };
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [mergedReports, viewportBounds]);

  const fetchingGeomKeysRef = useRef<Set<string>>(new Set());
  const emptyGeomRetryAtRef = useRef<Record<string, number>>({});
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const activeOutages = mergedReports.filter(
      (r) => isUtilityOutageCategory(r.category) && r.status !== 'Resolvido'
    );

    const now = Date.now();
    const targets: Array<{ key: string; lat: number; lng: number; address: string }> = [];
    const queuedKeys = new Set<string>();

    const enqueueTarget = (
      reportId: string,
      streetIdentifier: string,
      addr: string,
      latVal: number,
      lngVal: number
    ) => {
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal) || addr.trim().length < 2) return;
      const key = buildStreetGeomCacheKey(reportId, streetIdentifier, latVal, lngVal);
      if (
        (streetGeometriesByKey[key]?.length ?? 0) > 0 ||
        fetchingGeomKeysRef.current.has(key) ||
        queuedKeys.has(key)
      ) {
        return;
      }
      const retryAt = emptyGeomRetryAtRef.current[key] ?? 0;
      if (now < retryAt) return;

      queuedKeys.add(key);
      targets.push({ key, lat: latVal, lng: lngVal, address: addr });
    };

    for (const r of activeOutages) {
      const subStreets = outageStreetsByReportId[r.id]?.streets ?? [];
      if (subStreets.length > 0) {
        for (const st of subStreets) {
          const scope = st.coverageScope ?? r.outageCoverage ?? 'partial_street';
          if (scope === 'few_houses') continue;
          if (parsePersistedSegments(st).length > 0) continue;
          const stLat = typeof st.lat === 'number' ? st.lat : r.lat;
          const stLng = typeof st.lng === 'number' ? st.lng : r.lng;
          enqueueTarget(r.id, st.streetKey || st.address || r.address, st.address || r.address, stLat, stLng);
        }
      } else {
        const scope = r.outageCoverage ?? 'partial_street';
        if (scope !== 'few_houses') {
          enqueueTarget(r.id, r.address, r.address, r.lat, r.lng);
        }
      }
    }

    if (targets.length === 0) return;

    const batch = targets.slice(0, 16);
    batch.forEach((t) => fetchingGeomKeysRef.current.add(t.key));

    void Promise.all(
      batch.map(async (t) => {
        try {
          const segments = await fetchStreetGeometry(t.lat, t.lng, t.address);
          return { key: t.key, segments };
        } finally {
          fetchingGeomKeysRef.current.delete(t.key);
        }
      })
    ).then((results) => {
      if (!isMountedRef.current) return;
      const resolvedWithSegments: Array<{
        key: string;
        segments: Array<Array<[number, number]>>;
      }> = [];
      for (const item of results) {
        if (item.segments.length > 0) {
          delete emptyGeomRetryAtRef.current[item.key];
          resolvedWithSegments.push(item);
        } else {
          emptyGeomRetryAtRef.current[item.key] = Date.now() + 25_000;
        }
      }
      if (resolvedWithSegments.length > 0) {
        setStreetGeometriesByKey((prev) => {
          const next = { ...prev };
          for (const item of resolvedWithSegments) {
            next[item.key] = item.segments;
          }
          return next;
        });
      }
    });
  }, [mergedReports, outageStreetsByReportId, streetGeometriesByKey]);

  const baseScopeCount = useMemo(
    () =>
      showResolved
        ? mergedReports.length
        : mergedReports.filter((r) => r.status !== 'Resolvido').length,
    [mergedReports, showResolved]
  );

  const visibleReports = useMemo(() => {
    return mergedReports.filter((r) => {
      if (!showResolved && r.status === 'Resolvido') return false;
      if (categoryFilter !== 'Todos' && r.category !== categoryFilter) return false;
      return true;
    });
  }, [mergedReports, categoryFilter, showResolved]);

  const heatLegendSummary = useMemo(() => {
    const activeLinear = visibleReports.filter(
      (r) => isUtilityOutageCategory(r.category) && r.status !== 'Resolvido'
    );
    const categoriesSet = new Set<'Sem Energia' | 'Sem Água' | 'Alagamento'>();
    let totalStreets = 0;

    for (const r of activeLinear) {
      if (
        r.category === 'Sem Energia' ||
        r.category === 'Sem Água' ||
        r.category === 'Alagamento'
      ) {
        categoriesSet.add(r.category);
      }
      const subCount = outageStreetsByReportId[r.id]?.streets.length ?? 0;
      totalStreets += Math.max(getReportAffectedStreetsCount(r), subCount);
    }

    const categoriesToShow: Array<'Sem Energia' | 'Sem Água' | 'Alagamento'> =
      categoryFilter === 'Sem Energia' ||
      categoryFilter === 'Sem Água' ||
      categoryFilter === 'Alagamento'
        ? [categoryFilter]
        : categoriesSet.size > 0
          ? (['Sem Energia', 'Sem Água', 'Alagamento'] as const).filter((c) =>
              categoriesSet.has(c)
            )
          : ['Sem Energia', 'Sem Água', 'Alagamento'];

    return {
      isPointCategorySelected:
        categoryFilter !== 'Todos' && !isUtilityOutageCategory(categoryFilter),
      totalStreets,
      categoriesToShow,
    };
  }, [visibleReports, outageStreetsByReportId, categoryFilter]);

  // Initialize Leaflet map once (centered on user's neighborhood when within selected city)
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const canStartAtUser =
      Boolean(userCoords) &&
      haversineMetersMap(userCoords!.lat, userCoords!.lng, city.lat, city.lng) <=
        MAX_AUTO_CENTER_DISTANCE_METERS;

    const initialCenter: [number, number] = canStartAtUser
      ? [userCoords!.lat, userCoords!.lng]
      : [city.lat, city.lng];
    const initialZoom = canStartAtUser
      ? isCoarseCoordinates(userCoords?.accuracyMeters)
        ? 15
        : 16
      : 13;
    if (canStartAtUser) {
      autoCenteredCityIdRef.current = city.id;
      autoCenteredIsCoarseRef.current = isCoarseCoordinates(userCoords?.accuracyMeters);
    }

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const heatPane = map.createPane('outageHeatPane');
    heatPane.style.zIndex = '350';
    heatPane.style.pointerEvents = 'none';

    const heatLayer = L.layerGroup().addTo(map);
    const userLocationLayer = L.layerGroup().addTo(map);
    const clusterLayer = L.markerClusterGroup({
      maxClusterRadius: 50,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      zoomToBoundsOnClick: true,
      chunkedLoading: true,
      removeOutsideVisibleBounds: true,
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const tierClass =
          count >= 50
            ? 'olho-cluster-lg'
            : count >= 10
              ? 'olho-cluster-md'
              : 'olho-cluster-sm';
        const size = count >= 50 ? 44 : count >= 10 ? 40 : 36;

        return L.divIcon({
          html: `<div class="olho-cluster-badge ${tierClass}">${count}</div>`,
          className: 'olho-cluster-wrapper',
          iconSize: L.point(size, size),
        });
      },
    }).addTo(map);

    const markUserInteraction = () => {
      // Only lock out future auto-centering if the map has already centered on a sharp user fix
      if (autoCenteredCityIdRef.current === city.id && !autoCenteredIsCoarseRef.current) {
        hasUserInteractedRef.current = true;
      }
    };
    const handleMapMoveOrZoom = () => {
      scheduleViewportQuery(400);
    };
    map.on('dragstart', markUserInteraction);
    map.on('moveend', handleMapMoveOrZoom);
    map.on('zoomend', handleMapMoveOrZoom);
    const containerEl = map.getContainer();
    containerEl.addEventListener('wheel', markUserInteraction, { passive: true });
    containerEl.addEventListener('touchstart', markUserInteraction, { passive: true });

    mapInstanceRef.current = map;
    heatLayerRef.current = heatLayer;
    userLocationLayerRef.current = userLocationLayer;
    clusterLayerRef.current = clusterLayer;

    // Ensure proper sizing after initial render and run first bounded viewport query
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      scheduleViewportQuery(150);
    }, 150);

    return () => {
      window.clearTimeout(timer);
      if (viewportDebounceTimerRef.current !== null) {
        window.clearTimeout(viewportDebounceTimerRef.current);
        viewportDebounceTimerRef.current = null;
      }
      map.off('dragstart', markUserInteraction);
      map.off('moveend', handleMapMoveOrZoom);
      map.off('zoomend', handleMapMoveOrZoom);
      containerEl.removeEventListener('wheel', markUserInteraction);
      containerEl.removeEventListener('touchstart', markUserInteraction);
      clusterLayer.clearLayers();
      heatLayer.clearLayers();
      userLocationLayer.clearLayers();
      map.remove();
      mapInstanceRef.current = null;
      clusterLayerRef.current = null;
      heatLayerRef.current = null;
      userLocationLayerRef.current = null;
    };
    // Initialize map once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-evaluate viewport bounds when city or resolved filter changes
  useEffect(() => {
    scheduleViewportQuery(250);
  }, [city.id, showResolved, scheduleViewportQuery]);

  // Quietly resolve live GPS (and refine coarse network fixes) when permission is granted
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return;
    }

    const needsInitialFix = !userCoords;
    const needsAccuracyRefinement =
      Boolean(userCoords) &&
      (isCoarseCoordinates(userCoords?.accuracyMeters) ||
        userCoords?.accuracyMeters === undefined);

    if (!needsInitialFix && !needsAccuracyRefinement) {
      return;
    }

    let cancelled = false;
    let permissionStatusRef: PermissionStatus | null = null;
    let stopRefinement: (() => void) | null = null;

    const runGrantedSync = async () => {
      if (cancelled) return;
      if (needsInitialFix) {
        try {
          const coords = await getBrowserCoordinates();
          if (cancelled) return;
          onUserCoordsDetectedRef.current?.(coords);
          if (isCoarseCoordinates(coords.accuracyMeters)) {
            stopRefinement?.();
            stopRefinement = startHighAccuracyPositionRefinement(
              (refined) => {
                if (!cancelled) onUserCoordsDetectedRef.current?.(refined);
              },
              { currentAccuracyMeters: coords.accuracyMeters }
            );
          }
        } catch {
          // Silent fallback if GPS fails
        }
        return;
      }

      if (needsAccuracyRefinement) {
        stopRefinement?.();
        stopRefinement = startHighAccuracyPositionRefinement(
          (refined) => {
            if (!cancelled) onUserCoordsDetectedRef.current?.(refined);
          },
          { currentAccuracyMeters: userCoords?.accuracyMeters }
        );
      }
    };

    const handlePermissionChange = () => {
      if (permissionStatusRef?.state === 'granted') {
        void runGrantedSync();
      }
    };

    const init = async () => {
      if (typeof navigator.permissions?.query === 'function') {
        try {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          });
          if (cancelled) return;
          permissionStatusRef = status;
          if (typeof status.addEventListener === 'function') {
            status.addEventListener('change', handlePermissionChange);
          } else {
            status.onchange = handlePermissionChange;
          }
          if (status.state === 'granted') {
            void runGrantedSync();
          }
          return;
        } catch {
          // Fallback below
        }
      }

      const fallbackPerm = await getGeolocationPermissionState();
      if (!cancelled && fallbackPerm === 'granted') {
        void runGrantedSync();
      }
    };

    void init();

    return () => {
      cancelled = true;
      stopRefinement?.();
      if (permissionStatusRef) {
        if (typeof permissionStatusRef.removeEventListener === 'function') {
          permissionStatusRef.removeEventListener('change', handlePermissionChange);
        } else if (permissionStatusRef.onchange === handlePermissionChange) {
          permissionStatusRef.onchange = null;
        }
      }
    };
  }, [userCoords?.lat, userCoords?.lng, userCoords?.accuracyMeters]);

  // Re-center when city changes or when exact/refined user coordinates arrive
  useEffect(() => {
    const map = mapInstanceRef.current;
    const isCitySwitch = prevCityIdRef.current !== city.id;
    if (isCitySwitch) {
      prevCityIdRef.current = city.id;
      hasUserInteractedRef.current = false;
      autoCenteredCityIdRef.current = null;
      autoCenteredIsCoarseRef.current = false;
      setShowResolved(false);
      setLocationNotice(null);
    }
    if (!map) return;

    const canCenterOnUser =
      Boolean(userCoords) &&
      haversineMetersMap(userCoords!.lat, userCoords!.lng, city.lat, city.lng) <=
        MAX_AUTO_CENTER_DISTANCE_METERS;

    const nextIsCoarse = isCoarseCoordinates(userCoords?.accuracyMeters);
    const upgradedFromCoarse =
      autoCenteredCityIdRef.current === city.id &&
      autoCenteredIsCoarseRef.current &&
      !nextIsCoarse;

    if (
      canCenterOnUser &&
      !hasUserInteractedRef.current &&
      (autoCenteredCityIdRef.current !== city.id || upgradedFromCoarse)
    ) {
      autoCenteredCityIdRef.current = city.id;
      autoCenteredIsCoarseRef.current = nextIsCoarse;
      map.setView([userCoords!.lat, userCoords!.lng], nextIsCoarse ? 15 : 16, {
        animate: true,
      });
      return;
    }

    if (isCitySwitch && !canCenterOnUser) {
      map.setView([city.lat, city.lng], 13, { animate: true });
    }
  }, [city.id, city.lat, city.lng, userCoords?.lat, userCoords?.lng, userCoords?.accuracyMeters]);

  // Render subtle user position indicator when inside/near selected city
  useEffect(() => {
    const layer = userLocationLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!userCoords) return;

    const dist = haversineMetersMap(userCoords.lat, userCoords.lng, city.lat, city.lng);
    if (dist > MAX_USER_PIN_DISTANCE_METERS) return;

    if (typeof userCoords.accuracyMeters === 'number' && userCoords.accuracyMeters > 20) {
      L.circle([userCoords.lat, userCoords.lng], {
        radius: Math.min(userCoords.accuracyMeters, 450),
        color: '#0284c7',
        fillColor: '#38bdf8',
        fillOpacity: 0.12,
        weight: 1,
        interactive: false,
      }).addTo(layer);
    }

    const userIcon = L.divIcon({
      html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(2,132,199,0.28);"></span>
        <span style="width:12px;height:12px;border-radius:9999px;background:#0284c7;border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.35);"></span>
      </div>`,
      className: 'olho-user-location-pin',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });

    L.marker([userCoords.lat, userCoords.lng], {
      icon: userIcon,
      interactive: true,
      zIndexOffset: 500,
    })
      .bindTooltip('Sua localização atual', { direction: 'top', offset: [0, -8] })
      .addTo(layer);
  }, [userCoords?.lat, userCoords?.lng, userCoords?.accuracyMeters, city.lat, city.lng]);

  const handleCenterOnMyLocation = async () => {
    if (isLocatingUser) return;
    setIsLocatingUser(true);
    setLocationNotice(null);
    try {
      const coords = await getBrowserCoordinates();
      onUserCoordsDetectedRef.current?.(coords);
      hasUserInteractedRef.current = false;
      autoCenteredCityIdRef.current = city.id;
      autoCenteredIsCoarseRef.current = isCoarseCoordinates(coords.accuracyMeters);
      const map = mapInstanceRef.current;
      if (map) {
        map.setView(
          [coords.lat, coords.lng],
          isCoarseCoordinates(coords.accuracyMeters) ? 15 : 16,
          { animate: true }
        );
      }
    } catch (err) {
      setLocationNotice(
        err instanceof Error
          ? err.message
          : 'Não foi possível obter sua localização agora.'
      );
    } finally {
      setIsLocatingUser(false);
    }
  };

  // Update clustered markers and outage heat overlays whenever visibleReports change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const clusterLayer = clusterLayerRef.current;
    const heatLayer = heatLayerRef.current;
    if (!map || !clusterLayer || !heatLayer) return;

    clusterLayer.clearLayers();
    heatLayer.clearLayers();

    const markersToCluster: L.Marker[] = [];

    visibleReports.forEach((report) => {
      if (!Number.isFinite(report.lat) || !Number.isFinite(report.lng)) return;

      const catMeta = CATEGORY_MAP[report.category];
      const isResolved = report.status === 'Resolvido';
      const pinColor = isResolved ? '#059669' : catMeta.pinColor;
      const ringColor =
        !isResolved && report.urgency === 'Alta/Risco' ? '#dc2626' : '#ffffff';

      const iconHtml = `
        <div style="
          width: 30px;
          height: 30px;
          border-radius: 9999px;
          background: ${pinColor};
          border: 3px solid ${ringColor};
          box-shadow: 0 3px 10px rgba(15,23,42,0.32);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-size: 11px;
          font-weight: 700;
        ">
          ${isResolved ? '✓' : report.confirmations}
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'olho-custom-pin',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -14],
      });

      const marker = L.marker([report.lat, report.lng], { icon: customIcon });

      const isOutageReport = isUtilityOutageCategory(report.category);
      const isWaterOutage = report.category === 'Sem Água';
      const isFloodOutage = report.category === 'Alagamento';

      if (isOutageReport && !isResolved) {
        const subcollectionStreets = outageStreetsByReportId[report.id]?.streets ?? [];
        const fallbackScope: OutageCoverageScope = report.outageCoverage ?? 'partial_street';
        const coveredFallbackPoints: Array<[number, number]> = [];

        const pushUniquePoint = (
          target: Array<[number, number]>,
          latVal: number,
          lngVal: number,
          thresholdDeg = 0.00018
        ) => {
          if (
            !Number.isFinite(latVal) ||
            !Number.isFinite(lngVal) ||
            Math.abs(latVal) > 90 ||
            Math.abs(lngVal) > 180
          ) {
            return;
          }
          const exists = target.some(
            ([a, b]) => Math.abs(a - latVal) < thresholdDeg && Math.abs(b - lngVal) < thresholdDeg
          );
          if (!exists) {
            target.push([latVal, lngVal]);
          }
        };

        const renderStreetOverlay = (
          streetIdentifier: string,
          streetScope: OutageCoverageScope,
          streetPts: Array<[number, number]>,
          heatStyle: StreetHeatStyle,
          persistedSegments: Array<Array<[number, number]>> = []
        ) => {
          if (streetPts.length === 0) return;
          const [anchorLat, anchorLng] = streetPts[0];
          const baseRadius = OUTAGE_COVERAGE_MAP[streetScope].radiusMeters;

          if (streetScope === 'few_houses') {
            streetPts.forEach(([pLat, pLng]) => {
              L.circle([pLat, pLng], {
                pane: 'outageHeatPane',
                radius: baseRadius,
                color: heatStyle.border,
                fillColor: heatStyle.fill,
                fillOpacity: heatStyle.fillOpacity,
                weight: 1.5,
                dashArray: '2, 4',
                interactive: false,
              }).addTo(heatLayer);
            });
            return;
          }

          const geomKey = buildStreetGeomCacheKey(report.id, streetIdentifier, anchorLat, anchorLng);
          const rawSegments =
            persistedSegments.length > 0
              ? persistedSegments
              : streetGeometriesByKey[geomKey] ?? [];
          const segmentsToDraw =
            rawSegments.length > 0
              ? streetScope === 'full_street'
                ? rawSegments
                : clipSegmentsAroundPoint(rawSegments, anchorLat, anchorLng, 90)
              : [];

          if (segmentsToDraw.length > 0) {
            drawStreetCorridor(heatLayer, segmentsToDraw, streetScope, heatStyle);
            streetPts.forEach(([pLat, pLng]) => {
              L.circle([pLat, pLng], {
                pane: 'outageHeatPane',
                radius: 14,
                color: heatStyle.stroke,
                fillColor: heatStyle.fill,
                fillOpacity: Math.min(0.45, heatStyle.fillOpacity + 0.12),
                weight: 1.5,
                interactive: false,
              }).addTo(heatLayer);
            });
            return;
          }

          // Fallback when OSM way geometry is unavailable: draw neighbor-connected corridor or tight micro-circle
          if (streetPts.length >= 2) {
            drawStreetCorridor(heatLayer, [streetPts], streetScope, heatStyle);
            streetPts.forEach(([pLat, pLng]) => {
              L.circle([pLat, pLng], {
                pane: 'outageHeatPane',
                radius: 22,
                color: heatStyle.border,
                fillColor: heatStyle.fill,
                fillOpacity: heatStyle.fillOpacity,
                weight: 1.5,
                interactive: false,
              }).addTo(heatLayer);
            });
          } else {
            L.circle([anchorLat, anchorLng], {
              pane: 'outageHeatPane',
              radius: baseRadius,
              color: heatStyle.border,
              fillColor: heatStyle.fill,
              fillOpacity: heatStyle.fillOpacity,
              weight: 1.8,
              dashArray: '4, 6',
              interactive: false,
            }).addTo(heatLayer);
          }
        };

        // 1. Render each confirmed street individually along its real geometry with evidence-based heat intensity
        subcollectionStreets.forEach((street) => {
          const streetScope: OutageCoverageScope = street.coverageScope ?? fallbackScope;
          const streetPts: Array<[number, number]> = [];

          if (typeof street.lat === 'number' && typeof street.lng === 'number') {
            pushUniquePoint(streetPts, street.lat, street.lng, 0.00015);
          }
          if (Array.isArray(street.points)) {
            street.points.forEach((raw) => {
              const [latStr, lngStr] = raw.split(',');
              pushUniquePoint(streetPts, Number(latStr), Number(lngStr), 0.00015);
            });
          }
          if (streetPts.length === 0) {
            pushUniquePoint(streetPts, report.lat, report.lng, 0.00015);
          }

          const streetHeatStyle = computeStreetHeatIntensity({
            category: report.category,
            reportsCount: street.reportsCount ?? 1,
            coverageScope: streetScope,
            lastActivityIso: street.updatedAt || street.createdAt || report.createdAt,
          });

          renderStreetOverlay(
            street.streetKey || street.address || report.address,
            streetScope,
            streetPts,
            streetHeatStyle,
            parsePersistedSegments(street)
          );
          streetPts.forEach(([pLat, pLng]) => {
            pushUniquePoint(coveredFallbackPoints, pLat, pLng, 0.00018);
          });
        });

        // 2. Render primary report street & legacy affectedCoords only if not already covered by subcollection
        if (subcollectionStreets.length === 0) {
          const primaryPts: Array<[number, number]> = [[report.lat, report.lng]];
          if (report.affectedCoords && report.affectedCoords.length > 0) {
            report.affectedCoords.forEach((raw) => {
              const [latStr, lngStr] = raw.split(',');
              pushUniquePoint(primaryPts, Number(latStr), Number(lngStr), 0.0002);
            });
          }
          const primaryHeatStyle = computeStreetHeatIntensity({
            category: report.category,
            reportsCount: report.confirmations,
            coverageScope: fallbackScope,
            lastActivityIso: report.createdAt,
          });
          renderStreetOverlay(report.address, fallbackScope, primaryPts, primaryHeatStyle);
        } else if (report.affectedCoords && report.affectedCoords.length > 0) {
          const legacyPts: Array<[number, number]> = [];
          report.affectedCoords.forEach((raw) => {
            const [latStr, lngStr] = raw.split(',');
            const parsedLat = Number(latStr);
            const parsedLng = Number(lngStr);
            const alreadyCovered = coveredFallbackPoints.some(
              ([a, b]) => Math.abs(a - parsedLat) < 0.00025 && Math.abs(b - parsedLng) < 0.00025
            );
            if (!alreadyCovered) {
              pushUniquePoint(legacyPts, parsedLat, parsedLng, 0.0002);
            }
          });
          const legacyHeatStyle = computeStreetHeatIntensity({
            category: report.category,
            reportsCount: 1,
            coverageScope: fallbackScope,
            lastActivityIso: report.createdAt,
          });
          legacyPts.forEach(([fLat, fLng]) => {
            L.circle([fLat, fLng], {
              pane: 'outageHeatPane',
              radius: OUTAGE_COVERAGE_MAP[fallbackScope].radiusMeters,
              color: legacyHeatStyle.border,
              fillColor: legacyHeatStyle.fill,
              fillOpacity: legacyHeatStyle.fillOpacity,
              weight: 1.8,
              dashArray: '4, 6',
              interactive: false,
            }).addTo(heatLayer);
          });
        }
      }

      const popupEl = document.createElement('div');
      popupEl.className = 'space-y-2 min-w-[205px] max-w-[240px]';
      const popupOutageStreets = Math.max(
        getReportAffectedStreetsCount(report),
        outageStreetsByReportId[report.id]?.streets.length ?? 0
      );
      const popupScopeLabel =
        isOutageReport && report.outageCoverage
          ? ` (${OUTAGE_COVERAGE_MAP[report.outageCoverage]?.shortLabel})`
          : '';
      const outageNoun = isWaterOutage
        ? 'rua(s) sem água'
        : isFloodOutage
          ? 'rua(s) com alagamento'
          : 'rua(s) sem energia';
      const outageInfo = isOutageReport
        ? ` · ${popupOutageStreets} ${outageNoun}${popupScopeLabel}`
        : '';
      const popupTextClass = isWaterOutage
        ? 'text-sky-800'
        : isFloodOutage
          ? 'text-teal-800'
          : 'text-amber-800';
      popupEl.innerHTML = `
        <div class="text-[11px] font-semibold text-slate-500">${report.category} · ${report.status}</div>
        <div class="text-xs font-bold text-slate-900 leading-snug">${escapeHtml(report.title)}</div>
        <div class="text-[11px] text-slate-600">${escapeHtml(report.address)} · ${escapeHtml(report.neighborhood)}</div>
        <div class="text-[11px] font-medium ${popupTextClass}">${report.confirmations} confirmações${outageInfo}</div>
      `;

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.textContent = 'Ver detalhes';
      detailBtn.className =
        'w-full mt-1 py-2 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer';
      detailBtn.onclick = () => onSelectReportRef.current(report);
      popupEl.appendChild(detailBtn);

      marker.bindPopup(popupEl);
      markersToCluster.push(marker);
    });

    if (markersToCluster.length > 0) {
      clusterLayer.addLayers(markersToCluster);
    }
  }, [visibleReports, outageStreetsByReportId, streetGeometriesByKey]);

  return (
    <div className="space-y-3">
      {/* Compact filter bar above map */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          <button
            type="button"
            onClick={() => setCategoryFilter('Todos')}
            className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 ${
              categoryFilter === 'Todos'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            Todos ({baseScopeCount})
          </button>
          {REPORT_CATEGORIES.map((cat) => {
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <CategoryIcon
                  category={cat.id}
                  size={13}
                  className={active ? 'text-white' : cat.iconTextClass}
                />
                <span>{cat.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0 cursor-pointer">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => {
              const checked = e.target.checked;
              setShowResolved(checked);
              if (checked) {
                onRequestResolvedReports?.();
              }
            }}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>Mostrar resolvidos</span>
          {showResolved && isLoadingResolved && (
            <span className="text-[11px] text-teal-700 font-semibold">(carregando...)</span>
          )}
        </label>
      </div>

      {/* Interactive Leaflet Map Container */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 h-[62vh] min-h-[380px] lg:h-[68vh]">
        <div ref={mapContainerRef} className="w-full h-full" />

        <button
          type="button"
          onClick={() => void handleCenterOnMyLocation()}
          disabled={isLocatingUser}
          aria-label="Centralizar mapa na minha localização"
          className="absolute top-3 right-3 z-[400] min-h-[40px] px-3 py-2 rounded-xl bg-white/95 hover:bg-white border border-slate-200 shadow-md text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 backdrop-blur-xs transition-colors disabled:opacity-70 cursor-pointer"
        >
          {isLocatingUser ? (
            <Loader2 size={15} className="animate-spin text-teal-700 shrink-0" />
          ) : (
            <LocateFixed size={15} className="text-teal-700 shrink-0" />
          )}
          <span>{isLocatingUser ? 'Localizando...' : 'Minha localização'}</span>
        </button>
      </div>

      {locationNotice && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900">
          {locationNotice}
        </div>
      )}

      {!heatLegendSummary.isPointCategorySelected && (
        <div
          aria-label="Legenda do mapa de calor por rua"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
            <span className="font-semibold text-slate-900">
              Mapa de calor por rua afetada
              {heatLegendSummary.totalStreets > 0
                ? ` · ${heatLegendSummary.totalStreets} ${
                    heatLegendSummary.totalStreets === 1 ? 'rua ativa' : 'ruas ativas'
                  }`
                : ''}
            </span>
            <div className="flex items-center gap-3 text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-dashed border-slate-600" />
                <span>Parcial</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 border-t-[3px] border-solid border-slate-700" />
                <span>Rua inteira</span>
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            {heatLegendSummary.categoriesToShow.map((cat) => {
              const palette = HEAT_CATEGORY_PALETTES[cat];
              const stops: Array<{ level: HeatIntensityLevel; label: string }> = [
                { level: 'low', label: '1 relato' },
                { level: 'medium', label: '2–3' },
                { level: 'high', label: '4–5' },
                { level: 'critical', label: '6+' },
              ];
              return (
                <div
                  key={cat}
                  className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 text-[11px]"
                >
                  <span className="font-semibold text-slate-800 sm:w-24 shrink-0">
                    {CATEGORY_MAP[cat].shortLabel}
                  </span>
                  <div className="grid grid-cols-4 gap-1.5 flex-1">
                    {stops.map((stop) => (
                      <div
                        key={stop.level}
                        className="flex items-center gap-1.5 rounded-lg bg-slate-50 border border-slate-200/80 px-2 py-1 min-w-0"
                      >
                        <svg
                          width="18"
                          height="10"
                          viewBox="0 0 18 10"
                          className="shrink-0"
                          aria-hidden="true"
                        >
                          <rect
                            x="0"
                            y="1"
                            width="18"
                            height="8"
                            rx="4"
                            fill={palette[stop.level].halo}
                            fillOpacity="0.4"
                          />
                          <line
                            x1="2.5"
                            y1="5"
                            x2="15.5"
                            y2="5"
                            stroke={palette[stop.level].stroke}
                            strokeWidth="2.8"
                            strokeLinecap="round"
                          />
                        </svg>
                        <span className="text-[10px] font-medium text-slate-700 truncate tabular-nums">
                          {stop.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <p className="text-xs text-slate-500">
        Toque em um grupo numerado para aproximar os relatos próximos ou em um marcador no mapa de {city.name} para abrir os detalhes. Pins verdes indicam problemas já resolvidos.
      </p>
    </div>
  );
};

function parsePersistedSegments(street?: AffectedStreetEntry): Array<Array<[number, number]>> {
  if (!street?.geometrySegments || street.geometrySegments.length === 0) return [];
  const segments: Array<Array<[number, number]>> = [];
  for (const seg of street.geometrySegments) {
    if (!seg || !Array.isArray(seg.points)) continue;
    const coords: Array<[number, number]> = [];
    for (const raw of seg.points) {
      const [latStr, lngStr] = String(raw).split(',');
      const lat = Number(latStr);
      const lng = Number(lngStr);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180
      ) {
        coords.push([lat, lng]);
      }
    }
    if (coords.length >= 2) {
      segments.push(coords);
    }
  }
  return segments;
}

function buildStreetGeomCacheKey(
  reportId: string,
  address: string,
  lat: number,
  lng: number
): string {
  return `${reportId}:${normalizeStreetKey(address)}:${lat.toFixed(3)},${lng.toFixed(3)}`;
}

function haversineMetersMap(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function projectPointOnSegmentMeters(
  pLat: number,
  pLng: number,
  a: [number, number],
  b: [number, number]
): { distMeters: number; t: number; point: [number, number] } {
  const cosLat = Math.max(0.2, Math.cos((pLat * Math.PI) / 180));
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;

  const ax = (a[1] - pLng) * mPerDegLng;
  const ay = (a[0] - pLat) * mPerDegLat;
  const bx = (b[1] - pLng) * mPerDegLng;
  const by = (b[0] - pLat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;

  const projLat = a[0] + t * (b[0] - a[0]);
  const projLng = a[1] + t * (b[1] - a[1]);
  const px = ax + t * dx;
  const py = ay + t * dy;

  return {
    distMeters: Math.hypot(px, py),
    t,
    point: [projLat, projLng],
  };
}

function walkPolylineSlice(
  seg: Array<[number, number]>,
  edgeIndex: number,
  projPoint: [number, number],
  halfSpanMeters: number
): Array<[number, number]> {
  const backward: Array<[number, number]> = [];
  let remBack = halfSpanMeters;
  let cur: [number, number] = projPoint;
  for (let i = edgeIndex; i >= 0; i--) {
    const prevPt = seg[i];
    const d = haversineMetersMap(cur[0], cur[1], prevPt[0], prevPt[1]);
    if (d <= remBack) {
      backward.push(prevPt);
      remBack -= d;
      cur = prevPt;
    } else if (d > 0.5) {
      const ratio = remBack / d;
      backward.push([
        cur[0] + ratio * (prevPt[0] - cur[0]),
        cur[1] + ratio * (prevPt[1] - cur[1]),
      ]);
      break;
    } else {
      break;
    }
  }
  backward.reverse();

  const forward: Array<[number, number]> = [];
  let remFwd = halfSpanMeters;
  cur = projPoint;
  for (let i = edgeIndex + 1; i < seg.length; i++) {
    const nextPt = seg[i];
    const d = haversineMetersMap(cur[0], cur[1], nextPt[0], nextPt[1]);
    if (d <= remFwd) {
      forward.push(nextPt);
      remFwd -= d;
      cur = nextPt;
    } else if (d > 0.5) {
      const ratio = remFwd / d;
      forward.push([
        cur[0] + ratio * (nextPt[0] - cur[0]),
        cur[1] + ratio * (nextPt[1] - cur[1]),
      ]);
      break;
    } else {
      break;
    }
  }

  return [...backward, projPoint, ...forward];
}

function clipSegmentsAroundPoint(
  segments: Array<Array<[number, number]>>,
  centerLat: number,
  centerLng: number,
  maxMeters: number
): Array<Array<[number, number]>> {
  const clipped: Array<Array<[number, number]>> = [];
  let closestOverall: {
    distMeters: number;
    seg: Array<[number, number]>;
    edgeIndex: number;
    point: [number, number];
  } | null = null;

  for (const seg of segments) {
    if (seg.length < 2) continue;
    let bestEdgeIdx = 0;
    let bestDist = Infinity;
    let bestProj: [number, number] = seg[0];

    for (let i = 0; i < seg.length - 1; i++) {
      const proj = projectPointOnSegmentMeters(centerLat, centerLng, seg[i], seg[i + 1]);
      if (proj.distMeters < bestDist) {
        bestDist = proj.distMeters;
        bestEdgeIdx = i;
        bestProj = proj.point;
      }
    }

    if (!closestOverall || bestDist < closestOverall.distMeters) {
      closestOverall = {
        distMeters: bestDist,
        seg,
        edgeIndex: bestEdgeIdx,
        point: bestProj,
      };
    }

    if (bestDist > 280) continue;

    const sliced = walkPolylineSlice(seg, bestEdgeIdx, bestProj, maxMeters);
    if (sliced.length >= 2) {
      clipped.push(sliced);
    }
  }

  if (clipped.length === 0 && closestOverall && closestOverall.distMeters <= 600) {
    const fallbackSliced = walkPolylineSlice(
      closestOverall.seg,
      closestOverall.edgeIndex,
      closestOverall.point,
      maxMeters
    );
    if (fallbackSliced.length >= 2) {
      clipped.push(fallbackSliced);
    }
  }

  return clipped;
}

function drawStreetCorridor(
  layer: L.LayerGroup,
  segments: Array<Array<[number, number]>>,
  scope: OutageCoverageScope,
  heatStyle: StreetHeatStyle
): void {
  const isFull = scope === 'full_street';
  for (const seg of segments) {
    if (seg.length < 2) continue;
    L.polyline(seg, {
      pane: 'outageHeatPane',
      color: heatStyle.halo,
      weight: heatStyle.haloWeight,
      opacity: heatStyle.haloOpacity,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
    }).addTo(layer);

    L.polyline(seg, {
      pane: 'outageHeatPane',
      color: heatStyle.stroke,
      weight: heatStyle.strokeWeight,
      opacity: heatStyle.strokeOpacity,
      lineCap: 'round',
      lineJoin: 'round',
      dashArray: isFull ? undefined : '6, 6',
      interactive: false,
    }).addTo(layer);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
