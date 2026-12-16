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
    for (const [x,z,hx,hz] of boxes) this.addStaticBox(x,-0.5,z,hx,0.5,hz,0,0,COLLISION_GROUPS.GROUND);
    for (const tri of triangles) {
      const cx = tri.reduce((s,p)=>s+p[0],0)/3, cz = tri.reduce((s,p)=>s+p[1],0)/3;
      const vertices = [-1,0].flatMap(y => tri.map(p => new CANNON.Vec3(p[0]-cx,y+0.5,p[1]-cz)));
      const faces = [[0,1,2],[3,5,4],[0,3,4,1],[1,4,5,2],[2,5,3,0]];
      for (const f of faces) {
        const a=vertices[f[0]];
        if (vertices[f[1]].vsub(a).cross(vertices[f[2]].vsub(a)).dot(a)<0) f.reverse();
      }
      const body = new CANNON.Body({mass:0,material:this.groundMaterial,collisionFilterGroup:COLLISION_GROUPS.GROUND});
      body.position.set(cx,-0.5,cz);
      body.addShape(new CANNON.ConvexPolyhedron({vertices,faces}));
      this.world.addBody(body);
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
