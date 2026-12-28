// 首都高3号線の桁の覆いを塗り替える構造物と、その面。根拠は layers/elevated2025.ts の SHIBUYA_CLADDING の注記。
//
// 塗り替える面の写真は読まない。読む写真の一覧は、層と、起動の先取り（build/data-manifest-vite-plugin.ts）の
// 両方が使うので、three.js に触れないここに置く。

interface CladSpec { identifiedAs?: { name?: string | null } | null }
interface CladPackage { groups: readonly { role: string; texture?: string | null; phase?: number | boolean }[] }

export const SHIBUYA_CLADDING_NAMES: readonly string[] = ["首都高速3号渋谷線", "渋谷入口"];
export const CLAD_ROLES: ReadonlySet<string> = new Set(["WallSurface", "OuterCeilingSurface", "BridgeConstructionElement"]);

export const isShibuyaClad = (spec: CladSpec, pkg: CladPackage) =>
  SHIBUYA_CLADDING_NAMES.includes(spec.identifiedAs?.name ?? "") && pkg.groups.some((group) => group.role === "OuterCeilingSurface");

/** この構造物が使う写真の名前。半透明の面と、塗り替える面の写真は使わない。 */
export function elevatedTextureNames(spec: CladSpec, pkg: CladPackage): string[] {
  const clad = isShibuyaClad(spec, pkg);
  return [...new Set(pkg.groups.flatMap((group) =>
    group.texture && !group.phase && !(clad && CLAD_ROLES.has(group.role)) ? [group.texture] : []))];
}
