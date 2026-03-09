// api/alexa.js
const { FirestoreAppointmentProvider } = require("../lib/FirestoreAppointmentProvider");
const { getBarberByPhone } = require("../lib/barber");
const { ensureCustomerForPhone } = require("../lib/customers");

/**
 * IMPORTANT:
 * Alexa sends POST requests with JSON.
 * Your Alexa Developer Console endpoint must be:
 *   https://<your-vercel-domain>/api/alexa
 */

// --- Alexa response helpers ---
function alexaResponse({ speakText, repromptText, shouldEndSession, directives = [] }) {
  const res = {
    version: "1.0",
    response: {
      outputSpeech: speakText
        ? { type: "SSML", ssml: `<speak>${escapeSsml(speakText)}</speak>` }
        : undefined,
      reprompt: repromptText
        ? {
            outputSpeech: {
              type: "SSML",
              ssml: `<speak>${escapeSsml(repromptText)}</speak>`,
            },
          }
        : undefined,
      shouldEndSession: !!shouldEndSession,
      directives,
    },
  };

  // Remove undefined fields (Alexa is picky)
  if (!res.response.outputSpeech) delete res.response.outputSpeech;
  if (!res.response.reprompt) delete res.response.reprompt;
  if (!res.response.directives || res.response.directives.length === 0) delete res.response.directives;

  return res;
}

function delegateDirective(updatedIntent = null) {
  const d = { type: "Dialog.Delegate" };
  if (updatedIntent) d.updatedIntent = updatedIntent;
  return d;
}

function escapeSsml(text) {
  return String(text)
    .replace(/&/g, "and")
    .replace(/</g, "")
    .replace(/>/g, "")
    .trim();
}

// --- Simple time normalization: AMAZON.TIME usually returns "HH:MM" already ---
function normalizeTimeTo24h(raw) {
  if (!raw) return null;
  const t = String(raw).trim();
  // If already HH:MM, keep it
  if (/^\d{2}:\d{2}$/.test(t)) return t;
  return t; // fallback
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(200).json(
      alexaResponse({
        speakText: "This endpoint expects Alexa POST requests.",
        shouldEndSession: true,
      })
    );
  }

  try {
    const body = req.body || {};
    const request = body.request || {};
    const session = body.session || {};
    const intent = request.intent || {};
    const intentName = intent.name;

    // --- Launch ---
    if (request.type === "LaunchRequest") {
      return res.status(200).json(
        alexaResponse({
          speakText:
            "Welcome. You can say, book an appointment for December 20th at 11 A M. What would you like to do?",
          repromptText: "Say, book an appointment for a date and time.",
          shouldEndSession: false,
        })
      );
    }

    // --- Fallback built-in intents ---
    if (request.type === "IntentRequest" && (intentName === "AMAZON.CancelIntent" || intentName === "AMAZON.StopIntent")) {
      return res.status(200).json(
        alexaResponse({
          speakText: "Okay. Goodbye.",
          shouldEndSession: true,
        })
      );
    }

    if (request.type === "IntentRequest" && intentName === "AMAZON.HelpIntent") {
      return res.status(200).json(
        alexaResponse({
          speakText: "You can say, book an appointment for December 20th at 11 A M.",
          repromptText: "Try saying, book an appointment for December 20th at 11 A M.",
          shouldEndSession: false,
        })
      );
    }

    // --- BookAppointmentIntent ---
    if (request.type === "IntentRequest" && intentName === "BookAppointmentIntent") {
      // Alexa dialog management:
      // STARTED / IN_PROGRESS / COMPLETED
      const dialogState = request.dialogState;

      if (dialogState !== "COMPLETED") {
        // Let Alexa keep asking for missing slots (date/time)
        return res.status(200).json(
          alexaResponse({
            shouldEndSession: false,
            directives: [delegateDirective()],
          })
        );
      }

      const date = intent.slots?.date?.value || null; // AMAZON.DATE -> "YYYY-MM-DD"
      const timeRaw = intent.slots?.time?.value || null; // AMAZON.TIME -> "HH:MM"
      const time = normalizeTimeTo24h(timeRaw);

      if (!date || !time) {
        // Should be rare if dialog is configured correctly
        return res.status(200).json(
          alexaResponse({
            speakText: "Sorry, I didn't catch the date and time. What day and time would you like?",
            repromptText: "Tell me a day and time, like December 20th at 11 A M.",
            shouldEndSession: false,
          })
        );
      }

      // ✅ HERE is where we connect to your Dee Dee booking system / Firestore
      // We need a barber. For MVP, tell Alexa which Twilio number (that maps to a barber doc)
      // via env var ALEXA_TO_NUMBER (example: +15513023127).
      const toNumber = process.env.ALEXA_TO_NUMBER || "";
      if (!toNumber) {
        return res.status(200).json(
          alexaResponse({
            speakText:
              "This Alexa skill is not configured yet. Missing ALEXA_TO_NUMBER in the server settings.",
            shouldEndSession: true,
          })
        );
      }

      const provider = new FirestoreAppointmentProvider();

      const barber = await getBarberByPhone(toNumber);
      if (!barber || !barber.id || barber.id === "fallback") {
        return res.status(200).json(
          alexaResponse({
            speakText:
              "I couldn't find the barber configuration for this skill yet. Please finish linking the barber phone number.",
            shouldEndSession: true,
          })
        );
      }

      // Customer identity for Alexa MVP:
      // If user has a phone number linked to their Amazon profile, you can request permissions later,
      // but for MVP we create/attach to a placeholder customer.
      const customerName = session.user?.userId ? "Alexa Customer" : "Customer";
      const customerPhoneFinal = "alexa"; // placeholder. You can upgrade later with permissions.
      const customer = await ensureCustomerForPhone({
        name: customerName,
        rawPhone: customerPhoneFinal,
      });

      // Service for Alexa MVP:
      // Keep it simple: default to first service, or let user add it later in v2.
      const servicesList = Array.isArray(barber.services) ? barber.services : [];
      const chosenService = servicesList[0] || { id: "default", name: "Haircut", price: 0 };

      const result = await provider.createAppointment({
        barberId: barber.id,
        barberName: barber.shopName || barber.barberName || "Barber Shop",
        barberPhone: barber.barberPhone || "",
        barberAddress: barber.barberAddress || "",

        customerId: customer?.id || "",
        customerName: customerName,
        customerPhone: customerPhoneFinal,

        serviceId: chosenService.id,
        serviceName: chosenService.name,
        servicePrice: typeof chosenService.price === "number" ? chosenService.price : 0,

        date,
        time,
      });

      if (!result.ok) {
        return res.status(200).json(
          alexaResponse({
            speakText:
              "I had a problem booking that time. Please try a different time.",
            shouldEndSession: false,
          })
        );
      }

      return res.status(200).json(
        alexaResponse({
          speakText: `Done. Your appointment is booked for ${date} at ${time}. Goodbye.`,
          shouldEndSession: true,
        })
      );
    }

    // --- Anything else ---
    return res.status(200).json(
      alexaResponse({
        speakText: "Sorry, I didn't understand that. Try saying, book an appointment for a date and time.",
        shouldEndSession: false,
      })
    );
  } catch (err) {
    console.error("❌ Alexa handler error:", err);
    return res.status(200).json(
      alexaResponse({
        speakText: "Sorry, something went wrong. Please try again.",
        shouldEndSession: true,
      })
    );
  }
};
