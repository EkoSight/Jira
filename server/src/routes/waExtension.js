/**
 * WhatsApp chat sync, Part D: what the WhatsApp Web extension reaches on its
 * own. Every call but /pair carries the extension's token
 * ("Authorization: Extension <token>"), which reaches nothing else in
 * TaskFlow. Mounted before the normal sign-in, like the Android app's /device.
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/errors.js';
import { checkChat, extensionConfig, extensionContext, extensionSignOut, ingest, pair } from '../services/sales/waChatSyncExtension.js';
import { FETCH_REASONS, fetchDone, takeFetches } from '../services/sales/waChatSyncFetch.js';
import { chatSyncSettings } from '../services/sales/waChatSync.js';

const router = Router();
export default router;

const version = (req) => String(req.headers['x-extension-version'] || '').slice(0, 20) || null;

router.post('/pair', asyncHandler(async (req, res) => {
  const data = z.object({ code: z.string().min(1).max(40), label: z.string().max(80).nullable().optional() }).parse(req.body || {});
  res.status(201).json(await pair({ code: data.code, label: data.label, version: version(req) }, req.ip));
}));

router.use(asyncHandler(async (req, res, next) => {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Extension ') ? header.slice(10).trim() : null;
  req.extCtx = await extensionContext(token, version(req));
  next();
}));

router.get('/config', asyncHandler(async (req, res) => res.json(extensionConfig(req.extCtx))));

router.post('/check', asyncHandler(async (req, res) => {
  const data = z.object({
    number: z.string().min(6).max(20),
    // 2.0 all-chats mode only: whether the phone has the number saved, the chat's name, and whether the contact wrote
    saved: z.boolean().optional(), name: z.string().max(200).nullable().optional(), firstInbound: z.boolean().optional(),
  }).parse(req.body || {});
  res.json(await checkChat(req.extCtx, data.number, { saved: data.saved, name: data.name, firstInbound: data.firstInbound }));
}));

const item = z.object({
  providerId: z.string().max(120),
  chatNumber: z.string().max(20),
  direction: z.enum(['INBOUND', 'OUTBOUND']).optional(),
  kind: z.string().max(20).optional(),
  body: z.string().max(65536).nullable().optional(),
  fileName: z.string().max(300).nullable().optional(),
  sentAt: z.string().max(40),
  live: z.boolean().optional(),
  deleted: z.boolean().optional(),
  edited: z.boolean().optional(),
});

router.post('/messages', asyncHandler(async (req, res) => {
  const data = z.object({ number: z.string().min(6).max(20), grant: z.string().max(400), items: z.array(item).min(1).max(200) }).parse(req.body || {});
  res.json(await ingest(req.extCtx, data));
}));

// 2.1: "Fetch WhatsApp chat" requests from the lead page, for this person's extension while it reads all chats
router.get('/fetches', asyncHandler(async (req, res) => {
  res.json({ fetches: chatSyncSettings(req.extCtx.settings).extensionAllChats ? takeFetches(req.extCtx) : [] });
}));

router.post('/fetches/:id/done', asyncHandler(async (req, res) => {
  const data = z.object({
    reason: z.enum(FETCH_REASONS), found: z.boolean().optional(),
    messages: z.number().int().min(0).max(100000).optional(), copied: z.number().int().min(0).max(100000).optional(),
  }).parse(req.body || {});
  res.json(fetchDone(req.extCtx, Number(req.params.id) || 0, data));
}));

router.post('/sign-out', asyncHandler(async (req, res) => res.json(await extensionSignOut(req.extCtx))));
