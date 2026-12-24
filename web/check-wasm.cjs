const assert = require('node:assert/strict');
const bytes = require('node:fs').readFileSync(__dirname+'/catalog.wasm');
const moduleBytes = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(moduleBytes),[]);
const wasm = new WebAssembly.Instance(moduleBytes).exports;
const buf = new Uint8Array(wasm.memory.buffer,wasm.buffer(),4096);
const t = Buffer.from('Étude 01'), q = Buffer.from('étude');
buf.set(t);
buf.set(q,t.length);
assert.equal(wasm.matches(t.length,q.length),1);
// Rust can grow linear memory during a query, invalidating the old view.
new Uint8Array(wasm.memory.buffer,wasm.buffer(),4096)[t.length]=255;
assert.equal(wasm.matches(t.length,q.length),0);
assert.equal(wasm.matches(4096,1),0);
assert.equal(wasm.matches(4294967295,5),0);
console.log('PASS offline Rust WebAssembly search');
