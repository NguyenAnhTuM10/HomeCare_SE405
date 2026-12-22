import { simulateRoute } from './simulate-route';
import { AppException } from '../src/common/http/app.exception';

const [bookingId, ...coords] = process.argv.slice(2);
const points = coords.map((value) => {
  const pair = value.split(',');
  if (pair.length !== 2 || pair.some((s) => !s.trim())) return null;
  return { lat: Number(pair[0]), lng: Number(pair[1]) };
});
simulateRoute({ bookingId, points }, process.env.DEMO_TOKEN ?? '', Number(process.env.PORT ?? 4000))
  .then((status) => {
    if (status !== 'ARRIVED') {
      console.error('Hết lộ trình trước khi xác nhận đến nơi.');
      process.exitCode = 1;
    }
  })
  .catch((error: unknown) => {
    console.error(
      error instanceof AppException ? error.message : 'Kiểm tra kết nối và phản hồi API.',
    );
    process.exitCode = 1;
  });
