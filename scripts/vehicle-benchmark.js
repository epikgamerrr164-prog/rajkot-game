// Run with the existing CDP harness; fixed native resolution, no adaptive scaling.
await ctx.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await ctx.evaluate('__RAJKOT_GAME__.setExtraGraphicsOptions({adaptiveRes:false})');
await ctx.sleep(3000);
ctx.log(await ctx.evaluate(`new Promise(resolve => {
  let frames = 0, start = performance.now();
  function frame(now) {
    frames++;
    if (now - start < 6000) requestAnimationFrame(frame);
    else {
      const gl = document.querySelector('canvas').getContext('webgl2');
      resolve({ fps: frames * 1000 / (now - start), stats: __RAJKOT_GAME__.getPerfStats(),
        resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) });
    }
  }
  requestAnimationFrame(frame);
})`));
await ctx.screenshot('vehicles.png');
