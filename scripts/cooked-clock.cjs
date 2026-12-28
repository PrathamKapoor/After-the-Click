const fixed = 1797401580000;
const net = require('node:net');
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object'
    ? first.host ?? first.hostname
    : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Cooked test harness only permits loopback connections');
  }
  return originalConnect.apply(this, args);
};
Date.now = () => fixed;
