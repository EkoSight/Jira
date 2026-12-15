import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { upload, deleteStoredFile } from '../lib/uploads.js';
import { MAX_IMAGE_BYTES, discardUpload, imageBytes } from '../services/accountImages.js';
import { asyncHandler, notFound, badRequest, forbidden } from '../lib/errors.js';
import { hasPermission } from '../lib/permissions.js';
import { requirePermission } from '../middleware/auth.js';
import { notify } from '../services/activity.js';
import { ACCOUNT_TYPES, ACCOUNT_STATUSES, STAGE_KINDS, ACTIVITY_TYPES } from '../lib/crmConstants.js';
import {
  listAccounts,
  getAccount,
  listStages,
  pipeline,
  listActivities,
  logActivity,
  canEditAccount,
  logosFor,
} from '../services/crm.js';
import { analyseAccounts } from '../services/accountInsights.js';
import { runAccountScan } from '../jobs/accountScanner.js';

import {
  eligibleValue, listContacts, mustBeActiveUser, opportunitiesFor, possibleDuplicateContacts,
  recordHistory, recordOwnershipChange, setNextAction, syncAccountMirror,
} from '../services/opportunities.js';
import { applyStageMove, wonStage } from '../services/dealMoves.js';
import { RULE_KEYS } from '../services/dealRules.js';
import { addCommitment, listCommitments } from '../services/commitments.js';
import { recordAuditEvent } from '../services/audit.js';
import { describeRules, followUpRules, leadFigures } from '../services/leadFigures.js';
import { ensureFolders } from '../services/resources.js';
import { crmDashboard, managerSummaries, mapView, ownershipTree } from '../services/crmDashboard.js';
import { analysePipeline } from '../services/accountInsights.js';
import {
  EXCLUDED_CATEGORIES, LEAD_CATEGORIES, ORG_ROLES, ORG_TYPES, PIPELINE_FOR_CATEGORY, accountEligibleSql, assertVisible, companyDomain,
  crmScope, isEligible, isExcluded, legacyIncluded, pipelineId, scopeCondition,
} from '../services/sales/core.js';
import { classifyAccount } from '../services/sales/routing.js';
import { createLead } from '../services/sales/leads.js';
import { normalizePhone } from '../services/sales/core.js';

const router = Router();

/**
 * The sales CRM's visibility, applied to the organization screens: a record
 * outside what the person may see is "not found", and the aggregate views are
 * narrowed to their own records (agents) or their teams (managers).
 */
async function scoped(req) {
  const scope = await crmScope(req.currentUser);
  let departmentId = req.query.department_id ? Number(req.query.department_id) : null;
  let ownerId = req.query.owner_id ? Number(req.query.owner_id) : null;
  if (!scope.all) {
    if (scope.own) ownerId = req.currentUser.id;
    else if (!departmentId || !scope.departmentIds.includes(departmentId)) departmentId = scope.departmentIds[0] ?? -1;
  }
  return { scope, departmentId, ownerId };
}

router.use('/:id(\\d+)', asyncHandler(async (req, res, next) => {
  await assertVisible(req.currentUser, 'account', Number(req.params.id), 'Organization');
  next();
}));

const slugify = (value) =>
  value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const accountInput = z.object({
  name: z.string().min(2).max(200),
  type: z.enum(ACCOUNT_TYPES).optional(),
  stage_id: z.number().int().positive().nullable().optional(),
  owner_user_id: z.number().int().positive().nullable().optional(),
  follower_user_id: z.number().int().positive().nullable().optional(),
  department_id: z.number().int().positive().nullable().optional(),
  value: z.number().min(0).nullable().optional(),
  currency: z.string().max(8).optional(),
  source: z.string().max(120).nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  contact_name: z.string().max(160).nullable().optional(),
  contact_email: z.string().max(200).nullable().optional(),
  contact_phone: z.string().max(60).nullable().optional(),
  description: z.string().max(20000).nullable().optional(),
  next_step: z.string().max(2000).nullable().optional(),
  next_step_due: z.string().min(8).nullable().optional(),
  // who owes the next step — it belongs to the organization's main deal
  next_step_owner_id: z.number().int().positive().nullable().optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  // why the owner or the expected value changed, kept on the history
  reason: z.string().max(2000).nullable().optional(),

  // the organization dossier
  segment_id: z.number().int().positive().nullable().optional(),
  logo_url: z.string().max(500).nullable().optional(),
  banner_url: z.string().max(500).nullable().optional(),
  linkedin_url: z.string().max(500).nullable().optional(),
  hq_address: z.string().max(1000).nullable().optional(),
  state: z.string().max(80).nullable().optional(),
  operating_regions: z.array(z.string().max(80)).optional(),
  crops: z.array(z.string().max(80)).optional(),
  tags: z.array(z.string().max(40)).optional(),
  relationship_summary: z.string().max(20000).nullable().optional(),
  why_it_matters: z.string().max(20000).nullable().optional(),
  relationship_potential: z.number().min(0).nullable().optional(),

  // the sales CRM: which side of the Taskflow / TeleCRM line the organization is on,
  // what kind of organization it is and the roles it plays for us
  lead_category: z.enum(LEAD_CATEGORIES).optional(),
  org_type: z.enum(ORG_TYPES).nullable().optional(),
  org_roles: z.array(z.enum(ORG_ROLES)).optional(),
  industry: z.string().max(120).nullable().optional(),
  city: z.string().max(120).nullable().optional(),
  pincode: z.string().max(12).nullable().optional(),
  country: z.string().max(80).nullable().optional(),
  registration_ids: z.record(z.string().max(80)).optional(),
});

const contactInput = z.object({
  full_name: z.string().min(2).max(160),
  designation: z.string().max(160).nullable().optional(),
  department: z.string().max(160).nullable().optional(),
  // deliberately not validated as an Indian number: partners are not all here
  email: z.string().max(200).nullable().optional(),
  phone: z.string().max(60).nullable().optional(),
  whatsapp: z.string().max(60).nullable().optional(),
  linkedin_url: z.string().max(500).nullable().optional(),
  other_link: z.string().max(500).nullable().optional(),
  photo_url: z.string().max(500).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  preferred_channel: z.enum(['EMAIL', 'PHONE', 'WHATSAPP', 'LINKEDIN', 'IN_PERSON']).nullable().optional(),
  influence: z.enum(['LOW', 'MEDIUM', 'HIGH']).nullable().optional(),
  notes: z.string().max(20000).nullable().optional(),
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

// ---------------------------------------------------------------- pipeline & insights

router.get(
  '/pipeline',
  asyncHandler(async (req, res) => {
    const { scope } = await scoped(req);
    const board = await pipeline({
      scope,
      pipelineId: req.query.pipeline ? await pipelineId(req.query.pipeline) : null,
      ownerId: req.query.owner_id,
      departmentId: req.query.department_id,
      type: req.query.type || 'LEAD',
      involving: req.query.mine === 'true' ? req.currentUser.id : undefined,
      search: req.query.search,
      state: req.query.state,
    });

    // Every card carries what its open deals are worth by the forecast's own
    // rules — all its deals, not only the main one — and whether any has no
    // value yet, so the total at the top is one people can act on.
    const ids = board.stages.flatMap((stage) => stage.accounts.map((a) => a.id));
    const figures = await leadFigures(ids);
    let eligible = 0;
    let withoutValue = 0;
    for (const stage of board.stages) {
      stage.accounts = stage.accounts.map((a) => ({ ...a, ...(figures.get(a.id) || {}) }));
      stage.eligible_value = stage.accounts.reduce((sum, a) => sum + (a.eligible_value ?? 0), 0);
      stage.without_value = stage.accounts.filter((a) => a.deals_without_value > 0).length;
      if (stage.kind === 'open') {
        eligible += stage.eligible_value;
        withoutValue += stage.without_value;
      }
    }
    board.eligible_value = eligible;
    board.leads_without_value = withoutValue;
    res.json(board);
  }),
);

router.get(
  '/insights',
  asyncHandler(async (req, res) => {
    res.json(
      await analyseAccounts(await scoped(req)),
    );
  }),
);

router.post(
  '/scan',
  asyncHandler(async (req, res) => {
    if (!hasPermission(req.currentUser, 'settings.manage')) {
      throw forbidden('Only an administrator can run the scan');
    }
    // run now: each person's time of day is set aside, their leave and pauses are not
    res.json(await runAccountScan({ force: req.body?.force === true, manual: true }));
  }),
);

// ---------------------------------------------------------------- stages

// only rules the server knows how to check, each once
const stageRules = z.array(z.enum(RULE_KEYS)).max(RULE_KEYS.length)
  .transform((list) => [...new Set(list)]).optional();
// days without hearing from the customer before a deal in this stage counts
// as stalled; blank falls back to the pipeline-wide threshold
const quietAfter = z.number().int().min(1).max(365).nullable().optional();

router.get(
  '/stages',
  asyncHandler(async (req, res) => {
    res.json({ stages: await listStages({ activeOnly: req.query.active !== 'all' }) });
  }),
);

router.post(
  '/stages',
  requirePermission('crm.stages.manage'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        name: z.string().min(2).max(60),
        kind: z.enum(STAGE_KINDS).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        position: z.number().int().optional(),
        entry_rules: stageRules,
        exit_rules: stageRules,
        quiet_after_days: quietAfter,
        // which pipeline it belongs to; the default (B2B) pipeline when not said
        pipeline_id: z.number().int().positive().optional(),
      })
      .parse(req.body);

    const stagePipeline = data.pipeline_id ?? await pipelineId();
    const { rows } = await query(
      `INSERT INTO account_stages (name, slug, kind, color, position, entry_rules, exit_rules, quiet_after_days, pipeline_id)
       VALUES ($1,$2,COALESCE($3,'open'),COALESCE($4,'#64748b'),
               COALESCE($5,(SELECT COALESCE(MAX(position),0)+1 FROM account_stages)),
               COALESCE($6::text[], '{}'), COALESCE($7::text[], '{}'), $8, $9)
       RETURNING *`,
      [data.name, slugify(data.name), data.kind ?? null, data.color ?? null, data.position ?? null,
        data.entry_rules ?? null, data.exit_rules ?? null, data.quiet_after_days ?? null, stagePipeline],
    );
    res.status(201).json({ stage: rows[0] });
  }),
);

router.patch(
  '/stages/:id',
  requirePermission('crm.stages.manage'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        name: z.string().min(2).max(60).optional(),
        kind: z.enum(STAGE_KINDS).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        position: z.number().int().optional(),
        is_active: z.boolean().optional(),
        // what the stage needs to see before a deal comes in, and before it goes on
        entry_rules: stageRules,
        exit_rules: stageRules,
        quiet_after_days: quietAfter,
      })
      .parse(req.body);

    const fields = [];
    const params = [];
    for (const key of ['name', 'kind', 'color', 'position', 'is_active', 'entry_rules', 'exit_rules', 'quiet_after_days']) {
      if (data[key] !== undefined) {
        params.push(data[key]);
        fields.push(`${key} = $${params.length}`);
      }
    }
    if (data.name !== undefined) {
      params.push(slugify(data.name));
      fields.push(`slug = $${params.length}`);
    }
    if (!fields.length) throw badRequest('Nothing to update');
    params.push(req.params.id);
    const { rows } = await query(
      `UPDATE account_stages SET ${fields.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`,
      params,
    );
    if (!rows[0]) throw notFound('Stage not found');
    res.json({ stage: rows[0] });
  }),
);

// ---------------------------------------------------------------- nudges

router.get(
  '/nudges',
  asyncHandler(async (req, res) => {
    const { departmentId, scope } = await scoped(req);
    res.json(await analysePipeline({
      departmentId: scope.own ? (req.currentUser.department_id ?? -1) : departmentId,
    }));
  }),
);

/**
 * Putting a nudge down.
 *
 * With a reason and a date, because a nudge that can be dismissed without either
 * is a nudge that gets dismissed every time, and then the ones that matter are
 * dismissed too.
 */
router.post(
  '/nudges/snooze',
  requirePermission('crm.activity.log'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        entity_type: z.enum(['ACCOUNT', 'OPPORTUNITY', 'ENGAGEMENT', 'MEETING']),
        entity_id: z.number().int().positive(),
        kind: z.string().max(60).nullable().optional(),
        reason: z.string().min(3).max(1000),
        days: z.number().int().min(1).max(180).optional(),
      })
      .parse(req.body);

    const { rows } = await query(
      `INSERT INTO crm_nudge_snoozes (entity_type, entity_id, kind, reason, until, created_by)
       VALUES ($1,$2,$3,$4, now() + ($5 || ' days')::interval, $6)
       RETURNING *`,
      [
        data.entity_type, data.entity_id, data.kind ?? null, data.reason.trim(),
        data.days ?? 7, req.currentUser.id,
      ],
    );
    res.status(201).json({ snooze: rows[0] });
  }),
);

router.get(
  '/nudges/snoozes',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT s.*, u.full_name AS created_by_name
         FROM crm_nudge_snoozes s LEFT JOIN users u ON u.id = s.created_by
        WHERE s.until > now() ORDER BY s.until`,
    );
    res.json({ snoozes: rows });
  }),
);

router.delete(
  '/nudges/snoozes/:id',
  asyncHandler(async (req, res) => {
    await query('DELETE FROM crm_nudge_snoozes WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- list & detail

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { scope } = await scoped(req);
    const accounts = await listAccounts({
      scope,
      category: req.query.category,
      type: req.query.type,
      stageId: req.query.stage_id,
      ownerId: req.query.owner_id,
      departmentId: req.query.department_id,
      status: req.query.status,
      involving: req.query.mine === 'true' ? req.currentUser.id : undefined,
      search: req.query.search,
      limit: req.query.limit,
    });
    res.json({ accounts });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const account = await getAccount(Number(req.params.id));
    if (!account) throw notFound('Account not found');

    const [activities, tasks, goals] = await Promise.all([
      listActivities(account.id),
      query(
        `SELECT t.id, t.ref, t.title, t.due_date, t.priority, t.assignee_id, t.progress,
                t.opportunity_id, t.completed_at, t.completion_note, t.outcome_status,
                t.outcome_evidence_url, t.outcome_intent_confirmed,
                s.name AS status_name, s.stage, s.color AS status_color,
                u.full_name AS assignee_name, u.avatar_color AS assignee_color
           FROM tasks t
           JOIN workflow_statuses s ON s.id = t.status_id
           LEFT JOIN users u ON u.id = t.assignee_id
          WHERE t.account_id = $1 AND t.is_archived = FALSE
          ORDER BY (s.stage IN ('done','cancelled')), t.due_date NULLS LAST, t.id`,
        [account.id],
      ),
      query(
        `SELECT id, title, status FROM objectives
          WHERE account_id = $1 AND is_archived = FALSE ORDER BY id`,
        [account.id],
      ),
    ]);

    // the organization dossier: who is there, what deals are live, where they are
    const [contacts, opportunities, locations, engagements] = await Promise.all([
      listContacts(account.id),
      opportunitiesFor(account.id),
      query('SELECT * FROM account_locations WHERE account_id = $1 ORDER BY kind, id', [account.id]),
      query(
        `SELECT e.*, u.full_name AS owner_name, u.avatar_color AS owner_color,
                o.name AS opportunity_name,
                (SELECT COUNT(*)::int FROM engagement_milestones m
                  WHERE m.engagement_id = e.id) AS milestone_total,
                (SELECT COUNT(*)::int FROM engagement_milestones m
                  WHERE m.engagement_id = e.id AND m.status = 'ACCEPTED') AS milestone_accepted
           FROM engagements e
           LEFT JOIN users u ON u.id = e.owner_user_id
           LEFT JOIN opportunities o ON o.id = e.opportunity_id
          WHERE e.account_id = $1 AND e.is_archived = FALSE ORDER BY e.id DESC`,
        [account.id],
      ),
    ]);

    res.json({
      account,
      activities,
      commitments: await listCommitments({ accountId: account.id }),
      tasks: tasks.rows,
      goals: goals.rows,
      contacts,
      opportunities,
      locations: locations.rows,
      engagements: engagements.rows,
      can_edit: canEditAccount(req.currentUser, account),
    });
  }),
);

// ---------------------------------------------------------------- create

router.post(
  '/',
  requirePermission('crm.create'),
  asyncHandler(async (req, res) => {
    const data = accountInput.parse(req.body);

    // While TeleCRM is in use, retailers, FPOs and individuals go there, and an
    // organization whose category nobody knows waits for review: neither becomes
    // a Taskflow organization. Both are kept as leads — routed, never dropped —
    // and the response says where they went.
    if (data.lead_category && !isEligible(data.lead_category)) {
      const { lead } = await createLead({
        category: data.lead_category, organization_name: data.name, contact_name: data.contact_name, email: data.contact_email,
        phone: data.contact_phone, website: data.website, state: data.state, city: data.city, enquiry: data.description,
      }, { actor: req.currentUser, channel: 'ORGANIZATION_FORM' });
      return res.status(202).json({
        routed: lead.destination, lead,
        message: isExcluded(data.lead_category)
          ? `${data.name} was not added to the pipeline: ${lead.category_label} leads belong in TeleCRM. It is on the TeleCRM hand-off list as ${lead.ref}.`
          : `${data.name} is waiting for classification as ${lead.ref}; it joins the pipeline once its category is confirmed.`,
      });
    }

    // a new lead lands in its category's pipeline, at the first open stage unless one is named
    let stageId = data.stage_id;
    const pipelineKey = PIPELINE_FOR_CATEGORY[data.lead_category] || 'b2b';
    if (stageId) {
      const { rows } = await query(
        `SELECT p.key FROM account_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id WHERE s.id = $1`, [stageId],
      );
      if (rows[0] && data.lead_category && rows[0].key !== pipelineKey) throw badRequest('That stage belongs to the other pipeline');
    } else {
      const { rows } = await query(
        `SELECT s.id FROM account_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id
          WHERE s.is_active = TRUE AND s.retired_at IS NULL AND s.kind = 'open' AND p.key = $1
          ORDER BY s.is_default DESC, s.position ASC LIMIT 1`,
        [pipelineKey],
      );
      stageId = rows[0]?.id ?? null;
    }

    const account = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO accounts
           (name, type, stage_id, owner_user_id, follower_user_id, department_id, value, currency,
            source, website, contact_name, contact_email, contact_phone, description,
            next_step, next_step_due, created_by, last_activity_at, state, hq_address)
         VALUES ($1,COALESCE($2,'LEAD'),$3,COALESCE($4::int,$17),$5,COALESCE($6::int,$18),$7::numeric,COALESCE($8,'INR'),
                 $9,$10,$11,$12,$13,$14,$15,$16,$17,now(),NULLIF(TRIM($19),''),NULLIF(TRIM($20),''))
         RETURNING *`,
        [
          data.name.trim(),
          data.type ?? null,
          stageId,
          data.owner_user_id ?? null,
          data.follower_user_id ?? null,
          data.department_id ?? null,
          data.value ?? null,
          data.currency ?? null,
          data.source ?? null,
          data.website ?? null,
          data.contact_name ?? null,
          data.contact_email ?? null,
          data.contact_phone ?? null,
          data.description ?? null,
          data.next_step ?? null,
          data.next_step_due ?? null,
          req.currentUser.id,
          req.currentUser.department_id,
          data.state ?? null,
          data.hq_address ?? null,
        ],
      );
      const created = rows[0];

      // where it sits relative to TeleCRM, and what kind of organization it is.
      // Created without a category (an older API client): queued for an
      // administrator's confirmation like the organizations that predate categories.
      await client.query(
        `UPDATE accounts SET lead_category = $2, routing_status = $3, category_source = $4,
                category_set_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, category_set_by = CASE WHEN $2::text IS NULL THEN NULL ELSE $5::int END,
                org_type = $6, org_roles = COALESCE($7::text[], '{}'), industry = $8, city = $9, pincode = $10, country = $11,
                registration_ids = COALESCE($12, '{}'::jsonb), domain = $13
          WHERE id = $1`,
        [created.id, data.lead_category ?? null, data.lead_category ? 'ACTIVE' : 'LEGACY_UNCONFIRMED',
          data.lead_category ? 'MANUAL' : 'UNSPECIFIED', req.currentUser.id, data.org_type ?? null, data.org_roles ?? null,
          data.industry ?? null, data.city ?? null, data.pincode ?? null, data.country ?? null, data.registration_ids ?? null,
          companyDomain(data.website)],
      );

      // Every new organization starts with one opportunity, because a lead with
      // nowhere to record a deal is a contact list entry. The migration gave one
      // to every lead that already existed; this keeps that true going forward.
      const { rows: oppRows } = await client.query(
        `INSERT INTO opportunities
           (account_id, name, stage_id, owner_user_id, estimated_value, currency,
            next_step, next_step_due, created_by, pipeline_id, opportunity_type, engagement_model)
         VALUES ($1,$2,$3,$4,$5::numeric,COALESCE($6,'INR'),$7,$8::date,$9,
                 (SELECT id FROM crm_pipelines WHERE key = $10), $11, $12)
         RETURNING id`,
        [
          created.id,
          created.name,
          created.stage_id,
          created.owner_user_id,
          data.value ?? null,
          data.currency ?? null,
          data.next_step ?? null,
          data.next_step_due ?? null,
          req.currentUser.id,
          pipelineKey,
          data.lead_category === 'CSR_NGO' ? 'CSR_FUNDING' : data.lead_category ? 'NEW_BUSINESS' : null,
          data.lead_category === 'CSR_NGO' ? 'CSR_PROJECT' : 'COMMERCIAL',
        ],
      );
      await client.query('UPDATE accounts SET primary_opportunity_id = $1 WHERE id = $2',
        [oppRows[0].id, created.id]);

      // A next step captured with the lead is owed by someone: the person named,
      // or whoever leads the deal. A missing date is not guessed — the deal is
      // flagged until somebody gives one.
      if ((data.next_step || '').trim()) {
        const nextOwner = data.next_step_owner_id ?? created.owner_user_id;
        if (data.next_step_owner_id) await mustBeActiveUser(data.next_step_owner_id, client);
        await client.query(
          `UPDATE opportunities SET next_step_owner_id = $2, next_step_set_at = now(), next_step_set_by = $3
            WHERE id = $1`,
          [oppRows[0].id, nextOwner, req.currentUser.id],
        );
        if (nextOwner && nextOwner !== req.currentUser.id) {
          await notify(client, {
            userId: nextOwner,
            type: 'crm_next_action',
            title: `${created.name}: the next move is yours`,
            body: data.next_step.trim(),
            accountId: created.id,
          });
        }
      }

      // the contact captured on the quick-add form becomes the first stakeholder
      if ((data.contact_name || '').trim() || (data.contact_email || '').trim()
          || (data.contact_phone || '').trim()) {
        await client.query(
          `INSERT INTO account_contacts (account_id, full_name, email, phone, is_primary, created_by)
           VALUES ($1, COALESCE(NULLIF(TRIM($2), ''), 'Primary contact'),
                   NULLIF(TRIM($3), ''), NULLIF(TRIM($4), ''), TRUE, $5)`,
          [created.id, data.contact_name ?? '', data.contact_email ?? '', data.contact_phone ?? '', req.currentUser.id],
        );
      }

      // the shelves everyone ends up making by hand anyway
      await ensureFolders(client, created.id);

      await logActivity(client, {
        accountId: created.id,
        opportunityId: oppRows[0].id,
        type: 'NOTE',
        actorId: req.currentUser.id,
        subject: 'Lead created',
        body: data.source ? `Source: ${data.source}` : null,
        source: 'MANUAL',
      });
      return created;
    });

    res.status(201).json({ account: await getAccount(account.id) });
  }),
);

// ---------------------------------------------------------------- update

const TRACKED = [
  'name', 'owner_user_id', 'follower_user_id', 'department_id', 'value', 'currency',
  'source', 'website', 'contact_name', 'contact_email', 'contact_phone', 'description',
  'next_step', 'next_step_due', 'status',
  // the organization dossier
  'segment_id', 'logo_url', 'banner_url', 'linkedin_url', 'hq_address', 'state',
  'operating_regions', 'crops', 'tags', 'relationship_summary', 'why_it_matters',
  'relationship_potential',
  // the sales CRM's organization facts (the category goes through the boundary, below)
  'org_type', 'org_roles', 'industry', 'city', 'pincode', 'country',
];

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = accountInput.partial().parse(req.body);
    const id = Number(req.params.id);

    const { rows: existingRows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    const existing = existingRows[0];
    if (!existing) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, existing)) throw forbidden('You cannot edit this account');
    const reason = data.reason?.trim() || null;

    const { rows: primaryRows } = existing.primary_opportunity_id
      ? await query('SELECT * FROM opportunities WHERE id = $1', [existing.primary_opportunity_id])
      : { rows: [] };
    const primary = primaryRows[0] || null;
    const primaryLive = Boolean(primary) && ['ACTIVE', 'ON_HOLD', 'NURTURE'].includes(primary.status);

    // handing the relationship to someone else is recorded, with why
    const ownerChanging = data.owner_user_id !== undefined && data.owner_user_id !== existing.owner_user_id;
    if (ownerChanging && existing.owner_user_id && !reason) {
      throw badRequest('Say why the relationship is changing hands — the reason stays on its history',
        { code: 'REASON_REQUIRED', field: 'owner_user_id' });
    }
    if (ownerChanging && data.owner_user_id) await mustBeActiveUser(data.owner_user_id);

    // the expected value is the main deal's estimate; changing one somebody
    // relied on needs a reason, filling in a blank does not
    if (data.value !== undefined && primary) {
      const before = primary.estimated_value === null ? null : Number(primary.estimated_value);
      const after = data.value === null ? null : Number(data.value);
      if (before !== null && before !== after && !reason) {
        throw badRequest('Say why the expected value changed — the reason stays on the deal\'s history',
          { code: 'REASON_REQUIRED', field: 'value' });
      }
    }

    // The next step belongs to the main deal. It used to be written only on the
    // organization, and the next change to the deal put the old step back — the
    // "outdated next step" the pipeline kept showing. On a live deal it is now set
    // as a next action: what, who and by when.
    const nextKeys = ['next_step', 'next_step_due', 'next_step_owner_id'];
    const touchesNext = nextKeys.some((key) => data[key] !== undefined);
    const nextOnDeal = touchesNext && primaryLive;
    if (nextOnDeal && nextKeys.some((key) => data[key] === null || data[key] === '')) {
      throw badRequest('A live deal always has a next action — change it rather than clearing it',
        { code: 'NEXT_ACTION_INVALID' });
    }

    // a category change is a routing decision: into TeleCRM's side (or out of
    // review) is for the people who route leads
    const categoryChanging = data.lead_category !== undefined && data.lead_category !== existing.lead_category;
    if (categoryChanging && (!isEligible(data.lead_category) || (existing.lead_category && existing.lead_category !== 'UNCLASSIFIED' && !isEligible(existing.lead_category)))
        && !hasPermission(req.currentUser, 'crm.routing')) {
      throw forbidden('Moving an organization to or from TeleCRM\'s categories is for the people who route leads');
    }
    if (data.registration_ids !== undefined && !hasPermission(req.currentUser, 'crm.manage.any') && existing.owner_user_id !== req.currentUser.id) {
      throw forbidden('Registration and tax ids can be changed by the organization\'s lead or a pipeline manager');
    }

    const fields = [];
    const params = [];
    for (const key of TRACKED) {
      if (data[key] === undefined) continue;
      if (nextOnDeal && (key === 'next_step' || key === 'next_step_due')) continue;
      params.push(data[key] === '' ? null : data[key]);
      fields.push(`${key} = $${params.length}`);
    }
    if (data.registration_ids !== undefined) { params.push(data.registration_ids); fields.push(`registration_ids = $${params.length}`); }
    if (data.website !== undefined) { params.push(companyDomain(data.website)); fields.push(`domain = $${params.length}`); }
    if (!fields.length && !nextOnDeal && !categoryChanging) throw badRequest('Nothing to update');

    await withTransaction(async (client) => {
      if (categoryChanging) {
        await classifyAccount(client, id, { category: data.lead_category, actor: req.currentUser, reason, source: 'MANUAL' });
      }
      if (fields.length) {
        params.push(id);
        await client.query(
          `UPDATE accounts SET ${fields.join(', ')}, updated_at = now() WHERE id = $${params.length}`,
          params,
        );
      }

      if (ownerChanging) {
        await recordOwnershipChange(client, {
          entityType: 'ACCOUNT', entityId: id, from: existing.owner_user_id,
          to: data.owner_user_id, actorId: req.currentUser.id, reason,
        });
      }

      // "Expected revenue" on the lead is the estimate on its main deal. It used
      // to be written only to the lead's mirror column, which the next change to
      // the deal overwrote — so the number somebody typed quietly disappeared.
      // It now goes where the pipeline reads it, and the mirror follows.
      if (data.value !== undefined && primary) {
        await client.query(
          'UPDATE opportunities SET estimated_value = $1::numeric, updated_at = now() WHERE id = $2',
          [data.value, primary.id],
        );
        if (String(primary.estimated_value ?? '') !== String(data.value ?? '')) {
          await recordHistory(client, {
            opportunityId: primary.id, field: 'estimated_value',
            from: primary.estimated_value, to: data.value, actorId: req.currentUser.id, reason,
          });
        }
        await syncAccountMirror(client, id);
      }

      if (nextOnDeal) {
        const { rows } = await client.query('SELECT * FROM opportunities WHERE id = $1', [primary.id]);
        await setNextAction(client, {
          opportunity: rows[0],
          step: data.next_step !== undefined ? data.next_step : rows[0].next_step,
          ownerId: data.next_step_owner_id !== undefined ? data.next_step_owner_id : rows[0].next_step_owner_id,
          due: data.next_step_due !== undefined ? data.next_step_due : rows[0].next_step_due,
          actor: req.currentUser,
          reason,
        });
      }
    });

    // handing a lead to someone else tells them
    if (ownerChanging && data.owner_user_id) {
      await notify(null, {
        userId: data.owner_user_id,
        type: 'crm_assigned',
        title: `You are now leading ${existing.name}`,
        body: reason ? `Why: ${reason}` : null,
        accountId: id,
      });
    }

    res.json({ account: await getAccount(id) });
  }),
);

// ---------------------------------------------------------------- move stage

const evidenceInput = {
  // what happens next, set in the same step as the move
  next_step: z.string().max(2000).nullable().optional(),
  next_step_owner_id: z.number().int().positive().nullable().optional(),
  next_step_due: z.string().min(8).nullable().optional(),
  // the records a stage can ask for, captured in the same step
  proposal: z.object({
    title: z.string().max(200).nullable().optional(),
    sent_on: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
    amount: z.number().min(0).nullable().optional(),
    valid_until: z.string().nullable().optional(),
    link: z.string().max(500).nullable().optional(),
    notes: z.string().max(4000).nullable().optional(),
  }).optional(),
  order: z.object({
    kind: z.enum(['PURCHASE_ORDER', 'CONTRACT', 'WORK_ORDER', 'MOU', 'OTHER']).optional(),
    reference: z.string().max(200).nullable().optional(),
    received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
    amount: z.number().min(0).nullable().optional(),
    link: z.string().max(500).nullable().optional(),
    notes: z.string().max(4000).nullable().optional(),
  }).optional(),
  override_reason: z.string().max(2000).optional(),
};

router.post(
  '/:id/stage',
  requirePermission('crm.activity.log'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        stage_id: z.number().int().positive(),
        // a loss needs a reason wherever it is recorded, the board included
        reason: z.string().max(2000).optional(),
        agreed_value: z.number().min(0).nullable().optional(),
        ...evidenceInput,
      })
      .parse(req.body);
    const { stage_id: stageId, reason, agreed_value: agreedValue } = data;
    const id = Number(req.params.id);

    const { rows: existingRows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    const existing = existingRows[0];
    if (!existing) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, existing)) throw forbidden('You cannot move this account');

    const { rows: stageRows } = await query(
      'SELECT s.*, (SELECT name FROM account_stages WHERE id = $2) AS from_name FROM account_stages s WHERE s.id = $1',
      [stageId, existing.stage_id],
    );
    const stage = stageRows[0];
    if (!stage) throw badRequest('Stage not found');

    // Moving a lead moves its main deal, through the same checks as moving the
    // deal itself: the evidence the stage asks for, and a next action.
    if (existing.primary_opportunity_id) {
      await withTransaction((client) => applyStageMove(client, {
        opportunityId: existing.primary_opportunity_id,
        stageId,
        data: {
          ...data,
          outcome_reason: reason ?? undefined,
          agreed_value: agreedValue ?? undefined,
        },
        actor: req.currentUser,
      }));
    } else {
      // a lead with no deal at all — only possible for data older than deals
      const status = stage.kind === 'won' ? 'WON' : stage.kind === 'lost' ? 'LOST' : 'ACTIVE';
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE accounts SET stage_id = $1, status = $2, stage_changed_at = now(), updated_at = now() WHERE id = $3`,
          [stageId, status, id],
        );
        await logActivity(client, {
          accountId: id,
          type: 'STAGE_CHANGE',
          actorId: req.currentUser.id,
          subject: `Moved to ${stage.name}`,
          meta: { from: stage.from_name, to: stage.name },
        });
      });
    }

    res.json({ account: await getAccount(id) });
  }),
);

// ---------------------------------------------------------------- convert

router.post(
  '/:id/convert',
  requirePermission('crm.activity.log'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        type: z.enum(['CUSTOMER', 'PARTNER']),
        // The deal that was actually signed. Becoming a customer means some deal
        // was won; naming it is what makes the dashboard's "won" count it. Null
        // says, on purpose, that no single deal in TaskFlow is the one.
        opportunity_id: z.number().int().positive().nullable().optional(),
        agreed_value: z.number().min(0).nullable().optional(),
        agreement_date: z.string().min(8).nullable().optional(),
        agreement_type: z.string().max(120).nullable().optional(),
        // the accepted order or contract the Won stage asks for
        order: evidenceInput.order,
        override_reason: evidenceInput.override_reason,
      })
      .parse(req.body);
    const { type } = data;
    const id = Number(req.params.id);

    const { rows: existingRows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    const existing = existingRows[0];
    if (!existing) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, existing)) throw forbidden('You cannot convert this account');

    let won = null;
    if (data.opportunity_id) {
      const { rows } = await query(
        'SELECT * FROM opportunities WHERE id = $1 AND account_id = $2 AND is_archived = FALSE',
        [data.opportunity_id, id],
      );
      won = rows[0];
      if (!won) throw badRequest('That deal does not belong to this organization');
    }

    const wonStageId = won && won.status !== 'WON' ? await wonStage(won.pipeline_id) : null;
    if (won && won.status !== 'WON' && !wonStageId) {
      throw badRequest('There is no Won stage to move the deal into — ask an admin to add one');
    }

    await withTransaction(async (client) => {
      if (wonStageId) {
        await applyStageMove(client, {
          opportunityId: won.id,
          stageId: wonStageId,
          data: {
            agreed_value: data.agreed_value ?? undefined,
            agreement_date: data.agreement_date ?? undefined,
            agreement_type: data.agreement_type ?? undefined,
            order: data.order,
            override_reason: data.override_reason,
          },
          actor: req.currentUser,
        });
      }

      await client.query(
        `UPDATE accounts
            SET type = $1,
                converted_at = COALESCE(converted_at, now()),
                updated_at = now()
          WHERE id = $2`,
        [type, id],
      );
      await logActivity(client, {
        accountId: id,
        opportunityId: won?.id ?? null,
        type: 'CONVERTED',
        actorId: req.currentUser.id,
        subject: type === 'CUSTOMER' ? 'Became a customer' : 'Became a partner',
        body: won ? `Signed: ${won.name}` : null,
        meta: { from: existing.type, to: type, opportunity_id: won?.id ?? null },
        source: 'MANUAL',
      });
    });

    res.json({ account: await getAccount(id) });
  }),
);

// ---------------------------------------------------------------- archive

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM accounts WHERE id = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, rows[0])) throw forbidden('You cannot archive this account');

    const reason = String(req.body?.reason ?? req.query.reason ?? '').trim().slice(0, 2000) || null;
    await withTransaction(async (client) => {
      await client.query('UPDATE accounts SET is_archived = TRUE, updated_at = now() WHERE id = $1', [req.params.id]);
      // the audit trail keeps who archived it, and why if they said
      await recordAuditEvent(client, {
        action: 'account_archived', entityType: 'ACCOUNT', entityId: rows[0].id,
        summary: `${rows[0].name} archived`, detail: { type: rows[0].type }, reason, actorId: req.currentUser.id,
      });
    });
    res.json({ ok: true, archived: true });
  }),
);

// ---------------------------------------------------------------- activities

router.get(
  '/:id/activities',
  asyncHandler(async (req, res) => {
    const account = await getAccount(Number(req.params.id));
    if (!account) throw notFound('Account not found');
    res.json({ activities: await listActivities(account.id) });
  }),
);

router.post(
  '/:id/activities',
  requirePermission('crm.activity.log'),
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        type: z.enum(ACTIVITY_TYPES),
        subject: z.string().max(300).nullable().optional(),
        body: z.string().max(20000).nullable().optional(),
        next_step: z.string().max(2000).nullable().optional(),
        next_step_due: z.string().min(8).nullable().optional(),
        next_step_owner_id: z.number().int().positive().nullable().optional(),
        task_id: z.number().int().positive().nullable().optional(),
        // when it happened, which is not when it was typed in
        occurred_at: z.string().min(8).nullable().optional(),

        // which deal it was about, and who at the organization was on it
        opportunity_id: z.number().int().positive().nullable().optional(),
        engagement_id: z.number().int().positive().nullable().optional(),
        meeting_id: z.number().int().positive().nullable().optional(),
        contact_id: z.number().int().positive().nullable().optional(),
        channel: z.string().max(40).nullable().optional(),
        // we reached out, they reached us, or it was work on our side only
        direction: z.enum(['OUTBOUND', 'INBOUND', 'INTERNAL']).nullable().optional(),
        // an attempt, a message sent, a reply received and a conversation that
        // actually happened are four different facts
        outcome: z.enum(['ATTEMPTED', 'COMPLETED', 'SENT', 'RECEIVED',
                         'SCHEDULED', 'CANCELLED', 'NO_SHOW', 'NOTED']).nullable().optional(),
        external_participants: z.string().max(1000).nullable().optional(),
        // something the customer said they would do, and by when
        commitment: z.object({
          what: z.string().max(2000),
          due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}/).nullable().optional(),
        }).nullable().optional(),
      })
      .parse(req.body);
    const id = Number(req.params.id);

    const { rows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    const account = rows[0];
    if (!account) throw notFound('Account not found');

    // not saying which deal means the main one; saying null means none in particular
    const opportunityId = data.opportunity_id === undefined
      ? account.primary_opportunity_id ?? null
      : data.opportunity_id;
    let deal = null;
    if (opportunityId) {
      const { rows: dealRows } = await query(
        'SELECT * FROM opportunities WHERE id = $1 AND account_id = $2', [opportunityId, id],
      );
      deal = dealRows[0] || null;
      if (!deal && data.opportunity_id) throw badRequest('That deal is not with this organization');
    }
    const dealLive = Boolean(deal) && ['ACTIVE', 'ON_HOLD', 'NURTURE'].includes(deal.status);
    const givesNext = Boolean((data.next_step || '').trim());
    // an internal note is internal whatever its type says
    const internal = data.direction === 'INTERNAL';

    const activity = await withTransaction(async (client) => {
      const created = await logActivity(client, {
        accountId: id,
        type: data.type,
        actorId: req.currentUser.id,
        subject: data.subject ?? null,
        body: data.body ?? null,
        nextStep: data.next_step ?? null,
        taskId: data.task_id ?? null,
        occurredAt: data.occurred_at ?? null,
        opportunityId: deal?.id ?? null,
        engagementId: data.engagement_id ?? null,
        meetingId: data.meeting_id ?? null,
        contactId: data.contact_id ?? null,
        channel: data.channel ?? null,
        direction: data.direction ?? null,
        outcome: data.outcome ?? null,
        externalParticipants: data.external_participants ?? null,
        ...(internal ? { isExternal: false } : {}),
        source: 'MANUAL',
      });

      // The next step that came out of it is the deal's next action now — what,
      // who and by when. It used to land only on the organization, where the
      // next change to the deal replaced it with the old one.
      if (givesNext && dealLive) {
        await setNextAction(client, {
          opportunity: deal,
          step: data.next_step,
          // unless somebody else is named, it stays with whoever owes the deal's
          // next move now, or the person who leads the deal
          ownerId: data.next_step_owner_id ?? deal.next_step_owner_id ?? deal.owner_user_id,
          due: data.next_step_due ?? null,
          actor: req.currentUser,
          taskId: data.task_id ?? null,
        });
      } else if (givesNext || data.next_step_due !== undefined) {
        // an organization with no live deal keeps its note of what is next
        await client.query(
          `UPDATE accounts SET next_step = COALESCE($1, next_step),
                  next_step_due = CASE WHEN $3 THEN $2::date ELSE next_step_due END
            WHERE id = $4`,
          [givesNext ? data.next_step.trim() : null, data.next_step_due ?? null,
            data.next_step_due !== undefined, id],
        );
      }
      if (data.commitment && String(data.commitment.what || '').trim()) {
        await addCommitment(client, {
          accountId: id, opportunityId: deal?.id ?? null, activityId: created.id,
          contactId: data.contact_id ?? null, what: data.commitment.what,
          dueOn: data.commitment.due_on ?? null, actor: req.currentUser,
        });
      }
      return created;
    });

    // the follower hears about real touches on a deal they are watching
    if (account.follower_user_id && account.follower_user_id !== req.currentUser.id
        && data.type !== 'NOTE' && !internal) {
      await notify(null, {
        userId: account.follower_user_id,
        type: 'crm_activity',
        title: `${account.name}: ${data.subject || data.type.toLowerCase()}`,
        body: data.next_step ? `Next: ${data.next_step}` : null,
        accountId: id,
      });
    }

    res.status(201).json({ activity, account: await getAccount(id) });
  }),
);

// ---------------------------------------------------------------- contacts
//
// The people at the organization. They are records, never TaskFlow users: adding
// someone here does not create an account or send them anything.

router.get(
  '/:id/contacts',
  asyncHandler(async (req, res) => {
    const account = await getAccount(Number(req.params.id));
    if (!account) throw notFound('Account not found');
    res.json({
      contacts: await listContacts(account.id, { includeInactive: req.query.all === 'true' }),
    });
  }),
);

router.post(
  '/:id/contacts',
  requirePermission('crm.create'),
  asyncHandler(async (req, res) => {
    const data = contactInput.parse(req.body);
    const id = Number(req.params.id);

    const { rows: accountRows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    if (!accountRows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, accountRows[0])) throw forbidden('You cannot add contacts here');

    // a shared name or email domain does not prove two people are the same
    // person, so near-matches are reported and the caller decides
    const duplicates = await possibleDuplicateContacts(id, {
      email: data.email, phone: data.phone, fullName: data.full_name,
    });

    const contact = await withTransaction(async (client) => {
      if (data.is_primary) {
        await client.query(
          'UPDATE account_contacts SET is_primary = FALSE WHERE account_id = $1', [id],
        );
      }
      const { rows } = await client.query(
        `INSERT INTO account_contacts
           (account_id, full_name, designation, department, email, phone, whatsapp,
            linkedin_url, other_link, photo_url, location, preferred_channel, influence,
            notes, is_primary, created_by, whatsapp_normalized)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15,FALSE),$16,$17)
         RETURNING *`,
        [
          id, data.full_name.trim(), data.designation ?? null, data.department ?? null,
          data.email ?? null, data.phone ?? null, data.whatsapp ?? null,
          data.linkedin_url ?? null, data.other_link ?? null, data.photo_url ?? null,
          data.location ?? null, data.preferred_channel ?? null, data.influence ?? null,
          data.notes ?? null, data.is_primary ?? null, req.currentUser.id,
          // matched by WhatsApp chat sync (docs/WHATSAPP_CHAT_SYNC.md), on or off
          normalizePhone(data.whatsapp),
        ],
      );
      return rows[0];
    });

    res.status(201).json({ contact, possible_duplicates: duplicates });
  }),
);

router.patch(
  '/:accountId/contacts/:contactId',
  asyncHandler(async (req, res) => {
    const data = contactInput.partial().parse(req.body);
    const accountId = Number(req.params.accountId);

    const { rows: accountRows } = await query('SELECT * FROM accounts WHERE id = $1', [accountId]);
    if (!accountRows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, accountRows[0])) throw forbidden('You cannot edit contacts here');

    const fields = [];
    const params = [];
    for (const key of ['full_name', 'designation', 'department', 'email', 'phone', 'whatsapp',
      'linkedin_url', 'other_link', 'photo_url', 'location', 'preferred_channel',
      'influence', 'notes', 'is_primary', 'is_active']) {
      if (data[key] === undefined) continue;
      params.push(data[key] === '' ? null : data[key]);
      fields.push(`${key} = $${params.length}`);
    }
    // the WhatsApp number's matching form follows the number (docs/WHATSAPP_CHAT_SYNC.md)
    if (data.whatsapp !== undefined) {
      params.push(normalizePhone(data.whatsapp));
      fields.push(`whatsapp_normalized = $${params.length}`);
    }
    if (!fields.length) throw badRequest('Nothing to update');

    const contact = await withTransaction(async (client) => {
      if (data.is_primary) {
        await client.query(
          'UPDATE account_contacts SET is_primary = FALSE WHERE account_id = $1', [accountId],
        );
      }
      params.push(Number(req.params.contactId), accountId);
      const { rows } = await client.query(
        `UPDATE account_contacts SET ${fields.join(', ')}, updated_at = now()
          WHERE id = $${params.length - 1} AND account_id = $${params.length}
          RETURNING *`,
        params,
      );
      return rows[0];
    });

    if (!contact) throw notFound('Contact not found');
    res.json({ contact });
  }),
);

// Marking someone inactive keeps every meeting and message they were part of.
// There is no delete: erasing a person erases the history they are in.
router.delete(
  '/:accountId/contacts/:contactId',
  asyncHandler(async (req, res) => {
    const accountId = Number(req.params.accountId);
    const { rows: accountRows } = await query('SELECT * FROM accounts WHERE id = $1', [accountId]);
    if (!accountRows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, accountRows[0])) throw forbidden('You cannot edit contacts here');

    const { rows } = await query(
      `UPDATE account_contacts SET is_active = FALSE, updated_at = now()
        WHERE id = $1 AND account_id = $2 RETURNING id`,
      [Number(req.params.contactId), accountId],
    );
    if (!rows[0]) throw notFound('Contact not found');
    res.json({ ok: true, deactivated: true });
  }),
);

// ---------------------------------------------------------------- locations

router.post(
  '/:id/locations',
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        label: z.string().max(160).nullable().optional(),
        kind: z.enum(['HQ', 'OPERATING', 'SITE']).optional(),
        address: z.string().max(1000).nullable().optional(),
        city: z.string().max(120).nullable().optional(),
        state: z.string().max(120).nullable().optional(),
        country: z.string().max(120).optional(),
        // entered by hand; nothing here is geocoded or invented
        latitude: z.number().min(-90).max(90).nullable().optional(),
        longitude: z.number().min(-180).max(180).nullable().optional(),
        precision: z.enum(['EXACT', 'APPROXIMATE', 'REGION']).optional(),
      })
      .parse(req.body);
    const id = Number(req.params.id);

    const { rows: accountRows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
    if (!accountRows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, accountRows[0])) throw forbidden('You cannot edit this account');

    const { rows } = await query(
      `INSERT INTO account_locations
         (account_id, label, kind, address, city, state, country, latitude, longitude, precision, created_by)
       VALUES ($1,$2,COALESCE($3,'OPERATING'),$4,$5,$6,COALESCE($7,'India'),
               $8::numeric,$9::numeric,COALESCE($10,'APPROXIMATE'),$11)
       RETURNING *`,
      [
        id, data.label ?? null, data.kind ?? null, data.address ?? null, data.city ?? null,
        data.state ?? null, data.country ?? null, data.latitude ?? null, data.longitude ?? null,
        data.precision ?? null, req.currentUser.id,
      ],
    );
    res.status(201).json({ location: rows[0] });
  }),
);

router.delete(
  '/:accountId/locations/:locationId',
  asyncHandler(async (req, res) => {
    const accountId = Number(req.params.accountId);
    const { rows: accountRows } = await query('SELECT * FROM accounts WHERE id = $1', [accountId]);
    if (!accountRows[0]) throw notFound('Account not found');
    if (!canEditAccount(req.currentUser, accountRows[0])) throw forbidden('You cannot edit this account');
    await query('DELETE FROM account_locations WHERE id = $1 AND account_id = $2',
      [Number(req.params.locationId), accountId]);
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------- the dossier's images
//
// A logo or a banner can be either a link to an image already on the web or a
// file uploaded here. Both are supported and kept apart: uploading does not
// erase a pasted logo_url, and removing the upload falls back to it.

const IMAGE_KINDS = { logo: 'LOGO', banner: 'BANNER' };
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);

async function mustEditAccount(user, id) {
  const { rows } = await query('SELECT * FROM accounts WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Organization not found');
  if (!canEditAccount(user, rows[0])) throw forbidden('You cannot edit this organization');
  return rows[0];
}

router.post(
  '/:id/image/:kind',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const kind = IMAGE_KINDS[String(req.params.kind).toLowerCase()];
    if (!kind) { discardUpload(req.file); throw badRequest('Only a logo or a banner can be uploaded'); }
    if (!req.file) throw badRequest('No file was uploaded');
    if (!IMAGE_MIME.has(req.file.mimetype)) {
      discardUpload(req.file);
      throw badRequest('That has to be an image');
    }
    if (req.file.size > MAX_IMAGE_BYTES) {
      discardUpload(req.file);
      throw badRequest(`Keep a ${kind.toLowerCase()} under ${MAX_IMAGE_BYTES / 1024 / 1024} MB — this one is ${(req.file.size / 1024 / 1024).toFixed(1)} MB`);
    }

    const id = Number(req.params.id);
    let bytes;
    try {
      await mustEditAccount(req.currentUser, id);
      bytes = fs.readFileSync(req.file.path);
    } catch (err) {
      // do not leave an orphan on disk when the upload is refused
      discardUpload(req.file);
      throw err;
    }

    // the row holds the image itself, so a deploy that replaces the checkout
    // cannot take it away; the temporary file is removed once the row is committed
    const replaced = await withTransaction(async (client) => {
      const { rows: old } = await client.query(
        'SELECT stored_name FROM account_images WHERE account_id = $1 AND kind = $2', [id, kind],
      );
      await client.query(
        `INSERT INTO account_images
           (account_id, kind, stored_name, file_name, mime_type, size_bytes, uploaded_by, data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (account_id, kind) DO UPDATE
           SET stored_name = EXCLUDED.stored_name, file_name = EXCLUDED.file_name,
               mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes,
               uploaded_by = EXCLUDED.uploaded_by, data = EXCLUDED.data, created_at = now()`,
        [id, kind, req.file.filename, req.file.originalname, req.file.mimetype,
          req.file.size, req.currentUser.id, bytes],
      );
      return old[0]?.stored_name ?? null;
    });

    discardUpload(req.file);
    if (replaced && replaced !== req.file.filename) deleteStoredFile(replaced);

    res.status(201).json({ account: await getAccount(id) });
  }),
);

/** Sends it back. Visible to anyone who can see the organization. */
router.get(
  '/:id/image/:kind',
  asyncHandler(async (req, res) => {
    const kind = IMAGE_KINDS[String(req.params.kind).toLowerCase()];
    if (!kind) throw notFound('No such image');

    const { rows } = await query(
      'SELECT * FROM account_images WHERE account_id = $1 AND kind = $2',
      [Number(req.params.id), kind],
    );
    const image = rows[0];
    if (!image) throw notFound('No image uploaded');

    const bytes = await imageBytes(image);
    if (!bytes) throw notFound('This image was uploaded before images were kept in the database and its file is no longer on the server — please upload it again');

    res.setHeader('Content-Type', image.mime_type);
    res.setHeader('Content-Length', bytes.length);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.end(bytes);
  }),
);

router.delete(
  '/:id/image/:kind',
  asyncHandler(async (req, res) => {
    const kind = IMAGE_KINDS[String(req.params.kind).toLowerCase()];
    if (!kind) throw badRequest('Only a logo or a banner can be removed');
    const id = Number(req.params.id);
    await mustEditAccount(req.currentUser, id);

    const { rows } = await query(
      'SELECT stored_name FROM account_images WHERE account_id = $1 AND kind = $2', [id, kind],
    );
    await query('DELETE FROM account_images WHERE account_id = $1 AND kind = $2', [id, kind]);
    deleteStoredFile(rows[0]?.stored_name);

    // the pasted link, if there was one, is still there and takes over again
    res.json({ account: await getAccount(id) });
  }),
);

// ---------------------------------------------------------------- segments

router.get(
  '/meta/segments',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT s.*, (SELECT COUNT(*)::int FROM accounts a
                     WHERE a.segment_id = s.id AND a.is_archived = FALSE) AS account_count
         FROM crm_segments s WHERE s.is_active = TRUE ORDER BY s.position, s.id`,
    );
    res.json({ segments: rows });
  }),
);

// ---------------------------------------------------------------- the views
//
// Board, list, map and tree all read the same authorized records with the same
// filters — they are four ways of looking at one set, not four datasets.

/** Where the organizations are. Nothing is geocoded; nothing is invented. */
router.get(
  '/views/map',
  asyncHandler(async (req, res) => {
    const { departmentId, ownerId } = await scoped(req);
    res.json(await mapView({
      departmentId,
      ownerId,
      segmentId: req.query.segment_id ? Number(req.query.segment_id) : null,
    }));
  }),
);

/**
 * Every lead, sorted by state and by whether somebody is working it.
 *
 * The state comes from the state recorded on the lead — not from a map pin — so
 * a lead with no coordinates is still in its state's list. A lead with no state
 * recorded is its own group, listed in full rather than left out. Each lead is
 * classified by rules that ship with the response, so "inactive" and "lower
 * potential" are definitions anyone can read, not judgements.
 */
router.get(
  '/views/states',
  asyncHandler(async (req, res) => {
    const rules = await followUpRules();
    const { scope } = await scoped(req);
    const params = [];
    const where = ['a.is_archived = FALSE'];
    const push = (value) => {
      params.push(value);
      return `$${params.length}`;
    };
    if (req.query.department_id) where.push(`a.department_id = ${push(Number(req.query.department_id))}`);
    if (req.query.segment_id) where.push(`a.segment_id = ${push(Number(req.query.segment_id))}`);
    if (req.query.owner_id) where.push(`a.owner_user_id = ${push(Number(req.query.owner_id))}`);
    where.push(scopeCondition(scope, 'account', 'a', push));
    where.push(accountEligibleSql('a', await legacyIncluded()));

    const { rows } = await query(
      `SELECT a.id, a.name, a.type, NULLIF(TRIM(a.state), '') AS state, a.hq_address,
              a.next_step, a.next_step_due, a.owner_user_id, a.last_external_at,
              seg.name AS segment_name, seg.color AS segment_color,
              u.full_name AS owner_name, u.avatar_color AS owner_color,
              st.name AS stage_name, st.color AS stage_color,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'id', l.id, 'label', l.label, 'city', l.city, 'state', l.state,
                  'latitude', l.latitude, 'longitude', l.longitude, 'precision', l.precision))
                  FROM account_locations l
                 WHERE l.account_id = a.id AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL
              ), '[]'::json) AS pins
         FROM accounts a
         LEFT JOIN crm_segments seg ON seg.id = a.segment_id
         LEFT JOIN users u ON u.id = a.owner_user_id
         LEFT JOIN account_stages st ON st.id = a.stage_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.name`,
      params,
    );

    const figures = await leadFigures(rows.map((r) => r.id), { rules });
    const logos = await logosFor(rows.map((r) => r.id));
    const leads = rows.map((row) => ({
      ...row, ...(figures.get(row.id) || {}), logo_src: logos.get(row.id) ?? null,
    }));

    // one group per state as people typed it, merged regardless of case
    const groups = new Map();
    for (const lead of leads) {
      const key = lead.state ? lead.state.toLowerCase() : '';
      const group = groups.get(key) || {
        state: lead.state || null,
        total: 0,
        activity: { active: 0, inactive: 0, paused: 0, closed: 0 },
        potential: { high: 0, medium: 0, low: 0, unknown: 0 },
        eligible_value: 0,
      };
      group.total += 1;
      group.activity[lead.activity] += 1;
      group.potential[lead.potential] += 1;
      group.eligible_value += lead.eligible_value ?? 0;
      groups.set(key, group);
    }

    res.json({
      rules,
      definitions: describeRules(rules),
      states: [...groups.values()].sort((a, b) =>
        (a.state === null) - (b.state === null) || b.total - a.total
        || String(a.state).localeCompare(String(b.state))),
      leads,
    });
  }),
);

/** Managers, and the organizations each of them leads. */
router.get(
  '/views/tree',
  requirePermission('report.view'),
  asyncHandler(async (req, res) => {
    const { departmentId } = await scoped(req);
    res.json(await ownershipTree({ departmentId }));
  }),
);

// ---------------------------------------------------------------- dashboards

router.get(
  '/dashboard/b2b',
  asyncHandler(async (req, res) => {
    const { departmentId, ownerId } = await scoped(req);
    res.json(await crmDashboard({
      month: req.query.month,
      ownerId,
      departmentId,
      segmentId: req.query.segment_id,
    }));
  }),
);

/** One row per person, for the month. Needs the reporting permission. */
router.get(
  '/dashboard/people',
  requirePermission('report.view'),
  asyncHandler(async (req, res) => {
    const { departmentId } = await scoped(req);
    res.json(await managerSummaries({ month: req.query.month, departmentId }));
  }),
);

export default router;
