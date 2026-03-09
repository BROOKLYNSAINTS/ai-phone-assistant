// api/admin/add-barber.js

const { db } = require("../../lib/firebaseAdmin");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).send("Method Not Allowed");
  }

  try {
    const body = req.body || {};

    const {
      twilioPhoneNumber,
      businessName,
      timezone,
      barberId,
      barberName,
      barberPhone,
      barberAddress,
      greeting,
      hoursText,

      service1Id,
      service1Name,
      service1DurationMinutes,
      service1Price,

      service2Id,
      service2Name,
      service2DurationMinutes,
      service2Price,

      service3Id,
      service3Name,
      service3DurationMinutes,
      service3Price,
    } = body;

    if (!twilioPhoneNumber || !businessName) {
      return res
        .status(400)
        .send("twilioPhoneNumber and businessName are required");
    }

    // Build services array from form inputs
    const services = [];

    function addService(id, name, durationMinutes, price) {
      if (!name && !id) return;
      const service = {
        id: id || (name ? name.toLowerCase().replace(/\s+/g, "-") : "service"),
        name: name || "Service",
      };
      if (durationMinutes) {
        service.durationMinutes = Number(durationMinutes);
      }
      if (price) {
        service.price = Number(price);
      }
      services.push(service);
    }

    addService(service1Id, service1Name, service1DurationMinutes, service1Price);
    addService(service2Id, service2Name, service2DurationMinutes, service2Price);
    addService(service3Id, service3Name, service3DurationMinutes, service3Price);

    const docId = twilioPhoneNumber.trim(); // we use the Twilio number as the doc ID

    const docData = {
      phoneNumber: twilioPhoneNumber.trim(),
      name: businessName.trim(),
      provider: "firestore",
      timezone: (timezone || "America/New_York").trim(),

      barberId: (barberId || "").trim(),
      barberName: (barberName || businessName || "").trim(),
      barberPhone: (barberPhone || "").trim(),
      barberAddress: (barberAddress || "").trim(),

      greeting:
        (greeting || `Hi, thanks for calling ${businessName}.`).trim(),
      hoursText:
        (
          hoursText ||
          "We are open during regular business hours."
        ).trim(),

      services,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    await db.collection("businesses").doc(docId).set(docData, { merge: true });

    console.log("✅ Barber business saved:", docId, docData);

    // Simple HTML response so you see something friendly after submit
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(`
      <html>
        <body style="font-family: system-ui, sans-serif; padding: 24px;">
          <h2>Barber Saved</h2>
          <p>Business <strong>${docData.name}</strong> has been saved for Twilio number <strong>${docData.phoneNumber}</strong>.</p>
          <p><a href="/admin/add-barber.html">Add another barber</a></p>
        </body>
      </html>
    `);
  } catch (err) {
    console.error("❌ Error in /api/admin/add-barber:", err);
    return res.status(500).send("Internal Server Error");
  }
};
