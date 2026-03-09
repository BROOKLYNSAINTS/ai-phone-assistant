const { db } = require("./firebaseAdmin");

/*
Find barber by Twilio phone number
*/

async function getBarberByPhone(phoneNumber) {

  if (!phoneNumber) return null;

  console.log("Searching barber with Twilio phone:", phoneNumber);

  const snapshot = await db
    .collection("users")
    .where("twilioPhoneNumber", "==", phoneNumber)
    .limit(1)
    .get();

  if (snapshot.empty) {
    console.log("No barber found for:", phoneNumber);
    return null;
  }

  const doc = snapshot.docs[0];

  const data = doc.data();

  return {
    id: doc.id,
    ...data
  };
}

module.exports = {
  getBarberByPhone
};
