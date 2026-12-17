import { distanceKm, score, rank, type Candidate } from './index';
const target = { lat: 0, lng: 0 };
const base: Candidate = {
  userId: 'b',
  rating: 5,
  experienceYears: 5,
  load: 0,
  offers: 4,
  accepted: 4,
  drops: 0,
  location: target,
};
it('measures great-circle distance in km', () => {
  expect(distanceKm(target, { lat: 0, lng: 1 })).toBeCloseTo(111.195, 2);
});
it.each([
  { rating: 4 },
  { location: null },
  { location: { lat: 1, lng: 0 } },
  { experienceYears: 1 },
  { load: 1 },
  { accepted: 2 },
  { drops: 1 },
])('penalizes %j', (change) => {
  expect(score({ ...base, ...change }, target)).toBeLessThan(score(base, target));
});
it('breaks ties by ID and gives a verified preference priority', () => {
  const a = { ...base, userId: 'a' };
  expect(rank([base, a], target, null)[0]?.id).toBe('a');
  expect(rank([base, { ...a, location: null }], target, 'a')[0]?.id).toBe('a');
});
