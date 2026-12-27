// How much a model can hold and how much of it a conversation fills, so that a handover note fits.
const MOST = 200;

/** Notes both after a turn. `rooms` holds the window per agent and model, `filled` the tokens per conversation, the latest last. */
export function measured({ rooms = {}, filled = {} }, { agent, model, id, used, size }) {
  const { [id]: _, ...others } = filled;
  return {
    rooms: size > 0 ? { ...rooms, [`${agent}|${model}`]: size } : rooms,
    filled: used > 0 ? Object.fromEntries([...Object.entries(others), [id, used]].slice(-MOST)) : others,
  };
}
/** What is known before a message is sent; null for a window nobody reported yet. */
export const roomOf = ({ rooms = {}, filled = {} }, { agent, model, id }) => ({ window: rooms[`${agent}|${model}`] ?? null, used: filled[id] ?? 0 });
