/** Điểm vào HC-19 khởi động cổng giả lập độc lập cho máy phát triển theo ADR-0003.
 * Nạp biến môi trường rồi giao các request cho lớp HTTP và IPN. */
import { loadConfig } from './config';
import { createSandboxServer } from './http/server';

const LOCAL_HOST = '127.0.0.1';
const config = loadConfig(process.env);
const log = (message: string) => {
  process.stdout.write(`${message}\n`);
};

// Chỉ mở loopback để form thẻ thử và các công tắc demo dùng trên máy phát triển.
const server = createSandboxServer(config, log);
server.listen(config.port, LOCAL_HOST, () => {
  log(`Cổng thanh toán thử HomeCare đang chạy tại http://${LOCAL_HOST}:${config.port}`);
});
