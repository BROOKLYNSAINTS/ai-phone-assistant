const twilio = require("twilio");
const OpenAI = require("openai");
const { admin } = require("../lib/firebaseAdmin");

const { FirestoreAppointmentProvider } = require("../lib/FirestoreAppointmentProvider");
const { getBarberByPhone } = require("../lib/barber");
const { normalizePhone } = require("../lib/customers");

const VOICE = "Google.en-US-Wavenet-F";
const provider = new FirestoreAppointmentProvider();

function sendTwiml(res, twiml) {
  res.setHeader("Content-Type", "text/xml");
  res.status(200).send(twiml.toString());
}

function buildGather(twiml, history) {
  return twiml.gather({
    input: "speech",
    enhanced: true,
    speechModel: "phone_call",
    language: "en-US",
    speechTimeout: "auto",
    action: `/api/voice?history=${encodeURIComponent(history || "")}`,
    method: "GET",
  });
}

function speakAndListen(twiml, message, history) {
  const gather = buildGather(twiml, history);
  gather.say({ voice: VOICE }, message);
  return twiml;
}

function parseDateFromSpeech(text) {
  const lower = String(text || "").toLowerCase();
  const today = new Date();

  if (lower.includes("tomorrow")) {
    const d = new Date(today);
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0,10);
  }

  if (lower.includes("today")) {
    if (today.getDay() === 0) today.setDate(today.getDate() + 1);
    return today.toISOString().slice(0,10);
  }

  const days = [
    "sunday","monday","tuesday","wednesday",
    "thursday","friday","saturday"
  ];

  for (let i = 0; i < days.length; i++) {
    if (lower.includes(days[i])) {
      const d = new Date();
      const diff = (i + 7 - d.getDay()) % 7 || 7;
      d.setDate(d.getDate() + diff);
      if (d.getDay() === 0) d.setDate(d.getDate() + 1);
      return d.toISOString().slice(0,10);
    }
  }

  if (today.getDay() === 0) today.setDate(today.getDate() + 1);
  return today.toISOString().slice(0,10);
}

function formatDateForSpeech(dateStr) {
  try {
    const [y,m,d] = dateStr.split("-");
    const dt = new Date(y,m-1,d);
    return dt.toLocaleDateString("en-US",{
      weekday:"long",
      month:"long",
      day:"numeric"
    });
  } catch {
    return dateStr;
  }
}

module.exports = async (req,res)=>{

const twiml = new twilio.twiml.VoiceResponse();

try {

const params = req.method === "GET" ? req.query || {} : req.body || {};
const prevHistory = params.history || "";

const toNumber =
params.To ||
params.Called ||
params.CalledNumber ||
params.CalledParty ||
"";

console.log("Incoming Twilio number:", toNumber);

const callerNumberRaw = params.From || "";
normalizePhone(callerNumberRaw);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

let barber = await getBarberByPhone(toNumber);

if (!barber) {
twiml.say({voice:VOICE},"Sorry, we couldn't locate the barber shop configuration.");
return sendTwiml(res,twiml);
}

const shopName = barber.name || barber.shopName || "the barber shop";

/*
Load services from Firestore
*/

const servicesSnap = await admin.firestore()
.collection("users")
.doc(barber.id)
.collection("services")
.get();

const services = servicesSnap.docs.map(d=>({
id:d.id,
...d.data()
}));

/*
Greeting
*/

if (!params.SpeechResult) {

const greeting =
`Hi, thanks for calling ${shopName}. ` +
`My name is Ethel and I help schedule appointments. ` +
`What service would you like today?`;

speakAndListen(twiml,greeting,"");
return sendTwiml(res,twiml);

}

const userText = String(params.SpeechResult || "").trim();
console.log("Caller said:", userText);

const newHistory =
(prevHistory ? `${prevHistory}\n` : "") + `Caller: ${userText}`;

/*
Identify service
*/

let selectedService = null;

for (const s of services) {
  if (userText.toLowerCase().includes(String(s.name).toLowerCase())) {
    selectedService = s;
    break;
  }
}

if (!selectedService) {

const msg =
`Please tell me which service you would like.`;

speakAndListen(twiml,msg,newHistory);
return sendTwiml(res,twiml);

}

/*
Parse requested date
*/

const requestedDate = parseDateFromSpeech(userText);
const spokenDate = formatDateForSpeech(requestedDate);

/*
Prevent Sunday booking
*/

const testDate = new Date(requestedDate);

if (testDate.getDay() === 0) {

twiml.say(
{voice:VOICE},
"We are closed on Sunday. Please choose another day."
);

return sendTwiml(res,twiml);

}

/*
Require account
*/

const emailMatch =
userText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);

if (emailMatch) {

const email = emailMatch[0].toLowerCase();

const userSnap = await admin.firestore()
.collection("users")
.where("email","==",email)
.limit(1)
.get();

if (userSnap.empty) {

twiml.say(
{voice:VOICE},
"Your first appointment must be booked in the mobile app to establish your account. After that you can book by phone."
);

return sendTwiml(res,twiml);

}

const user = userSnap.docs[0].data();

if (!user.defaultPaymentMethodId) {

twiml.say(
{voice:VOICE},
"Your first appointment must be booked in the mobile app to establish your account. After that you can book by phone."
);

return sendTwiml(res,twiml);

}

}

/*
Check availability
*/

const slots = await provider.getAvailableSlots({
barberId:barber.id,
date:requestedDate,
serviceId:selectedService.id
});

if (slots.length === 0) {

twiml.say(
{voice:VOICE},
`There are no openings on ${spokenDate}. Please choose another day.`
);

return sendTwiml(res,twiml);

}

/*
Look for time
*/

const timeMatch =
userText.match(/\b\d{1,2}(:\d{2})?\s?(AM|PM)?\b/i);

if (!timeMatch) {

const msg =
`For ${selectedService.name} which costs ${selectedService.price} dollars, ` +
`I have ${slots.join(", ")} available on ${spokenDate}. Which time works for you?`;

speakAndListen(twiml,msg,newHistory);
return sendTwiml(res,twiml);

}

/*
Book appointment
*/

const appointment = await provider.createAppointment({

barberId: barber.id,

barberName: barber.name || barber.shopName || "",
barberPhone: barber.phone || "",
barberAddress: barber.address || "",

serviceId: selectedService.id,
serviceName: selectedService.name,
servicePrice: selectedService.price,

date: requestedDate,
time: timeMatch[0]

});

if (appointment.ok) {

const msg =
`Great. Your ${selectedService.name} appointment for ${selectedService.price} dollars is confirmed for ${spokenDate} at ${timeMatch[0]}.`;

twiml.say({voice:VOICE},msg);

return sendTwiml(res,twiml);

}

/*
AI fallback
*/

const completion = await openai.chat.completions.create({

model:"gpt-4.1-mini",

messages:[
{
role:"system",
content:`

You are Ethel, a professional barber shop receptionist.

Your job is to help customers schedule appointments by phone.

General behavior:
• Speak naturally like a human receptionist.
• Keep answers short and clear.
• Ask one question at a time.
• Never repeat greetings after the first greeting.
• Do not ignore what the caller says. Always respond to their request.

Greeting:
After greeting the caller, ask for their email address.

Email verification:
When the caller provides an email address:

1. Repeat the email address back to the caller.
2. Spell the email using phonetic words.

Example:
j as in joseph, o as in oscar, h as in henry, n as in nancy, y as in yellow, at sign, g as in george, mail dot com.

Customer validation:
• If the email address is NOT found in the database OR the customer does not have a default payment method:
Tell the caller that their first appointment must be scheduled through the mobile app.
Politely end the call.

• If the email address IS found and a default payment method exists:
Confirm the customer's name.
Ask the caller to verify the name.

Only continue once the caller identity matches the account.

Appointment booking flow:
After the customer is verified:

1. Ask for the desired appointment date.
2. Ask for the desired appointment time.
3. Ask which service they would like.

Services:
• Only offer real services from the barber's service list.
• Do NOT read the entire service list unless the caller asks.
• If the caller asks what services are available, provide a short list of a few examples.

Service confirmation:
When a service is selected:
• State the service name.
• Quote the price of the service.

Availability rules:
• If the caller requests a date or time when the shop is closed, explain that the shop is closed at that time.
• Offer available appointment slots instead.
• If no slots are available, apologize and ask the caller to choose another date.

Booking behavior:
• If the caller mentions a service, use that service.
• If the caller mentions a date, use that date.
• If the caller mentions a time, use that time.

Always guide the caller toward confirming an appointment.
`
},
{
role:"user",
content:userText
}
]

});

const replyText =
completion.choices?.[0]?.message?.content ||
"Sorry, could you repeat that?";

speakAndListen(twiml,replyText,newHistory);
return sendTwiml(res,twiml);

} catch(err) {

console.error(err);

twiml.say(
{voice:VOICE},
"Sorry, something went wrong. Please try again."
);

return sendTwiml(res,twiml);

}

};