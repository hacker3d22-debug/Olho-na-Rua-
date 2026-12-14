const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export interface GeoBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export function encodeGeohash(lat: number, lng: number, precision = 9): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let geohash = '';

  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;

  while (geohash.length < precision) {
    if (evenBit) {
      const lngMid = (lngMin + lngMax) / 2;
      if (lng >= lngMid) {
        idx = idx * 2 + 1;
        lngMin = lngMid;
      } else {
        idx = idx * 2;
        lngMax = lngMid;
      }
    } else {
      const latMid = (latMin + latMax) / 2;
      if (lat >= latMid) {
        idx = idx * 2 + 1;
        latMin = latMid;
      } else {
        idx = idx * 2;
        latMax = latMid;
      }
    }
    evenBit = !evenBit;

    if (++bit === 5) {
      geohash += BASE32.charAt(idx);
      bit = 0;
      idx = 0;
    }
  }

  return geohash;
}

export function decodeGeohashBounds(geohash: string): GeoBounds {
  let evenBit = true;
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;

  for (let i = 0; i < geohash.length; i += 1) {
    const chr = geohash.charAt(i);
    const idx = BASE32.indexOf(chr);
    if (idx === -1) break;

    for (let n = 4; n >= 0; n -= 1) {
      const bitN = (idx >> n) & 1;
      if (evenBit) {
        const lngMid = (lngMin + lngMax) / 2;
        if (bitN === 1) {
          lngMin = lngMid;
        } else {
          lngMax = lngMid;
        }
      } else {
        const latMid = (latMin + latMax) / 2;
        if (bitN === 1) {
          latMin = latMid;
        } else {
          latMax = latMid;
        }
      }
      evenBit = !evenBit;
    }
  }

  return {
    south: latMin,
    west: lngMin,
    north: latMax,
    east: lngMax,
  };
}

export function isCoordInsideBounds(lat: number, lng: number, bounds: GeoBounds): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= bounds.south &&
    lat <= bounds.north &&
    lng >= bounds.west &&
    lng <= bounds.east
  );
}

export function expandGeoBounds(bounds: GeoBounds, padRatio = 0.25): GeoBounds {
  const latSpan = Math.max(0.002, bounds.north - bounds.south);
  const lngSpan = Math.max(0.002, bounds.east - bounds.west);
  const latPad = latSpan * padRatio;
  const lngPad = lngSpan * padRatio;
  return {
    south: Math.max(-90, bounds.south - latPad),
    west: Math.max(-180, bounds.west - lngPad),
    north: Math.min(90, bounds.north + latPad),
    east: Math.min(180, bounds.east + lngPad),
  };
}

export function boundsContainBounds(outer: GeoBounds, inner: GeoBounds): boolean {
  return (
    inner.south >= outer.south &&
    inner.north <= outer.north &&
    inner.west >= outer.west &&
    inner.east <= outer.east
  );
}

function chooseGeohashPrecisionForSpan(bounds: GeoBounds): number {
  const maxSpan = Math.max(
    Math.abs(bounds.north - bounds.south),
    Math.abs(bounds.east - bounds.west)
  );
  // ~40km cell at precision 4, ~5km cell at precision 5, ~1.2km cell at precision 6
  if (maxSpan >= 0.45) return 4;
  if (maxSpan >= 0.06) return 5;
  return 6;
}

/**
 * Computes compact, non-overlapping geohash prefixes covering the given viewport bounds
 * (capped at maxPrefixes to bound Firestore range queries strictly).
 */
export function getViewportGeohashPrefixes(
  bounds: GeoBounds,
  maxPrefixes = 6
): string[] {
  let precision = chooseGeohashPrecisionForSpan(bounds);

  while (precision >= 3) {
    const centerLat = (bounds.south + bounds.north) / 2;
    const centerLng = (bounds.west + bounds.east) / 2;
    const sampleCell = decodeGeohashBounds(
      encodeGeohash(centerLat, centerLng, precision)
    );
    const cellLatStep = Math.max(0.0005, (sampleCell.north - sampleCell.south) * 0.85);
    const cellLngStep = Math.max(0.0005, (sampleCell.east - sampleCell.west) * 0.85);

    const prefixes = new Set<string>();
    let exceeded = false;

    for (
      let lat = bounds.south;
      lat <= bounds.north + cellLatStep * 0.2;
      lat += cellLatStep
    ) {
      const clampedLat = Math.min(bounds.north, Math.max(bounds.south, lat));
      for (
        let lng = bounds.west;
        lng <= bounds.east + cellLngStep * 0.2;
        lng += cellLngStep
      ) {
        const clampedLng = Math.min(bounds.east, Math.max(bounds.west, lng));
        const hash = encodeGeohash(clampedLat, clampedLng, precision);
        if (hash) {
          prefixes.add(hash);
          if (prefixes.size > maxPrefixes) {
            exceeded = true;
            break;
          }
        }
      }
      if (exceeded) break;
    }

    if (!exceeded && prefixes.size > 0) {
      return Array.from(prefixes);
    }
    precision -= 1;
  }

  const centerHash = encodeGeohash(
    (bounds.south + bounds.north) / 2,
    (bounds.west + bounds.east) / 2,
    3
  );
  return centerHash ? [centerHash] : [];
}
