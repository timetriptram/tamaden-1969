// 2025年版に、1969年の渋谷駅（玉電ビルの2階のホーム・上屋・車止め・改札・出札・コンコース）と、
// 玉電ビルの外形、東急文化会館を、辺の線だけで描く。電車は2025年版でも1969年の線路を走り、
// 渋谷では2階の高さに浮く。そこに駅とビルがあったことを、面を立てずに見せる。
//
// 形は1969年版と同じ物から取る（createTamadenTerminal・createDomedLandmark を一時の入れ物に
// 組み、要る枝だけを線に直して、残りは捨てる）。別に形を書くと、1969年版を直したときに食い違う。
//
// 玉電ビルの外形は、はじめは描かなかった（2025年の建物と重なって線が増えるだけ、と見た）。
// 2026-11-12 に足した（作者「現代の線画では、玉電ビルは必要」）。電車がなぜ2階の高さに浮くのかは、
// ホームと改札だけでは分からない。描くのは外形（基壇・ホームの階・上の階・北の面の前へ出た段・
// 屋上の棟・看板の箱・時計の台）。2026-11-13 に、線だけから、軌道が中を通る2025年の棟と同じ膜（面・稜線・階の線）に
// 替えた（作者が線だけ・階の線を足す・膜の3つを並べて膜を選んだ）。線だけでは遠くからほとんど
// 見えず、窓の帯を線にすると、2025年の建物の間から途切れた水平線だけが浮いて見えた。膜は
// enclosure veil（modernSightAids.ts）がいつも効かせ、階の線もそこが引く。
// 東急文化会館（今のヒカリエの場所）も同日に足した。本体と屋上の塊とドームの台座だけを描く。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createTamadenTerminal, shibuyaStationStreetY } from "./shibuya1969";
import { createDomedLandmark, type DomedLandmarkAsset } from "../historicalLandmarks.ts";
import { SHIBUYA_TERMINAL } from "../terminalDatum";

// 駅の中で、細かすぎて線にすると網になる物、線路の一部として別に描いている物。
const HALL_SKIP = /rail-fastenings|track-floor|lamps|stop-marker|ad-boards|fence|plank-crossing|openings|checker-floor|edge-strip/;
// 玉電ビルの外形の枝（shibuya1969.ts の名前）。小窓・筒・床の板は線が網になるので入れない。
const TAMADEN_BUILDING_OUTLINE = /^tamaden-building-((podium|tram-hall|upper)(-\d+)?|north-forms|upper-blocks|upper-crown|clock-tower)$/;
// 東急文化会館の外形の枝（historicalLandmarks.ts の名前）。窓の帯・方立・窓・時計は描かない。
const BUNKA_KAIKAN_ID = "shibuya-tokyu-bunka-kaikan";
const DOMED_OUTLINE = /-(body|roof-block-\d+|hip-roof|volume-\d+|dome-drum|dome)$/;
// 辺とみなす面の折れの角度。丸めた角（RoundedBox）や曲面の細かい面を拾わない。
const EDGE_THRESHOLD_DEG = 25;

/** `root` の下の、`keep` に合う名前の面を辺の線にして返す。座標は world。 */
function edgesOf(root: THREE.Object3D, keep: (name: string) => boolean) {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh) return;
    if (!keep(object.name)) return;
    let edges = new THREE.EdgesGeometry(object.geometry, EDGE_THRESHOLD_DEG);
    if (edges.getAttribute("position").count === 0) {
      // ホームの台は角を丸めた箱で、どの折れも閾値より小さく、辺が1本も出ない。
      // 外形の箱の辺で描く。
      edges.dispose();
      object.geometry.computeBoundingBox();
      const box = object.geometry.boundingBox!;
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      const outline = new THREE.BoxGeometry(size.x, size.y, size.z).translate(centre.x, centre.y, centre.z);
      edges = new THREE.EdgesGeometry(outline);
      outline.dispose();
    }
    edges.applyMatrix4(object.matrixWorld);
    parts.push(edges);
  });
  return parts;
}

/**
 * 玉電ビルの外形（基壇・ホームの階・上の階・屋上の棟・看板の箱・時計の台）を1つの面にまとめる。
 * 2025年版で、軌道が中を通る棟（portal）と同じ膜・稜線・階の線で見せるため（modernSightAids.ts の
 * enclosure veil）。座標は world。階は基壇の足元・ホームの階の床・上の階の床から、上は階高ごと。
 */
function tamadenBuildingBody(building: THREE.Object3D) {
  building.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  let podium: THREE.Box3 | null = null;
  let upper: THREE.Box3 | null = null;
  building.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh) return;
    if (!TAMADEN_BUILDING_OUTLINE.test(object.name)) return;
    const g = (object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone()).applyMatrix4(object.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    g.clearGroups();
    parts.push(g);
    // 基壇は線路の帯で分けてある（shibuya1969.ts）。分けた塊をまとめた箱にする。
    if (/^tamaden-building-podium(-\d+)?$/.test(object.name)) {
      const box = new THREE.Box3().setFromObject(object);
      podium = podium ? (podium as THREE.Box3).union(box) : box;
    }
    if (object.name === "tamaden-building-upper") upper = new THREE.Box3().setFromObject(object);
  });
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  if (!geometry || !podium || !upper) return null;
  const p = podium as THREE.Box3;
  const u = upper as THREE.Box3;
  const floorHeightM = p.max.y - p.min.y;
  return { geometry, floors: { heightM: floorHeightM, levelsM: [p.min.y, p.max.y, u.min.y] } };
}

/** 一時の入れ物の形と材質を捨てる。 */
function disposeScratch(scratch: THREE.Object3D) {
  scratch.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const m of materials) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
  });
}

export type TamadenBuildingVeil = (exterior: THREE.Mesh, interior: THREE.Mesh, floors: { heightM: number; levelsM: number[] }) => void;

/**
 * `veilBuilding` を渡すと、玉電ビルを辺の線ではなく、portal の棟と同じ膜で描く（2025年版はこちら）。
 * 膜の材質と稜線・階の線は enclosure veil が受け持つので、ここでは面と殻だけを作って渡す。
 * 渡さなければ、外形を辺の線で描く。
 */
export function createTamadenTerminalGhost(material: THREE.LineBasicMaterial, veilBuilding?: TamadenBuildingVeil) {
  const ghost = new THREE.Group();
  ghost.name = "tamaden-terminal-1969-ghost";
  ghost.userData = { partClass: "ghost-1969", representedYear: 1969 };
  const add = (parts: THREE.BufferGeometry[], name: string) => {
    for (const part of parts) {
      const lines = new THREE.LineSegments(part, material);
      lines.name = name;
      lines.castShadow = false;
      lines.receiveShadow = false;
      lines.renderOrder = 2;
      ghost.add(lines);
    }
  };

  const dummy = new THREE.MeshBasicMaterial();
  const terminal = new THREE.Group();
  createTamadenTerminal(terminal, dummy, dummy, dummy);
  const hall = terminal.getObjectByName("tamaden-terminal-hall");
  if (hall) add(edgesOf(hall, (name) => !HALL_SKIP.test(name)), "tamaden-terminal-1969-ghost-edges");
  const building = terminal.getObjectByName("shibuya-tamaden-terminal-rec2");
  const body = building && veilBuilding ? tamadenBuildingBody(building) : null;
  if (body && veilBuilding) {
    // 外皮（表）と殻（裏）。どちらも膜に替わる前の材質は見せない（veil が常に膜にする）。
    const exterior = new THREE.Mesh(body.geometry, new THREE.MeshStandardMaterial({ color: 0xdfe7ee, side: THREE.FrontSide }));
    exterior.name = "tamaden-building-1969-ghost-veil";
    const interior = new THREE.Mesh(body.geometry, new THREE.MeshStandardMaterial({ color: 0x4a4a47, side: THREE.BackSide }));
    interior.name = "tamaden-building-1969-ghost-veil-interior";
    for (const mesh of [exterior, interior]) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      ghost.add(mesh);
    }
    // 殻は描かない。膜の不透明度0でも、中から見ると画面全体が白く霞んだ（引いた追尾で、カメラが
    // このビルの体積に入る）。いつも膜の棟は中の判定もしないので、殻は登録のための形だけ。
    interior.visible = false;
    veilBuilding(exterior, interior, body.floors);
  } else if (building) {
    add(edgesOf(building, (name) => TAMADEN_BUILDING_OUTLINE.test(name)), "tamaden-building-1969-ghost-edges");
  }
  disposeScratch(terminal);

  const bunka = SHIBUYA_TERMINAL.assets.find((asset) => asset.id === BUNKA_KAIKAN_ID);
  if (bunka) {
    const scratch = new THREE.Group();
    const landmark = createDomedLandmark(scratch, bunka as unknown as DomedLandmarkAsset, shibuyaStationStreetY(), { wall: dummy, band: dummy, dome: dummy });
    add(edgesOf(landmark, (name) => DOMED_OUTLINE.test(name)), "tokyu-bunka-kaikan-1969-ghost-edges");
    disposeScratch(scratch);
  }
  dummy.dispose();
  return ghost;
}
