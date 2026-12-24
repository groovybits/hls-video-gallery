// SPDX-License-Identifier: MIT
// Run after cargo build with Playwright (Chrome and WebKit) and ffmpeg installed.
// Only test-generated, silent recordings under an isolated temp directory are used.
'use strict';
const assert = require('node:assert/strict');
const {spawn,execFileSync} = require('node:child_process');
const {mkdtempSync,rmSync,mkdirSync,readFileSync} = require('node:fs');
const {once} = require('node:events');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {createInterface} = require('node:readline');
const {chromium,webkit} = require('playwright');
const cli = process.env.TAPEDECK || join(__dirname,'../target/debug/tapedeck');
const title = 'Alpine light · North';
const literal = 'München <img src=x>';
const text = (page,id) => page.locator('#'+id).textContent();
const media = (page,width) => page.waitForFunction(w=>{
  const v=document.querySelector('video');
  return v.readyState>=1 && v.videoWidth===w && !v.seeking;
},width);

async function checkHttp(url,master) {
  const list=await fetch(url+'api/tapes');
  assert.equal(list.status,200);
  const item=(await list.json()).find(t=>t.title===title);
  const file=url+'media/'+item.id+'/'+item.master.file;
  const head=await fetch(file,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-length'),String(master.length));
  assert.equal(head.headers.get('content-type'),'video/mp4');
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  assert.equal(head.headers.get('cache-control'),'no-store');
  assert.equal(head.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await head.arrayBuffer()).byteLength,0);
  for (const [range,start,end] of [['0-1',0,2],['65534-65540',65534,65541],
      ['-32',master.length-32,master.length],['5-',5,master.length]]) {
    const part=await fetch(file,{headers:{Range:'bytes='+range}});
    assert.equal(part.status,206);
    assert.equal(part.headers.get('content-range'),'bytes '+start+'-'+(end-1)+'/'+master.length);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),master.subarray(start,end));
  }
  const denied=await fetch(file,{headers:{Range:'bytes='+master.length+'-'}});
  assert.equal(denied.status,416);
  assert.equal(denied.headers.get('content-range'),'bytes */'+master.length);
  const cross=await fetch(file,{headers:{Origin:'https://fixture.invalid'}});
  assert.equal(cross.status,403);
  assert(!cross.headers.has('access-control-allow-origin'));
  assert.equal((await fetch(url+'media/'+item.id+'/VB16.mp4')).status,404);
  console.log('PASS HEAD, exact range bytes, 416, foreign origin refusal and undeclared member');
}

async function check(url,mobile,add) {
  const browser = mobile ? await webkit.launch() : await chromium.launch({
    executablePath:process.env.CHROME_PATH, args:['--mute-audio','--disable-background-networking']});
  try {
    const page=await browser.newPage({viewport:mobile ? {width:390,height:844}:{width:1366,height:860},
      isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=new URL(route.request().url());
      if(req.origin!==new URL(url).origin) {
        errors.push(req.origin);
        return route.abort();
      }
      if(mobile && req.pathname==='/catalog.wasm') return route.fulfill({status:404});
      return route.continue();
    });
    await page.goto(url);
    if (add) {
      await page.locator('#instructions').waitFor();
      assert.match(await text(page,'instructions'),/tapedeck add LIBRARY TITLE MASTER/);
      await add();
      await page.click('#refresh');
      await page.waitForFunction(()=>typeof wasm?.matches==='function');
    }
    await page.locator('#list button').first().waitFor();
    assert.equal(await page.locator('#list button').count(),2);
    assert.equal(await page.locator('img').count(),0);
    await page.fill('#search','not present');
    await page.locator('#empty').waitFor();
    await page.fill('#search','ALPINE');
    assert.equal(await page.locator('#list button').count(),1);
    await page.click('#list button');
    assert.equal(await text(page,'title'),title);
    await page.fill('#search','');
    await media(page,640);
    assert.match(await text(page,'hash'),/^[0-9a-f]{64}$/);
    await page.locator('#master').focus();
    await page.evaluate(()=>{document.querySelector('video').currentTime=1.25;});
    await page.keyboard.press('b');
    await media(page,320);
    assert.equal(await text(page,'file'),'VB01.mp4');
    assert.ok(Math.abs(await page.locator('video').evaluate(v=>v.currentTime)-1.25)<.05);
    await page.selectOption('#variants','1');
    await media(page,480);
    assert.equal(await text(page,'file'),'VB02.mp4');
    await page.locator('video').evaluate(v=>v.play());
    await page.click('#master');
    await media(page,640);
    await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.paused && v.currentTime>1.3;});
    await page.locator('video').evaluate(v=>v.pause());
    // Verify the generated color bars really decode after the switch. A
    // working playback clock alone does not establish a non-black picture.
    await page.waitForFunction(()=>{
      const video=document.querySelector('video');
      if (video.readyState<2) return false;
      const canvas=document.createElement('canvas');
      const context=canvas.getContext('2d');
      context.drawImage(video,0,0,16,9);
      return context.getImageData(0,0,16,9).data.some((v,i)=>i%4!==3 && v>80);
    });
    assert.equal(await page.locator('#master').getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if (process.env.TAPEDECK_SHOTS) await page.screenshot({
      path:join(process.env.TAPEDECK_SHOTS,mobile?'phone.png':'desktop.png'),fullPage:true});
    await page.fill('#search','München');
    await page.click('#list button');
    assert.equal(await text(page,'title'),literal);
    assert.ok(await page.locator('#variant').isHidden());
    assert.equal(await page.locator('img').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',mobile?'mobile WebKit, fallback search':'Chrome, Rust/Wasm search',
      'literal titles, selection, paused and playing A/B, variant change and master-only');
  } finally { await browser.close(); }
}

async function test() {
  const temp=mkdtempSync(join(tmpdir(),'tapedeck-ui-')), library=join(temp,'library');
  mkdirSync(library);
  let server;
  try {
    const files=[640,320,480].map(width=>{
      const file=join(temp,width+'.mp4');
      execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
        'testsrc2=size='+width+'x'+(width*9/16)+':rate=24:duration=6',
        '-an','-c:v','libx264','-threads','2','-movflags','faststart',file]);
      return file;
    });
    server=spawn(cli,['serve',library,'0'],{stdio:['ignore','pipe','inherit']});
    const [url]=await once(createInterface({input:server.stdout}),'line',{signal:AbortSignal.timeout(6000)});
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
    await check(url,false,async()=>{
      execFileSync(cli,['add',library,title,...files]);
      execFileSync(cli,['add',library,literal,files[0]]);
      await checkHttp(url,readFileSync(files[0]));
    });
    await check(url,true);
  } finally {
    if (server && server.exitCode===null && server.kill()) await once(server,'exit');
    rmSync(temp,{recursive:true,force:true});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
