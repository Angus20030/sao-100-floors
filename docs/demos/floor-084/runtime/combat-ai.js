// AI-assisted original floor implementation for @Angus20030.
import * as THREE from 'three/webgpu';
import { Action } from './controls-camera.js';
import { BOSS_HP, MAX_HP, OUTER_RING_SAFE_RADIUS, PALETTE, PHASES, seedRandom } from './floor.config.js';
import { surfaceAt } from './topology.js';
import { animateRig, createRig, pointRig } from './kitbash-zones.js';
// The three machine enemies. aggro: notice range; speed: chase speed; windup:
// telegraph time; damage on a hit; reach: drone bolt length / crawler lunge
// length / heavy slam radius; recover: the opening after the attack.
const MACHINE = {
    drone: { aggro: 13, speed: 2.2, windup: .95, damage: 10, reach: 11, recover: 1.5 },
    crawler: { aggro: 10, speed: 4.2, windup: .6, damage: 13, reach: 6, recover: 1.6 },
    heavy: { aggro: 10, speed: 1.8, windup: 1.05, damage: 20, reach: 3.2, recover: 1.25 },
};
const DRONE_HEIGHT = 1.55;
const BOLT_WIDTH = .9;
const LUNGE_TIME = .28;
const LIGHT = { windup: .14, strike: .13, recover: .23, damage: 24, motion: 4.1 };
const HEAVY = { windup: .32, strike: .17, recover: .43, damage: 47, motion: 5.9 };
const MAX_SPARKS = 160;
const ARMOR_BONUS = .08;
export function createCombat(scene, material, events, vfx) {
    const tellMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.red, side: THREE.DoubleSide, transparent: true, opacity: .3, depthWrite: false });
    // a red strip along the attack line (drone bolt, crawler lunge) or a ring (heavy slam)
    function telegraph(kind) {
        if (kind !== 'drone' && kind !== 'crawler' && kind !== 'heavy')
            return null;
        const group = new THREE.Group();
        if (kind === 'heavy') {
            const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 48), tellMaterial);
            ring.rotation.x = -Math.PI / 2;
            ring.scale.setScalar(MACHINE.heavy.reach);
            group.add(ring);
        }
        else {
            const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), tellMaterial);
            strip.rotation.x = -Math.PI / 2;
            const length = MACHINE[kind].reach;
            strip.position.x = length / 2;
            strip.scale.set(length, kind === 'drone' ? BOLT_WIDTH * 2 : 1.6, 1);
            group.add(strip);
        }
        group.visible = false;
        scene.add(group);
        return group;
    }
    function createHostile(x, z, hp, kind) {
        const rig = createRig(scene, material, kind);
        rig.root.position.set(x, surfaceAt(x, z) ?? 0, z);
        const radius = kind === 'boss' ? 1.43 : kind === 'heavy' ? .72 : kind === 'crawler' ? .55 : .50;
        return { rig, x, z, homeX: x, homeZ: z, hp, max: hp, heading: Math.PI, radius,
            stage: 'idle', time: 0, angle: Math.PI, pace: 0, boss: kind === 'boss', kind, dash: 0, struck: false, tell: telegraph(kind) };
    }
    const mobs = [
        createHostile(78, -2, 65, 'beast'), createHostile(89, 3.1, 66, 'beast'),
        createHostile(99, -2.5, 80, 'guard'), createHostile(148, 4, 77, 'guard'),
        createHostile(165, -4.2, 97, 'guard'), createHostile(176, 4, 110, 'guard'),
        // machines, appended so the indexes above (canAdvance) stay put
        createHostile(94, 5, 45, 'drone'), createHostile(127, 7, 45, 'drone'),
        createHostile(142, 3, 55, 'crawler'), createHostile(146, -7, 55, 'crawler'), createHostile(160, 6, 55, 'crawler'),
        createHostile(186, 0, 160, 'heavy'),
    ];
    const boss = createHostile(212, 0, BOSS_HP, 'boss');
    const ally = createRig(scene, material, 'ally');
    ally.root.position.set(9, .02, -2);
    const party = { hp: MAX_HP, heals: 4, heading: 0, stance: 0, bossHp: BOSS_HP, phase: 0,
        bossLive: false, clear: false, guarding: false, shake: 0, hurt: 0, levelBonus: 0, combo: 0,
        tell: '', activeTokens: 0, parries: 0, assists: 0, landed: 0, kills: 0 };
    const sparkGeo = new THREE.BoxGeometry(.068, .068, .21);
    // additive hot-copper streaks, stretched along their velocity in playParticles
    const sparkMaterial = new THREE.MeshBasicNodeMaterial({ color: 0xffc98a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const sparks = new THREE.InstancedMesh(sparkGeo, sparkMaterial, MAX_SPARKS);
    sparks.frustumCulled = false;
    sparks.count = 0;
    scene.add(sparks);
    const frame = new THREE.Object3D();
    const random = seedRandom(84126);
    const px = new Float32Array(MAX_SPARKS), py = new Float32Array(MAX_SPARKS), pz = new Float32Array(MAX_SPARKS);
    const dx = new Float32Array(MAX_SPARKS), dy = new Float32Array(MAX_SPARKS), dz = new Float32Array(MAX_SPARKS);
    const life = new Float32Array(MAX_SPARKS);
    let sparkNext = 0;
    const warn = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 54), new THREE.MeshBasicMaterial({
        color: PALETTE.red, side: THREE.DoubleSide, transparent: true, opacity: .72, depthWrite: false,
    }));
    warn.rotation.x = -Math.PI / 2;
    warn.visible = false;
    scene.add(warn);
    // The warning uses the same minimum and maximum radii as the hit check.
    const outerRing = new THREE.Group();
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.visible = false;
    const safeRimOuter = OUTER_RING_SAFE_RADIUS + .17;
    outerRing.add(new THREE.Mesh(new THREE.RingGeometry(safeRimOuter, PHASES[1].reach, 64), new THREE.MeshBasicMaterial({ color: PALETTE.red, side: THREE.DoubleSide, transparent: true, opacity: .26, depthWrite: false })), new THREE.Mesh(new THREE.RingGeometry(OUTER_RING_SAFE_RADIUS, safeRimOuter, 64), new THREE.MeshBasicMaterial({ color: PALETTE.gold, side: THREE.DoubleSide, transparent: true, opacity: .94, depthWrite: false })));
    scene.add(outerRing);
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        color: PALETTE.red, side: THREE.DoubleSide, transparent: true, opacity: .21, depthWrite: false,
    }));
    const laneGroup = new THREE.Group();
    lane.rotation.x = -Math.PI / 2;
    laneGroup.add(lane);
    laneGroup.visible = false;
    scene.add(laneGroup);
    const slash = new THREE.Mesh(new THREE.TorusGeometry(1.2, .035, 6, 22, Math.PI * .8), new THREE.MeshBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: .68, depthWrite: false }));
    slash.rotation.x = Math.PI / 2;
    slash.visible = false;
    scene.add(slash);
    let elapsed = 0, guardAge = 1, iframe = 0, dodgeTime = 0, dodgeCooldown = 0, boost = 0, hitstop = 0;
    let strike = 0, buffer = 0, bufferTime = 0, swingTime = 0, didHit = false, chainExpiry = 0;
    let allyNearX = 9, allyNearZ = -2;
    let startTime = 0;
    let lockTarget;
    let shieldNote = -9;
    const velocity = { x: 0, z: 0 };
    // `toward` biases the spray along the cut (away from the swordsman); NaN sprays all round
    function burst(x, y, z, amount, toward = NaN) {
        for (let i = 0; i < amount; i++) {
            const index = sparkNext++ % MAX_SPARKS;
            const angle = Number.isNaN(toward) || i % 3 === 0 ? random() * Math.PI * 2 : toward + (random() - .5) * 1.5;
            const magnitude = 1 + random() * 8;
            px[index] = x;
            py[index] = y;
            pz[index] = z;
            dx[index] = Math.cos(angle) * magnitude;
            dz[index] = Math.sin(angle) * magnitude;
            dy[index] = 1 + random() * 6;
            life[index] = .18 + random() * .62;
        }
    }
    function playParticles(dt) {
        let written = 0;
        for (let i = 0; i < MAX_SPARKS; i++) {
            if (life[i] <= 0)
                continue;
            life[i] -= dt;
            px[i] += dx[i] * dt;
            pz[i] += dz[i] * dt;
            py[i] += dy[i] * dt;
            dy[i] -= 16.5 * dt;
            const floor = surfaceAt(px[i], pz[i]);
            if (floor !== null && py[i] < floor) {
                py[i] = floor + .01;
                dy[i] *= -.27;
            }
            frame.position.set(px[i], py[i], pz[i]);
            frame.rotation.set(dy[i] * .13, Math.atan2(dx[i], dz[i]), 0);
            const fade = Math.min(1, life[i] * 7);
            frame.scale.set(fade, fade, fade * (1 + Math.hypot(dx[i], dy[i], dz[i]) * .28));
            frame.updateMatrix();
            sparks.setMatrixAt(written++, frame.matrix);
        }
        sparks.count = written;
        if (written)
            sparks.instanceMatrix.needsUpdate = true;
    }
    function nearest(p, radius) {
        let result;
        let best = radius * radius;
        if (party.bossLive && boss.hp > 0) {
            const d = (p.x - boss.x) ** 2 + (p.z - boss.z) ** 2;
            if (d <= best) {
                result = boss;
                best = d;
            }
        }
        for (const mob of mobs) {
            if (!mob.hp)
                continue;
            const d = (p.x - mob.x) ** 2 + (p.z - mob.z) ** 2;
            if (d < best) {
                result = mob;
                best = d;
            }
        }
        return result;
    }
    function hurtHostile(hostile, damage, stagger = false) {
        const boundary = hostile.boss ? 400 - party.phase * 100 : 0;
        hostile.hp = Math.max(boundary, hostile.hp - damage);
        if (hostile.boss) {
            party.bossHp = hostile.hp;
            if (hostile.hp === boundary && party.phase < PHASES.length - 1) {
                party.phase++;
                hostile.stage = 'idle';
                hostile.time = .58;
                party.tell = PHASES[party.phase].name;
                events.effect('warning', hostile.x, hostile.z);
            }
            if (stagger) {
                party.stance = Math.min(1, party.stance + .36);
                if (party.stance >= .995) {
                    hostile.stage = 'recovery';
                    hostile.time = 2.55;
                    party.stance = 0;
                    events.message('架勢崩解 · Q 切入連攜');
                }
            }
        }
        if (!hostile.hp) {
            hostile.rig.root.visible = false;
            if (hostile.tell)
                hostile.tell.visible = false;
            burst(hostile.x, hostile.rig.root.position.y + 1.23, hostile.z, hostile.boss ? 160 : 38);
            if (hostile.boss) {
                party.clear = true;
                party.tell = '';
                warn.visible = laneGroup.visible = outerRing.visible = false;
            }
            else {
                party.kills++;
            }
            events.defeated(hostile.boss);
        }
    }
    function damagePlayer(amount, from, p) {
        if (iframe > 0 || p.x < 41)
            return;
        const facing = Math.cos(party.heading) * (from.x - p.x) + Math.sin(party.heading) * (from.z - p.z);
        if (party.guarding && facing > -.15) {
            if (guardAge < .235) {
                iframe = .42;
                hitstop = .054;
                party.shake = .14;
                party.parries++;
                events.effect('parry', p.x, p.z);
                events.message('完美彈反 · 敵人破綻');
                from.stage = 'recovery';
                from.time = Math.max(from.time, 1.32);
                hurtHostile(from, from.boss ? 14 : 18, true);
                burst(p.x, p.y + 1.04, p.z, 139);
                return;
            }
            amount = Math.ceil(amount * .27);
            events.effect('parry', p.x, p.z);
        }
        iframe = .39;
        party.hurt = .65;
        party.shake = .13;
        party.hp = Math.max(0, party.hp - amount);
        events.damage(amount, false);
    }
    function machineAi(mob, kind, p, dt, permit) {
        const spec = MACHINE[kind];
        const deltaX = p.x - mob.x, deltaZ = p.z - mob.z;
        const dist = Math.hypot(deltaX, deltaZ);
        mob.rig.root.visible = dist < 56;
        mob.time -= dt;
        mob.pace = 0;
        const step = (dirX, dirZ, speed) => {
            const nx = mob.x + dirX * speed * dt, nz = mob.z + dirZ * speed * dt;
            if (Math.abs(nx - mob.homeX) < 10 && Math.abs(nz - mob.homeZ) < 7 && surfaceAt(nx, nz) !== null) {
                mob.x = nx;
                mob.z = nz;
                return true;
            }
            return false;
        };
        if (mob.stage === 'idle' && dist < spec.aggro && p.x >= 48) {
            mob.heading = Math.atan2(deltaZ, deltaX);
            const ux = deltaX / dist, uz = deltaZ / dist;
            let ready = false;
            if (kind === 'drone') {
                // keeps to the middle distance: closes in from far, backs off when crowded
                if (dist > 8) {
                    if (step(ux, uz, spec.speed))
                        mob.pace = .6;
                }
                else if (dist < 4.5) {
                    if (step(-ux, -uz, spec.speed * .8))
                        mob.pace = .4;
                }
                ready = dist <= 9;
            }
            else {
                const close = kind === 'crawler' ? spec.reach - .5 : 2.4;
                if (dist > close) {
                    if (step(ux, uz, spec.speed))
                        mob.pace = kind === 'crawler' ? 1 : .6;
                }
                else
                    ready = true;
            }
            if (ready && permit && mob.time <= 0) {
                mob.stage = 'windup';
                mob.time = spec.windup;
                mob.angle = mob.heading;
                if (kind === 'heavy')
                    events.effect('warning', mob.x, mob.z);
            }
        }
        else if (mob.stage === 'windup' && mob.time <= 0) {
            mob.stage = 'recovery';
            mob.time = spec.recover;
            if (kind === 'drone') {
                const along = Math.cos(mob.angle) * deltaX + Math.sin(mob.angle) * deltaZ;
                const lateral = Math.abs(-Math.sin(mob.angle) * deltaX + Math.cos(mob.angle) * deltaZ);
                events.effect('swing', mob.x, mob.z);
                if (along > 0 && along < spec.reach && lateral < BOLT_WIDTH) {
                    damagePlayer(spec.damage, mob, p);
                    burst(p.x, p.y + 1.1, p.z, 24);
                }
            }
            else if (kind === 'crawler') {
                mob.dash = LUNGE_TIME;
                mob.struck = false;
                events.effect('swing', mob.x, mob.z);
            }
            else {
                if (dist < spec.reach)
                    damagePlayer(spec.damage, mob, p);
                vfx?.shockwave(mob.x, surfaceAt(mob.x, mob.z) ?? p.y, mob.z);
                party.shake = Math.max(party.shake, .09);
            }
        }
        else if (mob.stage === 'recovery') {
            if (mob.dash > 0) {
                // the lunge: a straight dash along the telegraphed line
                mob.dash -= dt;
                step(Math.cos(mob.angle), Math.sin(mob.angle), spec.reach / LUNGE_TIME);
                mob.pace = 1;
                if (!mob.struck && Math.hypot(p.x - mob.x, p.z - mob.z) < 1.15) {
                    mob.struck = true;
                    damagePlayer(spec.damage, mob, p);
                }
            }
            if (mob.time <= 0) {
                mob.stage = 'idle';
                mob.time = .5;
            }
        }
        const ground = surfaceAt(mob.x, mob.z) ?? 0;
        mob.rig.root.position.set(mob.x, ground + (kind === 'drone' ? DRONE_HEIGHT : 0), mob.z);
        pointRig(mob.rig, kind === 'drone' && mob.stage === 'windup' ? mob.angle : mob.heading);
        animateRig(mob.rig, elapsed, mob.pace, mob.stage === 'windup' ? .3 : mob.stage === 'recovery' && kind !== 'drone' ? .6 : 0);
        if (mob.tell) {
            mob.tell.visible = mob.stage === 'windup';
            if (mob.tell.visible) {
                mob.tell.position.set(mob.x, ground + .04, mob.z);
                mob.tell.rotation.y = -mob.angle;
            }
        }
    }
    function ai(mob, p, dt, permit) {
        if (mob.hp <= 0)
            return;
        if (mob.kind === 'drone' || mob.kind === 'crawler' || mob.kind === 'heavy') {
            machineAi(mob, mob.kind, p, dt, permit);
            return;
        }
        const deltaX = p.x - mob.x, deltaZ = p.z - mob.z;
        const dist = Math.hypot(deltaX, deltaZ);
        mob.rig.root.visible = dist < 56;
        const config = PHASES[party.phase];
        mob.time -= dt;
        mob.pace = 0;
        if (mob.stage === 'idle' && dist < (mob.boss ? 26 : 12) && p.x >= 48) {
            mob.heading = Math.atan2(deltaZ, deltaX);
            const striking = mob.boss ? (party.phase >= 2 ? 7 : 4.9) : 2.05;
            if (dist > striking) {
                const speed = mob.boss ? 2.6 : 2.93;
                const nx = mob.x + deltaX / dist * speed * dt;
                const nz = mob.z + deltaZ / dist * speed * dt;
                const allowed = mob.boss ? nx > 186 && nx < 225 && Math.abs(nz) < 22 :
                    Math.abs(nx - mob.homeX) < 10 && Math.abs(nz - mob.homeZ) < 7;
                if (allowed && surfaceAt(nx, nz) !== null) {
                    mob.x = nx;
                    mob.z = nz;
                    mob.pace = .72;
                }
            }
            else if (permit && mob.time <= 0) {
                mob.stage = 'windup';
                mob.time = mob.boss ? config.windup : .69;
                mob.angle = mob.heading;
                if (mob.boss) {
                    party.tell = config.warning;
                    events.effect('warning', mob.x, mob.z);
                }
            }
        }
        else if (mob.stage === 'windup' && mob.time <= 0) {
            const horizontal = Math.cos(mob.angle) * deltaX + Math.sin(mob.angle) * deltaZ;
            const lateral = Math.abs(-Math.sin(mob.angle) * deltaX + Math.cos(mob.angle) * deltaZ);
            let hit = dist < (mob.boss ? config.reach : 3) && horizontal > -.65;
            if (mob.boss && party.phase === 1)
                hit = dist > OUTER_RING_SAFE_RADIUS && dist < config.reach;
            if (mob.boss && (party.phase === 2 || party.phase === 4))
                hit = horizontal > 0 && horizontal < config.reach && lateral < 1.75;
            mob.stage = 'recovery';
            mob.time = mob.boss ? config.recovery : .95;
            if (hit)
                damagePlayer(mob.boss ? config.damage : 11, mob, p);
            // 歸零: the charge lands with a ground shockwave (visual only, the hit test above is unchanged)
            if (mob.boss && party.phase === PHASES.length - 1)
                vfx?.shockwave(mob.x, surfaceAt(mob.x, mob.z) ?? p.y, mob.z);
            if (mob.boss) {
                party.tell = '破綻 · 可用 Q 切入';
                party.shake = Math.max(party.shake, .07);
            }
        }
        else if (mob.stage === 'recovery' && mob.time <= 0) {
            mob.stage = 'idle';
            mob.time = mob.boss ? .52 : .42;
            if (mob.boss)
                party.tell = '';
        }
        const y = surfaceAt(mob.x, mob.z) ?? 0;
        mob.rig.root.position.set(mob.x, y, mob.z);
        pointRig(mob.rig, mob.heading);
        animateRig(mob.rig, elapsed, mob.pace, mob.stage === 'windup' ? .28 : mob.stage === 'recovery' ? .56 : 0, mob.stage === 'windup' ? -.13 : 0);
    }
    function triggerBoss() {
        if (party.bossLive || party.clear)
            return;
        party.bossLive = true;
        startTime = 2.5;
        boss.time = .85;
        party.tell = '鋼冠殿封鎖 · 準備迎戰';
        events.effect('warning', boss.x, boss.z);
    }
    function reset(hp, heals) {
        party.hp = hp;
        party.heals = heals;
        iframe = 1;
        party.hurt = 0;
        party.shake = 0;
        party.combo = 0;
        party.stance = 0;
        party.tell = '';
        party.guarding = false;
        strike = buffer = dodgeTime = boost = 0;
        lockTarget = undefined;
        if (party.bossLive && !party.clear) {
            boss.hp = BOSS_HP;
            boss.x = boss.homeX;
            boss.z = boss.homeZ;
            boss.stage = 'idle';
            party.bossHp = BOSS_HP;
            party.phase = 0;
            party.bossLive = false;
        }
        for (const mob of mobs) {
            if (!mob.hp)
                continue;
            mob.x = mob.homeX;
            mob.z = mob.homeZ;
            mob.time = .7;
            mob.stage = 'idle';
            mob.dash = 0;
            if (mob.tell)
                mob.tell.visible = false;
        }
    }
    function restoreBossClear() {
        party.clear = true;
        party.bossHp = 0;
        boss.hp = 0;
        boss.rig.root.visible = false;
    }
    function update(p, motionX, motionZ, yaw, sprint, guarding, input, dt) {
        elapsed += dt;
        playParticles(dt);
        startTime = Math.max(0, startTime - dt);
        iframe -= dt;
        dodgeTime -= dt;
        dodgeCooldown -= dt;
        boost -= dt;
        chainExpiry -= dt;
        if (chainExpiry <= 0)
            party.combo = 0;
        party.hurt = Math.max(0, party.hurt - dt);
        party.shake *= Math.exp(-dt * 9);
        if (guarding && !party.guarding)
            guardAge = 0;
        else
            guardAge += dt;
        party.guarding = guarding;
        const inputLength = Math.hypot(motionX, motionZ);
        if (inputLength > .1 && strike === 0 && dodgeTime <= 0)
            party.heading = Math.atan2(motionZ, motionX);
        if (input & Action.lock)
            lockTarget = lockTarget ? undefined : nearest(p, 19);
        if (lockTarget && (!lockTarget.hp || Math.hypot(lockTarget.x - p.x, lockTarget.z - p.z) > 24))
            lockTarget = undefined;
        if (lockTarget && strike === 0 && dodgeTime <= 0)
            party.heading = Math.atan2(lockTarget.z - p.z, lockTarget.x - p.x);
        if (guarding && inputLength <= .1 && !lockTarget && strike === 0) {
            const contact = nearest(p, 7);
            if (contact)
                party.heading = Math.atan2(contact.z - p.z, contact.x - p.x);
        }
        if ((input & Action.heal) && party.heals > 0 && party.hp < MAX_HP) {
            party.hp = Math.min(MAX_HP, party.hp + 45);
            party.heals--;
            events.effect('heal', p.x, p.z);
            events.message('回復結晶 · +45 HP');
        }
        if ((input & Action.dodge) && dodgeCooldown <= 0 && startTime <= 0) {
            dodgeTime = .30;
            dodgeCooldown = .52;
            iframe = .33;
            strike = 0;
            party.heading = inputLength > .1 ? Math.atan2(motionZ, motionX) : yaw;
        }
        const strikeInput = input & (Action.light | Action.heavy);
        if (strikeInput) {
            buffer = strikeInput & Action.heavy ? Action.heavy : Action.light;
            bufferTime = .12;
        }
        if (buffer && strike === 0 && dodgeTime <= 0 && startTime <= 0) {
            strike = buffer;
            buffer = 0;
            swingTime = 0;
            didHit = false;
            const target = lockTarget ?? nearest(p, 7);
            if (target)
                party.heading = Math.atan2(target.z - p.z, target.x - p.x);
            events.effect('swing', p.x, p.z);
        }
        bufferTime -= dt;
        if (bufferTime <= 0)
            buffer = 0;
        const style = strike === Action.heavy ? HEAVY : LIGHT;
        let swing = false;
        if (hitstop > 0)
            hitstop -= dt;
        else if (strike) {
            swingTime += dt;
            swing = swingTime >= style.windup && swingTime <= style.windup + style.strike;
            if (swing && !didHit) {
                const target = lockTarget ?? nearest(p, 3);
                if (target) {
                    const diffX = target.x - p.x, diffZ = target.z - p.z;
                    const range = 1.15 + target.radius + .9;
                    if (Math.hypot(diffX, diffZ) < range && diffX * Math.cos(party.heading) + diffZ * Math.sin(party.heading) > -.15) {
                        // a slightly longer freeze on contact than before (.058/.031 s), so hits read
                        didHit = true;
                        hitstop = strike === Action.heavy ? .08 : .038;
                        events.impact?.(strike === Action.heavy);
                        party.shake = strike === Action.heavy ? .105 : .055;
                        const exposed = target.stage === 'recovery' ? 1.28 : 1;
                        let damage = Math.round(style.damage * (1 + party.levelBonus * ARMOR_BONUS) * exposed * (boost > 0 ? 1.35 : 1));
                        // 鉚甲重衛: the tower shield turns light cuts from the front until it is off balance
                        if (target.kind === 'heavy' && target.stage !== 'recovery' && strike !== Action.heavy &&
                            Math.cos(target.heading) * -diffX + Math.sin(target.heading) * -diffZ > Math.hypot(diffX, diffZ) * .5) {
                            damage = Math.max(1, Math.round(damage * .2));
                            events.effect('parry', target.x, target.z);
                            if (elapsed - shieldNote > 2.5) {
                                shieldNote = elapsed;
                                events.message('塔盾擋下輕擊 · 用重擊、彈反或繞到側面');
                            }
                        }
                        hurtHostile(target, damage, strike === Action.heavy);
                        party.combo++;
                        party.landed++;
                        chainExpiry = 3;
                        burst(target.x, p.y + 1.06, target.z, strike === Action.heavy ? 65 : 27, party.heading);
                        events.effect('hit', target.x, target.z);
                        events.damage(damage, true);
                    }
                }
            }
            if (swingTime >= style.windup + style.strike + style.recover)
                strike = 0;
        }
        if ((input & Action.assist) && boost <= -.8) {
            const target = lockTarget ?? nearest(p, 7);
            if (target?.stage === 'recovery' && target.hp > 0) {
                boost = 2.5;
                party.assists++;
                allyNearX = target.x - .8;
                allyNearZ = target.z + 1.5;
                hurtHostile(target, target.boss ? 38 : 50, true);
                target.time = Math.max(target.time, 1.8);
                burst(target.x, p.y + 1.12, target.z, 82);
                events.effect('parry', target.x, target.z);
                events.message('SWITCH! · 側翼增傷');
            }
            else
                events.message('敵人收招時可發動 Switch!');
        }
        let tokens = 0;
        for (const mob of mobs)
            if (mob.stage === 'windup' && mob.hp > 0)
                tokens++;
        for (const mob of mobs) {
            const old = mob.stage;
            ai(mob, p, dt, tokens < 2);
            if (old !== mob.stage) {
                if (old === 'windup')
                    tokens--;
                if (mob.stage === 'windup')
                    tokens++;
            }
        }
        party.activeTokens = Math.max(0, tokens);
        if (party.bossLive && !party.clear) {
            if (startTime <= 0)
                ai(boss, p, dt, true);
        }
        const bossWarn = party.bossLive && !party.clear && boss.stage === 'windup';
        laneGroup.visible = bossWarn && (party.phase === 2 || party.phase === 4);
        if (laneGroup.visible) {
            const range = PHASES[party.phase].reach;
            laneGroup.position.set(boss.x, boss.rig.root.position.y + .035, boss.z);
            laneGroup.rotation.y = -boss.angle;
            lane.position.x = range / 2;
            lane.scale.set(range, 3.5, 1);
        }
        outerRing.visible = bossWarn && party.phase === 1;
        if (outerRing.visible) {
            outerRing.position.set(boss.x, boss.rig.root.position.y + .047, boss.z);
        }
        warn.visible = bossWarn && !laneGroup.visible;
        if (warn.visible) {
            warn.position.set(boss.x, boss.rig.root.position.y + .035, boss.z);
            warn.scale.setScalar(PHASES[party.phase].reach);
        }
        // Two and a half metres to the side and behind, so the two swords never cross.
        const allyX = p.x - Math.cos(yaw) * 2.3 + Math.sin(yaw) * 2.5;
        const allyZ = p.z - Math.sin(yaw) * 2.3 - Math.cos(yaw) * 2.5;
        allyNearX += (allyX - allyNearX) * dt * (boost > 1.6 ? 1 : 5);
        allyNearZ += (allyZ - allyNearZ) * dt * (boost > 1.6 ? 1 : 5);
        const allyFloor = surfaceAt(allyNearX, allyNearZ);
        ally.root.visible = allyFloor !== null;
        ally.root.position.set(allyNearX, allyFloor ?? p.y, allyNearZ);
        pointRig(ally, party.heading);
        // The companion mirrors the player's guard and swings (heavy ones with a
        // visible wind-up); this is animation only, hits and timing are unchanged.
        const allyAction = boost > 1.65 ? .55 : strike ? Math.min(.999, swingTime / (strike === Action.heavy ? .92 : .5)) : 0;
        animateRig(ally, elapsed, inputLength, allyAction, 0, { guard: party.guarding, heavy: strike === Action.heavy && boost <= 1.65 });
        const heavyActive = strike === Action.heavy && !party.guarding && p.x >= 41 &&
            swingTime >= HEAVY.windup - .03 && swingTime <= HEAVY.windup + HEAVY.strike + .16;
        vfx?.crescent(p.x, p.y, p.z, party.heading, heavyActive ? (swingTime - HEAVY.windup + .03) / (HEAVY.strike + .19) : null);
        vfx?.tick(dt);
        slash.visible = swing && !party.guarding && p.x >= 41 && strike !== Action.heavy;
        if (slash.visible) {
            slash.position.set(p.x + Math.cos(party.heading) * 1.05, p.y + 1.04, p.z + Math.sin(party.heading) * 1.05);
            slash.rotation.z = party.heading + swingTime * 6;
        }
        let speed = guarding ? 2.1 : sprint ? 10 : 6.3;
        if (p.x < 41 && strike)
            speed *= .3;
        velocity.x = startTime > 0 ? 0 : motionX * speed;
        velocity.z = startTime > 0 ? 0 : motionZ * speed;
        if (startTime <= 0 && (dodgeTime > 0 || swing)) {
            const impulse = dodgeTime > 0 ? 14 : style.motion;
            velocity.x += Math.cos(party.heading) * impulse;
            velocity.z += Math.sin(party.heading) * impulse;
        }
        return velocity;
    }
    const canAdvance = () => !mobs[5].hp;
    // hounds still standing on 三衡風橋, for the 風橋巡邏 commission
    const beastsLeft = () => mobs.filter(mob => mob.rig.kind === 'beast' && mob.hp > 0).length;
    // the machine enemies, for telemetry and tests
    const machines = () => mobs.slice(6).map(mob => ({ kind: mob.kind, hp: mob.hp, stage: mob.stage, x: +mob.x.toFixed(2), z: +mob.z.toFixed(2) }));
    return { party, update, triggerBoss, reset, restoreBossClear, canAdvance, beastsLeft, machines,
        attackPose: () => strike ? Math.min(.999, swingTime / (strike === Action.heavy ? .92 : .5)) : 0,
        cinematic: () => startTime / 2.5,
        repositionAlly(x, z) { allyNearX = x - 1; allyNearZ = z - 1; },
        getTarget: () => lockTarget?.rig.root.position };
}
