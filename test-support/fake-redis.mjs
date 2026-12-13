// A tiny Redis for tests, on a local port. It speaks the part of RESP2 that the server's commands use, keeps a little state,
// and can answer a chosen command late. It lets a test stand where a slow real Redis would stand, with no real Redis.
import net from 'node:net';

// Reads complete commands (arrays of bulk strings) from the front of a buffer and returns what is left over.
function parseCommands(buffer) {
  const commands = [];
  let offset = 0;
  while (offset < buffer.length && buffer[offset] === 0x2a) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const count = Number(buffer.toString('latin1', offset + 1, lineEnd));
    let position = lineEnd + 2;
    const args = [];
    let complete = true;
    for (let i = 0; i < count; i += 1) {
      const lengthEnd = buffer.indexOf('\r\n', position);
      if (lengthEnd < 0 || buffer[position] !== 0x24) { complete = false; break; }
      const length = Number(buffer.toString('latin1', position + 1, lengthEnd));
      const start = lengthEnd + 2;
      if (buffer.length < start + length + 2) { complete = false; break; }
      args.push(buffer.subarray(start, start + length));
      position = start + length + 2;
    }
    if (!complete) break;
    commands.push(args);
    offset = position;
  }
  return { commands, rest: buffer.subarray(offset) };
}

const bulk = (value) => (value === undefined ? Buffer.from('$-1\r\n') : Buffer.concat([Buffer.from(`$${value.length}\r\n`), value, Buffer.from('\r\n')]));

// delays: { getdel: 400 } answers GETDEL after 400 ms. state.acquired counts the slots that were taken, and state.slots holds
// the slots that are still held.
export function startFakeRedis({ delays = {} } = {}) {
  const state = { values: new Map(), slots: new Set(), acquired: 0, commands: [] };
  function reply(args) {
    const name = args[0].toString('latin1').toUpperCase();
    const key = args[1]?.toString('latin1');
    state.commands.push(name);
    if (name === 'PING') return Buffer.from('+PONG\r\n');
    if (name === 'SET') { state.values.set(key, args[2]); return Buffer.from('+OK\r\n'); }
    if (name === 'GET' || name === 'GETDEL') {
      const value = state.values.get(key);
      if (name === 'GETDEL') state.values.delete(key);
      return bulk(value);
    }
    if (name === 'ZCOUNT') return Buffer.from(`:${state.slots.size}\r\n`);
    if (name === 'ZREM') return Buffer.from(`:${state.slots.delete(args[2].toString('latin1')) ? 1 : 0}\r\n`);
    if (name === 'EVAL') {
      if (args[1].toString('latin1').includes('INCR')) return Buffer.from('*2\r\n:1\r\n:1\r\n');
      state.slots.add(args[7].toString('latin1')); // EVAL script numkeys key now max ttl token
      state.acquired += 1;
      return Buffer.from(':1\r\n');
    }
    return Buffer.from('+OK\r\n');
  }
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let pending = Buffer.alloc(0);
    let chain = Promise.resolve(); // replies go out in order, as Redis sends them
    socket.on('data', (chunk) => {
      const { commands, rest } = parseCommands(Buffer.concat([pending, chunk]));
      pending = rest;
      for (const args of commands) {
        chain = chain.then(async () => {
          const delay = delays[args[0].toString('latin1').toLowerCase()] ?? 0;
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          if (!socket.destroyed) socket.write(reply(args));
        });
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    state,
    close: () => { sockets.forEach((socket) => socket.destroy()); server.close(); },
  })));
}
