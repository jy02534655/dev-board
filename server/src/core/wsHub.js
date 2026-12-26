// core/wsHub.js — WebSocket 广播（收件箱自动回填：agent 回写 done 后推送给前端）
import { WebSocketServer } from 'ws';

let wss = null;

export function initWs(server) {
  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (socket) => {
    socket.send(JSON.stringify({ type: 'connected' }));
  });
}

export function broadcast(payload) {
  if (!wss) return;
  const data = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}
