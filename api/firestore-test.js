// api/firestore-test.js

const { db } = require("../lib/firebaseAdmin");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  try {
    if (!db) {
      console.error("❌ Firestore db is not initialized in firestore-test");
      return res.status(500).json({
        ok: false,
        error: "Firestore db is not initialized",
      });
    }

    console.log("🧪 /api/firestore-test: attempting write...");

    const docRef = await db.collection("ai_phone_test").add({
      createdAt: new Date().toISOString(),
      note: "Test write from ai-phone-assistant project",
    });

    console.log("✅ Test document written with ID:", docRef.id);

    return res.status(200).json({
      ok: true,
      id: docRef.id,
    });
  } catch (err) {
    console.error("❌ Error in /api/firestore-test:", err);
    return res.status(500).json({
      ok: false,
      error: err.message || String(err),
    });
  }
};
