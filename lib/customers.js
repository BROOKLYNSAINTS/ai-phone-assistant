const { db, admin } = require("./firebaseAdmin");

const serverTimestamp =
  admin?.firestore?.FieldValue?.serverTimestamp
    ? admin.firestore.FieldValue.serverTimestamp
    : null;

/**
 * Normalize to 10-digit US phone used by your app
 */
function normalizePhone(num) {
  if (!num) return "";

  const digits = String(num).replace(/\D/g, "");

  if (digits.length === 11 && digits.startsWith("1")) {
    return digits.slice(1);
  }

  if (digits.length === 10) {
    return digits;
  }

  return digits;
}

/**
 * Convert to E.164 format for SMS compatibility
 */
function normalizeE164(num) {

  if (!num) return "";

  const digits = String(num).replace(/\D/g, "");

  if (digits.length === 10) {
    return `+1${digits}`;
  }

  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }

  if (digits.startsWith("+")) {
    return digits;
  }

  return digits ? `+${digits}` : "";
}

/**
 * Run query limit 1 helper
 */
async function queryOne(q) {

  const snap = await q.limit(1).get();

  if (snap.empty) return null;

  const doc = snap.docs[0];

  return { id: doc.id, ...doc.data() };
}

/**
 * Find existing customer by phone
 */
async function findCustomerByPhone(rawPhone) {

  if (!db) {
    console.error("❌ Firestore not initialized in findCustomerByPhone");
    return null;
  }

  if (!rawPhone) return null;

  const phone10 = normalizePhone(rawPhone);
  const phoneE164 = normalizeE164(rawPhone);
  const rawDigits = String(rawPhone).replace(/\D/g, "");

  try {

    let found = await queryOne(
      db.collection("users")
        .where("phone", "==", phone10)
        .where("role", "==", "customer")
    );

    if (found) return found;

    found = await queryOne(
      db.collection("users")
        .where("phone", "==", phone10)
        .where("role", "==", "client")
    );

    if (found) return found;

    found = await queryOne(
      db.collection("users")
        .where("phone", "==", phone10)
        .where("userType", "==", "customer")
    );

    if (found) return found;

    if (phoneE164) {

      found = await queryOne(
        db.collection("users")
          .where("customerPhone", "==", phoneE164)
      );

      if (found) return found;
    }

    if (rawDigits) {

      found = await queryOne(
        db.collection("users")
          .where("phone", "==", rawDigits)
      );

      if (found) return found;
    }

    return null;

  } catch (err) {

    console.error("❌ Error in findCustomerByPhone:", err);

    return null;

  }
}

/**
 * Create a new lightweight customer
 */
async function createCustomerFromPhone({ name, rawPhone }) {

  if (!db) {
    console.error("❌ Firestore not initialized in createCustomerFromPhone");
    return null;
  }

  const phone10 = normalizePhone(rawPhone);
  const phoneE164 = normalizeE164(rawPhone);

  if (!phone10 || phone10.length < 10) {

    console.warn(
      "⚠️ Invalid phone for createCustomerFromPhone:",
      rawPhone
    );

    return null;
  }

  try {

    const payload = {

      name: name || "",

      phone: phone10,

      customerPhone: phoneE164,

      role: "customer",

      userType: "customer",

      createdFrom: "phone-assistant",

    };

    if (serverTimestamp) {

      payload.createdAt = serverTimestamp();
      payload.updatedAt = serverTimestamp();

    } else {

      const iso = new Date().toISOString();

      payload.createdAt = iso;
      payload.updatedAt = iso;

    }

    const docRef = await db.collection("users").add(payload);

    const docSnap = await docRef.get();

    console.log("🆕 Customer created:", docRef.id);

    return { id: docRef.id, ...docSnap.data() };

  } catch (err) {

    console.error("❌ Error creating customer:", err);

    return null;

  }
}

/**
 * Ensure a customer exists for a phone number
 */
async function ensureCustomerForPhone({ name, rawPhone }) {

  if (!db) {
    console.error("❌ Firestore not initialized in ensureCustomerForPhone");
    return null;
  }

  const existing = await findCustomerByPhone(rawPhone);

  if (existing) {

    console.log(
      "👤 Existing customer found:",
      existing.id
    );

    try {

      const ref = db.collection("users").doc(existing.id);

      if (serverTimestamp) {
        await ref.update({ updatedAt: serverTimestamp() });
      }

    } catch {}

    return existing;
  }

  const created = await createCustomerFromPhone({
    name,
    rawPhone,
  });

  if (created) {

    console.log(
      "👤 New customer created:",
      created.id
    );
  }

  return created;
}

module.exports = {
  normalizePhone,
  normalizeE164,
  findCustomerByPhone,
  createCustomerFromPhone,
  ensureCustomerForPhone,
};