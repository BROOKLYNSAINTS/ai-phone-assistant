// api/admin/upsert-business.js

const { db } = require("../../lib/firebaseAdmin");

/**
 * Simple admin API to create or update a business doc in Firestore.
 *
 * Auth:
 *   - Requires ?secret=ADMIN_API_SECRET in the query string
 *
 * Method:
 *   - POST
 *
 * Body (JSON):
 * {
 *   "id": "hn6x11Rw2rS5BTPpNS4D09nBgya2",     // business doc ID (you can use barberId)
 *   "barberId": "hn6x11Rw2rS5BTPpNS4D09nBgya2",
 *   "barberName": "Sun Day",
 *   "barberPhone": "7182160174",
 *   "barberAddress": "1700 Troy Avenue Brooklyn NY",
 *   "twilioNumber": "+17182160174",
 *   "name": "Sun Day Barber Shop",
 *   "greeting": "Hi, thanks for calling Sun Day Barber Shop.",
 *   "hoursText": "We are open Tuesday through Saturday, 10 AM to 7 PM.",
 *   "services": [
 *     {
 *       "id": "hwkCEkXuFjKdr1nkbreO",
 *       "name": "Shave",
 *       "price": 15,
 *       "durationMinutes": 30
 *     }
 *   ]
 * }
 */

module.exports = async (req, res) => {
  try {
    // 1) Auth check
    const secret = req.query.secret || req.body.secret;
    if (!secret || secret !== process.env.ADMIN_API_SECRET) {
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ ok: false, error: "method_not_allowed" });
    }

    const body =
      typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    const {
      id,
      barberId,
      barberName,
      barberPhone,
      barberAddress,
      twilioNumber,
      name,
      greeting,
      hoursText,
      services,
    } = body;

    if (!id) {
      return res.status(400).json({ ok: false, error: "missing_id" });
    }
    if (!barberId || !twilioNumber) {
      return res.status(400).json({
        ok: false,
        error: "missing_fields",
        message: "barberId and twilioNumber are required",
      });
    }

    const docRef = db.collection("businesses").doc(id);

    const data = {
      barberId,
      barberName: barberName || "",
      barberPhone: barberPhone || "",
      barberAddress: barberAddress || "",
      twilioNumber, // must match Twilio 'To' number in +1... format

      name: name || barberName || "Barber Shop",
      greeting:
        greeting ||
        `Hi, thanks for calling ${name || barberName || "our barber shop"}.`,
      hoursText: hoursText || "",
      services: Array.isArray(services) ? services : [],
      provider: "firestore",
      updatedAt: new Date().toISOString(),
    };

    await docRef.set(data, { merge: true });

    console.log("✅ Upserted business:", id, data);

    return res.status(200).json({
      ok: true,
      id,
      data,
    });
  } catch (err) {
    console.error("❌ admin upsert-business error:", err);
    return res.status(500).json({
      ok: false,
      error: "server_error",
      message: err.message || String(err),
    });
  }
};
