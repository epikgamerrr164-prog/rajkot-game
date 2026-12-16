const g='window.__RAJKOT_GAME__';
for (let i=0;i<50;i++){const r=await ctx.evaluate(`(() => { const m=document.getElementById('screen-main-menu'); const l=document.getElementById('screen-loading'); return Boolean(m && !m.classList.contains('hidden') && l && l.classList.contains('hidden')); })()`); if(r)break; await ctx.sleep(500);}
await ctx.sleep(400);
await ctx.evaluate(`document.getElementById('btn-menu-freeroam').click()`); await ctx.sleep(1200);
await ctx.evaluate(`${g}.expandFullRajkot()`); await ctx.sleep(1500);
async function go(x,z,wait=6500){await ctx.evaluate(`${g}.teleportPlayer(${x}, ${z}, 0)`); await ctx.sleep(wait);}
await go(20,-660,5000);
const s1=await ctx.evaluate(`({ pos:${g}.getPlayerPos(), traffic:${g}.getNearbyTrafficCount(), peds:${g}.getPedestrianStats(), signals:${g}.getTrafficSignalsNearby(80), vehiclesNear:${g}.getVehiclesList().filter(v=>Math.hypot(v.x-20,v.z+660)<260).map(v=>({id:v.id,label:v.label,x:Math.round(v.x),z:Math.round(v.z),imported:v.imported})) })`);
ctx.log('RACECOURSE', JSON.stringify(s1));
await go(-1250,-1500,8500);
const s2=await ctx.evaluate(`(() => { const list=${g}.getVehiclesList(); const inZone=list.filter(v=>v.x>-1920&&v.x<-560&&v.z>-2180&&v.z<-840); const segs=[[-659.5,-2051.4,-962.9,-1768.1],[-962.9,-1768.1,-989.4,-1743.4],[-989.4,-1743.4,-1159.4,-1584.6],[-1159.4,-1584.6,-1216.4,-1531.8],[-1216.4,-1531.8,-1287.8,-1465.1],[-1287.8,-1465.1,-1298.5,-1455.2],[-1298.5,-1455.2,-1852.2,-937.7],[-1852.2,-937.7,-1861.8,-928.7]]; const nearRun=list.filter(v=>segs.some(s=>{const dx=s[2]-s[0],dz=s[3]-s[1];const t=Math.max(0,Math.min(1,((v.x-s[0])*dx+(v.z-s[1])*dz)/(dx*dx+dz*dz)));return Math.hypot(v.x-(s[0]+dx*t),v.z-(s[1]+dz*t))<26;})); return { traffic:${g}.getNearbyTrafficCount(), peds:${g}.getPedestrianStats(), zoneCount:inZone.length, zoneList:inZone.slice(0,8).map(v=>({id:v.id,label:v.label,x:Math.round(v.x),z:Math.round(v.z)})), runwayNear:nearRun.length }; })()`);
ctx.log('AIRPORT', JSON.stringify(s2));
await go(1110,-1760,8500);
const s3=await ctx.evaluate(`(() => { const list=${g}.getVehiclesList(); const inRail=list.filter(v=>v.x>720&&v.x<1480&&v.z>-2480&&v.z<-1290); return { traffic:${g}.getNearbyTrafficCount(), peds:${g}.getPedestrianStats(), inRailCount:inRail.length, sample:inRail.slice(0,8).map(v=>({id:v.id,label:v.label,x:Math.round(v.x),z:Math.round(v.z)})) }; })()`);
ctx.log('RAILWAY', JSON.stringify(s3));
const ui = await ctx.evaluate(`({ assets:${g}.getVehicleAssetStatus(), perf:${g}.getPerfStats(), chunks:${g}.getChunkStats(), routes:${g}.findRoute(1110,-1760, 1200,-1600) })`);
ctx.log('FINAL', JSON.stringify(ui));
ctx.log('ERRORS', ctx.pageErrors.slice(0,4).join('||'), ctx.failedRequests.slice(0,4).join('||'));
