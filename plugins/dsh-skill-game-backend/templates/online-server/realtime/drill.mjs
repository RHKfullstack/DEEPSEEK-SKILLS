#!/usr/bin/env node
/**
 * Owns the real impairment drill. Starts the authoritative gateway and the loopback impairment
 * relay, connects real WebSocket clients through the relay, runs predicted movement and
 * lag-compensated fire events for the requested duration, drains reliable events, and writes the
 * measured log and optional JSON summary. Every number in the log comes from this run.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { RealtimeClient } from "./client.mjs";
import { startImpairmentRelay } from "./impairment.mjs";
import {
  BANDWIDTH_BUDGET_KBPS,
  CORRECTION_BLEND_UNITS,
  CORRECTION_SNAP_THRESHOLD_UNITS,
  FIRE_COOLDOWN_TICKS,
  INTERPOLATION_DELAY_MS,
  KILL_BOUNTY_GOLD,
  MOVEMENT_TOLERANCE_MS,
  REWIND_BOUND_MS,
  SNAPSHOT_HZ,
  TICK_RATE_HZ,
  WEAPON_DAMAGE,
  roundTo,
} from "./protocol.mjs";
import { startRealtimeGateway } from "./server.mjs";

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

function parseArgs(argv) {
  const options = {
    durationS: 30,
    latencyMs: 150,
    lossPct: 2,
    seed: 20261215,
    peers: 2,
    logPath: null,
    jsonPath: null,
    quiet: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index];
    if (arg === "--duration-s") options.durationS = Number(next());
    else if (arg === "--latency-ms") options.latencyMs = Number(next());
    else if (arg === "--loss-pct") options.lossPct = Number(next());
    else if (arg === "--seed") options.seed = Number(next());
    else if (arg === "--peers") options.peers = Number(next());
    else if (arg === "--log") options.logPath = next();
    else if (arg === "--json") options.jsonPath = next();
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--help") {
      console.log("usage: node realtime/drill.mjs [--duration-s 30] [--latency-ms 150] [--loss-pct 2] [--seed 20261215] [--peers 2] [--log net/drill.log] [--json summary.json]");
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!(options.durationS > 0) || !(options.peers >= 1 && options.peers <= 6)) {
    throw new Error("duration must be positive and peers must be between 1 and 6");
  }
  return options;
}

function makeInputProvider(peerIndex) {
  return (tick) => {
    const moveX = 0.85 * Math.sin(tick * 0.031 + peerIndex * 1.9) + 0.35 * Math.cos(tick * 0.013 + peerIndex);
    const moveY = 0.85 * Math.cos(tick * 0.027 + peerIndex * 1.1) + 0.35 * Math.sin(tick * 0.017 + peerIndex * 0.7);
    return { moveX, moveY };
  };
}

function combineRtt(clients) {
  const samples = clients.flatMap((client) => client.rttSamples);
  const sorted = [...samples].sort((a, b) => a - b);
  if (sorted.length === 0) return { samples: 0, meanMs: 0, minMs: 0, p95Ms: 0, maxMs: 0 };
  const sum = sorted.reduce((total, value) => total + value, 0);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return {
    samples: sorted.length,
    meanMs: sum / sorted.length,
    minMs: sorted[0],
    p95Ms: sorted[index],
    maxMs: sorted[sorted.length - 1],
  };
}

async function runDrill(options) {
  const gateway = await startRealtimeGateway({ host: "127.0.0.1", port: 0 });
  const relay = await startImpairmentRelay({
    upstreamWsUrl: gateway.wsUrl,
    latencyMs: options.latencyMs,
    lossPct: options.lossPct,
    seed: options.seed,
  });
  const clients = [];
  const fireTimers = [];
  let drainPumpTimer = null;

  try {
    for (let index = 0; index < options.peers; index += 1) {
      clients.push(
        new RealtimeClient({
          url: relay.wsUrl,
          name: `drill-peer-${index}`,
          inputProvider: makeInputProvider(index),
        }),
      );
    }
    await Promise.all(clients.map((client) => client.connect()));
    await Promise.all(clients.map((client) => client.waitForFirstSnapshot()));

    for (const [index, client] of clients.entries()) {
      client.startInputLoop();
      const timer = setInterval(() => {
        if (!client.readyForInput) return;
        const aim = client.getAimAtEnemy("enemy-1");
        if (!aim || !aim.alive || aim.hp <= 0) return;
        client.sendFireAt(aim.x, aim.y, aim.viewTimeMs);
      }, 300);
      timer.unref?.();
      fireTimers.push(timer);
      // Slight stagger so the peers do not fire on the same millisecond.
      if (index > 0) await sleep(60);
    }

    const startedAt = new Date();
    const runStart = performance.now();
    await sleep(Math.round(options.durationS * 1000));
    const runEnd = performance.now();
    const endedAt = new Date();
    const durationS = (runEnd - runStart) / 1000;

    for (const timer of fireTimers.splice(0)) clearInterval(timer);
    for (const client of clients) client.stopInputLoop();

    const runEndGateway = gateway.getStats();
    const runEndClients = clients.map((client) => client.getMetrics());

    // Drain: no new inputs; pump due reliable retries until acks, events and snapshots settle.
    drainPumpTimer = setInterval(() => {
      for (const client of clients) client.pump();
    }, 20);
    const drainDeadline = Date.now() + 8000;
    let drained = false;
    while (Date.now() < drainDeadline) {
      const liveStats = gateway.getStats();
      const clientsDrained = clients.every(
        (client) => client.pendingEvents.length === 0 && client.prediction.pendingInputs.length === 0,
      );
      const serverDrained = liveStats.players.every((player) => player.pendingServerEvents === 0);
      if (clientsDrained && serverDrained) {
        drained = true;
        break;
      }
      await sleep(25);
    }
    clearInterval(drainPumpTimer);
    drainPumpTimer = null;
    // One more short settle so the last snapshot reflects the final acknowledged inputs.
    await sleep(120);

    const finalGateway = gateway.getStats();
    const finalRelay = relay.getStats();
    const finalClients = clients.map((client) => client.getMetrics());

    const rtt = combineRtt(clients);
    const predictionTotals = {
      reconcileEvents: 0,
      blendedCorrections: 0,
      fullySmoothedCorrections: 0,
      toleranceSmoothedCorrections: 0,
      partialBlends: 0,
      snapEvents: 0,
      maxDesyncUnits: 0,
      desyncSumUnits: 0,
      staleSnapshotsIgnored: 0,
    };
    for (const metrics of finalClients) {
      const prediction = metrics.prediction;
      predictionTotals.reconcileEvents += prediction.reconcileEvents;
      predictionTotals.blendedCorrections += prediction.blendedCorrections;
      predictionTotals.fullySmoothedCorrections += prediction.fullySmoothedCorrections;
      predictionTotals.toleranceSmoothedCorrections += prediction.toleranceSmoothedCorrections;
      predictionTotals.partialBlends += prediction.partialBlends;
      predictionTotals.snapEvents += prediction.snapEvents;
      predictionTotals.desyncSumUnits += prediction.desyncSumUnits;
      predictionTotals.maxDesyncUnits = Math.max(predictionTotals.maxDesyncUnits, prediction.maxDesyncUnits);
      predictionTotals.staleSnapshotsIgnored += prediction.staleSnapshotsIgnored;
    }
    const meanDesyncUnits = predictionTotals.reconcileEvents > 0 ? predictionTotals.desyncSumUnits / predictionTotals.reconcileEvents : 0;

    const playerById = new Map(finalGateway.players.map((player) => [player.id, player]));
    const perClient = finalClients.map((metrics, index) => {
      const last = metrics.lastSnapshot;
      const divergence = last
        ? Math.hypot(metrics.predictedPosition.x - last.you.x, metrics.predictedPosition.y - last.you.y)
        : Number.POSITIVE_INFINITY;
      const playerId = clients[index].playerId;
      const serverPlayer = playerById.get(playerId);
      return {
        playerId,
        metrics,
        finalDivergence: divergence,
        pendingInputs: metrics.pendingInputs,
        pendingEvents: metrics.pendingEvents,
        lastServerEventSeq: metrics.lastServerEventSeq,
        serverExpectedServerEvents: serverPlayer ? serverPlayer.nextServerEventSeq - 1 : null,
      };
    });

    const finalDivergenceMax = Math.max(0, ...perClient.map((entry) => entry.finalDivergence));
    const permanentDivergenceCount = perClient.filter(
      (entry) => entry.finalDivergence > 0.001 || entry.pendingInputs !== 0 || entry.pendingEvents !== 0,
    ).length;

    const clientEventResends = finalClients.reduce((sum, metrics) => sum + metrics.eventResends, 0);
    const eventAcksReceived = finalClients.reduce((sum, metrics) => sum + metrics.eventAcksReceived, 0);
    const serverEventsAppliedTotal = finalClients.reduce((sum, metrics) => sum + metrics.serverEventsApplied, 0);
    const duplicateServerEventsIgnored = finalClients.reduce((sum, metrics) => sum + metrics.serverEventDuplicatesIgnored, 0);
    const serverEventsUniqueTotal = finalGateway.players.reduce((sum, player) => sum + (player.nextServerEventSeq - 1), 0);
    const rewardsAppliedTotal = finalClients.reduce((sum, metrics) => sum + metrics.rewardsApplied, 0);
    const goldGrantedSeenTotal = finalClients.reduce((sum, metrics) => sum + metrics.goldGrantedSeen, 0);
    const scoreGrantedSeenTotal = finalClients.reduce((sum, metrics) => sum + metrics.scoreGrantedSeen, 0);
    const clientGoldDisplayTotal = finalClients.reduce((sum, metrics) => sum + (metrics.lastSnapshot?.you.gold ?? 0), 0);
    const serverGoldTotal = finalGateway.players.reduce((sum, player) => sum + player.gold, 0);
    const serverScoreTotal = finalGateway.players.reduce((sum, player) => sum + player.score, 0);
    const reliableFullyDrained = perClient.every(
      (entry) => entry.pendingInputs === 0 && entry.pendingEvents === 0 && entry.lastServerEventSeq === entry.serverExpectedServerEvents,
    ) && finalGateway.players.every((player) => player.pendingServerEvents === 0);

    const sim = finalGateway.simulation;
    const meanRewindMs = sim.shotsAccepted > 0 ? sim.rewindMsSum / sim.shotsAccepted : 0;
    const budgetBytesPerSec = (BANDWIDTH_BUDGET_KBPS * 1000) / 8;
    const perPlayerKbps = finalGateway.players.map((player) => (player.bytesTotal * 8) / 1000 / durationS);
    const observedMeanKbps = perPlayerKbps.length > 0 ? Math.max(...perPlayerKbps) : 0;
    const peakRollingKbps = Math.max(0, ...finalGateway.players.map((player) => player.bandwidthPeakKbps));
    const bandwidthWithinBudget = observedMeanKbps <= BANDWIDTH_BUDGET_KBPS && peakRollingKbps <= BANDWIDTH_BUDGET_KBPS;

    const criteria = {
      ticks_ran: runEndGateway.ticksSimulated >= options.durationS * TICK_RATE_HZ * 0.8,
      latency_measured: rtt.samples >= 10 && rtt.meanMs >= options.latencyMs * 0.9 && rtt.p95Ms >= options.latencyMs * 0.9,
      loss_observed: finalRelay.totals.dropped > 0 && (finalRelay.c2s.droppedByType.input ?? 0) > 0,
      inputs_applied: sim.inputsApplied > 0 && sim.inputsRejected === 0,
      prediction_reconciled: predictionTotals.reconcileEvents > 0 && predictionTotals.blendedCorrections > 0 && predictionTotals.snapEvents === 0,
      desync_below_snap_threshold: predictionTotals.maxDesyncUnits < CORRECTION_SNAP_THRESHOLD_UNITS,
      no_permanent_divergence: permanentDivergenceCount === 0 && finalDivergenceMax <= 0.001,
      reliable_resend_exercised: clientEventResends + finalGateway.serverEventResends > 0,
      reliable_fully_drained: reliableFullyDrained && serverEventsAppliedTotal === serverEventsUniqueTotal,
      rewards_consistent: sim.rewardsGranted > 0 && rewardsAppliedTotal === sim.rewardsGranted && goldGrantedSeenTotal === serverGoldTotal && clientGoldDisplayTotal === serverGoldTotal && scoreGrantedSeenTotal === serverScoreTotal && sim.kills > 0,
      rewind_bounded_and_effective: sim.shotsAccepted > 0 && sim.hits > 0 && sim.rewindMsMax <= REWIND_BOUND_MS + 1e-6 && sim.rewindMsMax > 0,
      bandwidth_within_budget: bandwidthWithinBudget,
    };
    const pass = Object.values(criteria).every(Boolean);
    const failedCriteria = Object.entries(criteria).filter(([, ok]) => !ok).map(([name]) => name);

    const summary = {
      kind: "realtime-impairment-drill",
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationS: roundTo(durationS, 3),
      transport: finalRelay.direction,
      configured: {
        latencyMs: options.latencyMs,
        lossPct: options.lossPct,
        seed: options.seed,
        peers: options.peers,
        tickRateHz: TICK_RATE_HZ,
        snapshotHz: SNAPSHOT_HZ,
        interpolationDelayMs: INTERPOLATION_DELAY_MS,
        rewindBoundMs: REWIND_BOUND_MS,
        bandwidthBudgetKbps: BANDWIDTH_BUDGET_KBPS,
        correctionBlendUnits: CORRECTION_BLEND_UNITS,
        correctionSnapThresholdUnits: CORRECTION_SNAP_THRESHOLD_UNITS,
        movementToleranceMs: MOVEMENT_TOLERANCE_MS,
        weaponDamage: WEAPON_DAMAGE,
        killBountyGold: KILL_BOUNTY_GOLD,
        fireCooldownTicks: FIRE_COOLDOWN_TICKS,
      },
      measured: {
        ticksSimulated: runEndGateway.ticksSimulated,
        snapshotsSent: runEndGateway.snapshotsSent,
        simTimeMs: finalGateway.simTimeMs,
        relay: finalRelay,
        rtt: {
          samples: rtt.samples,
          meanMs: roundTo(rtt.meanMs, 3),
          minMs: roundTo(rtt.minMs, 3),
          p95Ms: roundTo(rtt.p95Ms, 3),
          maxMs: roundTo(rtt.maxMs, 3),
        },
        simulation: {
          ...sim,
          meanRewindMs: roundTo(meanRewindMs, 3),
        },
        gateway: {
          tickOverruns: finalGateway.tickOverruns,
          connectionsTotal: finalGateway.connectionsTotal,
          disconnects: finalGateway.disconnects,
          reconnects: finalGateway.reconnects,
          eventsAccepted: finalGateway.eventsAccepted,
          eventsRejectedGameplay: finalGateway.eventsRejectedGameplay,
          eventsRejectedMalformed: finalGateway.eventsRejectedMalformed,
          eventsDuplicate: finalGateway.eventsDuplicate,
          eventsOutOfOrder: finalGateway.eventsOutOfOrder,
          serverEventFrames: finalGateway.serverEventFrames,
          serverEventsSent: finalGateway.serverEventsSent,
          serverEventResends: finalGateway.serverEventResends,
          serverEventsAcked: finalGateway.serverEventsAcked,
          rewardsEmitted: finalGateway.rewardsEmitted,
          framesSent: finalGateway.framesSent,
          bytesSentTotal: finalGateway.bytesSentTotal,
        },
        prediction: {
          reconcileEvents: predictionTotals.reconcileEvents,
          blendedCorrections: predictionTotals.blendedCorrections,
          fullySmoothedCorrections: predictionTotals.fullySmoothedCorrections,
          toleranceSmoothedCorrections: predictionTotals.toleranceSmoothedCorrections,
          partialBlends: predictionTotals.partialBlends,
          snapEvents: predictionTotals.snapEvents,
          maxDesyncUnits: roundTo(predictionTotals.maxDesyncUnits, 3),
          meanDesyncUnits: roundTo(meanDesyncUnits, 4),
          staleSnapshotsIgnored: predictionTotals.staleSnapshotsIgnored,
        },
        reliable: {
          clientEventsQueued: finalClients.reduce((sum, metrics) => sum + metrics.clientEventsQueued, 0),
          clientEventResends,
          eventAcksReceived,
          serverEventsUniqueTotal,
          serverEventsAppliedTotal,
          duplicateServerEventsIgnored,
          serverEventResends: finalGateway.serverEventResends,
          serverEventsAcked: finalGateway.serverEventsAcked,
          reliableFullyDrained,
        },
        rewards: {
          serverKills: sim.kills,
          serverRewardsGranted: sim.rewardsGranted,
          clientRewardsAppliedTotal: rewardsAppliedTotal,
          goldGrantedSeenTotal,
          clientGoldDisplayTotal,
          serverGoldTotal,
          serverScoreTotal,
          scoreGrantedSeenTotal,
        },
        bandwidth: {
          observedMeanKbpsPerPlayer: roundTo(observedMeanKbps, 2),
          observedPeakRollingKbps: roundTo(peakRollingKbps, 2),
          budgetKbps: BANDWIDTH_BUDGET_KBPS,
          budgetBytesPerSec,
          bytesSentTotal: finalGateway.bytesSentTotal,
        },
        finalDivergenceMaxUnits: roundTo(finalDivergenceMax, 6),
        permanentDivergenceCount,
        drained,
      },
      clients: perClient.map((entry) => ({
        playerId: entry.playerId,
        finalDivergenceUnits: roundTo(entry.finalDivergence, 6),
        pendingInputs: entry.pendingInputs,
        pendingEvents: entry.pendingEvents,
        lastServerEventSeq: entry.lastServerEventSeq,
        serverExpectedServerEvents: entry.serverExpectedServerEvents,
        metrics: entry.metrics,
      })),
      criteria,
      failedCriteria,
      result: pass ? "PASS" : "FAIL",
    };

    const logLines = [
      `realtime drill ${startedAt.toISOString()} -> ${endedAt.toISOString()}  transport: loopback WebSocket + local impairment relay (application-frame delay/drop, not kernel netem)`,
      `seed ${options.seed}  peers ${options.peers}  configured_duration_s ${options.durationS}  measured_duration_s ${roundTo(durationS, 3)}`,
      `configured_latency_rtt_ms ${options.latencyMs}  configured_loss_pct ${options.lossPct}  relay_one_way_delay_ms ${options.latencyMs / 2}`,
      `tick_rate_hz ${TICK_RATE_HZ}  snapshot_hz ${SNAPSHOT_HZ}  interpolation_delay_ms ${INTERPOLATION_DELAY_MS}  rewind_bound_ms ${REWIND_BOUND_MS}`,
      `bandwidth_budget_kbps ${BANDWIDTH_BUDGET_KBPS}  blend_units ${CORRECTION_BLEND_UNITS}  snap_threshold_units ${CORRECTION_SNAP_THRESHOLD_UNITS}  movement_tolerance_ms ${MOVEMENT_TOLERANCE_MS}`,
      `ticks_simulated ${runEndGateway.ticksSimulated}  snapshots_sent ${runEndGateway.snapshotsSent}  tick_overruns ${finalGateway.tickOverruns}  sim_time_ms ${roundTo(finalGateway.simTimeMs, 2)}`,
      `impairment c2s total=${finalRelay.c2s.total} forwarded=${finalRelay.c2s.forwarded} dropped=${finalRelay.c2s.dropped} by_type=${JSON.stringify(finalRelay.c2s.droppedByType)}`,
      `impairment s2c total=${finalRelay.s2c.total} forwarded=${finalRelay.s2c.forwarded} dropped=${finalRelay.s2c.dropped} by_type=${JSON.stringify(finalRelay.s2c.droppedByType)}`,
      `observed_loss_pct ${roundTo(finalRelay.totals.observedLossPct, 3)}  dropped_total ${finalRelay.totals.dropped}  forwarded_total ${finalRelay.totals.forwarded}`,
      `measured_rtt_ms mean=${roundTo(rtt.meanMs, 2)}  min=${roundTo(rtt.minMs, 2)}  p95=${roundTo(rtt.p95Ms, 2)}  max=${roundTo(rtt.maxMs, 2)}  samples=${rtt.samples}`,
      `inputs accepted=${sim.inputsAccepted}  applied=${sim.inputsApplied}  rejected=${sim.inputsRejected}  stale=${sim.inputsStale}  client_frames_sent=${finalClients.reduce((sum, metrics) => sum + metrics.inputFramesSent, 0)}`,
      `inputs_lost_in_relay ${finalRelay.c2s.droppedByType.input ?? 0}  snapshots_lost_in_relay ${finalRelay.s2c.droppedByType.snapshot ?? 0}  events_lost_in_relay c2s=${finalRelay.c2s.droppedByType.event ?? 0} s2c=${finalRelay.s2c.droppedByType.events ?? 0}  acks_lost c2s=${finalRelay.c2s.droppedByType.eventAck ?? 0} s2c=${finalRelay.s2c.droppedByType.eventAck ?? 0}`,
      `shots accepted=${sim.shotsAccepted}  cooldown_rejected=${sim.shotsRejectedCooldown}  validation_rejected=${sim.shotsRejectedValidation}  hits=${sim.hits}  misses=${sim.misses}  kills=${sim.kills}  total_damage=${sim.totalDamage}  rewards_granted=${sim.rewardsGranted}`,
      `rewind_ms mean=${roundTo(meanRewindMs, 2)}  max=${roundTo(sim.rewindMsMax, 2)}  bound=${REWIND_BOUND_MS}`,
      `reconcile_events ${predictionTotals.reconcileEvents}  blended_corrections ${predictionTotals.blendedCorrections}  fully_smoothed ${predictionTotals.fullySmoothedCorrections}  tolerance_smoothed ${predictionTotals.toleranceSmoothedCorrections}  partial_blends ${predictionTotals.partialBlends}  snap_events ${predictionTotals.snapEvents}`,
      `max_positional_desync_units ${roundTo(predictionTotals.maxDesyncUnits, 3)}  mean_positional_desync_units ${roundTo(meanDesyncUnits, 4)}  stale_snapshots_ignored ${predictionTotals.staleSnapshotsIgnored}`,
      `final_divergence_units ${roundTo(finalDivergenceMax, 6)}  permanent_divergence ${permanentDivergenceCount}  drained ${reliableFullyDrained ? "yes" : "no"}`,
      `reliable client_event_resends=${clientEventResends}  client_events_queued=${finalClients.reduce((sum, metrics) => sum + metrics.clientEventsQueued, 0)}  server_event_resends=${finalGateway.serverEventResends}  server_events_unique=${serverEventsUniqueTotal}  server_events_applied=${serverEventsAppliedTotal}  duplicate_server_events_ignored=${duplicateServerEventsIgnored}  event_acks_received=${eventAcksReceived}`,
      `rewards server_granted=${sim.rewardsGranted}  client_applied=${rewardsAppliedTotal}  gold_granted_seen=${goldGrantedSeenTotal}  server_gold=${serverGoldTotal}  client_gold_display=${clientGoldDisplayTotal}  server_score=${serverScoreTotal}  score_granted_seen=${scoreGrantedSeenTotal}`,
      `bandwidth observed_mean_kbps_per_player=${roundTo(observedMeanKbps, 2)}  observed_peak_rolling_kbps=${roundTo(peakRollingKbps, 2)}  budget_kbps=${BANDWIDTH_BUDGET_KBPS}  bytes_sent_total=${finalGateway.bytesSentTotal}`,
      `criteria ${Object.entries(criteria).map(([name, ok]) => `${name}=${ok ? "ok" : "FAIL"}`).join(" ")}`,
      pass
        ? `result PASS - real ${options.latencyMs} ms RTT / ${options.lossPct}% frame loss run: measured RTT ${roundTo(rtt.meanMs, 1)} ms, ${predictionTotals.blendedCorrections} smoothed corrections, max desync ${roundTo(predictionTotals.maxDesyncUnits, 3)} units (< snap threshold ${CORRECTION_SNAP_THRESHOLD_UNITS}), zero permanent divergence`
        : `result FAIL - failed criteria: ${failedCriteria.join(", ")}`,
      "",
    ];
    const logText = logLines.join("\n");

    if (options.logPath) {
      const absolute = resolve(options.logPath);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, logText, "utf8");
    }
    if (options.jsonPath) {
      const absolute = resolve(options.jsonPath);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    }
    if (!options.quiet) {
      process.stdout.write(logText);
      process.stdout.write(`\nfull summary JSON: ${options.jsonPath ? resolve(options.jsonPath) : "(not requested)"}\n`);
    }
    return { pass, summary, logText };
  } finally {
    for (const timer of fireTimers) clearInterval(timer);
    if (drainPumpTimer) clearInterval(drainPumpTimer);
    for (const client of clients) client.close();
    await sleep(40);
    await relay.close();
    await gateway.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`realtime drill: ${error.message}`);
    process.exit(2);
  }
  const { pass, summary } = await runDrill(options);
  if (!pass) {
    console.error(`realtime drill FAILED: ${summary.failedCriteria.join(", ")}`);
    process.exit(1);
  }
  process.exit(0);
}

export { runDrill };
