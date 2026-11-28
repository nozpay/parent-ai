import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '..', '..', '..', '.env') });

console.log(`
╔═══════════════════════════════════════════════════╗
║        Parent AI - WhatsApp Listener              ║
╠═══════════════════════════════════════════════════╣
║  Connecting to WhatsApp...                        ║
║  First time? Scan the QR code with your phone.   ║
╚═══════════════════════════════════════════════════╝
`);

let currentSock: any = null;

// Lightweight HTTP server to trigger on-demand sync from API or CLI
const server = http.createServer(async (req, res) => {
  if (req.url === '/sync' || req.url === '/refresh') {
    if (currentSock) {
      try {
        const { requestHistoryForTrackedGroups } = await import('./listener.js');
        await requestHistoryForTrackedGroups(currentSock);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', message: 'History sync requested' }));
        return;
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', error: String(err) }));
        return;
      }
    } else {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', message: 'WhatsApp socket not connected' }));
      return;
    }
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', connected: !!currentSock }));
});

server.listen(3034, '127.0.0.1', () => {
  console.log('Listener control server running on http://127.0.0.1:3034');
});

async function main() {
  const { connectToWhatsApp } = await import('./connection.js');
  const { setupMessageListener, syncAllGroups, requestHistoryForTrackedGroups } = await import('./listener.js');

  try {
    await connectToWhatsApp({
      onSocketCreated: (sock) => {
        setupMessageListener(sock);
      },
      onConnected: async (sock) => {
        currentSock = sock;
        await syncAllGroups(sock);
        console.log('\nReady! Messages from tracked groups will be stored.\n');
        // Request history for tracked groups on connect
        await requestHistoryForTrackedGroups(sock);
      },
      onDisconnected: (reason) => {
        currentSock = null;
        console.log(`Disconnection reason: ${reason}`);
      },
    });
  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  }
}

main();
