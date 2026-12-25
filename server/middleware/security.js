// server/middleware/security.js
// Basic server hardening: security headers (helmet) and limits on login attempts.
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Security headers.
// - Content-Security-Policy is OFF on purpose: the shared patient page (/s/:token)
//   and the client build use inline scripts/styles, and a strict CSP would break them.
// - Cross-origin resource policy is relaxed because the client (Vercel) loads
//   data from this server (Railway) on another domain.
const securityHeaders = helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

function limiter({ windowMinutes, max, message }) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message },
    handler: (req, res, next, options) => {
      // Log only the route, never the request body (passwords / phone numbers).
      console.warn(`[rate limit] blocked ${req.method} ${req.baseUrl}${req.path}`);
      res.status(options.statusCode).json(options.message);
    },
  });
}

// Therapist password login / first-time setup: 10 tries per 15 minutes per device/IP.
const therapistLoginLimiter = limiter({
  windowMinutes: 15,
  max: 10,
  message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
});

// Password reset (request + set new password): 5 per hour per device/IP.
const resetLimiter = limiter({
  windowMinutes: 60,
  max: 5,
  message: 'Too many password reset attempts. Please try again in an hour.',
});

// Patient phone login: 20 tries per 15 minutes per device/IP
// (blocks guessing phone numbers, but a clinic network with several patients still works).
const patientLoginLimiter = limiter({
  windowMinutes: 15,
  max: 20,
  message: 'Too many attempts. Please wait 15 minutes and try again.',
});

module.exports = {
  securityHeaders,
  therapistLoginLimiter,
  resetLimiter,
  patientLoginLimiter,
};
