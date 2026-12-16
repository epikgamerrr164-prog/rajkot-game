const { evaluate: E, sleep: wait, send, screenshot, log } = ctx;
const game = code => E(`__RAJKOT_GAME__.${code}`);
const key = (code, down = true) => send('Input.dispatchKeyEvent', {
  type: down ? 'keyDown' : 'keyUp', code, key: code.replace('Key', ''),
});
async function tap(code) { await key(code); await key(code, false); }
async function hold(code, ms) { await key(code); await wait(ms); await key(code, false); }
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await game('setExtraGraphicsOptions({adaptiveRes:false})');
await wait(2000);
log('Asset status', await game('getVehicleAssetStatus()'));
const cars = await game('getVehiclesList()');
const car = cars.find(v => v.id === 'car-hatch');
await game(`teleportPlayer(${car.x + 2.3}, ${car.z})`);
await wait(800);
await tap('KeyF');
await wait(800);
if (await game('getActiveVehicle()') !== 'car-hatch') throw new Error('Entry failed');
await tap('Comma');
log('indicator left', await game('getVehicleDiagnostics()[0].indicator'));
await tap('Slash');
await screenshot('hatchback-legacy.png');
await hold('KeyW', 3200);
log('acceleration', await game('getVehicleTelemetry()'));
await key('KeyW'); await key('KeyA'); await wait(450);
log('steering', await game('getVehicleDiagnostics()[0]'));
await key('KeyA', false);
await key('Space'); await wait(350);
log('handbrake', await game('getVehicleDiagnostics()[0]'));
await key('Space', false); await key('KeyW', false);
await hold('KeyS', 3500);
log('reverse', await game('getVehicleTelemetry()'));
await tap('KeyV'); await wait(500);
log('first-person character', await game('getCharacterState().meshVisible'));
await screenshot('cockpit-legacy.png');
await tap('KeyV'); await wait(500);
await tap('KeyF'); await wait(1000);
log('exit', await game('getCharacterState()'));
log('traffic/GPS', await game('getNearbyTrafficCount()'), await game('findRoute(-30,-370,240,220)'));

// Deterministic physics test separate from random traffic and city geometry.
log('wall collision', await E(`(async () => {
 const { PhysicsWorld } = await import('/src/physics/PhysicsWorld.ts');
 const { VehicleManager } = await import('/src/vehicles/VehicleManager.ts');
 const THREE = await import('/node_modules/.vite/deps/three.js');
 const physics = new PhysicsWorld();
 const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
 let impacts = 0;
 const sound = { playCollision: () => impacts++, updateEngine() {}, playGearShift() {}, playSkid() {} };
 const vm = new VehicleManager(scene, physics, document.createElement('canvas'), sound);
 const car = vm.spawnCar('test', 'Physics test', 0, 0);
 physics.addStaticBox(0, 2, 12, 8, 2, 0.3);
 vm.enterVehicleById('test');
 vm.keys.add('KeyW');
 for (let i=0;i<360;i++) { vm.update(1/60,camera,0); physics.step(1/60); }
 if (car.chassisBody.position.z > 12) throw new Error('Car passed through wall');
 if (impacts < 1) throw new Error('Car never reached wall');
 return { position: car.chassisBody.position, impacts, telemetry: vm.getTelemetry() };
})()`));
