const twilio = require("twilio");

/*
This endpoint tells Twilio to start streaming
the live call audio to our WebSocket server.
*/

module.exports = async function handler(req, res) {

  const twiml = new twilio.twiml.VoiceResponse();

  twiml.connect().stream({
    url: "wss://ai-phone-assistant-tau.vercel.app/api/stream-audio"
  });

  res.setHeader("Content-Type", "text/xml");
  res.status(200).send(twiml.toString());
};