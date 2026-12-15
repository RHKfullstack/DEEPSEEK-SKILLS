import test from "node:test";
import assert from "node:assert/strict";
import {
  CORRECTION_SNAP_THRESHOLD_UNITS,
  RealtimeClient,
  SERVER_DEFAULTS,
  TICK_MS,
  distance2D,
  startImpairmentRelay,
  startRealtimeGateway,
} from "../../realtime/index.mjs";
import { connectRaw, sleep, waitFor } from "./helpers.mjs";

async function safeClose(gateway, relay, clients, raws = []) {
  for (const client of clients) {
    try {
      client.close();
    } catch {
      // Already closed.
    }
  }
  for (const raw of raws) {
    try {
      await raw.close();
    } catch {
      // Already closed.
    }
  }
  await sleep(30);
  if (relay) await relay.close();
  if (gateway) await gateway.close();
}

test("real WebSocket gateway: health, authoritative movement, prediction drain and remote interpolation", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const clients = [];
  try {
    const response = await fetch(`${gateway.baseUrl}/healthz`);
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(health.service, "realtime-gateway");
    assert.equal(health.tickRateHz, 60);
    assert.equal(health.snapshotHz, 20);

    const alice = new RealtimeClient({
      url: gateway.wsUrl,
      name: "alice",
      inputProvider: () => ({ moveX: 1, moveY: 0 }),
    });
    const bob = new RealtimeClient({
      url: gateway.wsUrl,
      name: "bob",
      inputProvider: () => ({ moveX: 0, moveY: 1 }),
    });
    clients.push(alice, bob);
    const [aliceWelcome, bobWelcome] = await Promise.all([alice.connect(), bob.connect()]);
    assert.equal(aliceWelcome.protocolVersion, 1);
    assert.equal(aliceWelcome.resumed, false);
    assert.ok(aliceWelcome.resumeToken.length >= 32);
    assert.notEqual(alice.playerId, bob.playerId);
    assert.deepEqual(aliceWelcome.config, SERVER_DEFAULTS);
    await Promise.all([alice.waitForFirstSnapshot(), bob.waitForFirstSnapshot()]);

    const startAlice = { x: alice.lastSnapshot.you.x, y: alice.lastSnapshot.you.y };
    const startBob = { x: bob.lastSnapshot.you.x, y: bob.lastSnapshot.you.y };
    assert.ok(Math.abs(startAlice.x - 35) < 1e-6);
    assert.ok(Math.abs(startBob.x - 42) < 1e-6);
    const tickAtStart = gateway.sim.tick;

    alice.startInputLoop();
    bob.startInputLoop();
    await waitFor(() => {
      const serverAlice = gateway.getStats().players.find((player) => player.id === alice.playerId);
      return serverAlice && serverAlice.x > startAlice.x + 0.5;
    }, { timeoutMs: 3000, label: "alice moves on server" });
    await waitFor(() => {
      const serverBob = gateway.getStats().players.find((player) => player.id === bob.playerId);
      return serverBob && serverBob.y > startBob.y + 0.5;
    }, { timeoutMs: 3000, label: "bob moves on server" });
    await waitFor(
      () => {
        bob.getRemotePlayerRenderPosition(alice.playerId);
        return bob.getMetrics().interpolation.interpolatedSamples >= 1;
      },
      { timeoutMs: 2000, intervalMs: 7, label: "bob interpolates remote entities" },
    );
    const renderAlice = bob.getRemotePlayerRenderPosition(alice.playerId);
    assert.ok(renderAlice, "bob must render alice from snapshots");
    assert.ok(renderAlice.x > startAlice.x, "interpolated remote position follows authoritative movement");
    assert.ok(renderAlice.sourceSeqNewer >= 1);

    const elapsedTicks = gateway.sim.tick - tickAtStart;
    const serverAlice = gateway.getStats().players.find((player) => player.id === alice.playerId);
    const moved = distance2D(startAlice, serverAlice);
    const legalMax = (SERVER_DEFAULTS.maxSpeedUnitsPerSec * elapsedTicks * TICK_MS) / 1000 + 0.12;
    assert.ok(moved > 0.5);
    assert.ok(moved <= legalMax, `alice moved ${moved} units, above legal ${legalMax}`);

    await waitFor(() => gateway.sim.stats.inputsApplied > 24, { timeoutMs: 2000, label: "real input ticks applied" });
    alice.stopInputLoop();
    bob.stopInputLoop();
    await waitFor(() => {
      alice.pump();
      bob.pump();
      const stats = gateway.getStats();
      return (
        alice.pendingEvents.length === 0 &&
        bob.pendingEvents.length === 0 &&
        alice.prediction.pendingInputs.length === 0 &&
        bob.prediction.pendingInputs.length === 0 &&
        stats.players.every((player) => player.pendingServerEvents === 0)
      );
    }, { timeoutMs: 4000, label: "clients drain inputs and events" });
    await sleep(140);

    const aliceMetrics = alice.getMetrics();
    const finalSnapshot = alice.lastSnapshot;
    const finalDivergence = Math.hypot(
      aliceMetrics.predictedPosition.x - finalSnapshot.you.x,
      aliceMetrics.predictedPosition.y - finalSnapshot.you.y,
    );
    assert.ok(finalDivergence <= 0.001, `final divergence ${finalDivergence}`);
    assert.equal(aliceMetrics.prediction.snapEvents, 0);
    assert.equal(gateway.sim.stats.inputsRejected, 0);
    assert.ok(gateway.sim.stats.inputsApplied > 20);
    assert.equal(gateway.sim.stats.shotsAccepted, 0);
    assert.equal(gateway.stats.tickOverruns, 0);
    const serverAliceFinal = gateway.getStats().players.find((player) => player.id === alice.playerId);
    assert.ok(distance2D(finalSnapshot.you, serverAliceFinal) <= 0.002);
  } finally {
    await safeClose(gateway, null, clients);
  }
});

test("forged input and event fields are rejected; cooldown rejects rapid fire while a valid hit deals server damage once", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const clients = [];
  try {
    const client = new RealtimeClient({ url: gateway.wsUrl, name: "cheater" });
    clients.push(client);
    await client.connect();
    await client.waitForFirstSnapshot();
    const player = gateway.sim.players.get(client.playerId);
    const before = { x: player.x, y: player.y, hp: player.hp, gold: player.gold, score: player.score };

    client.sendRawForTest(JSON.stringify({ type: "input", seq: 1, moveX: 1, moveY: 0, hp: 999999, x: 99, gold: 999999 }));
    await waitFor(() => client.metrics.rejectCodes.input_unknown_field === 1, { label: "forged input reject" });
    assert.deepEqual({ x: player.x, y: player.y, hp: player.hp, gold: player.gold, score: player.score }, before);
    assert.equal(gateway.sim.stats.inputsRejected, 1);

    client.sendFireAt(gateway.sim.enemy.x, gateway.sim.enemy.y, gateway.sim.timeMs);
    await waitFor(() => gateway.sim.stats.hits === 1 && client.lastAckedClientEventSeq === 1, { label: "first valid hit" });
    assert.equal(gateway.sim.enemy.hp, 75);
    assert.equal(gateway.sim.stats.totalDamage, 25);

    client.sendFireAt(gateway.sim.enemy.x, gateway.sim.enemy.y, gateway.sim.timeMs);
    await waitFor(() => gateway.sim.stats.shotsRejectedCooldown === 1 && client.lastAckedClientEventSeq === 2, {
      label: "cooldown rejection",
    });
    assert.equal(gateway.sim.enemy.hp, 75);
    assert.equal(gateway.sim.stats.shotsAccepted, 1);
    assert.equal(gateway.stats.eventsRejectedGameplay, 1);

    client.sendRawForTest(
      JSON.stringify({
        type: "event",
        seq: 3,
        kind: "fire",
        aimX: gateway.sim.enemy.x,
        aimY: gateway.sim.enemy.y,
        viewTimeMs: gateway.sim.timeMs,
        damage: 9999,
        hp: 0,
        gold: 9999,
      }),
    );
    await waitFor(() => client.metrics.rejectCodes.event_unknown_field === 1, { label: "forged event reject" });
    assert.equal(gateway.sim.enemy.hp, 75);
    assert.equal(gateway.sim.enemy.alive, true);
    assert.equal(player.gold, 0);
    assert.equal(player.score, 0);
    assert.equal(player.hp, 100);
    assert.equal(gateway.stats.eventsRejectedMalformed, 1);

    client.sendRawForTest(JSON.stringify({ type: "reward_granted", gold: 9999, score: 9999 }));
    await waitFor(() => client.metrics.rejectCodes.unknown_message_type === 1, { label: "unknown message reject" });
    assert.equal(player.gold, 0);
    assert.equal(player.score, 0);

    await sleep(140);
    client.pump();
    await waitFor(() => client.pendingEvents.length === 0 && player.pendingEvents.length === 0, {
      label: "server events acknowledged after hit",
    });
    assert.equal(client.metrics.hitEventsSeen, 1);
    assert.equal(client.metrics.rewardsApplied, 0);
  } finally {
    await safeClose(gateway, null, clients);
  }
});

test("reliable ordered client events: out-of-order is held back, duplicates do not double-hit, server events resend until acked", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const raws = [];
  try {
    const raw = await connectRaw(gateway.wsUrl, { name: "reliable-raw" });
    raws.push(raw);
    await raw.waitForMessage((message) => message.type === "snapshot");
    const player = gateway.sim.players.get(raw.welcome.playerId);

    raw.send({ type: "event", seq: 2, kind: "fire", aimX: gateway.sim.enemy.x, aimY: gateway.sim.enemy.y, viewTimeMs: gateway.sim.timeMs });
    await raw.waitForMessage((message) => message.type === "eventAck" && message.seq === 0);
    assert.equal(gateway.sim.enemy.hp, 100);
    assert.equal(gateway.sim.stats.shotsAccepted, 0);
    assert.equal(gateway.stats.eventsOutOfOrder, 1);

    raw.send({ type: "event", seq: 1, kind: "fire", aimX: gateway.sim.enemy.x, aimY: gateway.sim.enemy.y, viewTimeMs: gateway.sim.timeMs });
    await waitFor(() => gateway.sim.stats.hits === 1 && raw.messages.some((message) => message.type === "eventAck" && message.seq === 1), {
      label: "seq 1 applied and acked",
    });
    assert.equal(gateway.sim.enemy.hp, 75);

    const eventsFrames = () => raw.messages.filter((message) => message.type === "events");
    await waitFor(() => eventsFrames().length >= 1, { label: "first events frame" });
    const firstEventFrame = eventsFrames()[0];
    assert.equal(firstEventFrame.events[0].seq, 1);
    assert.equal(firstEventFrame.events[0].kind, "shot_hit");
    assert.equal(firstEventFrame.events[0].damage, 25);
    const countBeforeResend = eventsFrames().length;
    await waitFor(() => eventsFrames().length >= countBeforeResend + 2, {
      timeoutMs: 2500,
      label: "unacknowledged server events retransmitted",
    });
    assert.ok(gateway.stats.serverEventResends >= 1);
    assert.equal(gateway.stats.serverEventsAcked, 0);
    assert.equal(player.pendingEvents.length, 1);

    raw.send({ type: "eventAck", seq: 1 });
    await waitFor(() => player.pendingEvents.length === 0 && gateway.stats.serverEventsAcked >= 1, { label: "server event acked" });
    await sleep(120);
    const countAfterAck = eventsFrames().length;
    await sleep(320);
    assert.equal(eventsFrames().length, countAfterAck, "acked events must not be retransmitted");

    const hitsBeforeDuplicate = gateway.sim.stats.hits;
    raw.send({ type: "event", seq: 1, kind: "fire", aimX: gateway.sim.enemy.x, aimY: gateway.sim.enemy.y, viewTimeMs: gateway.sim.timeMs });
    await waitFor(() => gateway.stats.eventsDuplicate >= 1, { label: "duplicate detected" });
    await sleep(120);
    assert.equal(gateway.sim.stats.hits, hitsBeforeDuplicate);
    assert.equal(gateway.sim.enemy.hp, 75);

    player.cooldownUntilTick = Math.max(player.cooldownUntilTick, gateway.sim.tick + 2);
    await waitFor(() => gateway.sim.tick >= player.cooldownUntilTick, { label: "cooldown passes" });
    // Seq 2 was refused as out-of-order, so it is still the next expected sequence.
    raw.send({ type: "event", seq: 2, kind: "fire", aimX: gateway.sim.enemy.x, aimY: gateway.sim.enemy.y, viewTimeMs: gateway.sim.timeMs });
    await waitFor(() => gateway.sim.stats.hits === 2, { label: "second ordered hit" });
    assert.equal(gateway.sim.enemy.hp, 50);
    raw.send({ type: "eventAck", seq: 2 });
    await waitFor(() => player.pendingEvents.length === 0, { label: "second server event acked" });
    assert.equal(gateway.sim.stats.shotsAccepted, 2);
  } finally {
    await safeClose(gateway, null, [], raws);
  }
});

test("speed and reward hacks over raw WebSocket are clamped or rejected server-side", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const raws = [];
  try {
    const raw = await connectRaw(gateway.wsUrl, { name: "speed-hacker" });
    raws.push(raw);
    await raw.waitForMessage((message) => message.type === "snapshot");
    const player = gateway.sim.players.get(raw.welcome.playerId);
    const start = { x: player.x, y: player.y };
    const tickAtStart = gateway.sim.tick;
    let seq = 1;

    const spam = setInterval(() => {
      for (let index = 0; index < 5; index += 1) {
        raw.send({ type: "input", seq: seq++, moveX: 999, moveY: 0 });
      }
    }, 16);
    await sleep(620);
    clearInterval(spam);

    raw.send({ type: "input", seq: seq++, moveX: 1, moveY: 0, speed: 999 });
    raw.send({ type: "reward_granted", gold: 9999, score: 9999 });
    await waitFor(
      () =>
        raw.messages.some((message) => message.type === "reject" && message.code === "input_unknown_field") &&
        raw.messages.some((message) => message.type === "reject" && message.code === "unknown_message_type"),
      { label: "forged frames rejected" },
    );
    await sleep(180);

    const elapsedTicks = gateway.sim.tick - tickAtStart;
    const moved = distance2D(start, player);
    const legalMax = (SERVER_DEFAULTS.maxSpeedUnitsPerSec * elapsedTicks * TICK_MS) / 1000 + 0.11;
    assert.ok(moved > 1, `expected real movement, moved ${moved}`);
    assert.ok(moved <= legalMax + 1e-6, `speed hack moved ${moved} units, above legal ${legalMax}`);
    assert.ok(gateway.sim.stats.inputsRejected > 0);
    assert.ok(gateway.sim.stats.inputsAccepted <= elapsedTicks + 8);
    assert.equal(player.gold, 0);
    assert.equal(player.score, 0);
    assert.equal(player.hp, 100);
  } finally {
    await safeClose(gateway, null, [], raws);
  }
});

test("reconnect with the resume token restores the same character, gold and position with fresh sequences", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const clients = [];
  try {
    const first = new RealtimeClient({ url: gateway.wsUrl, name: "returner" });
    clients.push(first);
    const welcome = await first.connect();
    await first.waitForFirstSnapshot();
    const playerId = first.playerId;
    const player = gateway.sim.players.get(playerId);

    first.startInputLoop();
    first.setMove(1, 0);
    await sleep(360);
    first.stopInputLoop();
    await waitFor(() => first.prediction.pendingInputs.length === 0, { label: "first client inputs drained" });

    for (let shot = 0; shot < 4; shot += 1) {
      first.sendFireAt(gateway.sim.enemy.x, gateway.sim.enemy.y, gateway.sim.timeMs);
      await waitFor(() => gateway.sim.stats.hits >= shot + 1, { label: `hit ${shot + 1}` });
      if (shot < 3) {
        await waitFor(() => gateway.sim.tick >= player.cooldownUntilTick + 1, { label: "cooldown passes" });
      }
    }
    await waitFor(() => gateway.sim.stats.rewardsGranted === 1 && player.gold === 10, { label: "kill reward granted" });
    await waitFor(() => {
      first.pump();
      return first.pendingEvents.length === 0 && first.prediction.pendingInputs.length === 0 && player.pendingEvents.length === 0;
    }, { timeoutMs: 4000, label: "reward event drained" });
    await sleep(140);
    first.pump();
    assert.equal(first.lastSnapshot.you.gold, 10);
    assert.equal(first.lastSnapshot.you.score, 100);

    const saved = { x: player.x, y: player.y, gold: player.gold, score: player.score };
    const resumeToken = welcome.resumeToken;
    first.close();
    await waitFor(() => !player.connected, { label: "first connection detached" });
    await sleep(40);

    const second = new RealtimeClient({ url: gateway.wsUrl, name: "returner", resumeToken });
    clients.push(second);
    const resumedWelcome = await second.connect();
    assert.equal(resumedWelcome.resumed, true);
    assert.equal(resumedWelcome.playerId, playerId);
    await second.waitForFirstSnapshot();
    assert.ok(Math.abs(second.lastSnapshot.you.x - saved.x) <= 0.001);
    assert.ok(Math.abs(second.lastSnapshot.you.y - saved.y) <= 0.001);
    assert.equal(second.lastSnapshot.you.gold, saved.gold);
    assert.equal(second.lastSnapshot.you.score, saved.score);
    assert.equal(gateway.stats.reconnects, 1);
    assert.equal(gateway.stats.playersSpawned, 1);
    assert.equal(gateway.sim.players.size, 1);

    second.startInputLoop();
    second.setMove(0, 1);
    await waitFor(() => player.y > saved.y + 0.4, { label: "resumed client moves again" });
    second.setMove(0, 0);
    await sleep(80);
    second.stopInputLoop();
    assert.equal(gateway.sim.stats.inputsRejected, 0);
    assert.equal(player.gold, 10);
  } finally {
    await safeClose(gateway, null, clients);
  }
});

test("cosmetic chat is relayed with a tick rate limit and never alters gameplay state", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const raws = [];
  try {
    const a = await connectRaw(gateway.wsUrl, { name: "sender" });
    const b = await connectRaw(gateway.wsUrl, { name: "receiver" });
    raws.push(a, b);
    await Promise.all([
      a.waitForMessage((message) => message.type === "snapshot"),
      b.waitForMessage((message) => message.type === "snapshot"),
    ]);
    const playerA = gateway.sim.players.get(a.welcome.playerId);
    const before = { x: playerA.x, y: playerA.y, hp: playerA.hp, gold: playerA.gold, score: playerA.score };
    for (let index = 0; index < 5; index += 1) a.send({ type: "cosmetic", text: `hello-${index}` });
    await waitFor(() => gateway.stats.cosmeticsRelayed >= 1 && gateway.stats.cosmeticsRejectedRate >= 4, {
      label: "cosmetic rate limiting",
    });
    assert.equal(gateway.stats.cosmeticsRelayed, 1);
    assert.equal(gateway.stats.cosmeticsRejectedRate, 4);
    await waitFor(() => b.messages.some((message) => message.type === "cosmetic"), { label: "cosmetic delivered" });
    const delivered = b.messages.find((message) => message.type === "cosmetic");
    assert.equal(delivered.from, a.welcome.playerId);
    assert.equal(delivered.text, "hello-0");
    assert.ok(!a.messages.some((message) => message.type === "cosmetic"));
    assert.ok(a.messages.some((message) => message.type === "reject" && message.code === "cosmetic_rate_limited"));
    assert.deepEqual({ x: playerA.x, y: playerA.y, hp: playerA.hp, gold: playerA.gold, score: playerA.score }, before);
  } finally {
    await safeClose(gateway, null, [], raws);
  }
});

test("impairment relay genuinely adds 150 ms RTT and drops frames while reliable events still drain", async () => {
  const gateway = await startRealtimeGateway({ port: 0 });
  const relay = await startImpairmentRelay({
    upstreamWsUrl: gateway.wsUrl,
    latencyMs: 150,
    lossPct: 2,
    seed: 20261215,
  });
  const clients = [];
  try {
    const client = new RealtimeClient({
      url: relay.wsUrl,
      name: "impaired",
      inputProvider: (tick) => ({ moveX: Math.sin(tick * 0.05), moveY: Math.cos(tick * 0.04) }),
    });
    clients.push(client);
    await client.connect();
    await client.waitForFirstSnapshot();
    client.startInputLoop();
    let shotsRequested = 0;
    const fireTimer = setInterval(() => {
      if (!client.readyForInput) return;
      const aim = client.getAimAtEnemy("enemy-1");
      if (!aim || !aim.alive || aim.hp <= 0) return;
      client.sendFireAt(aim.x, aim.y, aim.viewTimeMs);
      shotsRequested += 1;
    }, 300);
    await sleep(3000);
    clearInterval(fireTimer);
    client.stopInputLoop();
    await waitFor(() => {
      client.pump();
      const stats = gateway.getStats();
      return (
        client.pendingEvents.length === 0 &&
        client.prediction.pendingInputs.length === 0 &&
        stats.players.every((player) => player.pendingServerEvents === 0)
      );
    }, { timeoutMs: 5000, label: "impaired client drained" });
    await sleep(160);

    const rtt = client.rttSummary();
    assert.ok(rtt.samples >= 3, `expected ping samples, got ${rtt.samples}`);
    assert.ok(rtt.meanMs >= 135, `measured mean RTT ${rtt.meanMs} ms should include the 150 ms relay delay`);
    const relayStats = relay.getStats();
    assert.ok(relayStats.c2s.total > 100, `relay c2s total ${relayStats.c2s.total}`);
    assert.ok(relayStats.totals.dropped > 0, "the 2% loss path must actually drop frames");
    assert.ok((relayStats.c2s.droppedByType.input ?? 0) > 0, "input frames should be dropped");
    assert.ok((relayStats.s2c.droppedByType.snapshot ?? 0) > 0, "snapshot frames should be dropped");
    assert.ok(relayStats.totals.observedLossPct > 0 && relayStats.totals.observedLossPct < 10);

    const metrics = client.getMetrics();
    assert.ok(metrics.prediction.reconcileEvents > 0, "dropped inputs must force rollback reconciliation");
    assert.ok(metrics.prediction.blendedCorrections > 0);
    assert.equal(metrics.prediction.snapEvents, 0);
    assert.ok(metrics.prediction.maxDesyncUnits < CORRECTION_SNAP_THRESHOLD_UNITS);
    const last = client.lastSnapshot;
    const finalDivergence = Math.hypot(
      metrics.predictedPosition.x - last.you.x,
      metrics.predictedPosition.y - last.you.y,
    );
    assert.ok(finalDivergence <= 0.001, `final divergence ${finalDivergence}`);
    assert.equal(gateway.sim.stats.inputsRejected, 0);
    assert.ok(gateway.sim.stats.inputsApplied > 50);
    assert.ok(shotsRequested > 0);
    assert.ok(gateway.sim.stats.shotsAccepted > 0);
    assert.ok(gateway.sim.stats.hits > 0);
    assert.ok(gateway.sim.stats.rewindMsMax <= 200 + 1e-6);
    assert.ok(gateway.sim.stats.rewindMsMax > 100, "lag compensation should rewind by the observed view lag");
    const eventsApplied = metrics.serverEventsApplied;
    const serverPlayer = gateway.getStats().players.find((player) => player.id === client.playerId);
    assert.equal(eventsApplied, serverPlayer.nextServerEventSeq - 1);
    assert.equal(client.pendingEvents.length, 0);
    assert.equal(metrics.rewardsApplied, gateway.sim.stats.rewardsGranted);
    assert.equal(metrics.goldGrantedSeen, last.you.gold);
    assert.equal(gateway.stats.tickOverruns, 0);
  } finally {
    await safeClose(gateway, relay, clients);
  }
});
