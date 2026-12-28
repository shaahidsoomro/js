-- Approved: revised papers are due on 31 May, and the three policies are published
UPDATE announcements SET body = replace(body, '**Final Revised Manuscript Due:** 15 June 2027', '**Final Revised Manuscript Due:** 31 May 2027'),
  body_ur = replace(body_ur, '**حتمی ترمیم شدہ مسودے کی آخری تاریخ:** 15 جون 2027', '**حتمی ترمیم شدہ مسودے کی آخری تاریخ:** 31 مئی 2027')
WHERE title = 'Call for Papers: Volume 1, Issue 1 (2027)';
UPDATE pages SET published = 1 WHERE slug IN ('complaints', 'funding', 'archiving');
