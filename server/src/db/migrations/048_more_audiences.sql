-- Four more email-marketing audiences: CSR Organisations, NGOs, Foundations
-- and Colleges. Data only: each is made with the same defaults as an audience
-- made with "New audience" (kind CUSTOM, confirm-by-email for signup forms,
-- no CRM sync), so nothing about how audiences work changes. An audience
-- with the same name, already made by hand, is left as it is.

INSERT INTO mkt_audiences (name, slug, kind, description, double_opt_in, crm_sync, color)
SELECT v.name, v.slug, 'CUSTOM', v.description, TRUE, NULL, v.color
  FROM (VALUES
    (1, 'CSR Organisations', 'csr-organisations', 'People at companies'' CSR teams and CSR organisations', '#0891b2'),
    (2, 'NGOs',              'ngos',              'People at non-governmental organisations',                '#14b8a6'),
    (3, 'Foundations',       'foundations',       'People at foundations and trusts',                         '#6366f1'),
    (4, 'Colleges',          'colleges',          'People at colleges, universities and institutes',          '#9333ea')
  ) AS v(n, name, slug, description, color)
 WHERE NOT EXISTS (SELECT 1 FROM mkt_audiences a WHERE lower(a.name) = lower(v.name))
 ORDER BY v.n
ON CONFLICT (slug) DO NOTHING;
