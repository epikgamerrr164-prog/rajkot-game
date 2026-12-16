const KEYS = { KeyM: ['m', 77], KeyJ: ['j', 74], KeyK: ['k', 75], KeyW: ['w', 87], Escape: ['Escape', 27] };
async function press(code, dur = 70) {
  const [key, vk] = KEYS[code];
  await ctx.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await ctx.sleep(dur);
  await ctx.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await ctx.sleep(120);
}
async function hold(code, ms) {
  const [key, vk] = KEYS[code];
  await ctx.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await ctx.sleep(ms);
  await ctx.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await ctx.sleep(120);
}
async function state(label) {
  const s = await ctx.evaluate(`(() => {
    const vis = id => { const e = document.getElementById(id); return e ? !e.classList.contains('hidden') : null; };
    const g = window.__RAJKOT_GAME__;
    return { menu: vis('screen-main-menu'), hud: vis('hud-gameplay'), pause: vis('screen-pause'), map: vis('screen-map'), missions: vis('screen-missions'), char: vis('screen-character'), pos: g.getPlayerPos(), activeV: g.getActiveVehicle() };
  })()`);
  ctx.log(label, JSON.stringify({ menu: s.menu, hud: s.hud, pause: s.pause, map: s.map, missions: s.missions, char: s.char, activeV: s.activeV, x: +s.pos.x.toFixed(2), z: +s.pos.z.toFixed(2) }));
  return s;
}
// Wait for main menu to actually appear (fleet loading done)
for (let i = 0; i < 40; i++) {
  const readyMenu = await ctx.evaluate(`(() => { const m = document.getElementById('screen-main-menu'); const l = document.getElementById('screen-loading'); return m && !m.classList.contains('hidden') && l.classList.contains('hidden'); })()`);
  if (readyMenu) break;
  await ctx.sleep(500);
}
await ctx.sleep(400);
await state('0_menu');
await ctx.evaluate(`document.getElementById('btn-menu-freeroam').click()`);
await ctx.sleep(1300);
await state('1_playing');

await press('KeyM');
await ctx.sleep(500);
await state('2_map_open_in_play');
await press('Escape');
await ctx.sleep(400);
let s = await state('3_after_esc_on_map');
const p0 = s.pos;
await hold('KeyW', 650);
s = await state('4_walk_after_close');
ctx.log('WALK_DELTA', Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z).toFixed(2));

await press('KeyM'); await ctx.sleep(400); await state('5_map_reopen');
await press('KeyM'); await ctx.sleep(400); await state('6_map_closed_by_M');

await press('KeyJ'); await ctx.sleep(400); await state('7_missions_open');
await press('Escape'); await ctx.sleep(400); await state('8_missions_closed_by_esc');

await press('KeyK'); await ctx.sleep(500); await state('9_char_open');
await press('Escape'); await ctx.sleep(400); await state('10_char_closed_by_esc');

await press('Escape'); await ctx.sleep(500); await state('11_paused');
await ctx.evaluate(`document.querySelector('#screen-pause [data-pause="map"]').click()`);
await ctx.sleep(500); await state('12_pause_map_open');
await press('Escape'); await ctx.sleep(400); await state('13_esc_back_to_pause');
await ctx.evaluate(`document.querySelector('#screen-pause [data-pause="map"]').click()`);
await ctx.sleep(500); await state('14_pause_map_open_again');
await press('KeyM'); await ctx.sleep(400); await state('15_M_back_to_pause');
await press('Escape'); await ctx.sleep(500); s = await state('16_resumed');
const p1 = s.pos;
await hold('KeyW', 650);
s = await state('17_walking_after_resume');
ctx.log('WALK_DELTA2', Math.hypot(s.pos.x - p1.x, s.pos.z - p1.z).toFixed(2));
return { done: true };
