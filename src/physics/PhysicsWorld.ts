import * as CANNON from 'cannon-es';

export const COLLISION_GROUPS = {
  GROUND: 1,
  BUILDING: 2,
  PLAYER: 4,
  VEHICLE: 8,
  BRIDGE: 16,
} as const;

export class PhysicsWorld {
  public readonly world: CANNON.World;
  public readonly groundMaterial: CANNON.Material;
  public readonly chassisMaterial: CANNON.Material;
  public readonly wheelMaterial: CANNON.Material;
  public readonly playerMaterial: CANNON.Material;

  private readonly fixedTimeStep = 1 / 60;

  constructor() {
    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -19.6, 0),
    });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    this.world.defaultContactMaterial.friction = 0.35;
    this.world.defaultContactMaterial.restitution = 0.08;

    this.groundMaterial = new CANNON.Material('ground');
    this.chassisMaterial = new CANNON.Material('chassis');
    this.wheelMaterial = new CANNON.Material('wheel');
    this.playerMaterial = new CANNON.Material('player');

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.wheelMaterial, this.groundMaterial, {
        friction: 1.4,
        restitution: 0.0,
        contactEquationStiffness: 1e7,
      })
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.playerMaterial, this.groundMaterial, {
        // PlayerController supplies acceleration and braking. Cannon's static
        // friction otherwise cancels small velocity steps on every substep.
        friction: 0,
        restitution: 0.0,
      })
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.chassisMaterial, this.groundMaterial, {
        friction: 0.25,
        restitution: 0.05,
      })
    );

    // Infinite ground plane at y = 0
    const groundBody = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.groundMaterial,
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    groundBody.addShape(new CANNON.Plane());
    groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(groundBody);
  }

  public addStaticBox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    rotY = 0,
    rotX = 0,
    group: number = COLLISION_GROUPS.BUILDING
  ): CANNON.Body {
    const body = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.groundMaterial,
      collisionFilterGroup: group,
      collisionFilterMask: -1,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
    body.position.set(cx, cy, cz);
    if (rotY !== 0 || rotX !== 0) {
      const q = new CANNON.Quaternion();
      q.setFromEuler(rotX, rotY, 0, 'YXZ');
      body.quaternion.copy(q);
    }
    this.world.addBody(body);
    return body;
  }

  public addStaticMultiBox(
    cx: number,
    cy: number,
    cz: number,
    hy: number,
    rotY: number,
    parts: { lx: number; lz: number; hx: number; hz: number }[],
    group: number = COLLISION_GROUPS.BUILDING
  ): CANNON.Body {
    const body = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.groundMaterial,
      collisionFilterGroup: group,
      collisionFilterMask: -1,
    });
    for (const p of parts) {
      body.addShape(
        new CANNON.Box(new CANNON.Vec3(p.hx, hy, p.hz)),
        new CANNON.Vec3(p.lx, 0, p.lz)
      );
    }
    body.position.set(cx, cy, cz);
    if (rotY !== 0) {
      body.quaternion.setFromEuler(0, rotY, 0, 'YXZ');
    }
    this.world.addBody(body);
    return body;
  }

  public removeBody(body: CANNON.Body): void {
    this.world.removeBody(body);
  }

  public step(dt: number): void {
    const clamped = Math.min(dt, 0.05);
    this.world.step(this.fixedTimeStep, clamped, 3);
  }
}
