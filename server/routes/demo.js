import express from 'express';
import logger from '../lib/logger.js';
import { safeError } from '../lib/safe-error.js';
import { accessFor } from '../lib/download-access.js';
import { forgetDemoVisitor, markDemoLogin, recordDemoEvent } from '../lib/demo-usage.js';
import { parseSessionData, unsignSession } from '../lib/session.js';
import { authenticateUser } from '../middleware/auth.js';
import { demoUsageRateLimiter } from '../middleware/rateLimiter.js';
import { validateDemoActivity, validateDemoLogin } from '../middleware/validation.js';

const router = express.Router();

/** Whether the request carries a live session. Nothing about it is kept. */
function hasSession(req) {
  const cookie = req.cookies?.session;
  if (typeof cookie !== 'string') return false;
  const value = unsignSession(cookie, process.env.SESSION_SECRET);
  return Boolean(value && parseSessionData(value));
}

/**
 * POST /api/demo/activity  { visitor, event, tool? }
 *
 * Signed out by design: the demo has no account. It stores the fields above
 * and the time; no address, browser or SoundCloud data (lib/demo-usage.js).
 */
router.post('/activity', validateDemoActivity, demoUsageRateLimiter, async (req, res) => {
  const { visitor, event, tool } = req.body;
  try {
    await recordDemoEvent({ visitor, event, tool, signedIn: hasSession(req) });
    res.status(204).end();
  } catch (error) {
    logger.error('[demo] activity not recorded:', safeError(error));
    res.status(500).json({ error: 'Could not record demo activity' });
  }
});

/**
 * POST /api/demo/login  { visitor }
 *
 * Sent once by a browser that opened the demo and now has a session.
 */
router.post('/login', authenticateUser, validateDemoLogin, demoUsageRateLimiter, async (req, res) => {
  const { visitor } = req.body;
  try {
    if (accessFor(req.user.soundcloudId).isAdmin) await forgetDemoVisitor(visitor);
    else await markDemoLogin(visitor, req.user.id);
    res.status(204).end();
  } catch (error) {
    logger.error('[demo] login not recorded:', safeError(error));
    res.status(500).json({ error: 'Could not record the login' });
  }
});

export default router;
