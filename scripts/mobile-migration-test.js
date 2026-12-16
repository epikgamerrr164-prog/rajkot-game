const g = 'window.__RAJKOT_GAME__';
async function ready() {
  for (let i=0;i<200;i++) {
    if (await ctx.evaluate(`Boolean(${g}) && !document.getElementById('screen-main-menu').classList.contains('hidden')`)) return;
    await ctx.sleep(250);
  }
  throw new Error('Menu did not become ready');
}
await ready();
await ctx.evaluate(`(() => {
  const s=${g}.getUiState().settings;
  delete s.mobile;
  s.graphics.preset='HIGH';
  s.audio.master=0.42;
  s.controls.bindings.forward='KeyZ';
  localStorage.setItem('rajkot_game_settings_v2',JSON.stringify(s));
})()`);
await ctx.send('Page.reload',{ignoreCache:true});
await ready();
const s = await ctx.evaluate(`${g}.getUiState().settings`);
if(s.graphics.preset !== 'MOBILE_LOW' || s.audio.master !== 0.42 || s.controls.bindings.forward !== 'KeyZ') {
  throw new Error('Mobile migration failed: '+JSON.stringify(s));
}
ctx.log('PASS legacy mobile settings migrate to Mobile Low; audio and key bindings preserved');
