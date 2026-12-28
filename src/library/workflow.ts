import { digest, schedules } from '../contracts.ts';
import type { Claim, Manifest } from '../contracts.ts';

const workflow = 'library-reservation';
const retryWindow = 60_000;
const text = 'After a timeout, retry once with the same request key. There will be exactly one book reservation and at most one pickup notice.';
const phrases = {
  reservation: 'exactly one book reservation',
  pickup: 'at most one pickup notice'
};

export const libraryManifests: Manifest[] = ['Library-L1', 'Library-L2'].map((build, index) => {
  const revision = build + '-1';
  const configuration: Omit<Manifest, 'configDigest'> = {
    schemaVersion: 1, workflow, build, revision, action: 'Reserve library book', retryWindow,
    policy: 'library-runtime-1', fixtures: schedules, checks: [],
    effects: [
      { id: 'reservation', label: 'Book reservations', phrase: phrases.reservation, operator: 'eq', dedupe: 'request' },
      { id: 'pickup', label: 'Pickup notices', phrase: phrases.pickup, operator: 'lte', dedupe: index ? 'attempt' : 'request' }
    ],
    components: [
      { id: 'reservation-route', source: { file: 'src/library/http.ts', symbol: 'createLibraryApp', revision } },
      { id: 'lending', source: { file: 'src/library/lending.ts', symbol: 'LibraryReservation.submit', revision } },
      { id: 'reservation', source: { file: 'src/library/storage.ts', symbol: 'reserveCopy', revision } },
      { id: 'pickup', source: { file: 'src/library/storage.ts', symbol: 'enqueuePickup', revision } }
    ],
    edges: [
      { from: 'reservation-route', to: 'lending' },
      { from: 'lending', to: 'reservation' },
      { from: 'lending', to: 'pickup' }
    ]
  };
  return { ...configuration, configDigest: digest(configuration) };
});

export const libraryClaim: Claim = {
  schemaVersion: 1, id: 'library-clause-fixture-1', guide: 'LIB-GUIDE-01', revision: 1, text,
  audience: 'reader', trigger: 'timeout', retryCount: 1, retryWindow,
  constraints: 'Same item and request key', boundary: 'both attempts terminal with complete SQLite readback',
  clauses: libraryManifests[0].effects.map(effect => {
    const start = text.indexOf(effect.phrase);
    return { effect: effect.id, text: effect.phrase, start, end: start + effect.phrase.length,
      operator: effect.operator, value: 1, unit: 'durable records' };
  }),
  workflow, reviewer: 'internal fixture', confirmedAt: 0, requiredSchedules: [...schedules]
};
