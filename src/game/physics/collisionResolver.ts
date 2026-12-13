import * as THREE from 'three';
import { WorldBoxCollider } from '../types';
import { AirBangHit, PHYSICS_CONSTANTS, PhysicsWorldData, WallCollisionHit } from './types';
import { WorldQuerySolver } from './worldQueries';
import { getColliderGrid } from './colliderGrid';

/**
 * Handles AABB/capsule ceiling and horizontal collider resolution,
 * including pre-step penetration recovery and high-speed wall-slam / air-bang contact tracking.
 */
export class CollisionResolver {
  public readonly wallCollisionHit: WallCollisionHit = {
    hit: false,
    nx: 0,
    nz: 0,
    inwardSpeed: 0,
    dirDot: 0,
    maxBoxY: 0,
    minBoxY: 0,
  };

  public readonly airBangHit: AirBangHit = {
    hit: false,
    kind: 'wall',
    obstacleRelTop: 1.8,
    obstacleRelBot: 0,
    nx: 0,
    ny: 0,
    nz: 0,
    inwardSpeed: 0,
    preVx: 0,
    preVy: 0,
    preVz: 0,
    contactX: 0,
    contactY: 0,
    contactZ: 0,
  };

  private readonly queries: WorldQuerySolver;
  private ceilBuf: Int32Array | null = null;
  private horizBuf: Int32Array | null = null;

  constructor(queries: WorldQuerySolver) {
    this.queries = queries;
  }

  private getCeilBuf(len: number): Int32Array {
    if (!this.ceilBuf || this.ceilBuf.length < len) {
      this.ceilBuf = new Int32Array(len);
    }
    return this.ceilBuf;
  }

  private getHorizBuf(len: number): Int32Array {
    if (!this.horizBuf || this.horizBuf.length < len) {
      this.horizBuf = new Int32Array(len);
    }
    return this.horizBuf;
  }

  public resetWallCollisionHit(): void {
    this.wallCollisionHit.hit = false;
    this.wallCollisionHit.inwardSpeed = 0;
    this.wallCollisionHit.wallSlamKind = 'WALL_SLAM';
    this.airBangHit.hit = false;
    this.airBangHit.inwardSpeed = 0;
    this.airBangHit.doorBlocked = false;
    this.airBangHit.isThinObstacle = false;
    this.airBangHit.obstacleRelTop = 1.8;
    this.airBangHit.obstacleRelBot = 0;
  }

  private recordWallAndAirBangHit(
    box: WorldBoxCollider,
    pos: THREE.Vector3,
    height: number,
    radius: number,
    preVx: number,
    preVz: number,
    nx: number,
    nz: number,
    dot: number,
    trackAirBang: boolean,
    preAirVy: number,
    climbRejectedForRagdoll: boolean
  ): void {
    const vLen = Math.hypot(preVx, preVz);
    const dirDot = vLen > 1e-4 ? dot / vLen : -1;
    const relTop = box.maxY - pos.y;
    const relBot = box.minY - pos.y;
    const isUpperBeam = relBot >= 0.92 && relBot <= height - 0.01 && box.maxY - box.minY <= 0.75;
    const isThinLowHurdle =
      relTop >= 0.36 &&
      relTop <= 1.15 &&
      relBot < 0.45 &&
      Math.min(box.maxX - box.minX, box.maxZ - box.minZ) <= 0.65;
    const isTallWall = box.maxY >= pos.y + 1.62 && box.minY <= pos.y + 1.48;
    if (
      -dot > this.wallCollisionHit.inwardSpeed &&
      (isUpperBeam || isThinLowHurdle || isTallWall)
    ) {
      this.wallCollisionHit.hit = true;
      this.wallCollisionHit.nx = nx;
      this.wallCollisionHit.nz = nz;
      this.wallCollisionHit.inwardSpeed = -dot;
      this.wallCollisionHit.dirDot = dirDot;
      this.wallCollisionHit.maxBoxY = box.maxY;
      this.wallCollisionHit.minBoxY = box.minY;
      this.wallCollisionHit.wallSlamKind = isUpperBeam
        ? 'UPPER_BONK'
        : isThinLowHurdle && !isTallWall
        ? 'LOW_TRIP'
        : 'WALL_SLAM';
    }
    const isLowRailOrCrate = relTop >= 0.16 && relTop <= 1.38 && relBot < 0.85;
    const minAirBangSpd = climbRejectedForRagdoll
      ? 1.45
      : isLowRailOrCrate
      ? 1.55
      : isUpperBeam
      ? 1.65
      : 3.1;
    const minAirBangDot = climbRejectedForRagdoll
      ? -0.18
      : isLowRailOrCrate
      ? -0.22
      : isUpperBeam
      ? -0.25
      : -0.45;
    if (
      trackAirBang &&
      !box.isStairStep &&
      -dot >= minAirBangSpd &&
      dirDot <= minAirBangDot &&
      relTop >= 0.16 &&
      relBot <= height - 0.01 &&
      (!this.airBangHit.hit || -dot > this.airBangHit.inwardSpeed)
    ) {
      const spanAlongApproach =
        Math.abs(nx) >= Math.abs(nz) ? box.maxX - box.minX : box.maxZ - box.minZ;
      this.airBangHit.hit = true;
      this.airBangHit.kind = 'wall';
      this.airBangHit.isThinObstacle = spanAlongApproach <= 0.65;
      this.airBangHit.obstacleRelTop = relTop;
      this.airBangHit.obstacleRelBot = relBot;
      this.airBangHit.nx = nx;
      this.airBangHit.ny = 0;
      this.airBangHit.nz = nz;
      this.airBangHit.inwardSpeed = -dot;
      this.airBangHit.preVx = preVx;
      this.airBangHit.preVy = preAirVy;
      this.airBangHit.preVz = preVz;
      this.airBangHit.contactX = pos.x - nx * radius;
      this.airBangHit.contactY = THREE.MathUtils.clamp(
        pos.y + (isUpperBeam ? relBot + 0.14 : Math.min(0.95, Math.max(0.22, relTop * 0.72))),
        box.minY + 0.05,
        box.maxY - 0.05
      );
      this.airBangHit.contactZ = pos.z - nz * radius;
    }
  }

  public resolveCeilingCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number,
    trackAirBang = false
  ): void {
    if (vel.y <= 0) return;
    const r = PHYSICS_CONSTANTS.PLAYER_RADIUS * 0.86;
    const preVx = vel.x;
    const preVy = vel.y;
    const preVz = vel.z;
    const colliders = world.colliders;
    const grid = getColliderGrid(colliders);
    const buf = this.getCeilBuf(colliders.length);
    const count = grid.collectAabb(pos.x - r, pos.x + r, pos.z - r, pos.z + r, buf, true);
    for (let k = 0; k < count; k++) {
      const box = colliders[buf[k]];
      if (this.queries.circleOverlapsBox(pos.x, pos.z, r, box)) {
        if (box.minY >= pos.y + 0.32 && pos.y + height > box.minY && pos.y < box.minY) {
          if (trackAirBang && preVy >= 1.15 && (!this.airBangHit.hit || preVy > this.airBangHit.inwardSpeed)) {
            this.airBangHit.hit = true;
            this.airBangHit.kind = 'ceiling';
            this.airBangHit.obstacleRelTop = box.maxY - pos.y;
            this.airBangHit.obstacleRelBot = box.minY - pos.y;
            this.airBangHit.nx = 0;
            this.airBangHit.ny = -1;
            this.airBangHit.nz = 0;
            this.airBangHit.inwardSpeed = Math.max(preVy, Math.hypot(preVx, preVy, preVz));
            this.airBangHit.preVx = preVx;
            this.airBangHit.preVy = preVy;
            this.airBangHit.preVz = preVz;
            this.airBangHit.contactX = pos.x;
            this.airBangHit.contactY = box.minY;
            this.airBangHit.contactZ = pos.z;
          }
          pos.y = box.minY - height;
          vel.y = 0;
        }
      }
    }
  }

  public resolveHorizontalCollisions(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    height: number,
    stepAllowance: number,
    bounceFactor = 0,
    prevX = pos.x,
    prevZ = pos.z,
    trackAirBang = false,
    preAirVy = vel.y,
    climbRejectedForRagdoll = false
  ): void {
    const radius = PHYSICS_CONSTANTS.PLAYER_RADIUS;
    const rSq = radius * radius;
    const colliders = world.colliders;
    const grid = getColliderGrid(colliders);
    const buf = this.getHorizBuf(colliders.length);
    const qPad = radius + 0.55;

    for (let pass = 0; pass < 3; pass++) {
      let passChanged = false;
      const count = grid.collectAabb(
        Math.min(pos.x, prevX) - qPad,
        Math.max(pos.x, prevX) + qPad,
        Math.min(pos.z, prevZ) - qPad,
        Math.max(pos.z, prevZ) + qPad,
        buf,
        true
      );
      for (let k = 0; k < count; k++) {
        const box = colliders[buf[k]];
        if (box.maxY <= pos.y + stepAllowance || box.minY >= pos.y + height) {
          continue;
        }
        if (box.isStairStep && box.maxY <= pos.y + 0.20 && vel.y >= -2.5) {
          if (
            this.queries.circleOverlapsBox(pos.x, pos.z, radius, box) &&
            this.queries.hasOverheadClearance(world, pos.x, box.maxY, pos.z, height)
          ) {
            pos.y = box.maxY;
            if (vel.y < 0) vel.y = 0;
            passChanged = true;
            continue;
          }
        }

        const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < rSq) {
          passChanged = true;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const overlap = radius - dist;
            const nx = dx / dist;
            const nz = dz / dist;
            pos.x += nx * overlap;
            pos.z += nz * overlap;

            const dot = vel.x * nx + vel.z * nz;
            if (dot < 0) {
              const preVx = vel.x;
              const preVz = vel.z;
              this.recordWallAndAirBangHit(
                box,
                pos,
                height,
                radius,
                preVx,
                preVz,
                nx,
                nz,
                dot,
                trackAirBang,
                preAirVy,
                climbRejectedForRagdoll
              );
              vel.x -= (1 + bounceFactor) * dot * nx;
              vel.z -= (1 + bounceFactor) * dot * nz;
            }
          } else {
            if (
              box.isStairStep &&
              box.maxY - pos.y <= 0.34 &&
              this.queries.hasOverheadClearance(world, pos.x, box.maxY, pos.z, height)
            ) {
              pos.y = box.maxY;
              if (vel.y < 0) vel.y = 0;
              continue;
            }
            // Center entered collider: always push back toward pre-step approach side, never through thin walls/railings
            const preVx = vel.x;
            const preVz = vel.z;
            const penLeft = Math.abs(prevX - box.minX);
            const penRight = Math.abs(box.maxX - prevX);
            const penFront = Math.abs(prevZ - box.minZ);
            const penBack = Math.abs(box.maxZ - prevZ);
            const minPen = Math.min(penLeft, penRight, penFront, penBack);
            let nx = 0;
            let nz = 0;
            if (minPen === penLeft) {
              nx = -1;
              pos.x = box.minX - radius;
              if (vel.x > 0) vel.x *= -bounceFactor;
            } else if (minPen === penRight) {
              nx = 1;
              pos.x = box.maxX + radius;
              if (vel.x < 0) vel.x *= -bounceFactor;
            } else if (minPen === penFront) {
              nz = -1;
              pos.z = box.minZ - radius;
              if (vel.z > 0) vel.z *= -bounceFactor;
            } else {
              nz = 1;
              pos.z = box.maxZ + radius;
              if (vel.z < 0) vel.z *= -bounceFactor;
            }
            const dot = preVx * nx + preVz * nz;
            if (dot < 0) {
              this.recordWallAndAirBangHit(
                box,
                pos,
                height,
                radius,
                preVx,
                preVz,
                nx,
                nz,
                dot,
                trackAirBang,
                preAirVy,
                climbRejectedForRagdoll
              );
            }
          }
        }
      }
      if (!passChanged) break;
    }
  }

  public resolveStandClearance(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    height: number
  ): void {
    const radius = PHYSICS_CONSTANTS.PLAYER_RADIUS + 0.03;
    const rSq = radius * radius;
    const colliders = world.colliders;
    const grid = getColliderGrid(colliders);
    const buf = this.getHorizBuf(colliders.length);

    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      const qPad = radius + 0.45;
      const count = grid.collectAabb(
        pos.x - qPad,
        pos.x + qPad,
        pos.z - qPad,
        pos.z + qPad,
        buf,
        true
      );
      for (let k = 0; k < count; k++) {
        const box = colliders[buf[k]];
        if (box.maxY <= pos.y + 0.14 || box.minY >= pos.y + height) {
          continue;
        }
        const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq < rSq) {
          changed = true;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const overlap = radius - dist;
            pos.x += (dx / dist) * overlap;
            pos.z += (dz / dist) * overlap;
          } else {
            const penLeft = Math.abs(pos.x - box.minX);
            const penRight = Math.abs(box.maxX - pos.x);
            const penFront = Math.abs(pos.z - box.minZ);
            const penBack = Math.abs(box.maxZ - pos.z);
            const minPen = Math.min(penLeft, penRight, penFront, penBack);
            if (minPen === penLeft) {
              pos.x = box.minX - radius;
            } else if (minPen === penRight) {
              pos.x = box.maxX + radius;
            } else if (minPen === penFront) {
              pos.z = box.minZ - radius;
            } else {
              pos.z = box.maxZ + radius;
            }
          }
        }
      }

      for (let d = 0; d < world.doors.length; d++) {
        const door = world.doors[d];
        if (pos.y >= door.baseY + door.height || pos.y + height <= door.baseY + 0.05) {
          continue;
        }
        const ca = Math.cos(-door.angle);
        const sa = Math.sin(-door.angle);
        const ux = door.closedDirX * ca - door.closedDirZ * sa;
        const uz = door.closedDirX * sa + door.closedDirZ * ca;
        const nx = -uz;
        const nz = ux;
        const rx = pos.x - door.hingeX;
        const rz = pos.z - door.hingeZ;
        const proj = rx * ux + rz * uz;
        const perp = rx * nx + rz * nz;
        const halfThick = door.thickness * 0.5 + radius;
        const clampedProj = THREE.MathUtils.clamp(proj, 0, door.width);
        const alongDiff = proj - clampedProj;
        const distSq = alongDiff * alongDiff + perp * perp;
        if (distSq < halfThick * halfThick) {
          changed = true;
          if (Math.abs(alongDiff) <= 1e-4) {
            const sign = perp >= 0 ? 1 : -1;
            const push = halfThick - Math.abs(perp);
            pos.x += nx * sign * push;
            pos.z += nz * sign * push;
          } else {
            const dist = Math.sqrt(distSq);
            const overlap = halfThick - dist;
            const px = (alongDiff * ux + perp * nx) / dist;
            const pz = (alongDiff * uz + perp * nz) / dist;
            pos.x += px * overlap;
            pos.z += pz * overlap;
          }
        }
      }

      if (!changed) break;
    }
  }
}

