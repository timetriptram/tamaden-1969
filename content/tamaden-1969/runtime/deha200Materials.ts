export type MaterialFaceMode = "front" | "back" | "double";
export type MaterialAlphaMode = "opaque" | "transmission";

export type Deha200MaterialContract = Readonly<{
  id: string;
  partClass: "vehicle-exterior" | "vehicle-interior" | "front-glass" | "side-glass";
  faceMode: MaterialFaceMode;
  alphaMode: MaterialAlphaMode;
  color: number;
  roughness: number;
  metalness: number;
  opacity: number;
  transmission: number;
  thickness: number;
  ior: number;
  depthWrite: boolean;
  provisional?: boolean;
}>;

export const DEHA200_MATERIAL_CONTRACT = Object.freeze({
  bodyExterior: Object.freeze({
    id: "deha200-body-exterior",
    partClass: "vehicle-exterior",
    faceMode: "front",
    alphaMode: "opaque",
    color: 0xffffff,
    roughness: 0.38,
    metalness: 0.08,
    opacity: 1,
    transmission: 0,
    thickness: 0,
    ior: 1.5,
    depthWrite: true,
  }),
  cabInteriorPlaceholder: Object.freeze({
    id: "deha200-interior-liner-provisional",
    partClass: "vehicle-interior",
    faceMode: "back",
    alphaMode: "opaque",
    // 色は deha200Interior.ts の内張りtexture（腰板の灰・上のアイボリー）が持つ。
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    opacity: 1,
    transmission: 0,
    thickness: 0,
    ior: 1.5,
    depthWrite: true,
    provisional: true,
  }),
  sideGlass: Object.freeze({
    id: "deha200-side-glass",
    partClass: "side-glass",
    faceMode: "front",
    alphaMode: "transmission",
    color: 0xd9e6e3,
    roughness: 0.1,
    metalness: 0,
    opacity: 1,
    transmission: 0.88,
    thickness: 0.01,
    ior: 1.5,
    depthWrite: true,
  }),
  frontGlass: Object.freeze({
    id: "deha200-front-glass",
    partClass: "front-glass",
    faceMode: "front",
    alphaMode: "transmission",
    color: 0xe1ebe8,
    roughness: 0.08,
    metalness: 0,
    opacity: 1,
    transmission: 0.94,
    thickness: 0.012,
    ior: 1.5,
    depthWrite: true,
  }),
} satisfies Record<string, Deha200MaterialContract>);

export function isCabGlassOpticallyClear(contract: Deha200MaterialContract) {
  return contract.partClass === "front-glass"
    && contract.faceMode === "front"
    && contract.alphaMode === "transmission"
    && contract.opacity === 1
    && contract.transmission >= 0.85
    && contract.thickness > 0
    && contract.ior >= 1.4
    && contract.ior <= 1.6
    && contract.depthWrite;
}

