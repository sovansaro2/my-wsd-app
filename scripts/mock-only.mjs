// No inherited cloud credentials. Only ephemeral loopback HTTP is allowed.
import net from 'node:net';
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const arg = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof arg === 'object' ? arg.host : args[1];
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('External connection blocked');
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, ...args) {
  if (port === 0 && typeof args[0] !== 'string') args.unshift('127.0.0.1');
  return listen.call(this, port, ...args);
};
