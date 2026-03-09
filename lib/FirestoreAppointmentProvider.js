const { db, admin } = require("./firebaseAdmin");

/*
TIME HELPERS
*/

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;

  const raw = String(timeStr)
    .replace(/\u202f|\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  // 24-hour time: 14:30
  let m = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const hh = parseInt(m[1], 10);
    const mm = parseInt(m[2], 10);
    if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }

  // 12-hour time: 2:30 PM
  m = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/);
  if (m) {
    let hh = parseInt(m[1], 10);
    const mm = m[2] ? parseInt(m[2], 10) : 0;
    const ap = m[3];

    if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
    if (hh < 1 || hh > 12 || mm < 0 || mm > 59) return null;

    if (ap === "AM") {
      if (hh === 12) hh = 0;
    } else {
      if (hh !== 12) hh += 12;
    }

    return hh * 60 + mm;
  }

  return null;
}

function normalizeTimeToHHMM24(timeStr) {
  const minutes = parseTimeToMinutes(timeStr);
  if (minutes == null) return null;

  const hh = Math.floor(minutes / 60) % 24;
  const mm = minutes % 60;

  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function minutesToHHMM(totalMinutes) {
  const hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/*
Convert to spoken time for AI
*/

function minutesTo12Hour(totalMinutes) {
  let hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;

  const suffix = hh >= 12 ? "PM" : "AM";
  hh = hh % 12;
  if (hh === 0) hh = 12;

  return `${hh}:${String(mm).padStart(2, "0")} ${suffix}`;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function toBool(x) {
  return x === true;
}

function dateToKey(dateStr) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return `${m[1]}${m[2]}${m[3]}`;
}

function hhmmToTimeKey(timeHHMM24) {
  const m = String(timeHHMM24 || "").trim().match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  return `${m[1]}${m[2]}`;
}

function buildSlotDocId(barberId, dateKey, timeKey, tz = "America/New_York") {
  const tzKey = tz.replace(/\//g, "-");
  return `${barberId}_${dateKey}_${timeKey}_${tzKey}`;
}

function buildAppointmentDocId(barberId, date, timeHHMM24) {
  const safeTime = String(timeHHMM24).replace(":", "-");
  return `appt_${barberId}_${date}_${safeTime}`;
}

/*
Generate potential slots
*/

function buildSlotsForDay({ workingHours, intervalMinutes, serviceDurationMinutes }) {
  const startMin = parseTimeToMinutes(workingHours?.start);
  const endMin = parseTimeToMinutes(workingHours?.end);

  if (startMin == null || endMin == null) return [];

  const interval =
    typeof intervalMinutes === "number" && intervalMinutes > 0
      ? intervalMinutes
      : 30;

  const duration =
    typeof serviceDurationMinutes === "number" && serviceDurationMinutes > 0
      ? serviceDurationMinutes
      : 30;

  const lastStart = endMin - duration;

  if (lastStart < startMin) return [];

  const slots = [];
  for (let t = startMin; t <= lastStart; t += interval) {
    slots.push(t);
  }

  return slots;
}

function addDaysToYMD(dateStr, days) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function pickAlternatives({ freeSlotMinutes, requestedStartMin, limit = 5 }) {
  if (!Array.isArray(freeSlotMinutes) || freeSlotMinutes.length === 0) return [];

  const sorted = [...freeSlotMinutes].sort((a, b) => {
    const da = Math.abs(a - requestedStartMin);
    const db = Math.abs(b - requestedStartMin);
    if (da !== db) return da - db;
    return a - b;
  });

  return sorted.slice(0, limit).map(minutesTo12Hour);
}

function isBlockingStatus(status) {
  return status !== "cancelled";
}

/*
Load service duration
*/

async function getServiceDurationMinutesCached({ barberId, serviceId, cache }) {
  if (!serviceId) return 30;
  if (cache.has(serviceId)) return cache.get(serviceId);

  let dur = 30;

  try {
    const snap = await db
      .collection("users")
      .doc(barberId)
      .collection("services")
      .doc(serviceId)
      .get();

    if (snap.exists) {
      const data = snap.data() || {};
      if (typeof data.duration === "number" && data.duration > 0) {
        dur = data.duration;
      }
    }
  } catch {}

  cache.set(serviceId, dur);
  return dur;
}

class FirestoreAppointmentProvider {
  /*
  INTERNAL: compute free slot minutes for a given day
  */

  async getFreeSlotMinutes({ barberId, date, serviceId }) {
    const barberSnap = await db.collection("users").doc(barberId).get();
    if (!barberSnap.exists) return [];

    const barberDoc = barberSnap.data() || {};
    const workingHours = barberDoc.workingHours || {};
    const unavailableDates = barberDoc.unavailableDates || {};

    if (toBool(unavailableDates?.[date])) return [];

    const intervalMinutes =
      typeof workingHours?.interval === "number" ? workingHours.interval : 30;

    const durationCache = new Map();
    const serviceDurationMinutes = await getServiceDurationMinutesCached({
      barberId,
      serviceId,
      cache: durationCache,
    });

    const allSlots = buildSlotsForDay({
      workingHours,
      intervalMinutes,
      serviceDurationMinutes,
    });

    if (allSlots.length === 0) return [];

    const snap = await db
      .collection("appointments")
      .where("barberId", "==", barberId)
      .where("date", "==", date)
      .get();

    const existingIntervals = [];

    snap.forEach((d) => {
      const data = d.data() || {};

      if (!isBlockingStatus(data.status)) return;

      const startMin = parseTimeToMinutes(data.time);
      if (startMin == null) return;

      const dur =
        typeof data.durationMinutes === "number" && data.durationMinutes > 0
          ? data.durationMinutes
          : 30;

      existingIntervals.push({
        startMin,
        endMin: startMin + dur,
      });
    });

    const freeSlots = allSlots.filter((slotStart) => {
      const slotEnd = slotStart + serviceDurationMinutes;

      return !existingIntervals.some((x) =>
        overlaps(slotStart, slotEnd, x.startMin, x.endMin)
      );
    });

    return freeSlots;
  }

  /*
  GET AVAILABLE SLOTS FOR ONE DAY
  */

  async getAvailableSlots({ barberId, date, serviceId, limit = 5 }) {
    const freeSlots = await this.getFreeSlotMinutes({ barberId, date, serviceId });
    return freeSlots.slice(0, limit).map(minutesTo12Hour);
  }

  /*
  GET MULTI-DAY AVAILABILITY
  Returns:
  [
    { date: "2026-03-08", slots: ["11:00 AM", "1:00 PM"] },
    { date: "2026-03-09", slots: ["10:00 AM", "2:00 PM"] }
  ]
  */

  async getMultiDayAvailability({
    barberId,
    startDate,
    serviceId,
    numberOfDays = 3,
    slotsPerDay = 3,
  }) {
    const results = [];

    for (let i = 0; i < numberOfDays; i++) {
      const date = addDaysToYMD(startDate, i);
      const freeSlots = await this.getFreeSlotMinutes({
        barberId,
        date,
        serviceId,
      });

      if (freeSlots.length > 0) {
        results.push({
          date,
          slots: freeSlots.slice(0, slotsPerDay).map(minutesTo12Hour),
        });
      }
    }

    return results;
  }

  /*
  CREATE APPOINTMENT
  */

  async createAppointment({
    barberId,
    barberName,
    barberPhone,
    barberAddress,

    customerId,
    customerIdentityKey,
    customerName,
    customerPhone,

    serviceId,
    serviceName,

    servicePrice,
    price,

    date,
    time,

    status = "scheduled",
    businessId = "",
  }) {
    if (!barberId || !customerName || !date || !time || !serviceName) {
      return {
        ok: false,
        error: "missing_fields",
        message: "barberId, customerName, date, time, and serviceName are required",
      };
    }

    const normalizedTime = normalizeTimeToHHMM24(time);
    const requestedStartMin = parseTimeToMinutes(normalizedTime);

    if (requestedStartMin == null) {
      return { ok: false, error: "invalid_time" };
    }

    const barberSnap = await db.collection("users").doc(barberId).get();

    if (!barberSnap.exists) {
      return { ok: false, error: "barber_not_found" };
    }

    const barberDoc = barberSnap.data() || {};
    const workingHours = barberDoc.workingHours || {};
    const unavailableDates = barberDoc.unavailableDates || {};

    if (toBool(unavailableDates?.[date])) {
      return {
        ok: false,
        error: "closed",
        message: "This barber is unavailable on that date.",
        alternatives: [],
      };
    }

    const durationCache = new Map();
    const serviceDurationMinutes = await getServiceDurationMinutesCached({
      barberId,
      serviceId,
      cache: durationCache,
    });

    const requestedEndMin = requestedStartMin + serviceDurationMinutes;

    const whStart = parseTimeToMinutes(workingHours?.start);
    const whEnd = parseTimeToMinutes(workingHours?.end);
    const intervalMinutes =
      typeof workingHours?.interval === "number" ? workingHours.interval : 30;

    if (whStart == null || whEnd == null || whEnd <= whStart) {
      return {
        ok: false,
        error: "closed",
        message: "Working hours are not configured for this barber.",
        alternatives: [],
      };
    }

    if (requestedStartMin < whStart || requestedEndMin > whEnd) {
      const allSlots = buildSlotsForDay({
        workingHours,
        intervalMinutes,
        serviceDurationMinutes,
      });

      return {
        ok: false,
        error: "closed",
        message: "That time is outside working hours.",
        alternatives: pickAlternatives({
          freeSlotMinutes: allSlots,
          requestedStartMin,
          limit: 5,
        }),
      };
    }

    const finalServicePrice =
      typeof servicePrice === "number"
        ? servicePrice
        : typeof price === "number"
          ? price
          : 0;

    const finalPrice =
      typeof price === "number" ? price : finalServicePrice;

    const dateKey = dateToKey(date);
    const timeKey = hhmmToTimeKey(normalizedTime);
    const slotId = buildSlotDocId(barberId, dateKey, timeKey);
    const apptDocId = buildAppointmentDocId(barberId, date, normalizedTime);

    const docData = {
      barberId,
      barberName: barberName || "",
      barberPhone: barberPhone || "",
      barberAddress: barberAddress || "",

      customerId: customerId || "",
      customerIdentityKey: customerIdentityKey || "",
      customerName: customerName || "",
      customerPhone: customerPhone || "",

      date,
      time: normalizedTime,

      start: `${date}T${normalizedTime}`,
      end: `${date}T${minutesToHHMM(requestedEndMin)}`,

      serviceId: serviceId || "",
      serviceName: serviceName || "",

      durationMinutes: serviceDurationMinutes,

      servicePrice: finalServicePrice,
      price: finalPrice,

      status,
      businessId,

      dateKey,
      timeKey,
      slotId,

      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    const apptRef = db.collection("appointments").doc(apptDocId);
    const slotRef = db.collection("slots").doc(slotId);

    try {
      const txResult = await db.runTransaction(async (tx) => {
        const sameApptSnap = await tx.get(apptRef);
        if (sameApptSnap.exists) {
          return { ok: false, error: "slot_conflict" };
        }

        const slotSnap = await tx.get(slotRef);
        if (slotSnap.exists) {
          const slotData = slotSnap.data() || {};
          if (isBlockingStatus(slotData.status)) {
            return { ok: false, error: "slot_conflict" };
          }
        }

        const dayQuery = db
          .collection("appointments")
          .where("barberId", "==", barberId)
          .where("date", "==", date);

        const daySnap = await tx.get(dayQuery);

        const existingIntervals = [];

        daySnap.forEach((d) => {
          const data = d.data() || {};
          if (!isBlockingStatus(data.status)) return;

          const startMin = parseTimeToMinutes(data.time);
          if (startMin == null) return;

          const dur =
            typeof data.durationMinutes === "number" && data.durationMinutes > 0
              ? data.durationMinutes
              : 30;

          existingIntervals.push({
            startMin,
            endMin: startMin + dur,
          });
        });

        const conflict = existingIntervals.some((x) =>
          overlaps(requestedStartMin, requestedEndMin, x.startMin, x.endMin)
        );

        if (conflict) {
          return { ok: false, error: "slot_conflict" };
        }

        tx.set(slotRef, {
          barberId,
          date,
          time: normalizedTime,
          status: "scheduled",
          appointmentId: apptDocId,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        tx.set(apptRef, docData);

        return { ok: true };
      });

      if (!txResult.ok) {
        const freeSlotMinutes = await this.getFreeSlotMinutes({
          barberId,
          date,
          serviceId,
        });

        return {
          ok: false,
          error: "slot_conflict",
          message: "That time is no longer available.",
          alternatives: pickAlternatives({
            freeSlotMinutes,
            requestedStartMin,
            limit: 5,
          }),
        };
      }

      return {
        ok: true,
        appointment: { id: apptDocId, ...docData },
        confirmationText: `${serviceName} booked for ${date} at ${normalizedTime}`,
      };
    } catch (err) {
      console.error("❌ Error creating appointment:", err);
      return {
        ok: false,
        error: "firestore_error",
        message: err.message || String(err),
      };
    }
  }
}

module.exports = { FirestoreAppointmentProvider };