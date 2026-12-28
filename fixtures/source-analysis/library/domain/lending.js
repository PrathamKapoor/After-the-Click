import { findCopy, holdCopy } from './copies.js';

export async function requestLoan(store, dispatch, copy) {
  const existing = await findCopy(store, copy);
  if (!existing) return { available: false };
  await holdCopy(store, copy);
  await dispatch.enqueue('prepare-lending-slip', { copy });
  return { available: true };
}
