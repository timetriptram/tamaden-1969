// 1969年の道路の車の外形。
//
// 正本は `data/vehicles/period-road-vehicles.json`：全長・全幅・全高・軸距は
// 諸元表、窓や面の折れ目の位置は写真からの見立て。ここではその値から
// 側面・正面・平面の輪郭を作る。three.js には依存しない。レビュー用の
// 平行投影図（`scripts/render-road-vehicle-review.mjs`）と、runtimeの立体の
// 両方がこの関数を通るので、図と画面の形が別々に直されて食い違うことがない
// （デハ200の `deha200Geometry.ts` と `render-vehicle-views.mjs` と同じ考え方）。
import archetypeDocument from "../data/vehicles/period-road-vehicles.json" with { type: "json" };

export type Point2 = readonly [number, number];

type Dimensions = { lengthM: number; widthM: number; heightM: number; wheelbaseM: number };
type Profile = Record<string, number | string>;

export interface RoadVehicleArchetype {
  id: string;
  label: string;
  representative: string;
  kind: string;
  dimensions: Dimensions;
  profile: Profile;
  variants?: RoadVehicleVariant[];
  /** 派生のとき、その名前と屋根の行灯。 */
  variantLabel?: string;
  roofLamp?: RoofLamp;
}

type RoofLamp = { lengthM: number; widthM: number; heightM: number; centerX: number };

/** 派生（タクシー・ライトバン）。基の型との差だけを持つ。 */
export interface RoadVehicleVariant {
  id: string;
  label: string;
  kind?: string;
  dimensions?: Partial<Dimensions>;
  profile?: Profile;
  roofLamp?: RoofLamp;
}

/** 派生の差を基の型へ重ねた形。`variantId` が無ければ基の型のまま。 */
export function resolveVariant(vehicle: RoadVehicleArchetype, variantId?: string): RoadVehicleArchetype {
  if (!variantId) return vehicle;
  const variant = vehicle.variants?.find((candidate) => candidate.id === variantId);
  if (!variant) throw new Error(`${vehicle.id} has no variant ${variantId}`);
  const dimensions = { ...vehicle.dimensions };
  for (const key of ["lengthM", "widthM", "heightM", "wheelbaseM"] as const) {
    const value = variant.dimensions?.[key];
    if (typeof value === "number") dimensions[key] = value;
  }
  return {
    ...vehicle,
    kind: variant.kind ?? vehicle.kind,
    dimensions,
    profile: { ...vehicle.profile, ...variant.profile },
    variants: [],
    variantLabel: variant.label,
    roofLamp: variant.roofLamp,
  };
}

export const ROAD_VEHICLE_ARCHETYPES = archetypeDocument.archetypes as unknown as RoadVehicleArchetype[];
export const ROAD_VEHICLE_SOURCE_ID = archetypeDocument.id;

const num = (profile: Profile, key: string) => {
  const value = profile[key];
  if (typeof value !== "number") throw new Error(`profile.${key} is missing`);
  return value;
};

/** 角を半径 `radius` で丸める（各角を弦の点で置き換える）。 */
function roundCorners(points: Point2[], radius: number, closed = true): Point2[] {
  if (radius <= 0) return points;
  const result: Point2[] = [];
  const count = points.length;
  for (let index = 0; index < count; index += 1) {
    const current = points[index];
    if (!closed && (index === 0 || index === count - 1)) { result.push(current); continue; }
    const previous = points[(index - 1 + count) % count];
    const next = points[(index + 1) % count];
    const toPrev = [previous[0] - current[0], previous[1] - current[1]];
    const toNext = [next[0] - current[0], next[1] - current[1]];
    const lenPrev = Math.hypot(toPrev[0], toPrev[1]);
    const lenNext = Math.hypot(toNext[0], toNext[1]);
    const r = Math.min(radius, lenPrev * 0.45, lenNext * 0.45);
    if (r < 1e-4) { result.push(current); continue; }
    const a: Point2 = [current[0] + (toPrev[0] / lenPrev) * r, current[1] + (toPrev[1] / lenPrev) * r];
    const b: Point2 = [current[0] + (toNext[0] / lenNext) * r, current[1] + (toNext[1] / lenNext) * r];
    // 2次ベジエで角を埋める。
    for (let step = 0; step <= 4; step += 1) {
      const t = step / 4;
      const u = 1 - t;
      result.push([u * u * a[0] + 2 * u * t * current[0] + t * t * b[0], u * u * a[1] + 2 * u * t * current[1] + t * t * b[1]]);
    }
  }
  return result;
}

/** 車軸の位置（前端からの距離）。 */
export function axlesOf(vehicle: RoadVehicleArchetype) {
  const front = num(vehicle.profile, "frontOverhangM");
  return [front, front + vehicle.dimensions.wheelbaseM];
}

export const tyreRadiusOf = (vehicle: RoadVehicleArchetype) => num(vehicle.profile, "tyreRadiusM");

/** 床下（車体の下端）の高さ。 */
function sillZ(vehicle: RoadVehicleArchetype) {
  if (vehicle.kind === "bus") return 0.32;
  if (vehicle.kind.endsWith("truck")) return 0.55;
  return 0.24;
}

/** 下端をタイヤの切り欠きつきで、後ろから前へ。 */
function underbody(vehicle: RoadVehicleArchetype): Point2[] {
  const { lengthM } = vehicle.dimensions;
  const bottom = sillZ(vehicle);
  const archRadius = tyreRadiusOf(vehicle) + 0.04;
  const points: Point2[] = [[lengthM, bottom]];
  const centerZ = tyreRadiusOf(vehicle);
  for (const axle of [...axlesOf(vehicle)].reverse()) {
    // 下端の線が切り欠きの円と交わるところから、円に沿って反対側へ。
    // 下端が車軸より高い（トラック・バス）ときは、円の上の部分だけを切る。
    const startAngle = bottom > centerZ ? Math.asin(Math.min(1, (bottom - centerZ) / archRadius)) : 0;
    const halfChord = Math.cos(startAngle) * archRadius;
    points.push([axle + halfChord, bottom]);
    for (let step = 0; step <= 10; step += 1) {
      const angle = startAngle + (step / 10) * (Math.PI - 2 * startAngle);
      points.push([axle + Math.cos(angle) * archRadius, centerZ + Math.sin(angle) * archRadius]);
    }
    points.push([axle - halfChord, bottom]);
  }
  points.push([0, bottom]);
  return points;
}

/**
 * 側面の外形（左から見て、前が x=0）。閉じた多角形。
 * 乗用車は「前のバンパー → ボンネット → 前窓 → 屋根 → 後窓 → トランク → 後端」。
 */
export function sideProfile(vehicle: RoadVehicleArchetype): Point2[] {
  const { lengthM: L, heightM: H } = vehicle.dimensions;
  const p = vehicle.profile;
  const bottom = sillZ(vehicle);
  switch (vehicle.kind) {
    case "sedan":
    case "wagon":
    case "kei-round":
    case "onebox": {
      const top: Point2[] = [
        [0, bottom], [0, num(p, "bumperZ")], [0.02, num(p, "noseZ")],
        [num(p, "hoodEndX"), num(p, "cowlZ")], [num(p, "roofFrontX"), H], [num(p, "roofRearX"), H],
        [num(p, "deckStartX"), num(p, "deckZ")], [L, num(p, "tailZ")], [L, num(p, "bumperZ")],
      ];
      const radius = vehicle.kind === "kei-round" ? 0.32 : vehicle.kind === "onebox" ? 0.2 : 0.07;
      return roundCorners([...top, ...underbody(vehicle).slice(1, -1)], radius);
    }
    case "cabover-truck": {
      const cab = num(p, "cabLengthM");
      const deck = num(p, "deckZ");
      const board = num(p, "sideBoardM");
      // 東急フォトミュージアム 品番02088000708・02088000790：箱形の運転台で、前の上の角が大きく丸い。
      const cabShape = roundCorners([[0, bottom], [0, 1.0], [0.06, H - 0.3], [0.3, H], [cab, H], [cab, deck]], 0.22, false);
      return [...cabShape, [cab + 0.12, deck], [cab + 0.12, deck + board], [L, deck + board], ...underbody(vehicle)];
    }
    case "bonnet-truck": {
      const bonnet = num(p, "bonnetLengthM");
      const bonnetZ = num(p, "bonnetZ");
      const cab = num(p, "cabLengthM");
      const deck = num(p, "deckZ");
      const board = num(p, "sideBoardM");
      const front = roundCorners([[0, bottom], [0, bonnetZ - 0.2], [0.15, bonnetZ], [bonnet, bonnetZ + 0.05], [bonnet + 0.25, H], [bonnet + cab, H], [bonnet + cab, deck]], 0.12, false);
      return [...front, [bonnet + cab + 0.15, deck], [bonnet + cab + 0.15, deck + board], [L, deck + board], ...underbody(vehicle)];
    }
    case "bus": {
      // 箱形。屋根の肩だけ大きく丸める。
      const roof = num(p, "roofRadiusM");
      const upper = roundCorners([[0, bottom], [0, H], [L, H], [L, bottom]], roof, false);
      return [...upper, ...underbody(vehicle).slice(1, -1)];
    }
    default:
      throw new Error(`unknown kind ${vehicle.kind}`);
  }
}

/** 側面の窓（暗く描く部分）。窓ごとの多角形。 */
export function sideWindows(vehicle: RoadVehicleArchetype): Point2[][] {
  const { lengthM: L, heightM: H } = vehicle.dimensions;
  const p = vehicle.profile;
  switch (vehicle.kind) {
    case "sedan":
    case "wagon":
    case "kei-round": {
      const belt = num(p, "beltZ") + 0.02;
      const inset = 0.06;
      const front = num(p, "roofFrontX");
      const rear = num(p, "roofRearX");
      const hood = num(p, "hoodEndX");
      const deck = vehicle.kind === "wagon" ? L - 0.12 : num(p, "deckStartX");
      const slopeFront = (front - hood) * ((belt - num(p, "cowlZ")) / (H - num(p, "cowlZ")));
      const startX = hood + slopeFront + inset;
      const top = H - 0.06;
      const endX = vehicle.kind === "wagon" ? deck : deck - (deck - rear) * ((belt - num(p, "deckZ")) / (H - num(p, "deckZ"))) - inset;
      const pillarX = (startX + endX) / 2 + 0.05;
      return [
        [[startX, belt], [front + inset * 0.5, top], [pillarX - 0.05, top], [pillarX - 0.05, belt]],
        [[pillarX + 0.05, belt], [pillarX + 0.05, top], [rear - inset * 0.5, top], [endX, belt]],
      ];
    }
    case "onebox": {
      const belt = num(p, "beltZ");
      const top = H - 0.12;
      const windows: Point2[][] = [[[0.3, belt], [0.45, top], [1.05, top], [1.05, belt]]];
      for (let x = 1.2; x + 0.6 < L - 0.3; x += 0.78) windows.push([[x, belt], [x, top], [x + 0.66, top], [x + 0.66, belt]]);
      return windows;
    }
    case "cabover-truck":
      return [[[0.15, num(p, "windowBottomZ")], [0.3, H - 0.12], [num(p, "cabLengthM") - 0.15, H - 0.12], [num(p, "cabLengthM") - 0.15, num(p, "windowBottomZ")]]];
    case "bonnet-truck": {
      const start = num(p, "bonnetLengthM");
      return [[[start + 0.3, num(p, "windowBottomZ")], [start + 0.35, H - 0.12], [start + num(p, "cabLengthM") - 0.15, H - 0.12], [start + num(p, "cabLengthM") - 0.15, num(p, "windowBottomZ")]]];
    }
    case "bus": {
      const bottom = num(p, "windowBottomZ");
      const top = num(p, "windowTopZ");
      // Sassy 0112・0115：前輪より前に乗降口があり、その窓は床近くから。客室の
      // 窓は高い帯で、窓の上端は屋根の丸みのすぐ下。
      const windows: Point2[][] = [[[0.2, 0.75], [0.2, top], [1.0, top], [1.0, 0.75]]];
      for (let x = 1.25; x + 0.82 < L - 0.45; x += 0.92) windows.push([[x, bottom], [x, top], [x + 0.82, top], [x + 0.82, bottom]]);
      return windows;
    }
    default:
      return [];
  }
}

/** 正面の外形（前から見て、y＝左右、z＝高さ）。閉じた多角形。 */
export function frontProfile(vehicle: RoadVehicleArchetype): Point2[] {
  const { widthM: W, heightM: H } = vehicle.dimensions;
  const p = vehicle.profile;
  const bottom = sillZ(vehicle);
  const half = W / 2;
  if (["sedan", "wagon", "kei-round"].includes(vehicle.kind)) {
    const belt = num(p, "beltZ");
    const roofHalf = (W * num(p, "roofWidthRatio")) / 2;
    return roundCorners([[-half, bottom], [half, bottom], [half, belt], [roofHalf, H], [-roofHalf, H], [-half, belt]], vehicle.kind === "kei-round" ? 0.25 : 0.08);
  }
  if (vehicle.kind === "onebox") {
    const roofHalf = (W * num(p, "roofWidthRatio")) / 2;
    return roundCorners([[-half, bottom], [half, bottom], [half, num(p, "beltZ")], [roofHalf, H], [-roofHalf, H], [-half, num(p, "beltZ")]], 0.18);
  }
  if (vehicle.kind === "bus") {
    return roundCorners([[-half, bottom], [half, bottom], [half, H], [-half, H]], num(p, "roofRadiusM"));
  }
  // トラックは運転台の断面。
  const cabHalf = Math.min(half, vehicle.kind === "bonnet-truck" ? half * 0.88 : half);
  // 屋根の両肩は運転台の前の角と同じく丸い（東急フォトミュージアム 品番02088000708）。
  return roundCorners([[-half, bottom], [half, bottom], [half, 1.0], [cabHalf, 1.1], [cabHalf - 0.06, H], [-cabHalf + 0.06, H], [-cabHalf, 1.1], [-half, 1.0]], 0.2);
}

/** 正面の窓。 */
export function frontWindows(vehicle: RoadVehicleArchetype): Point2[][] {
  const { widthM: W, heightM: H } = vehicle.dimensions;
  const p = vehicle.profile;
  if (["sedan", "wagon", "kei-round"].includes(vehicle.kind)) {
    const belt = num(p, "cowlZ") + 0.04;
    const roofHalf = (W * num(p, "roofWidthRatio")) / 2 - 0.05;
    const beltHalf = W / 2 - 0.1;
    return [[[-beltHalf, belt], [beltHalf, belt], [roofHalf, H - 0.05], [-roofHalf, H - 0.05]]];
  }
  if (vehicle.kind === "onebox") {
    return [[[-W / 2 + 0.15, 1.1], [-0.03, 1.1], [-0.03, H - 0.2], [-W / 2 + 0.2, H - 0.2]], [[0.03, 1.1], [W / 2 - 0.15, 1.1], [W / 2 - 0.2, H - 0.2], [0.03, H - 0.2]]];
  }
  if (vehicle.kind === "bus") {
    // 前窓は中央の柱で2枚に分かれ、その上に行先の幕。
    const glassTop = num(p, "windowTopZ") - 0.1;
    return [
      [[-W / 2 + 0.12, 1.2], [-0.04, 1.2], [-0.04, glassTop], [-W / 2 + 0.14, glassTop]],
      [[0.04, 1.2], [W / 2 - 0.12, 1.2], [W / 2 - 0.14, glassTop], [0.04, glassTop]],
      [[-0.55, glassTop + 0.08], [0.55, glassTop + 0.08], [0.55, glassTop + 0.3], [-0.55, glassTop + 0.3]],
    ];
  }
  const bottom = num(p, "windowBottomZ");
  const half = (vehicle.kind === "bonnet-truck" ? W * 0.88 : W) / 2 - 0.12;
  return [[[-half, bottom], [half, bottom], [half - 0.04, H - 0.12], [-half + 0.04, H - 0.12]]];
}

/** 平面（上から見て、x＝前端から後ろ、y＝左右）。車体の外形と屋根の外形。 */
export function planOutlines(vehicle: RoadVehicleArchetype): { body: Point2[]; roof: Point2[] } {
  const { lengthM: L, widthM: W } = vehicle.dimensions;
  const p = vehicle.profile;
  const half = W / 2;
  const corner = vehicle.kind === "kei-round" ? 0.4 : vehicle.kind === "bus" ? 0.3 : vehicle.kind.endsWith("truck") ? 0.12 : 0.18;
  const body = roundCorners([[0, -half], [L, -half], [L, half], [0, half]], corner);
  let roof: Point2[];
  if (vehicle.kind === "cabover-truck") roof = [[0.25, -half + 0.05], [num(p, "cabLengthM"), -half + 0.05], [num(p, "cabLengthM"), half - 0.05], [0.25, half - 0.05]];
  else if (vehicle.kind === "bonnet-truck") {
    const start = num(p, "bonnetLengthM") + 0.25;
    roof = [[start, -half * 0.85], [start + num(p, "cabLengthM") - 0.25, -half * 0.85], [start + num(p, "cabLengthM") - 0.25, half * 0.85], [start, half * 0.85]];
  } else if (vehicle.kind === "bus") roof = [[0.3, -half + 0.2], [L - 0.3, -half + 0.2], [L - 0.3, half - 0.2], [0.3, half - 0.2]];
  else {
    const roofHalf = (W * num(p, "roofWidthRatio")) / 2;
    roof = roundCorners([[num(p, "roofFrontX"), -roofHalf], [num(p, "roofRearX"), -roofHalf], [num(p, "roofRearX"), roofHalf], [num(p, "roofFrontX"), roofHalf]], 0.1);
  }
  return { body, roof };
}
