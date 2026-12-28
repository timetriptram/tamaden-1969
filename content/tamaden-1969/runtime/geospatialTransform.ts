export const PLATEAU_SOURCE_CRS = "EPSG:6697" as const;
export const AUTHORING_CRS = "EPSG:6677" as const;
export const RUNTIME_FRAME = "tamaden-local-enu-v1" as const;

export type GeodeticPosition = {
  latitudeDeg: number;
  longitudeDeg: number;
  elevationM: number;
};

export type PlaneRectangularPosition = {
  northingM: number;
  eastingM: number;
};

export type RuntimePosition = {
  x: number;
  y: number;
  z: number;
};

// Immutable project datum. It is intentionally rounded and independent of the
// still-provisional 1969 stop/platform centroid so later route calibration does
// not move every world asset.
export const TAMADEN_LOCAL_ORIGIN: GeodeticPosition = Object.freeze({
  latitudeDeg: 35.65875,
  longitudeDeg: 139.7001,
  elevationM: 0,
});

const GRS80_SEMI_MAJOR_M = 6_378_137;
const GRS80_INVERSE_FLATTENING = 298.257222101;
const JPRCS_IX_LATITUDE_OF_ORIGIN_RAD = 36 * Math.PI / 180;
const JPRCS_IX_CENTRAL_MERIDIAN_RAD = (139 + 50 / 60) * Math.PI / 180;
const JPRCS_SCALE = 0.9999;

const flattening = 1 / GRS80_INVERSE_FLATTENING;
const eccentricitySquared = 2 * flattening - flattening * flattening;
const secondEccentricitySquared = eccentricitySquared / (1 - eccentricitySquared);

const meridionalArc = (latitudeRad: number) => {
  const e2 = eccentricitySquared;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  return GRS80_SEMI_MAJOR_M * (
    (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * latitudeRad
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * latitudeRad)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * latitudeRad)
    - (35 * e6 / 3072) * Math.sin(6 * latitudeRad)
  );
};

/**
 * EPSG:6697 latitude/longitude to JGD2011 / Japan Plane Rectangular CS IX.
 * EPSG:6677 axis names are northing/easting; callers must not silently swap
 * them into the Three.js frame.
 */
export const plateauToPlaneRectangularIX = (
  position: Pick<GeodeticPosition, "latitudeDeg" | "longitudeDeg">,
): PlaneRectangularPosition => {
  const latitudeRad = position.latitudeDeg * Math.PI / 180;
  const longitudeRad = position.longitudeDeg * Math.PI / 180;
  const sinLatitude = Math.sin(latitudeRad);
  const cosLatitude = Math.cos(latitudeRad);
  const tangent = Math.tan(latitudeRad);
  const tangentSquared = tangent * tangent;
  const c = secondEccentricitySquared * cosLatitude * cosLatitude;
  const a = cosLatitude * (longitudeRad - JPRCS_IX_CENTRAL_MERIDIAN_RAD);
  const n = GRS80_SEMI_MAJOR_M / Math.sqrt(1 - eccentricitySquared * sinLatitude * sinLatitude);
  const m = meridionalArc(latitudeRad);
  const m0 = meridionalArc(JPRCS_IX_LATITUDE_OF_ORIGIN_RAD);
  const a2 = a * a;
  const a3 = a2 * a;
  const a4 = a2 * a2;
  const a5 = a4 * a;
  const a6 = a3 * a3;

  const eastingM = JPRCS_SCALE * n * (
    a
    + (1 - tangentSquared + c) * a3 / 6
    + (5 - 18 * tangentSquared + tangentSquared * tangentSquared + 72 * c - 58 * secondEccentricitySquared) * a5 / 120
  );
  const northingM = JPRCS_SCALE * (
    m - m0
    + n * tangent * (
      a2 / 2
      + (5 - tangentSquared + 9 * c + 4 * c * c) * a4 / 24
      + (61 - 58 * tangentSquared + tangentSquared * tangentSquared + 600 * c - 330 * secondEccentricitySquared) * a6 / 720
    )
  );

  return { northingM, eastingM };
};

const originPlane = plateauToPlaneRectangularIX(TAMADEN_LOCAL_ORIGIN);

/**
 * Runtime is right-handed: +X east, +Y up (Tokyo Peil elevation difference),
 * +Z south. Source elevation is preserved separately from the horizontal
 * projection because EPSG:6697 height is orthometric, not ellipsoidal.
 */
export const plateauToRuntime = (position: GeodeticPosition): RuntimePosition => {
  const plane = plateauToPlaneRectangularIX(position);
  const northOffsetM = plane.northingM - originPlane.northingM;
  return {
    x: plane.eastingM - originPlane.eastingM,
    y: position.elevationM - TAMADEN_LOCAL_ORIGIN.elevationM,
    z: northOffsetM === 0 ? 0 : -northOffsetM,
  };
};

export const tamadenLocalOriginPlane = Object.freeze({ ...originPlane });
