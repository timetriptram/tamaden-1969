// 年代を切り替えた直後の街を、シェーダを組む分だけ少しずつ出す。
//
// 2025年版から1969年版へ初めて切り替えると、走行が約0.8秒止まっていた。止まって
// いたのは切り替えたあとの最初の1 frameで、その中身はほぼ全部が three の
// NodeBuilder（TSL からシェーダを組む JS）だった。1969年版の街には、初めて描く
// 組み合わせが約50あり、1つ約17 ms掛かった。そのうち多かったのは InstancedMesh で、
// three r185 は材質が同じでも1本ずつ組み直す。2026-12-29 からは、作りの同じ物どうしで
// 使い回す（sharedInstancing.ts）。
//
// `compileAsync` は使えない。この画は後処理の scene pass（入れ子の render、
// callDepth 1）で描いていて、`compileAsync` が組むのは callDepth 0 の文脈なので、
// 鍵が一致せず、本番の描画でもう一度組むことになる。
//
// そこで、初めて描く物（まだ描いたことのない材質を持つ物と、その材質では初めての作りの InstancedMesh）を
// いったんレイヤから外し（mask 0）、画面に入る物を近い順に少しずつ戻す。1 frameに
// 戻す数は、前の frame の描画に掛かった時間で増減する（初めは2個、`budgetMs` より
// 速ければ倍、2倍より遅ければ半分）。外した物の多くは、同じ形のシェーダが既にあって
// 組まずに済むので、決め打ちの数では出しきるのに2秒かかっていた。画面の外の物は、
// 戻しても今は組まれないのですぐ戻す。
// `visible` は使わない。回廊fabricや波が `visible` で隠す物と取り合いになるから。
// 戻したあとの画は、外さなかった場合と同じになる。
import * as THREE from "three";
import { shaderLayoutOf } from "./shaderLayout.ts";

type Renderable = THREE.Mesh | THREE.Line | THREE.Points;

interface Bucket {
  /** 画面に入るかを見る代表。 */
  object: THREE.Object3D;
  reveal: () => void;
  /** 画面に入ったまま戻した（このコマで組む）ときに呼ぶ。 */
  shown?: () => void;
}

export interface RevealGate {
  /**
   * 開く。いま描いている物の材質を「組んだことがある」として控える。`roots` は、
   * 開いているあいだ毎 frame 見に行く枝（後から届く層やタイルも拾うため）。
   */
  open(scene: THREE.Object3D, roots: () => readonly THREE.Object3D[], windowMs: number): void;
  /** 戻すときに `reveal` を呼ぶ。代表の物はレイヤから外さない（材質の差し替えなどに使う）。 */
  defer(object: THREE.Object3D, reveal: () => void): void;
  /**
   * 描く直前に呼ぶ。新しく届いた物を外し、画面に入る物を少し戻す。残りの数を返す。
   * `lastRenderMs` は前の frame の描画（後処理まで）に掛かった時間。
   */
  pump(camera: THREE.Camera, now: number, lastRenderMs: number): number;
  /** 全部すぐに戻して閉じる（次の切り替えの前、片付けの前）。 */
  flush(): void;
  isOpen(): boolean;
  /**
   * いま画面に入っている物を「描いたことがある」と控える。次に開いても、控えた物は外さない。
   * `camera` を省くと、最後の `pump` のカメラ。`everything` は、視野の外の物も描いた1コマのあと（startupWarm.ts）。
   */
  markDrawn(scene: THREE.Object3D, camera?: THREE.Camera, everything?: boolean): void;
  /** その材質を描いたことがあるか。 */
  knows(material: THREE.Material): boolean;
}

const isRenderable = (object: THREE.Object3D): object is Renderable => (
  (object as THREE.Mesh).isMesh === true || (object as THREE.Line).isLine === true || (object as THREE.Points).isPoints === true
);
const materialsOf = (object: Renderable) => (Array.isArray(object.material) ? object.material : [object.material]);

const isInstanced = (object: THREE.Object3D) => (object as THREE.InstancedMesh).isInstancedMesh === true;

const visibleChain = (object: THREE.Object3D) => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
};

export function createRevealGate(budgetMs = 40, maxPerFrame = 8): RevealGate {
  let lastCamera: THREE.Camera | null = null;
  let perFrame = 2;
  let revealedLastFrame = false;
  let open = false;
  let closeAfter = 0;
  let rootsOf: () => readonly THREE.Object3D[] = () => [];
  const known = new WeakSet<THREE.Material>();
  /** 描いたことのある InstancedMesh の作り（材質ごと）。1本ずつの物と同じ材質でも、並べる物のシェーダは別に組む。 */
  const instancedLayouts = new WeakMap<THREE.Material, Set<string>>();
  let seen = new WeakSet<THREE.Object3D>();
  let buckets: Bucket[] = [];
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const eye = new THREE.Vector3();

  const remember = (object: Renderable) => {
    const layout = isInstanced(object) ? shaderLayoutOf(object) : null;
    for (const material of materialsOf(object)) {
      known.add(material);
      if (layout === null) continue;
      const layouts = instancedLayouts.get(material);
      if (layouts) layouts.add(layout);
      else instancedLayouts.set(material, new Set([layout]));
    }
  };

  /** 描くと、シェーダを組むことになる物か。 */
  const isNew = (object: Renderable) => {
    const layout = isInstanced(object) ? shaderLayoutOf(object) : null;
    return materialsOf(object).some((material) => !known.has(material) || (layout !== null && !instancedLayouts.get(material)?.has(layout)));
  };

  const hold = (object: Renderable) => {
    const mask = object.layers.mask;
    if (mask === 0) return;
    object.layers.mask = 0;
    buckets.push({
      object,
      reveal: () => {
        object.layers.mask = mask;
      },
      shown: () => remember(object),
    });
  };

  const scan = () => {
    for (const root of rootsOf()) root.traverse((object) => {
      if (seen.has(object)) return;
      seen.add(object);
      if (!isRenderable(object)) return;
      if (isNew(object)) hold(object);
    });
  };

  const aim = (camera: THREE.Camera) => {
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem);
  };

  const inView = (object: THREE.Object3D) => {
    if (!visibleChain(object)) return false;
    const geometry = (object as Renderable).geometry;
    if (!geometry) return false;
    const instanced = object as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      if (!instanced.boundingSphere) instanced.computeBoundingSphere();
      sphere.copy(instanced.boundingSphere!);
    } else {
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      sphere.copy(geometry.boundingSphere!);
    }
    sphere.applyMatrix4(object.matrixWorld);
    return frustum.intersectsSphere(sphere);
  };

  const flush = () => {
    for (const bucket of buckets) bucket.reveal();
    buckets = [];
    open = false;
  };

  return {
    open(scene, roots, windowMs) {
      flush();
      seen = new WeakSet();
      scene.traverseVisible((object) => {
        if (isRenderable(object) && object.layers.mask !== 0) for (const material of materialsOf(object)) known.add(material);
      });
      rootsOf = roots;
      perFrame = 2;
      revealedLastFrame = false;
      closeAfter = performance.now() + windowMs;
      open = true;
    },
    defer(object, reveal) {
      if (!open) {
        reveal();
        return;
      }
      buckets.push({ object, reveal });
    },
    pump(camera, now, lastRenderMs) {
      lastCamera = camera;
      if (!open) return 0;
      if (revealedLastFrame) {
        if (lastRenderMs < budgetMs) perFrame = Math.min(maxPerFrame, perFrame * 2);
        else if (lastRenderMs > budgetMs * 2) perFrame = Math.max(1, Math.floor(perFrame / 2));
      }
      revealedLastFrame = false;
      scan();
      if (buckets.length) {
        aim(camera);
        camera.getWorldPosition(eye);
        const waiting: Array<{ bucket: Bucket; distance: number }> = [];
        for (const bucket of buckets) {
          // 画面の外の物は、戻しても今は組まれない。画面に入ったときに組む（今までどおり）。
          if (inView(bucket.object)) waiting.push({ bucket, distance: sphere.distanceToPoint(eye) });
          else bucket.reveal();
        }
        waiting.sort((a, b) => a.distance - b.distance);
        for (const { bucket } of waiting.slice(0, perFrame)) {
          bucket.reveal();
          bucket.shown?.();
        }
        revealedLastFrame = waiting.length > 0;
        buckets = waiting.slice(perFrame).map(({ bucket }) => bucket);
      }
      if (!buckets.length && now > closeAfter) open = false;
      return buckets.length;
    },
    flush,
    isOpen: () => open,
    markDrawn(scene, camera = lastCamera ?? undefined, everything = false) {
      if (!camera) return;
      aim(camera);
      scene.traverseVisible((object) => {
        if (!isRenderable(object) || object.layers.mask === 0) return;
        if (!everything && object.frustumCulled && !inView(object)) return;
        remember(object);
      });
    },
    knows: (material) => known.has(material),
  };
}
