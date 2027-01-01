type Fixture = { id: number; status: string; round: string; a: string; b: string };
type Position<T> = { game: T; column: number; row: number };

// The schedule supplies one sport in chronological order. A winner can feed only
// one later match. Use the slot references, never team names or round labels.
export function arrangeBracket<T extends Fixture>(games: T[]) {
  const earlier = new Map<number, T>();
  const feedsNext = new Set<number>();
  const inputs = new Map<number, { source: T; slot: number }[]>();
  for (const game of games) {
    if (game.status === 'cancel') continue;
    const feeders = [];
    for (const [slot, team] of [game.a, game.b].entries()) {
      if (!team.startsWith('@')) continue;
      const source = earlier.get(Number(team.slice(1)));
      if (!source || feedsNext.has(source.id)) continue;
      feeders.push({ source, slot });
      feedsNext.add(source.id);
    }
    if (feeders.length) inputs.set(game.id, feeders);
    earlier.set(game.id, game);
  }

  const nodes: Position<T>[] = [];
  const edges: { from: Position<T>; to: Position<T>; slot: number }[] = [];
  const standalone: T[] = [];
  let rows = 0;
  let columns = 0;
  function place(game: T): Position<T> {
    const children = (inputs.get(game.id) || []).map(({ source, slot }) => ({ from: place(source), slot }));
    // Each leaf occupies a row. A bye stays on its feeder's row, and a match
    // with two feeders sits midway between them, including in uneven draws.
    const row = children.length ? (children[0].from.row + children.at(-1)!.from.row) / 2 : rows++;
    const column = Math.max(0, ...children.map(({ from }) => from.column + 1));
    const node = { game, row, column };
    nodes.push(node);
    columns = Math.max(columns, column + 1);
    for (const child of children) edges.push({ ...child, to: node });
    return node;
  }
  for (const game of games) {
    if (feedsNext.has(game.id)) continue;
    if (inputs.has(game.id)) place(game);
    else standalone.push(game);
  }

  // Entrants with a bye can start in a later round. Align matching rounds only
  // when every winner still moves forward (custom draws may repeat a round).
  const roundColumns = new Map<string, number>();
  for (const { game, column } of nodes) {
    roundColumns.set(game.round, Math.max(column, roundColumns.get(game.round) ?? 0));
  }
  const aligned = (node: Position<T>) => roundColumns.get(node.game.round)!;
  if (edges.every(({ from, to }) => aligned(from) < aligned(to))) {
    for (const node of nodes) node.column = aligned(node);
  }
  return { nodes, edges, rows, columns, standalone };
}
