import { viewport, height } from './map';
const home = { lat: 10.78, lng: 106.7 };
it('centres the destination while GPS is pending', () => {
  expect(viewport(360, home, null).home).toEqual({ left: 180, top: height / 2 });
});
it('keeps both markers visible and places the technician north-east', () => {
  const view = viewport(320, home, { lat: 10.89, lng: 106.82 });
  expect(view.tech.left).toBeGreaterThan(view.home.left);
  expect(view.tech.top).toBeLessThan(view.home.top);
  expect(view.tech.left).toBeLessThan(290);
  expect(view.tech.top).toBeGreaterThan(30);
  expect(view.tiles.length).toBeGreaterThan(0);
});
