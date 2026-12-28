-- Announcements in Urdu. While these are empty, Urdu readers get a machine translation.
ALTER TABLE announcements ADD COLUMN title_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN body_ur TEXT NOT NULL DEFAULT '';

-- The first call for papers: its dates, word limits and contact address now agree with the author guidelines
UPDATE announcements SET title_ur = 'مقالات کی دعوت: جلد 1، شمارہ 1 (2027)', body = 'The **Journal of Integrative Humanities and Social Sciences (JIHSS)**, published by the **Pakistan Anthropological Association (PAA)**, invites original scholarly submissions for its inaugural **first issue of 2027 (Volume 1, Issue 1)**.

Dedicated to advancing **anthropology, its allied branches, and interdisciplinary scholarship across the humanities and social sciences**, JIHSS provides a peer-reviewed, open-access platform for established researchers, field practitioners, graduate students, and early-career scholars. In alignment with PAA’s mission to promote student welfare, academic mentorship, research training, and collaborative knowledge-sharing, this inaugural issue welcomes rigorous work that bridges disciplinary boundaries and addresses contemporary social, cultural, and human challenges.

## Focus and Scope

We welcome empirical studies, ethnographic accounts, theoretical essays, and critical reviews covering, but not limited to:

- **Core Anthropology:** Social and Cultural Anthropology, Linguistic Anthropology, Biological/Physical Anthropology, and Archaeology
- **Applied and Specialized Branches:** Medical Anthropology, Environmental and Ecological Anthropology, Economic and Political Anthropology, Digital Anthropology, Visual Anthropology, and Anthropology of Religion
- **Allied Social Sciences:** Sociology, Development Studies, Gender Studies, Folklore, Heritage Studies, and Area Studies
- **Integrative Humanities:** History, Cultural Studies, Philosophy, Literature, Ethics, and Public Policy

## Submission Categories

- **Research Articles:** Original research with a clear question, method and argument (6,000 to 8,000 words)
- **Review Articles:** Critical syntheses of a body of literature (5,000 to 8,000 words)
- **Field Notes and Ethnographic Reports:** Concise reports from ongoing or completed fieldwork (2,500 to 4,000 words)
- **Student and Emerging Scholar Forum:** Papers and critical essays by graduate students and early-career researchers (3,000 to 5,000 words)
- **Book Reviews:** Critical evaluations of recent scholarly books (1,000 to 1,500 words)

## Submission Guidelines

- **Language:** Articles may be written in English or Urdu. An article in Urdu also needs its title and abstract in English.
- **File Format:** Send a Word file (DOC or DOCX) or a PDF of up to 1 MB, in a 12-point font with 1.5 line spacing and numbered pages.
- **Anonymization:** Upload one file without author names, affiliations or acknowledgements. Author details go on the submission form only.
- **Abstract and Keywords:** Include an abstract of 150 to 250 words and four to six keywords.
- **Citation Style:** Follow the APA style (7th edition) for citations and references.
- **Originality and Ethics:** Submissions must be original, unpublished, and not under review elsewhere. Studies involving human participants must include statements on informed consent, confidentiality, and institutional ethical approval where applicable.

The full requirements are in the [author guidelines](https://journal.pakanthro.org/p/guidelines).

## Important Dates

- **Call for Papers Opens:** January 2027
- **Manuscript Submission Deadline:** 31 March 2027
- **Peer Review Notification:** 15 May 2027
- **Final Revised Manuscript Due:** 15 June 2027
- **Expected Publication:** 30 June 2027

## Review Policy and Open Access

- **Peer Review:** All research manuscripts undergo initial editorial screening and plagiarism checks, followed by a **double-anonymized peer review** by at least two independent external reviewers.
- **Open Access:** JIHSS provides immediate open access under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
- **Publication Ethics:** The journal adheres to the ethical standards of the [Committee on Publication Ethics (COPE)](https://publicationethics.org).

## How to Submit and Contact Information

Submit your manuscript through the [submission page](https://journal.pakanthro.org/submit) of this site, or write to the editorial office with questions about submissions. For news of the Association, visit the [Pakistan Anthropological Association](https://pakanthro.org) website or follow **@pakanthro**.

- **Publisher:** Pakistan Anthropological Association (PAA)
- **Journal Desk:** [journal@pakanthro.org](mailto:journal@pakanthro.org)
- **General Inquiries:** [info@pakanthro.org](mailto:info@pakanthro.org)
- **Landline:** +92 51 2765174
- **Office Address:** Office No. 7 & 9, Third Floor, Block B-1, Extension, Multi Garden B-17, Islamabad, Pakistan
- **Registration:** Registered charity under the Islamabad Capital Territory Charities Act, 2021 (certificate no. CRRFA/ICT/428 of 2025)', body_ur = '**پاکستان اینتھروپولوجیکل ایسوسی ایشن (PAA)** کا جریدہ **Journal of Integrative Humanities and Social Sciences (JIHSS)** اپنے افتتاحی شمارے، یعنی **2027 کے پہلے شمارے (جلد 1، شمارہ 1)**، کے لیے اصل علمی مقالات کی دعوت دیتا ہے۔

JIHSS **بشریات، اس کی متعلقہ شاخوں، اور انسانی و سماجی علوم میں بین الشعبہ جاتی تحقیق** کے فروغ کے لیے وقف ہے۔ یہ تجربہ کار محققین، میدانِ عمل میں کام کرنے والوں، گریجویٹ طلبہ اور نئے محققین کو ہم مرتبہ جائزے اور کھلی رسائی پر مبنی پلیٹ فارم فراہم کرتا ہے۔ طلبہ کی فلاح، علمی رہنمائی، تحقیقی تربیت اور علم کے باہمی تبادلے کا فروغ PAA کا نصب العین ہے۔ اسی کے مطابق اس افتتاحی شمارے میں ایسی معیاری تحقیق کا خیر مقدم کیا جائے گا جو مختلف شعبوں کو آپس میں جوڑے اور عصرِ حاضر کے سماجی، ثقافتی اور انسانی مسائل پر روشنی ڈالے۔

## موضوعات اور دائرۂ کار

ہم تجرباتی مطالعات، نسلیاتی بیانات، نظری مضامین اور تنقیدی جائزوں کا خیر مقدم کرتے ہیں۔ موضوعات میں درج ذیل شامل ہیں، لیکن یہ انہی تک محدود نہیں:

- **بنیادی بشریات:** سماجی اور ثقافتی بشریات، لسانی بشریات، حیاتیاتی/جسمانی بشریات، اور آثارِ قدیمہ
- **اطلاقی اور خصوصی شاخیں:** طبی بشریات، ماحولیاتی بشریات، معاشی اور سیاسی بشریات، ڈیجیٹل بشریات، بصری بشریات، اور مذہب کی بشریات
- **متعلقہ سماجی علوم:** عمرانیات، ترقیاتی مطالعات، صنفی مطالعات، لوک ادب اور لوک روایات، ثقافتی ورثے کے مطالعات، اور علاقائی مطالعات
- **انسانی علوم:** تاریخ، ثقافتی مطالعات، فلسفہ، ادب، اخلاقیات، اور عوامی پالیسی

## مضامین کی اقسام

- **تحقیقی مضامین:** اصل تحقیق، جس کا سوال، طریقۂ کار اور استدلال واضح ہو (6,000 سے 8,000 الفاظ)
- **جائزہ مضامین:** کسی موضوع پر موجود علمی ادب کا تنقیدی اور مربوط جائزہ (5,000 سے 8,000 الفاظ)
- **میدانی یادداشتیں اور نسلیاتی رپورٹیں:** جاری یا مکمل شدہ میدانی تحقیق کی مختصر رپورٹیں (2,500 سے 4,000 الفاظ)
- **طلبہ اور نئے محققین کا فورم:** گریجویٹ طلبہ اور نئے محققین کے مقالے اور تنقیدی مضامین (3,000 سے 5,000 الفاظ)
- **کتابوں پر تبصرے:** حالیہ علمی کتابوں کا تنقیدی جائزہ (1,000 سے 1,500 الفاظ)

## مسودہ بھیجنے کی ہدایات

- **زبان:** مضامین انگریزی یا اردو میں لکھے جا سکتے ہیں۔ اردو مضمون کے ساتھ عنوان اور خلاصہ انگریزی میں بھی دیجیے۔
- **فائل:** ورڈ فائل (DOC یا DOCX) یا PDF بھیجیے، جس کا حجم 1 میگا بائٹ سے زیادہ نہ ہو۔ حروف کا سائز 12 پوائنٹ اور سطروں کا فاصلہ 1.5 رکھیے، اور صفحات پر نمبر لگائیے۔
- **گمنامی:** ایک ہی فائل اپ لوڈ کیجیے، جس میں مصنفین کے نام، ادارے یا اظہارِ تشکر نہ ہوں۔ مصنفین کی تفصیلات صرف مسودہ جمع کرانے کے فارم میں درج کیجیے۔
- **خلاصہ اور کلیدی الفاظ:** 150 سے 250 الفاظ کا خلاصہ اور چار سے چھ کلیدی الفاظ دیجیے۔
- **حوالوں کا طرز:** حوالوں اور فہرستِ حوالہ جات میں APA طرز (ساتواں ایڈیشن) کی پیروی کیجیے۔
- **اصلیت اور اخلاقیات:** مسودہ اصل اور غیر مطبوعہ ہو اور کہیں اور زیرِ جائزہ نہ ہو۔ جس تحقیق میں انسان شریک ہوں، اس میں باخبر رضامندی، رازداری اور جہاں ضروری ہو وہاں ادارے کی اخلاقی منظوری کا بیان لازم ہے۔

تمام شرائط [مصنفین کے لیے ہدایات](https://journal.pakanthro.org/p/guidelines) میں درج ہیں۔

## اہم تاریخیں

- **مقالات کی وصولی کا آغاز:** جنوری 2027
- **مسودہ بھیجنے کی آخری تاریخ:** 31 مارچ 2027
- **ہم مرتبہ جائزے کے نتیجے کی اطلاع:** 15 مئی 2027
- **حتمی ترمیم شدہ مسودے کی آخری تاریخ:** 15 جون 2027
- **متوقع اشاعت:** 30 جون 2027

## جائزے کی پالیسی اور کھلی رسائی

- **ہم مرتبہ جائزہ:** تمام تحقیقی مسودوں کی پہلے ادارتی جانچ اور سرقے کی جانچ ہوتی ہے۔ اس کے بعد کم از کم دو آزاد بیرونی جائزہ کار ان کا **دو طرفہ گمنام ہم مرتبہ جائزہ** لیتے ہیں۔
- **کھلی رسائی:** JIHSS [کریئیٹو کامنز انتساب 4.0 بین الاقوامی اجازت نامے (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) کے تحت فوری کھلی رسائی فراہم کرتا ہے۔
- **اشاعتی اخلاقیات:** جریدہ [کمیٹی برائے اشاعتی اخلاقیات (COPE)](https://publicationethics.org) کے اخلاقی معیار کی پابندی کرتا ہے۔

## مسودہ بھیجنے کا طریقہ اور رابطہ

اپنا مسودہ اس ویب سائٹ کے [مسودہ جمع کرانے کے صفحے](https://journal.pakanthro.org/submit) سے بھیجیے، یا مسودوں سے متعلق سوالات کے لیے ادارتی دفتر کو لکھیے۔ ایسوسی ایشن کی خبروں کے لیے [پاکستان اینتھروپولوجیکل ایسوسی ایشن](https://pakanthro.org) کی ویب سائٹ دیکھیے یا **⁦@pakanthro⁩** کو فالو کیجیے۔

- **ناشر:** پاکستان اینتھروپولوجیکل ایسوسی ایشن (PAA)
- **جریدے کا دفتر:** [journal@pakanthro.org](mailto:journal@pakanthro.org)
- **عمومی معلومات:** [info@pakanthro.org](mailto:info@pakanthro.org)
- **لینڈ لائن:** ⁦+92 51 2765174⁩
- **دفتر کا پتہ:** ⁦Office No. 7 & 9, Third Floor, Block B-1, Extension, Multi Garden B-17, Islamabad, Pakistan⁩
- **رجسٹریشن:** اسلام آباد کیپیٹل ٹیریٹری چیریٹیز ایکٹ 2021 کے تحت رجسٹرڈ فلاحی ادارہ (سرٹیفکیٹ نمبر CRRFA/ICT/428 بابت 2025)'
WHERE title = 'Call for Papers: Volume 1, Issue 1 (2027)' AND body LIKE '%31 June, 2027%';
