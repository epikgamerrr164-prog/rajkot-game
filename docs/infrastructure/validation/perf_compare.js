const g = 'window.__RAJKOT_GAME__';
for (let i = 0; i < 50; i++) {
  const ready = await ctx.evaluate(`(() => { const m = document.getElementById('screen-main-menu'); const l = document.getElementById('screen-loading'); return Boolean(m && !m.classList.contains('hidden') && l && l.classList.contains('hidden')); })()`);
  if (ready) break;
  await ctx.sleep(500);
}
await ctx.sleep(500);
await ctx.evaluate(`document.getElementById('btn-menu-freeroam').click()`);
await ctx.sleep(1500);
await ctx.evaluate(`${g}.setTimeHours(11.2)`);
async function sample(label, n = 8, gap = 450) {
  await ctx.sleep(1200);
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push(await ctx.evaluate(`${g}.getPerfStats()`));
    await ctx.sleep(gap);
  }
  const avg = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0) / rows.length;
  const out = { label, fpsAvg: +avg('fps').toFixed(1), fpsMin: Math.min(...rows.map(r => r.fps)), fpsMax: Math.max(...rows.map(r => r.fps)), frameMs: +avg('frameMs').toFixed(2), renderMs: +avg('renderMs').toFixed(2), physicsMs: +avg('physicsMs').toFixed(2), drawCalls: Math.round(avg('drawCalls')), triangles: Math.round(avg('triangles')), geometries: Math.round(avg('geometries')), textures: Math.round(avg('textures')), renderedBuildings: Math.round(avg('renderedBuildings')), physicsBodies: Math.round(avg('physicsBodies')), attachedColliders: Math.round(avg('attachedColliders')), builtChunks: rows[rows.length - 1].builtChunks };
  ctx.log('PERF', JSON.stringify(out));
  return out;
}
const results = {};
results.spawnStarter = await sample('spawn-2x2');
try { await ctx.evaluate(`${g}.expandFullRajkot()`); } catch {}
await ctx.sleep(800);
async function go(x, z, cam, extraWait = 6500) {
  await ctx.evaluate(`${g}.teleportPlayer(${x}, ${z}, 0)`);
  const t0 = Date.now();
  let last = -1, stable = 0;
  while (Date.now() - t0 < 18000) {
    const st = await ctx.evaluate(`${g}.getChunkStats()`);
    if (st.built === last) stable++; else { stable = 0; last = st.built; }
    if (Date.now() - t0 > extraWait && stable >= 2) break;
    await ctx.sleep(400);
  }
  if (cam) await ctx.evaluate(`${g}.setDebugCamera(${cam.join(',')})`);
  await ctx.evaluate(`${g}.setTimeHours(11.2)`);
}
await go(20, -660, [82,40,-602,14,0,-662]);
results.intersection5x5 = await sample('racecourse-circle-5x5');
await go(240, -100, [295,26,-30,225,0,-118]);
results.residential5x5 = await sample('residential-5x5');
await go(-1200, -1480, [-600,195,-1180,-1130,0,-1560], 8000);
results.airport5x5 = await sample('airport-overview-5x5');
results.chunkStats = await ctx.evaluate(`${g}.getChunkStats()`);
ctx.log('PERF_RESULTS', JSON.stringify(results));
