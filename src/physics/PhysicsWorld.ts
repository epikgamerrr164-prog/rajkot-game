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
  private groundBody: CANNON.Body;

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
    this.groundBody = groundBody;
  }

  public replaceGround(boxes: number[][], triangles: number[][][]): void {
    this.world.removeBody(this.groundBody);
    const groundBoxBody = new CANNON.Body({
      mass: 0,
      material: this.groundMaterial,
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
    });
    for (const [x, z, hx, hz] of boxes) {
      groundBoxBody.addShape(new CANNON.Box(new CANNON.Vec3(hx, 0.5, hz)), new CANNON.Vec3(x, -0.5, z));
    }
    if (boxes.length > 0) this.world.addBody(groundBoxBody);

    // Group terrain cut triangles into spatial 1000m compound bodies (~9 bodies instead of 2,100+ single bodies)
    const cellBodies = new Map<string, CANNON.Body>();
    for (const tri of triangles) {
      if (tri.length < 3) continue;
      let [a2, b2, c2] = tri;
      let cross = (b2[0] - a2[0]) * (c2[1] - a2[1]) - (b2[1] - a2[1]) * (c2[0] - a2[0]);
      if (Math.abs(cross) < 0.25) continue;
      const e1 = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]);
      const e2 = Math.hypot(c2[0] - b2[0], c2[1] - b2[1]);
      const e3 = Math.hypot(a2[0] - c2[0], a2[1] - c2[1]);
      if (Math.min(e1, e2, e3) < 0.2) continue;
      if (cross < 0) [b2, c2] = [c2, b2];
      const cx = (a2[0] + b2[0] + c2[0]) / 3;
      const cz = (a2[1] + b2[1] + c2[1]) / 3;
      const cellKey = `${Math.floor(cx / 1000)},${Math.floor(cz / 1000)}`;
      const cellCx = (Math.floor(cx / 1000) + 0.5) * 1000;
      const cellCz = (Math.floor(cz / 1000) + 0.5) * 1000;
      let cellBody = cellBodies.get(cellKey);
      if (!cellBody) {
        cellBody = new CANNON.Body({
          mass: 0,
          material: this.groundMaterial,
          collisionFilterGroup: COLLISION_GROUPS.GROUND,
        });
        cellBody.position.set(cellCx, -0.5, cellCz);
        cellBodies.set(cellKey, cellBody);
      }
      const localCenter = new CANNON.Vec3(cx - cellCx, 0, cz - cellCz);
      const pts = [a2, b2, c2];
      const vertices = [-0.5, 0.5].flatMap((y) => pts.map((p) => new CANNON.Vec3(p[0] - cx, y, p[1] - cz)));
      const faces = [
        [0, 1, 2],
        [3, 5, 4],
        [0, 3, 4, 1],
        [1, 4, 5, 2],
        [2, 5, 3, 0],
      ];
      cellBody.addShape(new CANNON.ConvexPolyhedron({ vertices, faces }), localCenter);
    }
    for (const cb of cellBodies.values()) {
      this.world.addBody(cb);
    }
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

  public probeSurfaces(x: number, z: number): number[] {
    const hits: number[] = [];
    this.world.raycastAll(new CANNON.Vec3(x,50,z),new CANNON.Vec3(x,-15,z),
      { skipBackfaces: true, collisionFilterMask: COLLISION_GROUPS.GROUND | COLLISION_GROUPS.BRIDGE },
      result => { hits.push(Number(result.hitPointWorld.y.toFixed(3))); });
    return [...new Set(hits)].sort((a,b)=>b-a);
  }

  public step(dt: number): void {
    const clamped = Math.min(dt, 0.05);
    this.world.step(this.fixedTimeStep, clamped, 3);
  }
}
