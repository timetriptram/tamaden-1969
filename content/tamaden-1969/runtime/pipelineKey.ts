// 奥行きのずらし（polygonOffset）を、GPU の描き方（パイプライン）を見分ける鍵に入れる。
//
// three（r185）の WebGPU の側は、ずらす量をパイプラインに焼き込むのに、使い回すときの鍵には入れていない。ほかが同じ2つの材質が
// あると、先に描いた方のずらしが両方に効く。どちらが先かは描く順で決まるので、描く順を変えただけで、広告板の後ろの骨が前へ
// 透けたり、道の白線が沈んだりする。
import type * as THREE from "three";

type Backend = { isWebGPUBackend?: boolean; getRenderCacheKey(renderObject: { material: THREE.Material }): string };

export function installPolygonOffsetKey(renderer: unknown) {
  const { backend } = renderer as { backend?: Backend };
  if (!backend?.isWebGPUBackend) return;
  const keyOf = backend.getRenderCacheKey.bind(backend);
  backend.getRenderCacheKey = (renderObject) => {
    const { polygonOffset, polygonOffsetFactor, polygonOffsetUnits } = renderObject.material;
    const key = keyOf(renderObject);
    return polygonOffset ? `${key},ずらし${polygonOffsetFactor},${polygonOffsetUnits}` : key;
  };
}
