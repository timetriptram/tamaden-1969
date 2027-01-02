// 組んだシェーダの中の番号つきの名前を、出てくる順に付け直す（2027-01-02）。
//
// three（r185）は、値の入れ物に通し番号の名前を付ける（`nodeVar24`・`nodeUniform11`・`NodeBuffer_39475`）。番号は、材質の組み方や
// それまでに作った物の数で変わるので、中身が同じシェーダが番号だけ違う別の物になり、GPU が1つずつ組み直していた。付け直すと、
// 同じ字になった物を three が自分で使い回す（Pipelines の programs）。名前は WGSL の中だけで使い、GPU へ渡す順番は変わらない。
type State = { vertexShader: string | null; fragmentShader: string | null };
type Nodes = { _createNodeBuilderState?(builder: unknown): State };

const NUMBERED = /\b((?:VERTEX|NORMAL|POSITION)_)?(nodeVar|nodeUniform|nodeVarying|nodeConst|NodeBuffer_)(\d+)/g;

/** 名前の種類ごとに、初めて出てきた順の番号にする。頭の `VERTEX_` などは、同じ番号の仲間として残す。 */
export function renumberNames(code: string) {
  const numbers = new Map<string, number>();
  const counts = new Map<string, number>();
  return code.replace(NUMBERED, (_, stage: string | undefined, kind: string, digits: string) => {
    const name = kind + digits;
    let number = numbers.get(name);
    if (number === undefined) {
      number = counts.get(kind) ?? 0;
      counts.set(kind, number + 1);
      numbers.set(name, number);
    }
    return `${stage ?? ""}${kind}${number}`;
  });
}

/** WebGPU だけ。WebGL2 の予備は、名前で値の置き場を探すので替えない。 */
export function installStableShaderNames(renderer: unknown) {
  const { _nodes: nodes, backend } = renderer as { _nodes?: Nodes; backend: { isWebGPUBackend?: boolean } };
  if (!backend.isWebGPUBackend || typeof nodes?._createNodeBuilderState !== "function") return;
  const create = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (builder) => {
    const state = create(builder);
    if (state.vertexShader) state.vertexShader = renumberNames(state.vertexShader);
    if (state.fragmentShader) state.fragmentShader = renumberNames(state.fragmentShader);
    return state;
  };
}
