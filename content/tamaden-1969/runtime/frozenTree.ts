// 組み上がった物（場面の木）を、丸ごとデータにして配るための入れ物。
//
// 電車は、寸法の表と式から組み立てる。Mac で約3.4秒、スマホではその数倍かかり、組み立ての途中に数 GB の
// 使い捨ての値を作っていた（2026-12-27）。結果はいつも同じなので、組んで間引いた後の姿を build の前に
// 書き出しておき（scripts/bake-train.mjs）、開いた人の端末では読み戻すだけにする。
//
// 入れるのは、物の親子・置き方・印・材質の数・形・userData（ほかの物を指す参照も）。関数は入れられないので、
// 持っていたら書き出しで止める。絵は、描く手順の名前と引数だけを入れ、読み戻すときに端末で描く
// （`withRecipe`）。端末ごとに違う anisotropy は、書き出しのときの印を端末の値に読み替える。
import * as THREE from "three";
import { freeArray, markSoleArrays } from "./arrayMemory.ts";
import { packArrays, unpackArrays, type PackedArraySpec } from "./packedMesh.ts";

/** 位置の細かさ [段/m]。約 0.03 mm。同じ段に丸めるので、触れ合う面どうしはずれない。 */
export const POSITION_STEPS_PER_M = 2 ** 15;
const NORMAL_STEPS = 32767;
const UNIT_STEPS = 65535;
const stepsOf = (name: string) => (name === "position" ? POSITION_STEPS_PER_M : name === "normal" ? NORMAL_STEPS : UNIT_STEPS);

/** 絵・材質を作る手順。`args` は JSON にできる値だけ。 */
export type Recipe = readonly [id: string, ...args: unknown[]];
export type RecipeBook = Readonly<Record<string, (...args: never[]) => THREE.Texture | THREE.Material>>;

/** この絵（材質）は、`recipe` で作り直せる、という印を付ける。材質に付けるのは、写真があとから届く物。 */
export function withRecipe<T extends THREE.Texture | THREE.Material>(item: T, ...recipe: Recipe): T {
  item.userData.recipe = recipe;
  return item;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type MaterialSpec = { type: string; recipe?: Recipe; props: Record<string, Json>; userData?: Json };
type GeometrySpec = { vertices: number; index?: number; expanded?: number; attributes: [name: string, itemSize: number][]; userData?: Json; sphere?: number[] };
type NodeSpec = { type: string; name?: string; parent: number; props?: Record<string, Json>; geometry?: number; material?: number; instances?: number[]; userData?: Json };
export interface FrozenTree {
  textures: { recipe: Recipe; props: Record<string, Json> }[];
  materials: MaterialSpec[];
  geometries: GeometrySpec[];
  nodes: NodeSpec[];
  arrays: PackedArraySpec[];
}

const MATERIAL_TYPES = { MeshBasicMaterial: THREE.MeshBasicMaterial, MeshStandardMaterial: THREE.MeshStandardMaterial, MeshPhysicalMaterial: THREE.MeshPhysicalMaterial } as const;
const NODE_TYPES = { Object3D: THREE.Object3D, Group: THREE.Group } as const;
const SKIPPED_MATERIAL_KEYS = new Set(["uuid", "version", "userData", "type", "_listeners"]);
/** 絵の側の設定。中身（画素）は手順が作る。 */
const TEXTURE_KEYS = ["wrapS", "wrapT", "magFilter", "minFilter", "channel", "rotation", "colorSpace"] as const;
/** 物の持ち物のうち、書き出す（か、読み戻すと同じになる）物。ほかの持ち物が既定と違っていたら、書き落としなので止める。 */
const KNOWN_NODE_KEYS = new Set([
  "uuid", "name", "type", "parent", "children", "up", "position", "rotation", "quaternion", "scale", "modelViewMatrix", "normalMatrix", "matrix", "matrixWorld",
  "matrixWorldNeedsUpdate", "layers", "userData", "geometry", "material", "count", "instanceMatrix", "previousInstanceMatrix", "boundingBox", "boundingSphere",
  "visible", "castShadow", "receiveShadow", "frustumCulled", "renderOrder", "matrixAutoUpdate",
]);
const NODE_KEYS = ["visible", "castShadow", "receiveShadow", "frustumCulled", "renderOrder", "matrixAutoUpdate"] as const;

const PLAIN = [Object.prototype, null];
const isPlain = (value: object) => PLAIN.includes(Object.getPrototypeOf(value) as object | null);

// ---- 書き出す ----

/** `root` の下を書き出す。`anisotropy` は、組み立てに渡した印の値（端末の値に読み替える所を見分ける）。 */
export function freezeTree(root: THREE.Object3D, anisotropy: number): { tree: FrozenTree; bytes: Uint8Array } {
  const nodes: THREE.Object3D[] = [];
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  const indexIn = <T>(list: T[], item: T) => {
    const at = list.indexOf(item);
    return at >= 0 ? at : list.push(item) - 1;
  };
  /** 形を整数の段に直し、同じ頂点を1度だけにする。中身が同じ形は、1つを使い回す（前後の車体で同じ部品など）。 */
  const shapes: { geometry: THREE.BufferGeometry; entries: [string, THREE.BufferAttribute][]; steps: Int32Array[]; kept: number[]; order: number[] }[] = [];
  const shapeOf = new Map<THREE.BufferGeometry, number>();
  const written = new Map<string, number>();
  const shapeIndex = (geometry: THREE.BufferGeometry): number => {
    const known = shapeOf.get(geometry);
    if (known !== undefined) return known;
    const where = geometry.name || "形";
    if (Object.keys(geometry.morphAttributes).length > 0 || geometry.drawRange.count !== Infinity) throw new Error(`${where}：変形・描く範囲は書き出せない`);
    const entries = Object.entries(geometry.attributes) as [string, THREE.BufferAttribute][];
    const steps = entries.map(([name, { array, normalized }]) => {
      if (!(array instanceof Float32Array) || normalized) throw new Error(`${where}.${name}：32 bit の浮動小数でない`);
      const step = stepsOf(name);
      return Int32Array.from(array, (value) => Math.round(value * step));
    });
    const { count } = geometry.attributes.position;
    // 面の組（groups、箱や筒に three が付ける）は、材質が1つの mesh では描き方に関わらないので書かない。
    // 頂点を共有しない形は、同じ頂点を1度だけ書く。共有する形は、並びを番号で指す物があるので、そのまま。
    const kept: number[] = [];
    const order: number[] = [];
    if (geometry.index) {
      for (let i = 0; i < count; i += 1) kept.push(i);
      for (const vertex of geometry.index.array) order.push(vertex);
    } else {
      const seen = new Map<string, number>();
      for (let i = 0; i < count; i += 1) {
        const key = entries.map(([, { itemSize }], lane) => steps[lane].subarray(i * itemSize, (i + 1) * itemSize).join()).join("|");
        let vertex = seen.get(key);
        if (vertex === undefined) {
          vertex = kept.push(i) - 1;
          seen.set(key, vertex);
        }
        order.push(vertex);
      }
    }
    // 走っている間に書き換える物などの、印（userData）のある形は、中身が同じでも別々のまま。
    let at: number | undefined;
    if (Object.keys(geometry.userData).length === 0) {
      const print = [entries.map(([name, { itemSize }]) => `${name}${itemSize}`), Boolean(geometry.index), order, ...steps].map((part) => part.toString()).join("|");
      at = written.get(print);
      if (at === undefined) written.set(print, shapes.length);
    }
    at ??= shapes.push({ geometry, entries, steps, kept, order }) - 1;
    shapeOf.set(geometry, at);
    return at;
  };
  root.traverse((node) => nodes.push(node));
  const nodeIndex = new Map(nodes.map((node, index) => [node, index]));

  const encode = (value: unknown, where: string): Json => {
    if (value === null || typeof value === "boolean" || typeof value === "string") return value as Json;
    if (typeof value === "number") {
      if (value === Infinity) return { $infinity: true };
      if (!Number.isFinite(value)) throw new Error(`${where}：JSON にできない数 ${value}`);
      return value;
    }
    if (typeof value !== "object") throw new Error(`${where}：${typeof value} は書き出せない`);
    if (Array.isArray(value)) return value.map((item, index) => encode(item, `${where}[${index}]`));
    if (value instanceof THREE.Color) return { $color: value.toArray() };
    if (value instanceof THREE.Vector2) return { $v2: value.toArray() };
    if (value instanceof THREE.Vector3) return { $v3: value.toArray() };
    if (value instanceof THREE.Euler) return { $euler: value.toArray() as Json };
    if (value instanceof THREE.Matrix4) return { $m4: value.toArray() as Json };
    if (value instanceof THREE.Box3) return { $box3: [...value.min.toArray(), ...value.max.toArray()] };
    if (value instanceof THREE.Texture) return { $texture: indexIn(textures, value) };
    if (value instanceof THREE.Material) return { $material: indexIn(materials, value) };
    if (value instanceof THREE.BufferGeometry) return { $geometry: shapeIndex(value) };
    if (value instanceof THREE.Object3D) {
      const at = nodeIndex.get(value);
      if (at === undefined) throw new Error(`${where}：木の外の物 ${value.name} を指している`);
      return { $node: at };
    }
    if (!isPlain(value)) throw new Error(`${where}：${value.constructor.name} は書き出せない`);
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, encode(item, `${where}.${key}`)]));
  };
  const userDataOf = (item: { userData: Record<string, unknown> }, where: string) => {
    const { recipe: _recipe, ...rest } = item.userData;
    return Object.keys(rest).length > 0 ? { userData: encode(rest, `${where}.userData`) } : {};
  };

  const nodeSpecs = nodes.map((node): NodeSpec => {
    const mesh = node as THREE.Mesh;
    const where = node.name || node.type;
    if (!(node.type in NODE_TYPES) && !(node.constructor === THREE.Mesh || node.constructor === THREE.InstancedMesh)) throw new Error(`${where}：${node.type} は書き出せない`);
    const plain = new THREE.Object3D();
    const blank = (mesh.isMesh ? new THREE.Mesh() : plain) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(node)) {
      if (!KNOWN_NODE_KEYS.has(key) && !key.startsWith("is") && value !== null && JSON.stringify(value) !== JSON.stringify(blank[key])) throw new Error(`${where}.${key}：書き出し方を決めていない`);
    }
    const props: Record<string, Json> = {};
    for (const key of NODE_KEYS) if (node[key] !== plain[key]) props[key] = node[key];
    if (node.layers.mask !== plain.layers.mask) props.layers = node.layers.mask;
    if (!node.position.equals(plain.position)) props.position = node.position.toArray();
    if (!node.quaternion.equals(plain.quaternion)) props.rotation = node.rotation.toArray() as Json;
    if (!node.scale.equals(plain.scale)) props.scale = node.scale.toArray();
    if (!node.matrixAutoUpdate) props.matrix = node.matrix.toArray() as Json;
    if (mesh.isMesh && Array.isArray(mesh.material)) throw new Error(`${where}：材質が複数ある`);
    const instanced = node as THREE.InstancedMesh;
    return {
      type: node.type === "Mesh" ? (instanced.isInstancedMesh ? "InstancedMesh" : "Mesh") : node.type,
      ...(node.name ? { name: node.name } : {}),
      parent: node === root ? -1 : nodeIndex.get(node.parent!)!,
      ...(Object.keys(props).length > 0 ? { props } : {}),
      ...(mesh.isMesh ? { geometry: shapeIndex(mesh.geometry), material: indexIn(materials, mesh.material as THREE.Material) } : {}),
      ...(instanced.isInstancedMesh ? { instances: Array.from(instanced.instanceMatrix.array) } : {}),
      ...userDataOf(node, where),
    };
  });

  // userData から指しているだけの材質・形も、上の indexIn で並びに加わっている。
  const materialSpecs: MaterialSpec[] = [];
  for (let i = 0; i < materials.length; i += 1) {
    const material = materials[i];
    const { type } = material;
    const where = material.name || type;
    if (!(type in MATERIAL_TYPES)) throw new Error(`${where}：${type} は書き出せない`);
    const recipe = material.userData.recipe as Recipe | undefined;
    const plain = new MATERIAL_TYPES[type as keyof typeof MATERIAL_TYPES]() as unknown as Record<string, unknown>;
    const props: Record<string, Json> = {};
    for (const [key, value] of Object.entries(material)) {
      if (SKIPPED_MATERIAL_KEYS.has(key) || value === undefined) continue;
      // 手順で作る材質の絵は、手順が付ける。
      if (recipe && value instanceof THREE.Texture) continue;
      if (typeof value === "function") throw new Error(`${where}.${key}：関数は書き出せない`);
      const encoded = encode(value, `${where}.${key}`);
      if (value instanceof THREE.Texture || JSON.stringify(encoded) !== JSON.stringify(encode(plain[key] ?? null, key))) props[key] = encoded;
    }
    materialSpecs.push({ type, ...(recipe ? { recipe } : {}), props, ...userDataOf(material, where) });
  }
  const textureSpecs = textures.map((texture) => {
    const recipe = texture.userData.recipe as Recipe | undefined;
    if (!recipe) throw new Error("手順の無い絵がある（withRecipe を付ける）");
    const plain = new THREE.Texture();
    const props: Record<string, Json> = {};
    for (const key of TEXTURE_KEYS) if (texture[key] !== plain[key]) props[key] = texture[key];
    if (!texture.repeat.equals(plain.repeat)) props.repeat = texture.repeat.toArray();
    if (!texture.offset.equals(plain.offset)) props.offset = texture.offset.toArray();
    // 組み立てに渡した印と同じなら、端末の値に読み替える。
    if (texture.anisotropy === anisotropy) props.anisotropy = "device";
    else if (texture.anisotropy !== plain.anisotropy) props.anisotropy = texture.anisotropy;
    return { recipe, props };
  });

  const pools = new Map<string, { values: number[]; stride: number }>();
  const pool = (name: string, stride: number) => {
    const found = pools.get(name) ?? { values: [], stride };
    if (found.stride !== stride) throw new Error(`${name} の幅が形ごとに違う`);
    pools.set(name, found);
    return found.values;
  };
  const geometrySpecs = shapes.map(({ geometry, entries, steps, kept, order }): GeometrySpec => {
    entries.forEach(([name, { itemSize }], lane) => {
      const values = pool(name, itemSize);
      for (const vertex of kept) for (let k = 0; k < itemSize; k += 1) values.push(steps[lane][vertex * itemSize + k]);
    });
    // 頂点の番号は、それまでに出た番号の次からの戻りで書く。初めて出る頂点は 0 になる。
    let next = 0;
    const turns = pool("index", 1);
    for (const vertex of order) {
      turns.push(next - vertex);
      if (vertex >= next) next = vertex + 1;
    }
    return {
      vertices: kept.length,
      ...(geometry.index ? { index: order.length } : { expanded: order.length }),
      attributes: entries.map(([name, { itemSize }]) => [name, itemSize]),
      ...(Object.keys(geometry.userData).length > 0 ? { userData: encode(geometry.userData, `${geometry.name || "形"}.userData`) } : {}),
      // 針のように、動く分だけ広げた囲みを残す。ほかは読み戻してから出す。
      ...(geometry.boundingSphere ? { sphere: [...geometry.boundingSphere.center.toArray(), geometry.boundingSphere.radius] } : {}),
    };
  });
  const arrays = [...pools].map(([name, { values, stride }]): PackedArraySpec => [name, values.length, stride]);
  return {
    tree: { textures: textureSpecs, materials: materialSpecs, geometries: geometrySpecs, nodes: nodeSpecs, arrays },
    bytes: packArrays([...pools.values()]),
  };
}

// ---- 1つのファイルに ----

/** 並べ方：目録（JSON）の長さ・目録・形の配列。gzip は書く側（scripts/bake-train.mjs）で掛ける。 */
export function joinTree({ tree, bytes }: { tree: FrozenTree; bytes: Uint8Array }): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(tree));
  const file = new Uint8Array(4 + text.length + bytes.length);
  new DataView(file.buffer).setUint32(0, text.length, true);
  file.set(text, 4);
  file.set(bytes, 4 + text.length);
  return file;
}

export function splitTree(file: Uint8Array): { tree: FrozenTree; bytes: Uint8Array } {
  const length = new DataView(file.buffer, file.byteOffset).getUint32(0, true);
  return { tree: JSON.parse(new TextDecoder().decode(file.subarray(4, 4 + length))) as FrozenTree, bytes: file.subarray(4 + length) };
}

// ---- 読み戻す ----

export function thawTree(tree: FrozenTree, bytes: Uint8Array, recipes: RecipeBook, anisotropy: number): THREE.Object3D {
  const make = <T>([id, ...args]: Recipe): T => {
    const recipe = recipes[id];
    if (!recipe) throw new Error(`知らない手順：${id}`);
    return recipe(...(args as never[])) as T;
  };
  const pools = unpackArrays(bytes, tree.arrays);
  const cursors: Record<string, number> = Object.fromEntries(tree.arrays.map(([name]) => [name, 0]));
  const geometries: THREE.BufferGeometry[] = [];
  for (const spec of tree.geometries) {
    const geometry = new THREE.BufferGeometry();
    const total = spec.index ?? spec.expanded!;
    const turns = pools.index;
    const order = new Uint32Array(total);
    let next = 0;
    for (let i = 0, at = cursors.index; i < total; i += 1, at += 1) {
      const vertex = next - turns[at];
      order[i] = vertex;
      if (vertex >= next) next = vertex + 1;
    }
    cursors.index += total;
    for (const [name, itemSize] of spec.attributes) {
      const source = pools[name];
      const from = cursors[name];
      const step = stepsOf(name);
      const count = spec.index === undefined ? total : spec.vertices;
      const array = new Float32Array(count * itemSize);
      for (let i = 0; i < count; i += 1) {
        const vertex = from + (spec.index === undefined ? order[i] : i) * itemSize;
        for (let k = 0; k < itemSize; k += 1) array[i * itemSize + k] = source[vertex + k] / step;
      }
      cursors[name] += spec.vertices * itemSize;
      geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
    }
    if (spec.index !== undefined) geometry.setIndex(new THREE.BufferAttribute(spec.vertices > 65535 ? order : Uint16Array.from(order), 1));
    if (spec.sphere) geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(spec.sphere), spec.sphere[3]);
    markSoleArrays(geometry);
    geometries.push(geometry);
  }
  Object.values(pools).forEach(freeArray);

  const textures = tree.textures.map(({ recipe, props }) => {
    const texture = make<THREE.Texture>(recipe);
    const { repeat, offset, anisotropy: level, ...plain } = props;
    Object.assign(texture, plain);
    if (repeat) texture.repeat.fromArray(repeat as number[]);
    if (offset) texture.offset.fromArray(offset as number[]);
    if (level !== undefined) texture.anisotropy = level === "device" ? anisotropy : level as number;
    return texture;
  });
  const materials: THREE.Material[] = [];
  const nodes: THREE.Object3D[] = [];
  const decode = (value: Json): unknown => {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(decode);
    const [[tag, content] = ["", null], ...more] = Object.entries(value);
    if (more.length === 0) {
      const numbers = content as number[];
      if (tag === "$infinity") return Infinity;
      if (tag === "$color") return new THREE.Color().fromArray(numbers);
      if (tag === "$v2") return new THREE.Vector2().fromArray(numbers);
      if (tag === "$v3") return new THREE.Vector3().fromArray(numbers);
      if (tag === "$euler") return new THREE.Euler().fromArray(content as [number, number, number, THREE.EulerOrder]);
      if (tag === "$m4") return new THREE.Matrix4().fromArray(numbers);
      if (tag === "$box3") return new THREE.Box3(new THREE.Vector3().fromArray(numbers), new THREE.Vector3().fromArray(numbers, 3));
      if (tag === "$texture") return textures[content as number];
      if (tag === "$material") return materials[content as number];
      if (tag === "$geometry") return geometries[content as number];
      if (tag === "$node") return nodes[content as number];
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  };
  for (const spec of tree.materials) {
    const material = spec.recipe ? make<THREE.Material>(spec.recipe) : new MATERIAL_TYPES[spec.type as keyof typeof MATERIAL_TYPES]();
    for (const [key, value] of Object.entries(spec.props)) (material as unknown as Record<string, unknown>)[key] = decode(value);
    materials.push(material);
  }
  for (const spec of tree.nodes) {
    const node = spec.type === "InstancedMesh" ? new THREE.InstancedMesh(geometries[spec.geometry!], materials[spec.material!], spec.instances!.length / 16)
      : spec.type === "Mesh" ? new THREE.Mesh(geometries[spec.geometry!], materials[spec.material!])
        : new NODE_TYPES[spec.type as keyof typeof NODE_TYPES]();
    if (spec.instances) (node as THREE.InstancedMesh).instanceMatrix.array.set(spec.instances);
    node.name = spec.name ?? "";
    const { layers, position, rotation, scale, matrix, ...plain } = spec.props ?? {};
    Object.assign(node, plain);
    if (layers !== undefined) node.layers.mask = layers as number;
    if (position) node.position.fromArray(position as number[]);
    if (rotation) node.rotation.fromArray(rotation as [number, number, number, THREE.EulerOrder]);
    if (scale) node.scale.fromArray(scale as number[]);
    if (matrix) node.matrix.fromArray(matrix as number[]);
    nodes.push(node);
    if (spec.parent >= 0) nodes[spec.parent].add(node);
  }
  // userData は、互いを指すことがあるので、全部できてから入れる。
  const restore = (specs: readonly { userData?: Json }[], items: readonly { userData: Record<string, unknown> }[]) =>
    specs.forEach((spec, index) => { if (spec.userData) Object.assign(items[index].userData, decode(spec.userData)); });
  restore(tree.materials, materials);
  restore(tree.geometries, geometries);
  restore(tree.nodes, nodes);
  return nodes[0];
}
