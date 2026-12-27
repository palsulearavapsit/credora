insert into public.cases (
  id, account_id, borrower_name, masked_phone, product, amount_due, dpd, missed_emis,
  language, pin_code, city, state, risk_score, risk_factors, sentiment, reason, channel,
  assigned_agent, defaulted, status, broken_ptps, nudge_count, payment_status,
  contact_outcomes, note_sentiment, next_action, ptps, disputes, nudges, calls
) values
  ('CRD-48291', 'LN-400070-48291', 'Rajesh Kumar', '••••••4821', 'Personal Loan', 184500, 68, 4, 'Hindi', '400070', 'Mumbai', 'Maharashtra', 92, '[]', 'Distressed', 'Financial hardship', 'Field Visit', 'Nitin Shah', true, 'In progress', 1, 0, 'Not paid', '["No answer","Callback requested"]', 'Distressed', 'Priority field visit', '[{"dueDate":"2026-12-20","status":"Broken"}]', '[]', '[]', '[]'),
  ('CRD-47120', 'LN-380015-47120', 'Meera Shah', '••••••7712', 'Personal Loan', 72600, 47, 3, 'Gujarati', '380015', 'Ahmedabad', 'Gujarat', 75, '[]', 'Neutral', null, 'Field Visit', 'Ravi Patel', true, 'Assigned', 0, 0, 'Not paid', '["Spoke to borrower"]', 'Neutral', 'Field visit', '[{"dueDate":"2026-12-29","status":"Active"}]', '[]', '[]', '[]'),
  ('CRD-46833', 'LN-390007-46833', 'Suresh Patel', '••••••1098', 'Personal Loan', 43800, 35, 2, 'Hindi', '390007', 'Vadodara', 'Gujarat', 58, '[]', 'Positive', null, 'Digital Self-Cure', 'Digital', false, 'Nudge sent', 0, 1, 'Not paid', '["WhatsApp delivered"]', 'Positive', 'WhatsApp reminder', '[]', '[]', jsonb_build_array(jsonb_build_object('at', now() - interval '1 day', 'channel', 'WhatsApp')), '[]'),
  ('CRD-45902', 'LN-411001-45902', 'Anita Desai', '••••••6634', 'Personal Loan', 29500, 21, 1, 'Marathi', '411001', 'Pune', 'Maharashtra', 39, '[]', 'Positive', null, 'Digital Self-Cure', 'Digital', false, 'Nudge scheduled', 0, 0, 'Not paid', '["SMS delivered"]', 'Positive', 'SMS reminder', '[]', '[]', '[]', '[]'),
  ('CRD-45118', 'LN-560001-45118', 'Farida Khan', '••••••5528', 'Personal Loan', 96800, 82, 5, 'English', '560001', 'Bengaluru', 'Karnataka', 94, '[]', 'Negative', 'Amount disputed', 'Field Visit', 'Asha Rao', true, 'Escalated', 2, 0, 'Not paid', '["No answer","Dispute raised"]', 'Negative', 'Manager review', '[{"dueDate":"2026-12-18","status":"Broken"}]', '[{"reason":"Amount disputed","status":"Open"}]', '[]', '[]'),
  ('CRD-44802', 'LN-110001-44802', 'Vikram Singh', '••••••3108', 'Personal Loan', 16300, 12, 1, 'Hindi', '110001', 'New Delhi', 'Delhi', 26, '[]', 'Neutral', null, 'Digital Self-Cure', 'Digital', false, 'Open', 0, 0, 'Not paid', '["Borrower requested reminder"]', 'Neutral', 'Digital reminder', '[]', '[]', '[]', '[]')
on conflict (account_id) do nothing;

insert into public.system_rules (id, default_emi_threshold, quiet_hours_start, quiet_hours_end, max_nudges_24h)
values ('default', 3, '20:00', '08:00', 2)
on conflict (id) do nothing;
