// lib/business.js

const { db } = require("./firebaseAdmin");

/**
 * Look up a business by the Twilio phone number that was called.
 *
 * Firestore "businesses" docs should look like:
 *
 * {
 *   barberId: "kEaw0wPuEUUEKsY0eyN1KrK3fnA2",
 *   barberName: "Joes Barber Shop",
 *   barberPhone: "7182161000",
 *   barberAddress: "1700 Troy Ave Brooklyn New York ",
 *   name: "Joe's Barber Shop",
 *   greeting: "Hi, thanks for calling Joe's Barber Shop.",
 *   hoursText: "We are open Tuesday through Saturday, 10 AM to 7 PM",
 *   phoneNumber: "+15513023127",   // <-- Twilio number
 *   provider: "firestore",
 *   timezone: "America/New_York",
 *   services: [
 *     { id: "bald-head", name: "Bald Head", durationMinutes: 30, price?: 25 },
 *     { id: "shape-up", name: "SHAPE UP", durationMinutes: 20, price?: 20 }
 *   ]
 * }
 */
async function getBusinessByPhone(rawPhone) {
  if (!rawPhone) {
    console.warn("⚠️ getBusinessByPhone called with empty phone");
    return null;
  }

  try {
    const snap = await db
      .collection("businesses")
      .where("phoneNumber", "==", rawPhone)
      .limit(1)
      .get();

    if (snap.empty) {
      console.warn("⚠️ No business found for phoneNumber:", rawPhone);
      return null;
    }

    const doc = snap.docs[0];
    const data = doc.data();

    return {
      id: doc.id,
      ...data,
    };
  } catch (err) {
    console.error("❌ Error in getBusinessByPhone:", err);
    return null;
  }
}

module.exports = {
  getBusinessByPhone,
};
