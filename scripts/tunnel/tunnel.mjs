// HC-14: public HTTPS URLs for the API and payment-sandbox so a real phone can reach the dev machine.
// Run: pnpm tunnel (needs cloudflared). Guide: scripts/tunnel/README.md
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const TARGETS = [
  { name: 'API', port: 4000 },
  { name: 'payment-sandbox', port: 4100 },
];
// Random hostnames always contain "-", which skips api.trycloudflare.com in cloudflared's errors.
const QUICK_TUNNEL_URL = /https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com/;

const urls = {};
const children = [];
let stopping = false;

function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) child.kill();
}

function printResult() {
  process.stdout.write(`
API             ${urls.API}
payment-sandbox ${urls['payment-sandbox']}

mobile/.env.local:
EXPO_PUBLIC_API_URL=${urls.API}/api/v1

backend/.env (sửa xong thì khởi động lại API):
VNPAY_PAYMENT_URL=${urls['payment-sandbox']}/paymentv2/vpcpay.html

Giữ cửa sổ này mở. Nhấn Ctrl+C để đóng tunnel.
`);
}

process.stdout.write('Đang mở tunnel...\n');

for (const { name, port } of TARGETS) {
  // 127.0.0.1, not localhost: both services listen on IPv4 only.
  const child = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);

  const log = [];
  createInterface({ input: child.stderr }).on('line', (line) => {
    if (urls[name]) return;
    log.push(line);
    const url = QUICK_TUNNEL_URL.exec(line)?.[0];
    if (!url) return;
    urls[name] = url;
    if (Object.keys(urls).length === TARGETS.length) printResult();
  });

  child.on('error', (error) => {
    if (stopping) return;
    process.stderr.write(
      error.code === 'ENOENT'
        ? 'Không tìm thấy cloudflared. Cài theo scripts/tunnel/README.md rồi mở terminal mới.\n'
        : `${error.message}\n`,
    );
    stop(1);
  });
  child.on('close', (code) => {
    if (stopping) return;
    process.stderr.write(`Tunnel ${name} đã dừng (mã ${code}).\n${log.slice(-15).join('\n')}\n`);
    stop(1);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
