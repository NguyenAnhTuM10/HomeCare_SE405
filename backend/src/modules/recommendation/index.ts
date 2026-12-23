export { RecommendationModule } from './recommendation.module';
export { RecommendationWorkerModule } from './recommendation-worker.module';
export { RecommendationService } from './service/recommendation.service';
export { ProactiveSuggestionService } from './service/proactive-suggestion.service';
export { WeatherService } from './weather/weather.service';

type Coordinates = { lat: number; lng: number };
export interface Candidate {
  userId: string;
  location: Coordinates | null;
  rating: number;
  experienceYears: number;
  load: number;
  accepted: number;
  offers: number;
  drops: number;
}

export function distanceKm(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function score(c: Candidate, target: Coordinates) {
  const proximity = c.location ? 1 / (1 + distanceKm(c.location, target) / 5) : 0;
  const acceptance = (c.accepted + 1) / (c.offers + 2);
  const retention = 1 - Math.min(1, c.drops / Math.max(1, c.accepted));
  return (
    30 * proximity +
    10 * Math.min(1, c.experienceYears / 10) +
    (20 * c.rating) / 5 +
    15 / (1 + c.load) +
    15 * acceptance +
    10 * retention
  );
}

export function rank(candidates: Candidate[], target: Coordinates, preferred: string | null) {
  return candidates
    .map((c) => ({ id: c.userId, score: score(c, target) }))
    .sort(
      (a, b) =>
        Number(b.id === preferred) - Number(a.id === preferred) ||
        b.score - a.score ||
        a.id.localeCompare(b.id),
    );
}
