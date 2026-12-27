-- Details that the publisher gave for the website. The page about the publisher opens with them
INSERT INTO settings (key, value) VALUES
  ('publisher', 'Pakistan Anthropological Association'),
  ('publisher_short', 'PAA'),
  ('publisher_url', 'https://pakanthro.org/about'),
  ('publisher_email', 'info@pakanthro.org'),
  ('publisher_registration', 'Registered charity under the Islamabad Capital Territory Charities Act, 2021 (certificate no. CRRFA/ICT/428 of 2025)'),
  ('publisher_page', '1'),
  ('phone', '+92 51 2765174'),
  ('address', 'Pakistan Anthropological Association
Office No. 7 & 9, Third Floor, Block B-1, Extension
Multi Garden B-17
Islamabad, Pakistan')
ON CONFLICT DO UPDATE SET value = excluded.value;
