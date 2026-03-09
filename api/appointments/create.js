// api/appointments/create.js

import { FirestoreAppointmentProvider } from "../../lib/FirestoreAppointmentProvider.js";
import { getBusinessConfig } from "../../lib/business.js";

const provider = new FirestoreAppointmentProvider();

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.json({ error: "Method not allowed" });
  }

  try {
    const {
      businessId,
      customerName,
      customerPhone,
      serviceId,
      serviceName,
      date,      // "2025-12-10"
      startTime, // "14:00"
      endTime,   // "14:30"
    } = req.body || {};

    // Basic validation
    if (
      !businessId ||
      !customerName ||
      !customerPhone ||
      !serviceId ||
      !serviceName ||
      !date ||
      !startTime ||
      !endTime
    ) {
      res.statusCode = 400;
      return res.json({ error: "Missing required fields" });
    }

    // Ensure the business exists and is using the firestore provider
    const business = await getBusinessConfig(businessId);
    if (business.provider !== "firestore") {
      res.statusCode = 400;
      return res.json({
        error: "invalid_provider",
        message: "This business is not configured for Firestore provider",
      });
    }

    // Create the appointment
    const result = await provider.createAppointment({
      businessId,
      customerName,
      customerPhone,
      serviceId,
      serviceName,
      date,
      startTime,
      endTime,
    });

    if (!result.ok) {
      res.statusCode = 409; // conflict
      return res.json(result);
    }

    res.statusCode = 200;
    return res.json(result);
  } catch (err) {
    console.error("Error creating appointment:", err);
    res.statusCode = 500;
    return res.json({ error: "internal_error" });
  }
}
