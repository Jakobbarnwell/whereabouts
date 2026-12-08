import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  GEOFENCE_EXIT_HYSTERESIS_M,
  hydrateVisitState,
  transitionGeofence,
  transitionVisit,
} from "../src/state-machines.ts";

const PARIS_GEO = {
  neighborhood: "11e Arrondissement",
  street: "12 Rue Oberkampf",
  city: "Paris",
  country: "France",
  countryCode: "FR",
  timezone: "Europe/Paris",
};

const LONDON_GEO = {
  neighborhood: "Soho",
  street: "10 Wardour St",
  city: "London",
  country: "United Kingdom",
  countryCode: "GB",
  timezone: "Europe/London",
};

const T0 = "2026-12-08T09:00:00.000Z";
const T5 = "2026-12-08T09:05:00.000Z";
const T11 = "2026-12-08T09:11:00.000Z";
const T22 = "2026-12-08T09:22:00.000Z";
const T40 = "2026-12-08T09:40:00.000Z";
const T70 = "2026-12-08T10:10:00.000Z";

describe("transitionVisit state machine", () => {
  test("unknown -> moving -> settled via cron tick when stationary, and rejects fast highway tick", () => {
    const r0 = transitionVisit({ status: "unknown" }, { kind: "tick", nowIso: T0 });
    assert.equal(r0.changed, false);
    assert.deepEqual(r0.emitted, []);

    const fastStart = transitionVisit(
      { status: "unknown" },
      { kind: "ping", lat: 48.8566, lon: 2.3522, speedMps: 25, geo: PARIS_GEO, recordedAt: T0 },
    );
    const fastTick = transitionVisit(fastStart.nextState, { kind: "tick", nowIso: T11 });
    assert.equal(fastTick.changed, false);
    assert.deepEqual(fastTick.emitted, []);

    const r1 = transitionVisit(
      { status: "unknown" },
      { kind: "ping", lat: 48.8566, lon: 2.3522, speedMps: 0.4, geo: PARIS_GEO, recordedAt: T0 },
    );
    assert.equal(r1.nextState.status, "moving");
    assert.deepEqual(r1.emitted, []);

    const r2 = transitionVisit(r1.nextState, { kind: "tick", nowIso: T5 });
    assert.equal(r2.changed, false);

    const r3 = transitionVisit(r1.nextState, { kind: "tick", nowIso: T11 });
    assert.equal(r3.changed, true);
    assert.equal(r3.nextState.status, "settled");
    assert.equal(r3.emitted.length, 1);
    assert.equal(r3.emitted[0].transition, "arrived");
    assert.equal(r3.emitted[0].dwellMinutes, 11);

    const r4 = transitionVisit(r3.nextState, { kind: "tick", nowIso: T40 });
    assert.equal(r4.changed, false);
    assert.deepEqual(r4.emitted, []);
  });

  test("moving -> settled via ping with non-default minDwellMinutes and anchorGeo merge", () => {
    const blankGeo = { neighborhood: null, street: null, city: null, country: null, countryCode: null, timezone: null };
    const r1 = transitionVisit(
      { status: "unknown" },
      { kind: "ping", lat: 48.8566, lon: 2.3522, speedMps: 0, geo: blankGeo, recordedAt: T0, minDwellMinutes: 20 },
    );

    const r2 = transitionVisit(r1.nextState, {
      kind: "ping",
      lat: 48.8567,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: T5,
      minDwellMinutes: 20,
    });
    assert.equal(r2.changed, true);
    assert.equal(r2.nextState.status, "moving");
    assert.equal(r2.nextState.anchorGeo.city, "Paris");
    assert.deepEqual(r2.emitted, []);

    const r3 = transitionVisit(r2.nextState, {
      kind: "ping",
      lat: 48.8567,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: T11,
      minDwellMinutes: 20,
    });
    assert.equal(r3.nextState.status, "moving");
    assert.deepEqual(r3.emitted, []);

    const r4 = transitionVisit(r3.nextState, {
      kind: "ping",
      lat: 48.8567,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: T22,
      minDwellMinutes: 20,
    });
    assert.equal(r4.nextState.status, "settled");
    assert.equal(r4.emitted.length, 1);
    assert.equal(r4.emitted[0].transition, "arrived");
    assert.equal(r4.emitted[0].dwellMinutes, 22);
  });

  test("settled ignores indoor wobble, emits departed past 200m, and rate-limits moving updates", () => {
    const settled = {
      status: "settled",
      lat: 48.8566,
      lon: 2.3522,
      arrivedAt: T0,
      geo: PARIS_GEO,
    };

    const wobble = transitionVisit(settled, {
      kind: "ping",
      lat: 48.8576,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: T5,
    });
    assert.equal(wobble.changed, false);

    const dep = transitionVisit(settled, {
      kind: "ping",
      lat: 48.8602,
      lon: 2.3522,
      speedMps: 1.5,
      geo: PARIS_GEO,
      recordedAt: T40,
    });
    assert.equal(dep.nextState.status, "moving");
    assert.equal(dep.emitted[0]?.transition, "departed");
    assert.equal(dep.emitted[0]?.dwellMinutes, 40);

    const fast = transitionVisit(dep.nextState, {
      kind: "ping",
      lat: 48.885,
      lon: 2.3522,
      speedMps: 5,
      geo: { ...PARIS_GEO, neighborhood: "Montmartre" },
      recordedAt: "2026-12-08T09:50:00.000Z",
    });
    assert.deepEqual(fast.emitted, []);

    const wander = transitionVisit(fast.nextState, {
      kind: "ping",
      lat: 48.89,
      lon: 2.3522,
      speedMps: 1.2,
      geo: { ...PARIS_GEO, neighborhood: "Montmartre" },
      recordedAt: T70,
    });
    assert.equal(wander.emitted[0]?.transition, "moving");
    assert.equal(wander.emitted[0]?.geo.neighborhood, "Montmartre");
  });

  test("country change emits departed+arrived over 200m and arrived within 200m border crossing", () => {
    const settledParis = {
      status: "settled",
      lat: 48.8566,
      lon: 2.3522,
      arrivedAt: T0,
      geo: PARIS_GEO,
    };

    const flight = transitionVisit(settledParis, {
      kind: "ping",
      lat: 51.5074,
      lon: -0.1278,
      speedMps: 0,
      geo: LONDON_GEO,
      recordedAt: T70,
    });
    assert.equal(flight.nextState.status, "settled");
    assert.deepEqual(
      flight.emitted.map((e) => e.transition),
      ["departed", "arrived"],
    );
    assert.equal(flight.emitted[1].countryChanged, true);

    const borderWalk = transitionVisit(settledParis, {
      kind: "ping",
      lat: 48.857,
      lon: 2.3522,
      speedMps: 1,
      geo: { ...PARIS_GEO, country: "Belgium", countryCode: "BE" },
      recordedAt: T22,
    });
    assert.equal(borderWalk.nextState.status, "settled");
    assert.equal(borderWalk.emitted.length, 1);
    assert.equal(borderWalk.emitted[0].transition, "arrived");
    assert.equal(borderWalk.emitted[0].countryChanged, true);
  });

  test("multi-dwell thresholds (5m, 10m, 20m) notify each tier once and never drop longer listeners", () => {
    const thresholds = [5, 10, 20];
    const t0 = "2026-06-01T10:00:00.000Z";
    const t5 = "2026-06-01T10:05:00.000Z";
    const t10 = "2026-06-01T10:10:00.000Z";
    const t15 = "2026-06-01T10:15:00.000Z";
    const t20 = "2026-06-01T10:20:00.000Z";
    const t26 = "2026-06-01T10:26:00.000Z";

    const s1 = transitionVisit({ status: "unknown" }, {
      kind: "ping",
      lat: 48.8566,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: t0,
      dwellThresholds: thresholds,
    }).nextState;

    const s5 = transitionVisit(s1, { kind: "tick", nowIso: t5, dwellThresholds: thresholds });
    assert.equal(s5.nextState.status, "settled");
    assert.equal(s5.emitted.length, 1);
    assert.equal(s5.emitted[0].dwellMinutes, 5);
    assert.equal(s5.emitted[0].prevNotifiedDwellMin, 0);

    const s9m30 = transitionVisit(s5.nextState, {
      kind: "tick",
      nowIso: "2026-06-01T10:09:30.000Z",
      dwellThresholds: thresholds,
    });
    assert.equal(s9m30.emitted.length, 0);

    const s10 = transitionVisit(s5.nextState, { kind: "tick", nowIso: t10, dwellThresholds: thresholds });
    assert.equal(s10.emitted.length, 1);
    assert.equal(s10.emitted[0].dwellMinutes, 10);
    assert.equal(s10.emitted[0].prevNotifiedDwellMin, 5);

    const s15 = transitionVisit(s10.nextState, { kind: "tick", nowIso: t15, dwellThresholds: thresholds });
    assert.equal(s15.emitted.length, 0);

    const s19m30 = transitionVisit(s10.nextState, {
      kind: "tick",
      nowIso: "2026-06-01T10:19:30.000Z",
      dwellThresholds: thresholds,
    });
    assert.equal(s19m30.emitted.length, 0);

    const s20Drifted = transitionVisit(s10.nextState, {
      kind: "ping",
      lat: 48.85795,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: t20,
      dwellThresholds: thresholds,
    });
    assert.equal(s20Drifted.emitted.length, 0);

    const s20 = transitionVisit(s10.nextState, {
      kind: "ping",
      lat: 48.8567,
      lon: 2.3522,
      speedMps: 0,
      geo: PARIS_GEO,
      recordedAt: t20,
      dwellThresholds: thresholds,
    });
    assert.equal(s20.emitted.length, 1);
    assert.equal(s20.emitted[0].dwellMinutes, 20);
    assert.equal(s20.emitted[0].prevNotifiedDwellMin, 10);

    const s26 = transitionVisit(s20.nextState, { kind: "tick", nowIso: t26, dwellThresholds: thresholds });
    assert.equal(s26.emitted.length, 0);
  });

  test("hydrateVisitState preserves legacy flat lastMovingEventAt cooldown across upgrade", () => {
    const legacy = hydrateVisitState({
      status: "moving",
      anchorLat: 48.8566,
      anchorLon: 2.3522,
      anchorSince: T0,
      anchorSpeedMps: 10,
      anchorGeo: PARIS_GEO,
      departedFrom: null,
      lastMovingEventAt: T0,
      lastMovingLat: 48.8566,
      lastMovingLon: 2.3522,
      lastKnownCountry: "France",
    });
    assert.equal(legacy.status, "moving");
    assert.deepEqual(legacy.lastMovingReport, { at: T0, lat: 48.8566, lon: 2.3522 });

    const tooSoon = transitionVisit(legacy, {
      kind: "ping",
      lat: 48.895,
      lon: 2.3522,
      speedMps: 12,
      geo: PARIS_GEO,
      recordedAt: "2026-06-01T10:05:00.000Z",
    });
    assert.equal(tooSoon.emitted.length, 0);
  });
});

describe("transitionGeofence state machine", () => {
  test("enter fires once on crossing inside, respects exit buffer, and re-arms after exit", () => {
    const cfg = { radiusM: 300, on: "enter" };
    const r0 = transitionGeofence(cfg, { status: "outside" }, 400);
    assert.equal(r0.changed, false);
    assert.equal(r0.fired, null);

    const r1 = transitionGeofence(cfg, { status: "outside" }, 220);
    assert.equal(r1.fired, "entered");
    assert.deepEqual(r1.nextState, { status: "inside" });

    const r2 = transitionGeofence(cfg, r1.nextState, 300 + GEOFENCE_EXIT_HYSTERESIS_M - 5);
    assert.equal(r2.changed, false);
    assert.equal(r2.fired, null);

    const r3 = transitionGeofence(cfg, r1.nextState, 300 + GEOFENCE_EXIT_HYSTERESIS_M + 10);
    assert.equal(r3.changed, true);
    assert.equal(r3.fired, null);
    assert.deepEqual(r3.nextState, { status: "outside" });

    const r4 = transitionGeofence(cfg, r3.nextState, 150);
    assert.equal(r4.fired, "entered");
  });

  test("leave stays silent on enter and inside buffer, fires once past exit buffer", () => {
    const cfg = { radiusM: 200, on: "leave" };
    const r1 = transitionGeofence(cfg, { status: "outside" }, 100);
    assert.equal(r1.fired, null);
    assert.deepEqual(r1.nextState, { status: "inside" });

    const r2 = transitionGeofence(cfg, r1.nextState, 200 + GEOFENCE_EXIT_HYSTERESIS_M);
    assert.equal(r2.changed, false);
    assert.equal(r2.fired, null);

    const r3 = transitionGeofence(cfg, r1.nextState, 200 + GEOFENCE_EXIT_HYSTERESIS_M + 1);
    assert.equal(r3.fired, "left");
    assert.deepEqual(r3.nextState, { status: "outside" });
  });
});
