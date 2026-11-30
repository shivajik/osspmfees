"""Excel student lists -> one Supabase SQL file.
Run from project root:  python scripts/student-import/generate.py
"""
import openpyxl, os, re, sys, collections

sys.stdout.reconfigure(encoding="utf-8")
SRC = "fwdschoolwisestudentlistwithmobileno"
OUT = "sql/import-students.sql"
YEAR = "2026-27"

# file -> institute code.
# Om Balak Mandir (OBM: Nursery-Sr. KG) and Om Prathmik Vidya Mandir (OPS: 1st-8th) are separate schools, see sql/split-obm-into-ops.sql
FILES = {
    "ADARSH_JUNIOR_COLLEGE.xlsx": "AJC",
    "GANGADHAR_PATIL_ENGLISH_SCHOOL_GAIKWAD_JALGAON.xlsx": "GPES",
    "LATE_VIMALBAI_G_GAIKWAD_MADHYAMIK_VIDYALAY_G.JALGAON.xlsx": "VGGSS",
    "LATE_VIMALBAI_G_GAIKWAD_UCCH_MADHYAMIK_VIDYALAY_G.JALGAON.xlsx": "VGHSS",
    "Late._Kisanrao_Dhanve_M._V._Bhardi.xlsx": "KDSS",
    "MADHYAMIK_VIDYALAY_RUI.xlsx": "SSR",
    "Om_Balak_Mandir.xlsx": "OBM",
    "Om_Prathmik_Vidya_Mandir.xlsx": "OPS",
    "Om_Madhyamik_Vidyalay.xlsx": "OSS",
    "SHRI_SHNAISHWAR_MADHYAMIK_VIDYALAY_LIMBEJALGAON.xlsx": "SSSS",
    "SHRI_SHNAISHWAR_UCCH_MADHYAMIK_VIDYALAY_LIMBEJALGAON.xlsx": "SSHSS",
}
ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8,
         "IX": 9, "X": 10, "XI": 11, "XII": 12}


def ordinal(n):
    suf = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf}"


def norm_class(raw, sheet):
    s = re.sub(r"\s+", " ", str(raw or sheet)).strip().upper().replace(".", " ")
    if "NUR" in s:
        return "Nursery"
    if "JR" in s and "KG" in s:
        return "Jr. KG"
    if "SR" in s and "KG" in s:
        return "Sr. KG"
    m = re.search(r"(\d{1,2})", s)
    if m:
        n = int(m.group(1))
    else:
        tok = s.split()[0] if s else ""
        if tok not in ROMAN:
            return None
        n = ROMAN[tok]
    name = ordinal(n)
    if n >= 11:
        for st in ("ARTS", "SCIENCE", "COMMERCE"):
            if st in sheet.upper() or st in s:
                name += " " + st.title()
    return name


def clean(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return re.sub(r"\s+", " ", str(v)).strip()


def phone(v):
    d = re.sub(r"\D", "", clean(v))
    return d[-10:] if len(d) >= 10 else ""


def q(s):
    return "'" + s.replace("'", "''") + "'"


students = collections.OrderedDict()
issues = []
for fname, inst in FILES.items():
    wb = openpyxl.load_workbook(os.path.join(SRC, fname), read_only=True, data_only=True)
    for ws in wb:
        rows = list(ws.iter_rows(values_only=True))
        hdr_i = next((i for i, r in enumerate(rows)
                      if any(re.search(r"name", clean(c), re.I) for c in r)), None)
        if hdr_i is None:
            continue
        hdr = [clean(c).lower() for c in rows[hdr_i]]

        def col(*keys):
            for i, h in enumerate(hdr):
                if any(k in h for k in keys):
                    return i
            return None

        c_name = col("name of the student", "student name", "name of student", "name")
        c_adm = col("grn", "gr", "prn", "general no", "g.n", "jr.no")
        c_cls = col("class", "std")
        c_div = col("div", "section")
        c_mob = col("mob")
        for r in rows[hdr_i + 1:]:
            r = list(r) + [None] * 60
            name = clean(r[c_name]).title()
            if not name or re.fullmatch(r"[\d\W]*", name):
                continue
            cls = norm_class(r[c_cls] if c_cls is not None else None, ws.title) or norm_class(None, ws.title)
            div = clean(r[c_div]).upper() if c_div is not None else ""
            div = div if re.fullmatch(r"[A-Z]", div) else "A"
            adm = clean(r[c_adm]) if c_adm is not None else ""
            src = f"{fname} / {ws.title.strip()}"
            # keep codes like 1234 / P1 / TC3; drop junk like 'SAI', 'OM', 'V.G', 'JR.KG.1'
            if not re.fullmatch(r"[A-Z]{0,3}\d+", adm):
                issues.append(f"{inst} | {ws.title.strip()} | {name}: admission no '{adm}' not a number -> auto number")
                adm = ""
            row = dict(inst=inst, adm=adm, name=name, cls=cls, div=div,
                       phone=phone(r[c_mob]) if c_mob is not None else "", src=src)
            if not adm:
                key = (inst, f"TMP-{len(students)}")
            else:
                key = (inst, adm)
                if key in students:
                    o = students[key]
                    issues.append(f"{inst} | admission no {adm} DUPLICATE: '{o['name']}' ({o['src']}) vs '{name}' ({src}) -> 2nd gets -DUP")
                    row["adm"] = adm + "-DUP"
                    key = (inst, row["adm"])
            students[key] = row

counter = collections.Counter()
for r in students.values():
    if not r["adm"]:
        counter[r["inst"]] += 1
        r["adm"] = f"{r['inst']}-{YEAR[:4]}-{counter[r['inst']]:04d}"

by_inst = collections.defaultdict(list)
for r in students.values():
    by_inst[r["inst"]].append(r)

AY_JOIN = f'JOIN "AcademicYear" ay ON ay."instituteId" = i.id AND ay.name = \'{YEAR}\''
out = [
    f"-- Generated by scripts/student-import/generate.py: {len(students)} students, academic year {YEAR}.",
    "-- Run in the Supabase SQL editor. Safe to re-run (ON CONFLICT DO NOTHING).",
    "-- NOTE: Om Balak Mandir -> OBM, Om Prathmik Vidya Mandir -> OPS (separate schools).",
    "BEGIN;", "",
    "-- 1) academic year per institute (created if missing, not made active)",
    'INSERT INTO "AcademicYear" (id, "instituteId", name, "startDate", "endDate", "isActive", "updatedAt")',
    f"SELECT gen_random_uuid()::text, i.id, '{YEAR}', '2026-06-01', '2027-05-31', false, now() FROM \"Institute\" i",
    f"WHERE i.code IN ({', '.join(q(c) for c in by_inst)})",
    'ON CONFLICT ("instituteId", name) DO NOTHING;', "",
    "-- 2) staging table with all Excel rows",
    "CREATE TEMP TABLE stg (code text, adm text, name text, cls text, div text, phone text) ON COMMIT DROP;",
]
for inst, rs in by_inst.items():
    out.append(f"\n-- {inst}: {len(rs)} students")
    out.append("INSERT INTO stg VALUES")
    out.append(",\n".join(
        f"({q(inst)},{q(r['adm'])},{q(r['name'])},{q(r['cls'])},{q(r['div'])},{q(r['phone']) if r['phone'] else 'NULL'})"
        for r in rs) + ";")
out += [
    "", "-- 3) classes",
    'INSERT INTO "Class" (id, "instituteId", name, "updatedAt")',
    'SELECT gen_random_uuid()::text, x.id, x.cls, now() FROM (SELECT DISTINCT i.id, s.cls FROM stg s JOIN "Institute" i ON i.code = s.code) x',
    'ON CONFLICT ("instituteId", name) DO NOTHING;', "",
    "-- 4) batches (= division) per class + year",
    'INSERT INTO "Batch" (id, "instituteId", "classId", "academicYearId", name, "updatedAt")',
    "SELECT gen_random_uuid()::text, x.iid, x.cid, x.ayid, x.div, now() FROM (",
    '  SELECT DISTINCT i.id iid, c.id cid, ay.id ayid, s.div FROM stg s JOIN "Institute" i ON i.code = s.code',
    '  JOIN "Class" c ON c."instituteId" = i.id AND c.name = s.cls',
    f"  {AY_JOIN}) x",
    'ON CONFLICT ("instituteId", "classId", "academicYearId", name) DO NOTHING;', "",
    "-- 5) students",
    'INSERT INTO "Student" (id, "instituteId", "admissionNo", name, phone, "classId", "batchId", "academicYearId", status, "updatedAt")',
    "SELECT gen_random_uuid()::text, i.id, s.adm, s.name, s.phone, c.id, b.id, ay.id, 'ACTIVE', now()",
    'FROM stg s JOIN "Institute" i ON i.code = s.code',
    'JOIN "Class" c ON c."instituteId" = i.id AND c.name = s.cls',
    AY_JOIN,
    'JOIN "Batch" b ON b."classId" = c.id AND b."academicYearId" = ay.id AND b.name = s.div',
    'ON CONFLICT ("instituteId", "admissionNo") DO NOTHING;', "",
    "-- rows that did NOT match an institute (should return 0 rows)",
    'SELECT DISTINCT s.code FROM stg s LEFT JOIN "Institute" i ON i.code = s.code WHERE i.id IS NULL;', "",
    "COMMIT;", "",
    "-- verify",
    'SELECT i.code, count(*) FROM "Student" st JOIN "Institute" i ON i.id = st."instituteId" GROUP BY i.code ORDER BY 1;',
]
with open(OUT, "w", encoding="utf-8") as fh:
    fh.write("\n".join(out) + "\n")

print("TOTAL", len(students))
for inst, rs in by_inst.items():
    print(f"  {inst:6} {len(rs):4}", dict(collections.Counter(r['cls'] + '-' + r['div'] for r in rs)))
print("\nISSUES:", len(issues))
for i in issues:
    print(" ", i)
