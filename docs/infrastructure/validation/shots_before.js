const prefix = "before";
const sleep = (ms) => ctx.sleep(ms);
// Wait for main menu & loading complete
for (let i = 0; i < 60; i++) {
  const ready = await ctx.evaluate(`(() => { const m = document.getElementById('screen-main-menu'); const l = document.getElementById('screen-loading'); return Boolean(m && !m.classList.contains('hidden') && l && l.classList.contains('hidden')); })()`);
  if (ready) break;
  await sleep(500);
}
await sleep(600);
if (prefix === 'after') ctx.log('VEHICLE_ASSETS', JSON.stringify(await ctx.evaluate(`window.__RAJKOT_GAME__.getVehicleAssetStatus()`)));
await ctx.evaluate(`document.getElementById('btn-menu-freeroam').click()`);
await sleep(1200);
await ctx.evaluate(`window.__RAJKOT_GAME__.setTimeHours(11.2)`);
try { await ctx.evaluate(`window.__RAJKOT_GAME__.expandFullRajkot()`); } catch (e) { ctx.log('expand err', e.message); }
await sleep(500);

async function settle(label, extraMs = 5500) {
  const start = Date.now();
  let last = -1, stable = 0;
  while (Date.now() - start < 16000) {
    const st = await ctx.evaluate(`window.__RAJKOT_GAME__.getChunkStats()`);
    if (st.built === last) stable++; else { stable = 0; last = st.built; }
    if (Date.now() - start > extraMs && stable >= 2) break;
    await sleep(400);
  }
  ctx.log('SETTLED', label, JSON.stringify(await ctx.evaluate(`window.__RAJKOT_GAME__.getChunkStats()`)));
}

const sites = [{"name":"divided_sitaram","px":520,"pz":-686,"cam":[578,10,-648,500,0,-690]},{"name":"divided_ring150","px":-1616,"pz":1820,"cam":[-1649,11,1742,-1616,0.6,1840],"waitMs":6500},{"name":"flyover_ambedkar","px":1015,"pz":-865,"cam":[946,48,-990,1028,4,-868]},{"name":"airport_overview","px":-1200,"pz":-1480,"cam":[-600,195,-1180,-1130,0,-1560],"waitMs":7000,"settleMs":2200},{"name":"airport_terminal","px":-1000,"pz":-1420,"cam":[-900,30,-1545,-1045,4,-1430]},{"name":"airport_apron_runway","px":-900,"pz":-1650,"cam":[-700,62,-1470,-940,0,-1625]},{"name":"railway_overview","px":1110,"pz":-1760,"cam":[870,115,-1560,1125,0,-1835],"waitMs":7000,"settleMs":2200},{"name":"railway_crossing","px":1250,"pz":-1405,"cam":[1160,26,-1335,1252,0,-1405]},{"name":"residential_block","px":240,"pz":-100,"cam":[295,26,-30,225,0,-118]},{"name":"intersection_racecourse","px":20,"pz":-660,"cam":[82,40,-602,14,0,-662]},{"name":"roundabout_malaviya","px":718,"pz":408,"cam":[790,42,460,714,0,404]}];

// make sure expansion is enabled & initial settles
await settle('initial', 3500);

for (const s of sites) {
  await ctx.evaluate(`window.__RAJKOT_GAME__.clearDebugCamera && window.__RAJKOT_GAME__.clearDebugCamera()`);
  const okTp = await ctx.evaluate(`window.__RAJKOT_GAME__.teleportPlayer(${s.px}, ${s.pz}, 0)`);
  await settle(s.name, s.waitMs || 5200);
  if (s.cam) {
    const [cpx, cpy, cpz, tx, ty, tz] = s.cam;
    await ctx.evaluate(`window.__RAJKOT_GAME__.setDebugCamera(${cpx}, ${cpy}, ${cpz}, ${tx}, ${ty}, ${tz})`);
  } else {
    // fallback: orbit via synthetic drag & wheel
    await ctx.evaluate(`(() => { const c = document.querySelector('canvas'); if (!c) return; for (let i = 0; i < 3; i++) window.dispatchEvent(new WheelEvent('wheel', { deltaY: -1500 })); c.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); for (let i = 0; i < 14; i++) window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: 70, bubbles: true })); window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); })()`);
  }
  await ctx.evaluate(`window.__RAJKOT_GAME__.setTimeHours(11.2)`);
  await sleep(s.settleMs || 1600);
  await ctx.screenshot(`${prefix}_${s.name}.png`);
  ctx.log('SHOT', `${prefix}_${s.name}.png`, 'tp=' + okTp);
}
const finalPerf = await ctx.evaluate(`({ perf: window.__RAJKOT_GAME__.getPerfStats(), chunks: window.__RAJKOT_GAME__.getChunkStats(), camera: window.__RAJKOT_GAME__.getCameraPos(), pos: window.__RAJKOT_GAME__.getPlayerPos() })`);
ctx.log('FINAL', JSON.stringify(finalPerf));
ctx.log('CONSOLE_ERRORS', ctx.consoleLogs.filter(l => /error|warn/i.test(l)).slice(0, 8).join(' || '));
ctx.log('PAGE_ERRORS', ctx.pageErrors.slice(0, 8).join(' || '));
ctx.log('FAILED_REQ', ctx.failedRequests.slice(0, 8).join(' || '));
