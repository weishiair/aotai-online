// Only test a room spawned by this process, using the actual bound port.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const port = Number(process.argv[2] || 19187);
const child = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, MEMORIAL_DB: ':memory:', PORT: String(port) },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});
process.on('exit', () => child.kill());
let started = false;
child.once('message',async ({type,port})=>{
  if(type!=='listening'||!Number.isInteger(port))throw Error('Invalid room');
  started = true;
  for (const test of process.argv.slice(3).length ? process.argv.slice(3) : ['scripts/test-client.mjs']) {
    const p = spawn(process.execPath, [test, String(port)], { stdio: 'inherit' });
    const [code] = await once(p, 'exit');
    if (code !== 0) process.exitCode = 1;
  }
  child.kill();
});
await once(child, 'exit');
if (!started) process.exitCode = 1;
