-- The first lines of the announcement bar in Urdu, unless an editor has written their own.
UPDATE settings SET value = 'جریدے میں خوش آمدید | /p/about
سال میں دو شمارے، سب کے لیے مفت | /issues
ہر نیا شمارہ ای میل پر پائیے | /alerts' WHERE key = 'ticker_ur' AND value = '' AND EXISTS (SELECT 1 FROM settings WHERE key = 'ticker' AND value LIKE 'Welcome to the {journal}%');
