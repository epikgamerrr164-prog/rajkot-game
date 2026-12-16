// In-memory GLB fixture only: primitive geometry is NEVER registered/shipped as vehicle art.
ctx.log(await ctx.evaluate(`(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js');
  const { GLTFExporter } = await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js');
  const { VehicleAssets } = await import('/src/vehicles/VehicleAssets.ts');
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const scene = new THREE.Scene();
  const paint = new THREE.MeshStandardMaterial({name: 'Paint'});
  for (const name of ['Body_LOD0', 'Body_LOD1']) {
    const body = new THREE.Group(); body.name = name;
    body.add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.5, 4), paint));
    for (const name of ['Headlamp', 'BrakeLamp', 'ReverseLamp', 'Indicator_L', 'Indicator_R']) {
      body.add(new THREE.Mesh(new THREE.PlaneGeometry(.1,.1),
        new THREE.MeshStandardMaterial({name, emissive: 0xffffff})));
    }
    scene.add(body);
  }
  for (const [i, name] of ['Wheel_FL','Wheel_FR','Wheel_RL','Wheel_RR'].entries()) {
    const wheel = new THREE.Group(); wheel.name = name;
    wheel.position.set(i % 2 ? .86 : -.86, -.34, i < 2 ? 1.34 : -1.34);
    scene.add(wheel);
  }
  for (const name of ['Seat_Driver', 'Camera_Driver']) {
    const node = new THREE.Object3D(); node.name = name; scene.add(node);
  }
  const glb = await new GLTFExporter().parseAsync(scene, {binary:true});
  const renderer = new THREE.WebGLRenderer();
  const assets = new VehicleAssets(renderer);
  await assets.manifest;
  assets.manifest = Promise.resolve({hatchback: {
    url: '/models/vehicles/TEST-ONLY.glb', author: 'Test fixture', source: 'In-memory test', license: 'Test only'
  }, trafficEnabled:false});
  assets.loader.loadAsync = () => assets.loader.parseAsync(glb, '');
  const a = await assets.createHatchback(), b = await assets.createHatchback();
  assert(a && b, assets.status);
  const am = a.root.getObjectByName('Body_LOD0').children[0];
  const bm = b.root.getObjectByName('Body_LOD0').children[0];
  assert(am.geometry === bm.geometry && am.material === bm.material, 'geometry/paint not shared');
  assert(a.lights.BrakeLamp[0] !== b.lights.BrakeLamp[0], 'lights must be per-instance');
  a.update(60, 1, true, false, -1, 0);
  assert(!a.root.getObjectByName('Body_LOD0').visible && a.root.getObjectByName('Body_LOD1').visible, 'LOD failed');
  assert(a.lights.BrakeLamp[0].emissiveIntensity === 3.2, 'brake light failed');
  assert(a.lights.Indicator_L[0].emissiveIntensity === 3 && a.lights.Indicator_R[0].emissiveIntensity === 0, 'indicator failed');
  a.update(10, 0, false, true, 2, .5);
  assert(a.root.getObjectByName('Body_LOD0').visible && a.lights.ReverseLamp[0].emissiveIntensity === 2.4, 'near/reverse failed');
  assert(a.lights.Indicator_L[0].emissiveIntensity === 0, 'blink off failed');
  // Reject malformed imported wheel transforms before replacing legacy art.
  const parsed = await assets.loader.parseAsync(glb, '');
  parsed.scene.getObjectByName('Wheel_FL').position.x = 10;
  assets.loader.loadAsync = async () => parsed;
  assets.template = undefined;
  assert(await assets.createHatchback() === null, 'invalid pivot accepted');
  assert(assets.status.includes('incorrect wheel pivot'), 'missing validation error');
  renderer.dispose();
  return { pass: true, bytes: glb.byteLength, note: 'Synthetic GLB pipeline test only; realistic hatchback still missing' };
})()`));
