import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('scripts/..');
const source = fs.readFileSync(path.join(root, 'scripts/local-client.mjs'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build-client.mjs'), 'utf8');
const net = fs.readFileSync(path.join(root, 'public/js/net.js'), 'utf8');
assert.match(source, /--server/);
assert.match(source, /public/);
assert.match(build, /copyFileSync/);
assert.match(build, /%~dp0/);
assert.match(build, /139\.155\.98\.188:8787/);
assert.match(net, /AOTAI_SERVER/);
assert.match(net, /URLSearchParams\(location\.search\)/);
assert.match(net, /wss:/);
console.log('PASS local client serves the package and accepts a separate WebSocket endpoint');
