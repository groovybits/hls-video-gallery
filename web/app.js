// SPDX-License-Identifier: MIT
'use strict';
const $ = id => document.getElementById(id);
const video = $('viewer'), player = document.querySelector('.player');
const utf8 = new TextEncoder();
let tapes = [], tape, source, pending, wasm;

async function loadSearch() {
  try {
    const response = await fetch('/catalog.wasm');
    if (!response.ok) return;
    const {instance} = await WebAssembly.instantiate(await response.arrayBuffer());
    wasm = instance.exports;
  } catch { /* The library is still searchable without WebAssembly. */ }
}

function matches(title, query) {
  if (!query) return true;
  if (wasm) {
    try {
      const t = utf8.encode(title), q = utf8.encode(query);
      if (t.length + q.length <= 4096) {
        const ptr = wasm.buffer();
        const bytes = new Uint8Array(wasm.memory.buffer, ptr, t.length + q.length);
        bytes.set(t);
        bytes.set(q, t.length);
        return wasm.matches(t.length, q.length) === 1;
      }
    } catch { wasm = null; }
  }
  return title.toLowerCase().includes(query.toLowerCase());
}

function validFile(item) {
  return typeof item?.file === 'string' && /^[a-z0-9_-]+\.[a-z0-9]+$/i.test(item.file) &&
    Number.isSafeInteger(item.bytes) && item.bytes >= 0 && /^[a-f0-9]{64}$/i.test(item.sha256);
}
function validTape(item) {
  return /^[a-f0-9]{64}$/i.test(item?.id) && typeof item.title === 'string' &&
    validFile(item.master) && Array.isArray(item.variants) && item.variants.every(validFile);
}
function size(bytes) {
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return (bytes / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B','KiB','MiB','GiB','TiB'][unit];
}
function notice(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message;
}
function stats() {
  const info = [size(source.bytes)];
  if (video.readyState && video.videoWidth) info.push(video.videoWidth + ' × ' + video.videoHeight);
  if (Number.isFinite(video.duration)) {
    const s = Math.floor(video.duration);
    info.push(Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
  }
  if (source !== tape.master && tape.master.bytes) {
    const pct = Math.round(source.bytes / tape.master.bytes * 100);
    info.push(pct + '% of master size');
  }
  $('stats').textContent = info.join(' · ');
}

// One media element keeps picture and audio together. A/B review uses elapsed
// media time only. VideoBench handles frame alignment and quality measurement.
function load(file, keepTime = true) {
  if (!file || (file === source && !video.error)) return;
  const previous = pending ?? {time: video.currentTime, playing: !video.paused && !video.ended};
  const next = keepTime ? previous : {time: 0, playing: false};
  pending = next;
  source = file;
  video.pause();
  notice('');
  const isB = file !== tape.master;
  player.classList.toggle('show-b', isB);
  $('master').setAttribute('aria-pressed', String(!isB));
  $('variant').setAttribute('aria-pressed', String(isB));
  $('side').textContent = isB ? 'B · Variant ' + (tape.variants.indexOf(file) + 1) : 'A · Master';
  const url = '/media/' + tape.id + '/' + encodeURIComponent(file.file);
  $('file').href = url;
  $('file').download = file.file;
  $('file').textContent = file.file;
  $('file').setAttribute('aria-label', 'Download ' + file.file);
  $('hash').textContent = file.sha256;
  $('bytes').textContent = file.bytes.toLocaleString() + ' bytes';
  $('stats').textContent = size(file.bytes);
  video.onloadedmetadata = () => {
    pending = null;
    stats();
    if (!next.time) return;
    if (next.time >= video.duration) notice('This cut ends earlier. Restarted at 0:00.');
    else {
      try { video.currentTime = next.time; }
      catch { notice('This cut cannot seek to the same time. Restarted at 0:00.'); }
    }
  };
  video.onerror = () => {
    if (!video.error) return;
    pending = null;
    notice('This browser could not play this file. Try another version or download it below.');
  };
  video.src = url;
  if (next.playing) video.play().catch(() => {
    if (file === source && !video.error) notice('Press Play to resume this cut.');
  });
}

function openTape(item) {
  if (item.id === tape?.id && !video.error) return;
  tape = item;
  $('title').textContent = tape.title;
  const hasB = tape.variants.length > 0;
  for (const id of ['variant','variants','hint']) $(id).hidden = !hasB;
  $('variants').replaceChildren(...tape.variants.map((v, i) =>
    new Option('B' + (i + 1) + ' · ' + v.file + ' · ' + size(v.bytes), String(i))));
  for (const button of $('list').querySelectorAll('button')) {
    if (button.dataset.id === tape.id) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  load(tape.master, false);
}

function render() {
  const query = $('search').value.trim();
  const hits = tapes.filter(item => matches(item.title, query));
  $('empty').hidden = !!hits.length;
  $('count').textContent = query ? hits.length + ' of ' + tapes.length : tapes.length + (tapes.length === 1 ? ' tape' : ' tapes');
  $('list').replaceChildren(...hits.map(item => {
    const li = document.createElement('li'), button = document.createElement('button');
    const icon = $('message').querySelector('svg').cloneNode(true);
    icon.setAttribute('width','42');
    icon.setAttribute('height','28');
    const label = document.createElement('span'), info = document.createElement('small');
    label.textContent = item.title;
    const n = item.variants.length;
    info.textContent = n ? 'Master + ' + n + (n === 1 ? ' variant' : ' variants') : 'Master only';
    label.append(info);
    button.append(icon, label);
    button.dataset.id = item.id;
    if (item.id === tape?.id) button.setAttribute('aria-current','true');
    button.onclick = () => {
      openTape(item);
      if (matchMedia('(max-width:700px)').matches) $('title').focus();
    };
    li.append(button);
    return li;
  }));
}

async function refresh() {
  const message = 'Cannot read the tape library. Check the server and try Refresh.';
  $('refresh').disabled = true;
  $('refresh-label').textContent = 'Checking…';
  try {
    const response = await fetch('/api/tapes', {cache:'no-store'});
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!Array.isArray(data) || !data.every(validTape)) throw Error();
    tapes = data;
    if ($('notice').textContent === message) notice('');
    $('deck').hidden = !tapes.length;
    $('message').hidden = !!tapes.length;
    if (!tapes.length) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      tape = source = pending = null;
      $('status').textContent = 'Your tape library is empty';
      $('instructions').hidden = false;
    } else {
      if (!tapes.some(item => item.id === tape?.id)) openTape(tapes[0]);
      render();
    }
  } catch {
    if (tape) notice(message);
    else {
      $('status').textContent = message;
      $('instructions').hidden = true;
    }
  } finally {
    $('refresh').disabled = false;
    $('refresh-label').textContent = 'Refresh';
  }
}

$('refresh').onclick = refresh;
$('search').oninput = render;
$('master').onclick = () => load(tape.master);
$('variants').onchange = $('variant').onclick = () => load(tape.variants[$('variants').selectedIndex]);
$('list').onkeydown = event => {
  const items = [...$('list').querySelectorAll('button')], index = items.indexOf(event.target);
  const target = {ArrowDown:index+1, ArrowUp:index-1, Home:0, End:items.length-1}[event.key];
  if (Number.isInteger(target) && items[target]) {
    event.preventDefault();
    items[target].focus();
  }
};
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || !tape ||
      event.target.matches('input,select,textarea,[contenteditable]')) return;
  if (event.key.toLowerCase() === 'a') $('master').click();
  if (event.key.toLowerCase() === 'b' && tape.variants.length) $('variant').click();
});
loadSearch();
refresh();
