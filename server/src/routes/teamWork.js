/**
 * Team work: GET only, under /team-work (docs/TEAM_WORK_PLAN.md, "API").
 * Every endpoint needs user.view; /managers also report.view. Each request
 * works out the viewer's access afresh: nothing is trusted from the client.
 */
import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';
import {
  accessFor, boardPage, managersPage, openablePeopleIds, peoplePage, personPage, teamContext,
} from '../services/teamWork/index.js';

const router = Router();

router.use(requirePermission('user.view'));

router.get('/access', asyncHandler(async (req, res) => {
  const ctx = await teamContext(req.currentUser);
  res.json(accessFor(ctx, await openablePeopleIds(req.currentUser, ctx)));
}));

router.get('/people', asyncHandler(async (req, res) => {
  res.json(await peoplePage(req.currentUser, await teamContext(req.currentUser), req.query));
}));

router.get('/board', asyncHandler(async (req, res) => {
  res.json(await boardPage(req.currentUser, await teamContext(req.currentUser), req.query));
}));

router.get('/people/:id', asyncHandler(async (req, res) => {
  res.json(await personPage(req.currentUser, await teamContext(req.currentUser), req.params.id));
}));

router.get('/managers', requirePermission('report.view'), asyncHandler(async (req, res) => {
  res.json(await managersPage(req.currentUser, await teamContext(req.currentUser), req.query));
}));

export default router;
