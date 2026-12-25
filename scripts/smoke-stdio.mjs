#!/usr/bin/env node
// stdio smoke test for the built server (dist/index.js).
// Sends initialize + tools/list and fails if stdout carries anything but JSON-RPC,
// or if the tool list is empty. No database is needed: the server starts without one.
// Usage: npm run build && node scripts/smoke-stdio.mjs
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const TIMEOUT_MS = 20_000;

const child = spawn(process.execPath, [entry], {
    // An unreachable port keeps the startup DB check short and offline.
    env: { ...process.env, MCP_TRANSPORT: 'stdio', DB_HOST: '127.0.0.1', DB_PORT: '1', DB_CONNECTION_TIMEOUT_MS: '1000' },
    stdio: ['pipe', 'pipe', 'inherit'],
});

const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
let buffer = '';
let done = false;

function finish(code, message) {
    if (done) return;
    done = true;
    console.error(code === 0 ? `smoke-stdio: PASS ${message}` : `smoke-stdio: FAIL ${message}`);
    child.kill();
    process.exitCode = code;
}

const timer = setTimeout(() => finish(1, `no tools/list response within ${TIMEOUT_MS} ms`), TIMEOUT_MS);

child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            clearTimeout(timer);
            return finish(1, `non-JSON line on stdout: ${line.slice(0, 120)}`);
        }
        if (msg.id === 1) {
            send({ jsonrpc: '2.0', method: 'notifications/initialized' });
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
        } else if (msg.id === 2) {
            clearTimeout(timer);
            const count = msg.result?.tools?.length ?? 0;
            return finish(count > 0 ? 0 : 1, `${count} tools, protocol ${initVersion}`);
        }
        if (msg.id === 1) initVersion = msg.result?.protocolVersion;
    }
});

let initVersion = 'unknown';
child.on('exit', (code) => {
    clearTimeout(timer);
    finish(1, `server exited early with code ${code}`);
});

send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke-stdio', version: '0' } },
});
