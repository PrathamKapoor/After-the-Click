export function findCopy(store, copy) {
  return store.prepare('SELECT copy FROM inventory WHERE copy = ?').get(copy);
}

export function holdCopy(store, copy) {
  return store.prepare('UPDATE inventory SET held = 1 WHERE copy = ?').run(copy);
}
