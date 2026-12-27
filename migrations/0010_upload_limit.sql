-- Uploads are limited to PDF, DOC and DOCX files of up to 1 MB.
UPDATE pages SET body = replace(body, '- Use Word, OpenDocument, RTF or LaTeX. A PDF is accepted for review,', '- Send a Word file (DOC or DOCX) or a PDF of up to 1 MB. A PDF is accepted for review,') WHERE slug = 'guidelines';
