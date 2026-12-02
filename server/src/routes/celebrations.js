/**
 * Birthdays (docs/EMPLOYEE_DETAILS.md): what the home page celebrates, wishes
 * from colleagues, a person's own birthday and how it is celebrated, and the
 * greetings' settings, test and log (administrators, settings.manage).
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';
import { audit } from '../services/attendance.js';
import { getSettings, updateSetting } from '../services/settings.js';
import { emailReadiness } from '../services/accountEmail.js';
import { celebrationLog, celebrationSettings, celebrationsFor, sendTestGreeting, sendWish } from '../services/celebrations.js';
import { myBirthday, saveMyBirthday } from '../services/employeeDetails.js';
import { chatConfig } from '../lib/googleChat.js';
import { makeLimiter } from '../lib/limits.js';
import { badRequest } from '../lib/errors.js';

const router = Router();
const manage = requirePermission('settings.manage');
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const testLimit = makeLimiter({ max: 3, windowMs: 10 * 60_000 });
const wishLimit = makeLimiter({ max: 30, windowMs: 60 * 60_000 });

/** Today's birthdays and the next week's, for the home page; and my wishes on my birthday. */
router.get('/', asyncHandler(async (req, res) => {
  res.json(await celebrationsFor(req.currentUser));
}));

/** A wish to a colleague on their birthday (one a year each; sending again changes it). */
router.post('/:userId/wish', asyncHandler(async (req, res) => {
  const { message, kind } = z.object({ message: z.string().max(400), kind: z.enum(['BIRTHDAY', 'ANNIVERSARY']).default('BIRTHDAY') }).parse(req.body || {});
  const key = `wish:${req.currentUser.id}`;
  if (wishLimit.blocked(key)) throw badRequest('Too many wishes for now. Try again later.');
  wishLimit.hit(key);
  res.json(await sendWish(req.currentUser, Number(req.params.userId), message, { kind }));
}));

/** My birthday and how it is celebrated. */
router.get('/me', asyncHandler(async (req, res) => {
  res.json(await myBirthday(req.currentUser.id));
}));

router.put('/me', asyncHandler(async (req, res) => {
  const body = z.object({
    birthday: z.object({ month: z.number().int().nullable().optional(), day: z.number().int().nullable().optional(), year: z.number().int().nullable().optional() }).nullable().optional(),
    visibility: z.enum(['EVERYONE', 'ME_ONLY', 'NONE']).optional(),
    anniversary_visibility: z.enum(['EVERYONE', 'ME_ONLY', 'NONE']).optional(),
  }).parse(req.body || {});
  res.json(await saveMyBirthday(req.currentUser, body));
}));

// ---------------------------------------------------------------- administrators

router.get('/settings', manage, asyncHandler(async (req, res) => {
  const all = await getSettings();
  const readiness = await emailReadiness();
  res.json({
    celebrations: celebrationSettings(all),
    email_ready: readiness.ready, email_reason: readiness.ready ? null : readiness.reason,
    chat_enabled: all.googleChat?.enabled === true && chatConfig().configured,
    organisation: all.organisation?.name || null,
  });
}));

router.put('/settings', manage, asyncHandler(async (req, res) => {
  const body = z.object({
    enabled: z.boolean().optional(),
    time: z.string().regex(TIME).optional(),
    until: z.string().regex(TIME).optional(),
    email: z.boolean().optional(),
    chat: z.boolean().optional(),
    announce: z.boolean().optional(),
    message: z.string().max(300).optional(),
    anniversaries: z.boolean().optional(),
    anniversaryMessage: z.string().max(300).optional(),
  }).parse(req.body || {});
  const all = await getSettings();
  const before = all.celebrations || {};
  const next = { ...before, ...body };
  if (next.time && next.until && next.until <= next.time) throw badRequest('The last time for a late greeting must be after the greeting time');
  await updateSetting('celebrations', next, req.currentUser.id);
  await audit(null, {
    entityType: 'CELEBRATIONS', entityId: 1, actorId: req.currentUser.id, action: 'SETTINGS_CHANGED', before, after: next,
    reason: [
      body.enabled !== undefined && body.enabled !== (before.enabled === true) ? (body.enabled ? 'Birthday greetings switched on' : 'Birthday greetings switched off') : null,
      body.anniversaries !== undefined && body.anniversaries !== (before.anniversaries === true) ? (body.anniversaries ? 'Work anniversaries switched on' : 'Work anniversaries switched off') : null,
    ].filter(Boolean).join('; ') || null,
  });
  res.json({ celebrations: celebrationSettings(await getSettings()) });
}));

/** "Send a test to me": my own greeting now, labelled TEST, on every channel in use. */
router.post('/test', manage, asyncHandler(async (req, res) => {
  const key = `test:${req.currentUser.id}`;
  if (testLimit.blocked(key)) throw badRequest(`Too many tests. Try again in ${testLimit.waitMinutes(key)} minutes.`);
  testLimit.hit(key);
  const kind = req.body?.kind === 'ANNIVERSARY' ? 'ANNIVERSARY' : 'BIRTHDAY';
  res.json(await sendTestGreeting(req.currentUser, { kind }));
}));

router.get('/log', manage, asyncHandler(async (req, res) => {
  res.json({ log: await celebrationLog({ limit: Math.min(300, Number(req.query.limit) || 100) }) });
}));

export default router;
