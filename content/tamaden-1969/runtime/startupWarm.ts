// 読み込みの画面を閉じる前に、場面に載っている物を全部1度描く（2026-12-01）。
//
// three は、物が初めて描かれたときにシェーダを組み（TSL の NodeBuilder、1つ十数 ms）、形を GPU へ送る。
// 視野の外の物は描かれないので、走り出して画面に入ったときにそれが起き、開いてから十数秒のあいだ走りが
// つかえていた（2026-11-30）。
//
// `compileAsync` は使えない（revealGate.ts の頭の注：この画は後処理の scene pass の入れ子の描画で描いて
// いて、鍵が合わない）。そこで本番と同じ `composer.render` を、視野の外を省く仕組みを切って1度だけ呼ぶ。
// 影のパスも同じ印を見るので、影を落とす物の影のシェーダも揃う。読み込みの画面の下で描くので、人には見えない。
// 描くのは1コマと決まっているので、遅い端末でも長くかかるだけで、終わらないことは無い。
//
// 揃わない物：`visible` が false の物（使っていない対向の器、LOD の今の段でない形、視点で入れ切りする物）と、
// 読み込んでいないタイル。これらは今までどおり、初めて出るときに組む。
//
// 視野の外まで描くのは「最高画質」だけにする（2026-12-26）。描いた物は、物とパスごとに GPU の小さな
// バッファとシェーダの控えを持ち続ける。iPhone の大きさの Safari（WebKit）では、2つの年代を全部描くと
// ページのメモリの山が約 1.3〜1.4 GB から 1.6〜2.2 GB へ上がった。
import type * as THREE from "three";
import type { DeviceKind } from "./deviceBudget.ts";

type Drawable = THREE.Object3D & { isMesh?: boolean; isLine?: boolean; isPoints?: boolean; isSprite?: boolean };

/** 読み込みの画面の下で、視野の外の物まで描いておくか。メモリの予算なので、端末の種類で決める。 */
export const warmsOffscreen = (kind: DeviceKind): boolean => kind === "pc";

/**
 * 起動の仕上げで、運転席から見える物（cabWarm.ts）のうち、シェーダを組む物だけに絞るか。残りは走りながら描く。
 * 「軽さ優先」は、読み込みのあいだの GPU の確保を少しでも低く保つ（2026-12-29）。
 */
export const warmsShadersOnly = (kind: DeviceKind): boolean => kind === "light";

/** 視野の外を省く印をいったん切る。戻すときは返した関数を呼ぶ。 */
export function drawEverything(root: THREE.Object3D): () => void {
  const culled: THREE.Object3D[] = [];
  root.traverse((object) => {
    const drawable = object as Drawable;
    if (!object.frustumCulled) return;
    if (!(drawable.isMesh || drawable.isLine || drawable.isPoints || drawable.isSprite)) return;
    object.frustumCulled = false;
    culled.push(object);
  });
  return () => {
    for (const object of culled) object.frustumCulled = true;
  };
}
