// 追尾で街を見せているあいだに、運転席に移ると初めて画面に入る物を、1コマに少しずつ描いておく（2026-12-28）。
//
// three は、物が初めて描かれたときにシェーダを組む（1つ数 ms、スマホでは 20 ms 前後）。運転席は線路の先を遠くまで
// 見通すので、追尾では映らない道玄坂より先の家並み・車庫・川などが、移ったコマに60ほどまとめて映り、CPU を3倍遅くした
// 計測で約1.1秒止まっていた。車内の物は、追尾でも窓越しに描いているので入っていなかった。
//
// 描き方は、追尾の画のまま、その物の「視野の外を省く印」（frustumCulled）を1コマだけ切る。画面の外にある物なので、
// 画は変わらない。シェーダと、形とテクスチャの送りが、本番と同じ描画の道で済む（`compileAsync` が使えない理由は
// revealGate.ts の頭の注）。影の届かない遠くの物は、影のパスには描かせない（使わない控えが GPU に増えるだけなので）。
//
// 同じ事を、起動の画（openingFilm.ts）の裏でも、年代ごとに済ませる（2026-12-29 作者「もう少し前倒ししたり」。frameLoop.ts の
// other と warm の段）。追尾で待つあいだの用意は、1969年版へ替えてから始まるので、すぐに運転席へ移る人には間に合わず、GPU が
// シェーダを初めて組む端末では、1つ 0.4〜0.8 秒ずつつかえていた。こちらは、残りと、走って新しく届いた街の分を受け持つ。
//
// 描くのは、運転席と、そこへ移る途中の画に入る物だけ。街を全部描いておくのは、iPhone のメモリの都合で「最高画質」だけにしている
// （startupWarm.ts の `warmsOffscreen`）。
import * as THREE from "three";
import { shaderLayoutOf } from "./shaderLayout.ts";
import { VIEW_ONLY_LAYER } from "./vehicleShadowPass.ts";

type Drawable = THREE.Mesh | THREE.Line | THREE.Points;

/** 見える物を見直す間 [ms]。走って新しいタイルが届いた分も、ここで拾う。 */
const SCAN_INTERVAL_MS = 500;
/** 足した分の描画がこれより掛かったら [ms]、次のコマは休む。 */
const COSTLY_MS = 6;
/** 材質も描いたことのある物は、シェーダを組まずに済むことが多いので、1コマにまとめて描く。 */
const CHEAP_PER_FRAME = 4;
/** 急ぐとき（起動の画の裏）に、1コマで描く数。シェーダを組む物と、物の全部。 */
const HURRIED_SHADERS = 16;
const HURRIED_OBJECTS = 96;

export interface CabRush {
  /** シェーダを組む物だけを描き、残りは走りながら描く分に回す（startupWarm.ts の `warmsShadersOnly`）。 */
  shadersOnly: boolean;
}

export interface CabWarm {
  /**
   * 描く直前に呼ぶ。`shown` はいま描くカメラ、`coming` は運転席へ移ると描くカメラ（大事な順）、`shadowed` は影が届くか、
   * `lastRenderMs` は前のコマの描画に掛かった時間。描いたあとに、返した関数を呼んで印を戻す。描く物が無ければ null。
   * `rush` を渡すのは、起動の画の裏で描くとき。つかえても見えないので、休まず、1コマにまとめて描く。null は、描き終えたこと。
   */
  next(scene: THREE.Object3D, shown: THREE.Camera, coming: readonly THREE.Camera[], shadowed: (sphere: THREE.Sphere) => boolean, nowMs: number, lastRenderMs: number, rush?: CabRush): (() => void) | null;
  /** ほかの所（起動の仕上げ）で描いた物を控える。`everything` は、視野の外も描いたコマのあと。 */
  markDrawn(scene: THREE.Object3D, camera: THREE.Camera, everything?: boolean): void;
  /** 残りの数。 */
  waiting(): number;
}

const isDrawable = (object: THREE.Object3D): object is Drawable =>
  (object as THREE.Mesh).isMesh === true || (object as THREE.Line).isLine === true || (object as THREE.Points).isPoints === true;

/** その物から場面まで、どの親も見えているか。 */
const shownIn = (scene: THREE.Object3D, object: THREE.Object3D) => {
  for (let at: THREE.Object3D | null = object; at?.visible; at = at.parent) if (at === scene) return true;
  return false;
};

const materialsOf = (object: Drawable) => (Array.isArray(object.material) ? object.material : [object.material]);

export function createCabWarm(): CabWarm {
  /** 描いた物と、描いた物の材質（形の持つ頂点の組ごと）。 */
  const drawn = new WeakSet<THREE.Object3D>();
  const known = new WeakMap<THREE.Material, Set<string>>();
  let waiting: Drawable[] = [];
  let scannedAt = -Infinity;
  let usualMs: number | null = null;
  let warmed = false;
  const shownFrustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();

  const aim = (frustum: THREE.Frustum, camera: THREE.Camera) =>
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
  const remember = (object: Drawable) => {
    drawn.add(object);
    const layout = shaderLayoutOf(object);
    for (const material of materialsOf(object)) {
      const layouts = known.get(material);
      if (layouts) layouts.add(layout);
      else known.set(material, new Set([layout]));
    }
  };
  const buildsShader = (object: Drawable) => {
    const layout = shaderLayoutOf(object);
    return materialsOf(object).some((material) => !known.get(material)?.has(layout));
  };
  const place = (object: Drawable) => {
    const instanced = object as THREE.InstancedMesh;
    const holder = instanced.isInstancedMesh ? instanced : object.geometry;
    if (!holder.boundingSphere) holder.computeBoundingSphere();
    sphere.copy(holder.boundingSphere!).applyMatrix4(object.matrixWorld);
  };

  const scan = (scene: THREE.Object3D, shown: THREE.Camera, coming: readonly THREE.Camera[]) => {
    shown.updateMatrixWorld();
    aim(shownFrustum, shown);
    const frustums = coming.map((camera) => aim(new THREE.Frustum(), camera));
    const found: Array<{ object: Drawable; view: number; distance: number }> = [];
    scene.traverseVisible((object) => {
      if (!isDrawable(object) || drawn.has(object) || !object.layers.test(shown.layers)) return;
      if (object.frustumCulled) {
        place(object);
        if (!shownFrustum.intersectsSphere(sphere)) {
          const view = frustums.findIndex((frustum) => frustum.intersectsSphere(sphere));
          if (view >= 0) found.push({ object, view, distance: sphere.distanceToPoint(coming[view].position) });
          return;
        }
      }
      remember(object); // いま描いている
    });
    waiting = found.sort((a, b) => a.view - b.view || a.distance - b.distance).map(({ object }) => object);
  };

  return {
    next(scene, shown, coming, shadowed, nowMs, lastRenderMs, rush) {
      const hurried = rush !== undefined;
      if (hurried) warmed = false;
      else if (warmed) {
        warmed = false;
        if (usualMs !== null && lastRenderMs - usualMs > COSTLY_MS) return null;
      } else usualMs = usualMs === null ? lastRenderMs : usualMs * 0.8 + lastRenderMs * 0.2;
      if (!waiting.length && (hurried || nowMs - scannedAt >= SCAN_INTERVAL_MS)) {
        scannedAt = nowMs;
        scan(scene, shown, coming);
      }
      const batch: Array<{ object: Drawable; mask: number }> = [];
      let shaders = 0;
      while (waiting.length && batch.length < (hurried ? HURRIED_OBJECTS : CHEAP_PER_FRAME)) {
        const costly = buildsShader(waiting[0]);
        if (costly && (hurried ? shaders >= HURRIED_SHADERS : batch.length)) break;
        const object = waiting.shift()!;
        if (!costly && rush?.shadersOnly) continue;
        // 拾ったあとに、組み直しで外れたか隠れた物（年代を替えて眠った街など）は描かない。描いた事にもしない。また見えたら拾い直す。
        if (!object.frustumCulled || object.layers.mask === 0 || !shownIn(scene, object)) continue;
        remember(object);
        batch.push({ object, mask: object.layers.mask });
        object.frustumCulled = false;
        place(object);
        if (!shadowed(sphere)) object.layers.set(VIEW_ONLY_LAYER);
        if (costly) shaders += 1;
        if (costly && !hurried) break;
      }
      if (!batch.length) return null;
      warmed = !hurried;
      return () => {
        for (const { object, mask } of batch) {
          object.frustumCulled = true;
          object.layers.mask = mask;
        }
      };
    },
    markDrawn(scene, camera, everything = false) {
      camera.updateMatrixWorld();
      aim(shownFrustum, camera);
      scene.traverseVisible((object) => {
        if (!isDrawable(object) || drawn.has(object) || !object.layers.test(camera.layers)) return;
        if (!everything && object.frustumCulled) {
          place(object);
          if (!shownFrustum.intersectsSphere(sphere)) return;
        }
        remember(object);
      });
    },
    waiting: () => waiting.length,
  };
}
