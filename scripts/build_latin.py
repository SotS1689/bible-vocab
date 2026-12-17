#!/usr/bin/env python3
"""Build the Latin (Vulgate) word lists for the app. Standard library only.

    python scripts/build_latin.py

Reads  data/src/latin/vulgate_tagged.tsv   (Clementine Vulgate, tagged with Stanza's Latin model;
                                            see data/src/latin/REPORT.txt)
       data/src/latin/DICTLINE.GEN, INFLECTS.LAT   (William Whitaker's WORDS, freely usable)
Writes web/data/lat.lex.json, web/data/lat/<Book>.json, and adds the Latin books to web/data/books.json
(keeping the Hebrew and Greek books that are already there; run scripts/build_data.py first if those
files do not exist). Also writes data/src/latin/REPORT-lat.txt (coverage and the 100 commonest words).

Why the dictionary step: Stanza's Latin model was trained on medieval Latin and gives many wrong lemmas
(audivimus -> "audigo"). So every distinct word form is looked up in Whitaker's dictionary with a small
stem + ending matcher (the same idea as WORDS itself), and the headword is chosen from the candidates by
(1) agreement with Stanza's part of speech, (2) agreement with Stanza's lemma, (3) how many unambiguous
tokens in the Vulgate support that headword, (4) Whitaker's own frequency grade.

Book ids are "L" + the usual code ("LGen"), because "Gen" is already the Hebrew Genesis.
"""
import collections, hashlib, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "src", "latin")
OUT = os.path.join(ROOT, "web", "data")

BOOKS = [  # USFM code in the source, id used by the app, Vulgate name
    ("GEN", "Genesis"), ("EXO", "Exodus"), ("LEV", "Leviticus"), ("NUM", "Numbers"), ("DEU", "Deuteronomy"),
    ("JOS", "Joshua"), ("JDG", "Judges"), ("RUT", "Ruth"), ("1SA", "1 Kings (1 Samuel)"), ("2SA", "2 Kings (2 Samuel)"),
    ("1KI", "3 Kings (1 Kings)"), ("2KI", "4 Kings (2 Kings)"), ("1CH", "1 Paralipomenon (1 Chronicles)"),
    ("2CH", "2 Paralipomenon (2 Chronicles)"), ("EZR", "Ezra (1 Esdras)"), ("NEH", "Nehemiah (2 Esdras)"),
    ("TOB", "Tobit"), ("JDT", "Judith"), ("EST", "Esther"), ("JOB", "Job"), ("PSA", "Psalms"),
    ("PRO", "Proverbs"), ("ECC", "Ecclesiastes"), ("SNG", "Song of Songs"), ("WIS", "Wisdom"), ("SIR", "Sirach (Ecclesiasticus)"),
    ("ISA", "Isaiah"), ("JER", "Jeremiah"), ("LAM", "Lamentations"), ("BAR", "Baruch"), ("EZK", "Ezekiel"),
    ("DAN", "Daniel"), ("HOS", "Hosea"), ("JOL", "Joel"), ("AMO", "Amos"), ("OBA", "Obadiah"), ("JON", "Jonah"),
    ("MIC", "Micah"), ("NAM", "Nahum"), ("HAB", "Habakkuk"), ("ZEP", "Zephaniah"), ("HAG", "Haggai"),
    ("ZEC", "Zechariah"), ("MAL", "Malachi"), ("1MA", "1 Maccabees"), ("2MA", "2 Maccabees"),
    ("MAT", "Matthew"), ("MRK", "Mark"), ("LUK", "Luke"), ("JHN", "John"), ("ACT", "Acts"), ("ROM", "Romans"),
    ("1CO", "1 Corinthians"), ("2CO", "2 Corinthians"), ("GAL", "Galatians"), ("EPH", "Ephesians"),
    ("PHP", "Philippians"), ("COL", "Colossians"), ("1TH", "1 Thessalonians"), ("2TH", "2 Thessalonians"),
    ("1TI", "1 Timothy"), ("2TI", "2 Timothy"), ("TIT", "Titus"), ("PHM", "Philemon"), ("HEB", "Hebrews"),
    ("JAS", "James"), ("1PE", "1 Peter"), ("2PE", "2 Peter"), ("1JN", "1 John"), ("2JN", "2 John"),
    ("3JN", "3 John"), ("JUD", "Jude"), ("REV", "Revelation"),
]
# App order = this list: the Old Testament with the deuterocanonical books where the Vulgate puts them, then the New Testament.
def _id(u):
    return "L" + (u[0] + u[1].upper() + u[2:].lower() if u[0].isdigit() else u[0] + u[1:].lower())


BOOK_ID = {u: _id(u) for u, _ in BOOKS}


# ----------------------------------------------------------------------------- Whitaker's dictionary

def norm(s):
    """Spelling used for matching: lower case. (The Clementine text and Whitaker both write consonantal i as j: 'ejus', 'justus'.)"""
    return s.lower().replace("ë", "e")


def same_word(a, b):
    return a.replace("j", "i") == b.replace("j", "i")


def load_dict():
    entries = []
    with open(os.path.join(SRC, "DICTLINE.GEN"), encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if len(line) < 90:
                continue
            stems = [line[i:i + 19].strip() for i in (0, 19, 38, 57)]
            rest = line[76:]
            m = re.match(r"^(\S+)\s+(.*?)\s+([A-Z]) ([A-Z]) ([A-Z]) ([A-Z]) ([A-Z]) (.*)$", rest)
            if not m:
                continue
            pos, mid, _age, _area, _geo, freq, _src, meaning = m.groups()
            mid = mid.split()
            e = {"stems": stems, "pos": pos, "mid": mid, "freq": freq, "mean": meaning.strip(), "id": len(entries)}
            if pos in ("N", "ADJ", "V", "PRON", "PACK", "NUM"):
                try:
                    e["d"], e["v"] = int(mid[0]), int(mid[1])
                except (ValueError, IndexError):
                    continue
            entries.append(e)
    return entries


def load_inflections():
    """endings[ending] -> list of dicts; plus per-(pos,d,v,stemkey) nominative/1st-person endings for headwords."""
    infl = []
    with open(os.path.join(SRC, "INFLECTS.LAT"), encoding="utf-8") as f:
        for line in f:
            line = line.split("--")[0].strip()
            if not line:
                continue
            t = line.split()
            pos = t[0]
            if pos not in ("N", "ADJ", "V", "VPAR", "SUPINE", "PRON", "NUM"):
                continue
            if not (t[-1].isalpha() and t[-2].isalpha()):
                continue
            body = t[:-2]  # drop age, freq
            if body[-1].isdigit():
                ending, body = "", body
                endlen, stemkey = int(body[-1]), int(body[-2])
                feats = body[1:-2]
            else:
                ending = body[-1]
                endlen, stemkey = int(body[-2]), int(body[-3])
                feats = body[1:-3]
            if endlen != len(ending):
                continue
            d, v = int(feats[0]), int(feats[1])
            infl.append({"pos": pos, "d": d, "v": v, "key": stemkey, "end": ending, "f": feats[2:]})
    return infl


SUM_FORMS = ("sum es est sumus estis sunt sim sis sit simus sitis sint eram eras erat eramus eratis erant ero eris erit "
             "erimus eritis erunt esse essem esses esset essemus essetis essent esto estote sunto este fui fuisti fuit "
             "fuimus fuistis fuerunt fuere fueram fueras fuerat fueramus fueratis fuerant fuero fueris fuerit fuerimus "
             "fueritis fuerint fuerim fuisse fuissem fuisses fuisset fuissemus fuissetis fuissent futurus futura futurum "
             "futuri futurae futuro futuram futurorum fore forem fores foret forent").split()
DEUS_FORMS = "deus dei deo deum dee di dii deorum deis dis diis deos".split()
GLOSS_FIX = {("ample", "ADV"): "more, further, longer", ("malum", "N"): "evil, harm, trouble", ("enim", "CONJ"): "for, indeed", ("locus", "N"): "place, region",
             ("gratia", "N"): "grace, favor, thanks", ("praecipio", "V"): "to command, instruct, order"}
FIO_FORMS = ("fio fis fit fimus fitis fiunt fiam fias fiat fiamus fiatis fiant fiebam fiebas fiebat fiebamus fiebatis "
             "fiebant fies fiet fiemus fietis fient fieri fierem fieres fieret fieremus fieretis fierent").split()
CUM_FORMS = {"mecum": "ego", "tecum": "tu", "nobiscum": "nos", "vobiscum": "vos"}
MANUAL = [  # irregular words that Whitaker's program handles in code, not in DICTLINE
    {"head": "sum", "pos": "V", "mean": "to be, exist", "freq": "A", "forms": SUM_FORMS},
    {"head": "deus", "pos": "N", "mean": "god; God", "freq": "A", "forms": DEUS_FORMS},
    {"head": "fio", "pos": "V", "mean": "to become, be made, happen", "freq": "A", "forms": FIO_FORMS},
    {"head": "volo", "pos": "V", "mean": "to wish, want, be willing", "freq": "A", "forms": "vult vultis".split()},
    {"head": "quidam", "pos": "PRON", "mean": "a certain (one), someone", "freq": "A", "forms": (
        "quidam quaedam quoddam quiddam quendam quandam quorundam quarundam quibusdam cuiusdam cujusdam cuidam "
        "quodam quadam quosdam quasdam quendam quamdam quorumdam quarumdam").split()},
    {"head": "quisquam", "pos": "PRON", "mean": "anyone, anything (at all)", "freq": "A", "forms": (
        "quisquam quidquam quicquam quemquam quamquam cuiusquam cujusquam cuiquam quoquam").split()},
    {"head": "quisquis", "pos": "PRON", "mean": "whoever, whatever", "freq": "A", "forms": (
        "quisquis quidquid quicquid quodquod quemquem quoquo cuiuscuiusmodi").split()},
    {"head": "quicumque", "pos": "PRON", "mean": "whoever, whatever, any ... that", "freq": "A", "forms": (
        "quicumque quaecumque quodcumque quemcumque quamcumque cuiuscumque cujuscumque quorumcumque quarumcumque "
        "quibuscumque quocumque quacumque quoscumque quascumque quotcumque cuicumque").split()},
    {"head": "unusquisque", "pos": "PRON", "mean": "each one, every one", "freq": "A", "forms": (
        "unusquisque unaquaeque unumquodque unumquemque unamquamque uniuscuiusque unicuique unoquoque unaquaque "
        "unumquidque unusquique").split()},
]



def build_matcher(entries, infl):
    by_end = collections.defaultdict(list)
    for i in infl:
        by_end[i["end"]].append(i)
    stem_ix = collections.defaultdict(list)       # stem -> [(entry, slot 1..4)]
    exact = collections.defaultdict(list)         # indeclinable words: form -> [entry]
    for e in entries:
        if e["pos"] in ("ADV", "PREP", "CONJ", "INTERJ"):
            for s in e["stems"]:
                if s and s != "zzz":
                    exact[s].append(e)
            continue
        for k, s in enumerate(e["stems"], 1):
            if s == "zzz":
                continue
            stem_ix[s].append((e, k))
    for k, m in enumerate(MANUAL):
        e = {"stems": [], "pos": m["pos"], "mid": ["0", "0", "X", "X"], "freq": m["freq"], "mean": m["mean"],
             "id": -1 - k, "head": m["head"], "manual": True}
        for form in m["forms"]:
            exact[form].append(e)
    # headwords
    ind = {}
    for i in infl:
        if i["pos"] == "N" and i["f"][:2] == ["NOM", "S"] and i["key"] == 1:
            ind.setdefault(("N", i["d"], i["v"]), []).append(i)
        elif i["pos"] == "ADJ" and i["f"][:2] == ["NOM", "S"] and i["f"][2] in ("M", "X", "C") and i["f"][3] == "POS" and i["key"] == 1:
            ind.setdefault(("ADJ", i["d"], i["v"]), []).append(i)
        elif i["pos"] == "V" and i["f"][:5] == ["PRES", "ACTIVE", "IND", "1", "S"] and i["key"] == 1:
            ind.setdefault(("V", i["d"], i["v"]), []).append(i)
        elif i["pos"] == "V" and i["f"][:5] == ["PRES", "PASSIVE", "IND", "1", "S"] and i["key"] == 1:
            ind.setdefault(("VP", i["d"], i["v"]), []).append(i)
        elif i["pos"] in ("PRON", "NUM") and i["f"][:2] == ["NOM", "S"] and i["key"] == 1:
            ind.setdefault((i["pos"], i["d"], i["v"]), []).append(i)

    def headword(e):
        st = e["stems"]
        pos = e["pos"]
        if pos in ("ADV", "PREP", "CONJ", "INTERJ"):
            return st[0]
        p = "PRON" if pos == "PACK" else pos
        if pos == "V" and "DEP" in e["mid"][2:] and e["d"] in (1, 2, 3, 4):
            cand = ind.get(("VP", e["d"], e["v"])) or ind.get(("VP", e["d"], 0))
        else:
            cand = ind.get((p, e["d"], e["v"])) or ind.get((p, e["d"], 0))
        if not cand:
            return st[0]
        g = e["mid"][2] if pos == "N" and len(e["mid"]) > 2 else None
        best = None
        if pos == "N" and g:
            best = next((c for c in cand if c["f"][2] == g), None) or next((c for c in cand if c["f"][2] in ("C", "X")), None)
        elif pos == "ADJ":
            best = next((c for c in cand if c["f"][2] == "M"), None) or next((c for c in cand if c["f"][2] in ("X", "C")), None)
        best = best or cand[0]
        return st[0] + best["end"] if st[0] or best["end"] else ""
    for e in entries:
        e["head"] = headword(e)
    HEAD_FIX = {("v", "PRON"): "vos", ("n", "PRON"): "nos", ("ips", "PRON"): "ipse", ("du", "NUM"): "duo",
                ("tr", "NUM"): "tres", ("zzz", "PRON"): "se", ("ill", "PRON"): "ille",
                ("ist", "PRON"): "iste", ("h", "PRON"): "hic", ("amb", "NUM"): "ambo"}
    for e in entries:
        k = (e["stems"][0], e["pos"] if e["pos"] != "PACK" else "PRON")
        if k in HEAD_FIX:
            e["head"] = HEAD_FIX[k]
        elif e["pos"] == "NUM" and e["head"].endswith("ent"):
            e["head"] += "i"     # trecenti, quingenti ...
    return by_end, stem_ix, exact


def compatible(e, i):
    """Does inflection i fit dictionary entry e (stem slot already checked)?"""
    pos = e["pos"]
    ip = i["pos"]
    if pos == "N":
        if ip != "N" or e["d"] != i["d"] or (i["v"] not in (0, e["v"])):
            return False
        g = e["mid"][2] if len(e["mid"]) > 2 else "X"
        return i["f"][2] in ("C", "X") or g in ("C", "X") or i["f"][2] == g
    if pos == "ADJ":
        if ip != "ADJ" or i["d"] not in (0, e["d"]) or (i["v"] not in (0, e["v"])):
            return False
        comp = e["mid"][2] if len(e["mid"]) > 2 else "POS"
        return comp in ("X", i["f"][3]) or (comp == "POS" and i["f"][3] == "POS")
    if pos == "V":
        if ip == "V":
            if i["d"] not in (0, e["d"]) or (i["v"] not in (0, e["v"])):
                return False
            kinds = e["mid"][2:]
            if "DEP" in kinds and "SEMIDEP" not in kinds and i["f"][1] == "ACTIVE":
                return False
            if "SEMIDEP" in kinds and ((i["key"] in (1, 2) and i["f"][1] == "PASSIVE") or (i["key"] in (3, 4) and i["f"][1] == "ACTIVE")):
                return False
            return True
        if ip in ("VPAR", "SUPINE"):
            if ip == "VPAR" and i["d"] != 0 and (e["d"] != i["d"] or (i["v"] not in (0, e["v"]))):
                return False
            if ip == "SUPINE" and i["d"] not in (0, e["d"]):
                return False
            return True
        return False
    if pos in ("PRON", "PACK"):
        return ip == "PRON" and e["d"] == i["d"] and i["v"] in (0, e["v"])
    if pos == "NUM":
        return ip == "NUM" and e["d"] in (i["d"], 0) and i["v"] in (0, e["v"])
    return False


def lookup(form, by_end, stem_ix, exact):
    """All (entry, inflection-or-None) readings of a lower-case form."""
    out = []
    for e in exact.get(form, ()):
        out.append((e, None))
    n = len(form)
    for cut in range(n, max(0, n - 10) - 1, -1):
        stem, end = form[:cut], form[cut:]
        if end not in by_end or stem not in stem_ix:
            continue
        for e, slot in stem_ix[stem]:
            for i in by_end[end]:
                if i["key"] == slot and compatible(e, i):
                    out.append((e, i))
    return out


ENCLITICS = ("que", "ne", "ve")


def readings(form, tables):
    if form == "cumque":
        return lookup("cum", *tables), "que"
    if form in CUM_FORMS:                       # mecum, tecum ... = me + cum
        return lookup(CUM_FORMS[form], *tables), ""
    r = lookup(form, *tables)
    if r:
        return r, ""
    for en in ENCLITICS:
        if form.endswith(en) and len(form) > len(en) + 2:
            r = lookup(form[:-len(en)], *tables)
            if r:
                return r, en
    return [], ""


def variants(form):
    """Spellings to retry when the form is not found."""
    seen = {form}
    out = []
    for v in (form.replace("j", "i"), re.sub(r"(^|(?<=[aeiou]))i(?=[aeiou])", "j", form)):
        if v not in seen:
            seen.add(v); out.append(v)
    for a, b in (("ierunt", "iverunt"), ("ierit", "iverit"), ("ierat", "iverat"), ("ierint", "iverint"), ("ierant", "iverant"),
                 ("isti", "ivisti"), ("istis", "ivistis"), ("isse", "ivisse"), ("isset", "ivisset"), ("issem", "ivissem"),
                 ("issent", "ivissent"), ("isses", "ivisses"), ("issemus", "ivissemus"), ("ae", "e"), ("oe", "e"), ("ph", "f"), ("ihi", "ii"), ("ii", "i"), ("y", "i"), ("nichil", "nihil"),
                 ("mich", "mih"), ("ti", "ci"), ("ci", "ti"), ("h", ""), ("ct", "t"), ("mpn", "mn"), ("mn", "mpn")):
        if a in form:
            v = form.replace(a, b)
            if v not in seen:
                seen.add(v); out.append(v)
    return out


# ----------------------------------------------------------------------------- mapping Stanza -> app

POS_OK = {  # Stanza UPOS -> Whitaker entry kinds that agree, best first
    "NOUN": ("N",), "PROPN": ("N",), "VERB": ("V",), "AUX": ("V",), "ADJ": ("ADJ",),
    "PRON": ("PRON", "PACK"), "DET": ("PRON", "PACK", "ADJ"), "NUM": ("NUM", "ADJ"), "ADV": ("ADV",),
    "ADP": ("PREP",), "CCONJ": ("CONJ",), "SCONJ": ("CONJ", "ADV"), "INTJ": ("INTERJ",), "PART": ("ADV", "CONJ", "INTERJ"),
}
POS_LOOSE = {"NOUN": ("ADJ",), "ADJ": ("N", "NUM"), "VERB": ("ADJ",), "PROPN": ("ADJ",), "DET": ("NUM",),
             "ADV": ("PREP", "CONJ"), "PRON": ("ADJ",), "NUM": ("N",), "X": ("N", "ADJ", "ADV")}
APP_POS = {"N": "N", "V": "V", "ADJ": "ADJ", "PRON": "PRON", "PACK": "PRON", "NUM": "NUM", "ADV": "ADV",
           "PREP": "PREP", "CONJ": "CONJ", "INTERJ": "INTERJ"}
FREQ_RANK = {c: i for i, c in enumerate("ABCDEFIMN")}

UPOS_CODE = {"NOUN": "N", "PROPN": "N", "VERB": "V", "AUX": "V", "ADJ": "ADJ", "PRON": "PRON", "DET": "DET",
             "NUM": "NUM", "ADV": "ADV", "ADP": "PREP", "CCONJ": "CONJ", "SCONJ": "CONJ", "INTJ": "INTJ",
             "PART": "PART", "X": "X", "SYM": "X"}
CASES = {"Nom": "NOM", "Gen": "GEN", "Dat": "DAT", "Acc": "ACC", "Abl": "ABL", "Voc": "VOC", "Loc": "LOC"}
GENDERS = {"Masc": "M", "Fem": "F", "Neut": "N"}
MOODS = {"Ind": "IND", "Sub": "SUB", "Imp": "IMP"}
VFORMS = {"Inf": "INF", "Part": "PTC", "Ger": "GER", "Gdv": "GDV", "Sup": "SUP"}


def gram_code(upos, feats):
    """Compact readable grammar code from Stanza's UD features, e.g. V-PRES-ACT-IND-3S, N-NOM-S-M, V-PERF-PAS-PTC-ACC-S-N."""
    f = {}
    if feats and feats != "_":
        for kv in feats.split("|"):
            if "=" in kv:
                k, v = kv.split("=", 1)
                f[k] = v
    parts = [UPOS_CODE.get(upos, "X")]
    if upos == "PROPN":
        parts.append("PN")
    num = {"Sing": "S", "Plur": "P"}.get(f.get("Number", ""), "")
    if upos in ("VERB", "AUX"):
        vf = f.get("VerbForm", "Fin")
        asp, ten = f.get("Aspect", ""), f.get("Tense", "")
        if ten == "Pqp":
            t = "PLUP"
        elif ten == "Fut":
            t = "FUT"
        elif asp == "Perf" or (ten == "Past" and asp != "Imp"):
            t = "PERF"
        elif ten == "Past":
            t = "IMPF"
        elif ten == "Pres" or asp == "Imp":
            t = "PRES"
        else:
            t = ""
        voice = {"Act": "ACT", "Pass": "PAS"}.get(f.get("Voice", ""), "")
        if vf == "Fin":
            parts += [x for x in (t, voice, MOODS.get(f.get("Mood", ""), "")) if x]
            if f.get("Person") and num:
                parts.append(f["Person"] + num)
        else:
            parts += [x for x in (t, voice, VFORMS.get(vf, "")) if x]
            if vf in ("Part", "Gdv", "Ger", "Sup"):
                for k in ("Case",):
                    if CASES.get(f.get(k, "")):
                        parts.append(CASES[f[k]])
                if num:
                    parts.append(num)
                if GENDERS.get(f.get("Gender", "")):
                    parts.append(GENDERS[f["Gender"]])
    else:
        if CASES.get(f.get("Case", "")):
            parts.append(CASES[f["Case"]])
        if num:
            parts.append(num)
        if GENDERS.get(f.get("Gender", "")):
            parts.append(GENDERS[f["Gender"]])
        if upos in ("ADJ", "ADV") and f.get("Degree") in ("Cmp", "Sup"):
            parts.append({"Cmp": "COMP", "Sup": "SUPER"}[f["Degree"]])
        if f.get("Person") and num:
            parts.append(f["Person"] + num)
    return "-".join(parts)


# forms that Stanza/the dictionary often credit to the wrong word when the lemmatizer gave no answer:
# surface form -> (headword, Whitaker POS, a word that occurs in the wanted meaning)
FORM_PREF = {
    "mensis": ("mensis", "N", "month"),
    "advenis": ("advena", "N", "stranger"),
    "ore": ("os", "N", "mouth"),
    "oris": ("os", "N", "mouth"),
    "salutare": ("salutare", "N", "salvation"),
    "desertum": ("desertum", "N", "desert"),
    "deserti": ("desertum", "N", "desert"),
    "deserto": ("desertum", "N", "desert"),
}


FORM_FORCE = {"mensis", "advenis", "ore", "oris", "desertum", "deserti", "deserto"}      # in the Vulgate these are (almost) never the other word


def restore_spelling(lemma, forms):
    """LASLA writes classical spelling (Dauid, Iesus); put back the Vulgate's v/j where a surface form shows them."""
    base = lemma
    out = list(base)
    for f, _n in forms.most_common(3):
        if len(f) == len(base):
            for k, (a, b) in enumerate(zip(base, f)):
                if (a in "uU" and b in "vV") or (a in "iI" and b in "jJ"):
                    out[k] = b
            break
    return "".join(out)


_CASE = {"NOM", "GEN", "DAT", "ACC", "ABL", "VOC", "LOC"}
_TENSE = {"PRES", "IMPF", "FUT", "PERF", "PLUP"}
_MOOD = {"IND", "SUB", "IMP", "INF", "PTC", "GER", "GDV", "SUP"}


def infl_agrees(e, i, code):
    """Does Stanza's grammar (as a code like V-PRES-ACT-IND-3S) fit Whitaker's inflection i of entry e?"""
    toks = code.split("-")[1:]
    f = i["f"]
    w = {}
    if i["pos"] in ("N", "PRON", "NUM", "ADJ"):
        w = {"case": f[0], "num": f[1], "gen": f[2]}
    elif i["pos"] == "V":
        w = {"tense": f[0], "voice": f[1], "mood": f[2], "pn": (f[3] + f[4]) if f[3] != "0" else None}
    elif i["pos"] == "VPAR":
        w = {"case": f[0], "num": f[1], "gen": f[2], "tense": f[3], "voice": f[4], "mood": "PTC"}
    elif i["pos"] == "SUPINE":
        w = {"case": f[0], "num": f[1], "gen": f[2], "mood": "SUP"}
    tmap = {"FUTP": "FUT"}
    vmap = {"ACTIVE": "ACT", "PASSIVE": "PAS"}
    mmap = {"PPL": "PTC"}
    dep = "DEP" in e["mid"][2:]
    for t in toks:
        if t in _CASE and "case" in w and w["case"] not in ("X", t):
            return False
        if t in ("S", "P") and "num" in w and w["num"] not in ("X", t):
            return False
        if t in ("M", "F", "N") and i["pos"] != "V" and "gen" in w and w["gen"] not in ("X", "C", t):
            return False
        if t in ("M", "F", "N") and e["pos"] == "N" and len(e["mid"]) > 2 and e["mid"][2] in ("M", "F", "N") and e["mid"][2] != t:
            return False          # the noun's own gender (Whitaker's) beats the tagger's guess
        if t in _TENSE and "tense" in w and tmap.get(w["tense"], w["tense"]) != t:
            return False
        if t in ("ACT", "PAS") and "voice" in w and not dep and not (e["pos"] == "V" and "SEMIDEP" in e["mid"][2:]) \
                and vmap.get(w["voice"], w["voice"]) != t:
            return False
        if t in _MOOD and mmap.get(w.get("mood"), w.get("mood")) not in (None, t) and not (t in ("GER", "GDV") and i["pos"] == "VPAR"):
            return False
        if re.fullmatch(r"[123][SP]", t) and w.get("pn") not in (None, t):
            return False
    if i["pos"] == "V" and any(t in ("PTC", "GER", "GDV", "SUP") for t in toks):
        return False          # a participle must match a participle parse
    return True


def short_gloss(meaning, pos):
    m = meaning.strip()
    m = re.sub(r"^\|+", "", m).strip()
    segs = [s.strip() for s in m.split(";")]
    segs = [s for s in segs if s and not s.startswith("[") and not re.search(r"\b[A-Z]:\w", s)]
    if not segs:
        return ""
    g = segs[0]
    if len(g) < 9 and len(segs) > 1 and "(" not in g:
        g += "; " + segs[1]
    g = re.sub(r"\s*\((?:[^()]*)\)\s*$", "", g).strip() or segs[0]
    g = g.strip(" ,.;")
    if len(g) > 70:
        g = g[:70].rsplit(" ", 1)[0].rstrip(",;/ ")
    if pos == "V" and g and not re.match(r"^(to |be |it |\()", g):
        g = "to " + g
    return g


def main():
    print("loading dictionary ...")
    entries = load_dict()
    infl = load_inflections()
    tables = build_matcher(entries, infl)
    print(len(entries), "entries,", len(infl), "inflections")

    # ---- read the tagged Vulgate
    toks = []   # (book, ch, v, form, lemma, upos, feats)
    pair_count = collections.Counter()   # (form_norm, upos) -> n
    stanza_lemma = collections.defaultdict(collections.Counter)
    gender_of = collections.defaultdict(collections.Counter)
    cap = collections.Counter()
    with open(os.path.join(SRC, "vulgate_tagged.tsv"), encoding="utf-8") as f:
        next(f)
        for line in f:
            t = line.rstrip("\n").split("\t")
            if len(t) != 8:
                continue
            b, ch, v, _i, form, lemma, upos, feats = t
            toks.append((b, int(ch), int(v), form, lemma, upos, feats))
            key = (norm(form), upos)
            pair_count[key] += 1
            stanza_lemma[key][norm(lemma)] += 1
            mg = re.search(r"Gender=(\w+)", feats)
            if mg:
                gender_of[key][mg.group(1)] += 1
            if form[:1].isupper():
                cap[key] += 1
    print(len(toks), "tokens,", len(pair_count), "distinct (form, part of speech) pairs")

    # ---- readings for every pair
    cache = {}
    def read(form):
        if form not in cache:
            r, en = readings(form, tables)
            if not r:
                for v in variants(form):
                    r, en = readings(v, tables)
                    if r:
                        break
            cache[form] = (r, en)
        return cache[form]

    def lexeme_key(e):
        # homographs with different meanings (malum "evil" / "apple") stay apart
        return (e["head"], APP_POS[e["pos"]], short_gloss(e["mean"], APP_POS[e["pos"]]))

    def posscore(e, upos):
        ok = POS_OK.get(upos, ())
        if e["pos"] in ok:
            return 2
        if e["pos"] in POS_LOOSE.get(upos, ()):
            return 1
        return 0

    # pass 1: evidence = tokens whose pair has exactly one possible lexeme
    evidence = collections.Counter()
    for (form, upos), n in pair_count.items():
        r, _ = read(form)
        keys = {lexeme_key(e) for e, _i in r if posscore(e, upos) >= 1} or {lexeme_key(e) for e, _i in r}
        if len(keys) == 1:
            evidence[next(iter(keys))] += n

    # pass 2: choose a lexeme for every pair
    choice = {}
    unresolved = collections.Counter()
    for (form, upos), n in pair_count.items():
        r, _ = read(form)
        if not r:
            continue
        sl = stanza_lemma[(form, upos)].most_common(1)[0][0]
        best = None
        gc = gender_of[(form, upos)]
        tg = {"Masc": "M", "Fem": "F", "Neut": "N"}.get(gc.most_common(1)[0][0]) if gc else None
        for e, _i in r:
            k = lexeme_key(e)
            gs = 0
            if tg and e["pos"] == "N" and not e.get("manual") and len(e["mid"]) > 2:
                gs = 1 if e["mid"][2] in (tg, "C") else (0 if e["mid"][2] == "X" else -1)
            lm = 1 if same_word(norm(e["head"]), sl) else 0
            score = (posscore(e, upos), lm, gs, evidence[k], -FREQ_RANK.get(e["freq"], 9))
            if upos == "PROPN" and not lm:
                continue            # a name must agree with Stanza's lemma, or it is kept as a name
            if best is None or score > best[0]:
                best = (score, e, k)
        if best is not None:
            choice[(form, upos)] = best[1]

    # ---- independent lemmas (LASLA-model tagging of the Vulgate, latin-lemmatized-texts / GreLa), aligned per verse
    sys.path.insert(0, SRC)
    import lasla_align as la
    lasla, _skipped = la.load_lasla()
    idx_by_verse = collections.defaultdict(list)
    for n, t in enumerate(toks):
        if re.search(r"[^\W\d_]", t[3]):
            idx_by_verse[(t[0], str(t[1]), str(t[2]))].append(n)
    ll = [None] * len(toks)             # per token: (lemma without homograph digit, pos, msd) or None
    for vk, ids in idx_by_verse.items():
        th = lasla.get(vk)
        if not th:
            continue
        al = la.align([toks[n][3] for n in ids], [x[0] for x in th])
        for n, j in zip(ids, al):
            if j is not None and th[j][1]:
                ll[n] = (re.sub(r"\d+$", "", th[j][1]), th[j][2], th[j][3])
    votes = collections.defaultdict(collections.Counter)    # surface form -> LASLA lemma votes (for unaligned tokens)
    for n, x in enumerate(ll):
        if x:
            votes[(norm(toks[n][3]), toks[n][5])][(x[0], x[1])] += 1
    n_aligned = sum(1 for x in ll if x)
    n_voted = 0
    for n, t in enumerate(toks):
        if ll[n] is None and re.search(r"[^\W\d_]", t[3]):
            vc = votes.get((norm(t[3]), t[5]))
            if vc:
                (lem, pos), top = vc.most_common(1)[0]
                if top >= 3 and top >= 0.8 * sum(vc.values()):
                    ll[n] = (lem, pos, ""); n_voted += 1
    head_ix = collections.defaultdict(list)
    for e in entries:
        head_ix[la.key(e["head"])].append(e)
    for m_e in tables[2].values():
        for e in m_e:
            if e.get("manual"):
                head_ix[la.key(e["head"])].append(e)
    SYN = {"sui": "se", "ab": "a", "abs": "a", "atque": "ac", "neque": "nec", "uterque": "uterque"}
    LPOS = {"NOM": ("N", "ADJ"), "ADJ": ("ADJ", "N", "NUM"), "VER": ("V",), "ADV": ("ADV",), "PRE": ("PREP",),
            "CON": ("CONJ",), "PRO": ("PRON", "PACK", "ADJ"), "INJ": ("INTERJ",)}

    def lpos_ok(e, lp):
        return e["pos"] in LPOS.get(lp[:3], ())

    # ---- lexicon
    lex, lex_ix = [], {}
    rows = collections.defaultdict(list)
    upos_by_lex = collections.defaultdict(collections.Counter)
    from_dict = 0
    junk = 0
    hi_tokens = collections.Counter()      # lexeme -> tokens where lemma, headword and part of speech all agree
    name_forms = collections.defaultdict(collections.Counter)
    stats = collections.Counter()
    for n, (b, ch, v, form, lemma, upos, feats) in enumerate(toks):
        if not re.search(r"[^\W\d_]", form):
            junk += 1          # stray punctuation Stanza tagged as a word: left out entirely
            continue
        fn = norm(form)
        r, _en = read(fn)
        e, conf, pname = None, False, None
        if ll[n]:
            lem, lp, _msd = ll[n]
            lk = la.key(SYN.get(la.key(lem), lem))
            cands = [x for x, _i in r if la.key(x["head"]) == lk]
            if cands:
                e = max(cands, key=lambda x: (lpos_ok(x, lp), posscore(x, upos), evidence[lexeme_key(x)], -FREQ_RANK.get(x["freq"], 9)))
                conf = lpos_ok(e, lp)
                stats["lasla+form"] += 1
            else:
                c2 = [x for x in head_ix.get(lk, []) if lpos_ok(x, lp)]
                if c2:
                    e = max(c2, key=lambda x: (posscore(x, upos), evidence[lexeme_key(x)], -FREQ_RANK.get(x["freq"], 9)))
                    conf = True
                    stats["lasla+head"] += 1
                elif lp == "NOMpro" or (form[:1].isupper() and lp[:3] in ("NOM", "ADJ")):
                    pname = lem
                    stats["lasla+name"] += 1
        if pname is None and fn in FORM_PREF and (e is None or fn in FORM_FORCE):
            hd, ps, gl = FORM_PREF[fn]
            pick = [x for x, _i in r if x["head"] == hd and x["pos"] == ps and gl in x["mean"].lower()]
            if pick:
                e = pick[0]
                stats["form-pref"] += 1
        if e is None and pname is None:
            e = choice.get((fn, upos))
            if e is not None and form[:1].isupper() and not same_word(norm(e["head"]), norm(lemma)) and upos != "AUX":
                e = None                          # a capitalised word the tagger and dictionary disagree on: a name
                pname = form if (n > 0 and toks[n - 1][1:3] == toks[n][1:3]) else None
                stats["name-by-rule"] += 1
            if e is not None:
                stats["fallback"] += 1
        if e is not None and e["id"] >= 0 and any(x is e for x, _i in r):
            infl = [i for x, i in r if x is e and i]
        else:
            infl = []
        code = UPOS_CODE.get(upos, "X")
        if e is not None:
            full = gram_code(upos, feats)
            if e["pos"] in ("PREP", "CONJ", "ADV", "INTERJ"):
                code = full if (e["pos"] == "ADV" and upos == "ADV") else code
            elif e.get("manual") or (infl and any(infl_agrees(e, i, full) for i in infl)):
                code = full          # (the hand-added irregular words have no inflection table to check against)
        if e is not None:
            key = e["head"] + "." + APP_POS[e["pos"]] + "~" + short_gloss(e["mean"], APP_POS[e["pos"]])[:24]
            if key not in lex_ix:
                lex_ix[key] = len(lex)
                lex.append({"k": key, "l": e["head"], "g": "", "p": APP_POS[e["pos"]], "pn": False, "a": 0, "c": 0,
                            "q": 0, "r": [BOOK_ID[b], int(ch), int(v)], "_e": []})
            i = lex_ix[key]
            lex[i]["_e"].append(e)
            from_dict += 1
            if conf:
                hi_tokens[i] += 1
        elif pname is not None or upos == "PROPN" or form[:1].isupper():
            base = pname or ""
            key = (la.key(base) if base else norm(form)) + ".PN"
            if key not in lex_ix:
                lex_ix[key] = len(lex)
                lex.append({"k": key, "l": (base or form)[:1].upper() + (base or form)[1:], "g": "(name)", "p": "N",
                            "pn": True, "a": 0, "c": 0, "q": 1, "r": [BOOK_ID[b], int(ch), int(v)], "_e": []})
            i = lex_ix[key]
            name_forms[i][form] += 1
            if pname is not None and ll[n] and ll[n][1] == "NOMpro":
                hi_tokens[i] += 1          # a name is "sure" only when the lemmatizer itself calls it a proper noun
        else:
            unresolved[(fn, upos)] += 1
            rows[b].append([int(ch), int(v), -1, form, "", code])
            continue
        lex[i]["c"] += 1
        upos_by_lex[i][upos] += 1
        rows[b].append([int(ch), int(v), i, form, "", code])
    print("token routes:", dict(stats), "aligned to LASLA:", n_aligned, "by vote:", n_voted)
    for i, L in enumerate(lex):
        if L["pn"] and L["g"] == "(name)" and name_forms.get(i):
            L["l"] = restore_spelling(L["l"], name_forms[i])
        L["q"] = 1 if L["c"] and hi_tokens[i] >= 0.8 * L["c"] else 0

    # lemma/gloss/pn for dictionary lexemes: first entry that actually supplied the most tokens
    for i, L in enumerate(lex):
        es = L.pop("_e")
        if not es:
            continue
        cnt = collections.Counter(e["id"] for e in es)
        e = min((x for x in {x["id"]: x for x in es}.values()), key=lambda x: (-cnt[x["id"]], FREQ_RANK.get(x["freq"], 9)))
        L["g"] = GLOSS_FIX.get((L["l"], L["p"])) or short_gloss(e["mean"], L["p"])
        name_type = e["pos"] == "N" and len(e["mid"]) > 3 and e["mid"][3] in ("N", "L")
        L["pn"] = bool(name_type)
        if L["p"] == "N" and not name_type and upos_by_lex[i]["PROPN"] > 0.6 * sum(upos_by_lex[i].values()) and L["l"][:1].islower():
            L["pn"] = False
        head = L["l"]
        if L["pn"] and head:
            L["l"] = head[:1].upper() + head[1:]
        if L["pn"] and "," in L["g"]:
            L["g"] = L["g"].split(",")[0].strip()

    # ---- reviewed overrides (checked by hand / by a strong reviewer): scripts/latin_overrides.json
    merge_to = {}
    ovp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "latin_overrides.json")
    ov = json.load(open(ovp, encoding="utf-8")) if os.path.exists(ovp) else {}
    n_ov = collections.Counter()
    for i, L in enumerate(lex):
        L["v"] = 0
        o = ov.get(L["k"])
        if not o:
            continue
        n_ov[o["s"]] += 1
        if o["s"] == "drop":
            L["q"] = 0
            L["x"] = 1
            continue
        if o["s"] == "fix":
            for f_, t_ in (("l", "l"), ("p", "p"), ("g", "g")):
                if o.get(f_):
                    L[t_] = o[f_]
        L["v"] = 1
        L["q"] = 1
        if L["l"][:1].isupper():
            L["pn"] = True          # reviewed as a name: stays out of the default deck unless names are switched on
    print("overrides applied:", dict(n_ov))
    first = {}
    for i, L in enumerate(lex):
        if L["v"] and not L.get("x"):
            kk = (L["l"], L["p"]) + ((L["g"],) if ov[L["k"]].get("h") else ())
            if kk in first:
                j = first[kk]
                if L["c"] > lex[j]["c"]:
                    lex[j]["g"] = L["g"]
                lex[j]["c"] += L["c"]
                L["c"] = 0
                merge_to[i] = j
            else:
                first[kk] = i
    for b in rows:
        for r in rows[b]:
            if r[2] in merge_to:
                r[2] = merge_to[r[2]]
    for i in merge_to:
        lex[i]["g"] = ""         # emptied lexemes are removed below with the ones lacking a gloss

    # drop dictionary words without any gloss from vocabulary (they cannot make a useful card)
    empty = {i for i, L in enumerate(lex) if not L["g"]}
    # ---- merge lexemes that ended with the same headword + part of speech (different dictionary entries)
    # (keys already include headword and POS, so only duplicates of one entry's stems exist; nothing to merge)

    # ---- write
    keep = [i for i in range(len(lex)) if i not in empty]
    remap = {old: new for new, old in enumerate(keep)}
    new_lex = [lex[i] for i in keep]
    nonvocab = 0
    for b in rows:
        for r in rows[b]:
            if r[2] in empty:
                r[2] = -1
            elif r[2] >= 0:
                r[2] = remap[r[2]]
            if r[2] < 0:
                nonvocab += 1
    for L in new_lex:
        pass
    write(os.path.join(OUT, "lat.lex.json"), new_lex)
    out_books = []
    for u, name in BOOKS:
        if u not in rows:
            print("MISSING BOOK", u)
            continue
        write(os.path.join(OUT, "lat", BOOK_ID[u] + ".json"), rows[u])
        chs = {}
        for r in rows[u]:
            chs[r[0]] = max(chs.get(r[0], 0), r[1])
        out_books.append({"id": BOOK_ID[u], "name": name, "lang": "lat",
                          "chapters": [chs[c] for c in sorted(chs)], "words": len(rows[u])})
    # books.json: keep heb/grk, replace lat, restamp
    bpath = os.path.join(OUT, "books.json")
    meta = json.load(open(bpath, encoding="utf-8"))
    meta["books"] = [b for b in meta["books"] if b["lang"] != "lat"] + out_books
    h = hashlib.sha1()
    for dp, _dn, fns in sorted(os.walk(OUT)):
        for fn in sorted(fns):
            if fn != "books.json":
                with open(os.path.join(dp, fn), "rb") as fh:
                    h.update(fh.read())
    meta["v"] = h.hexdigest()[:10]
    write(bpath, meta)

    print("dropped", junk, "punctuation-only tokens")
    report(toks, new_lex, from_dict, unresolved, nonvocab, empty, lex, choice, pair_count)


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def report(toks, lex, from_dict, unresolved, nonvocab, empty, old_lex, choice, pair_count):
    total = len(toks)
    names = sum(L["c"] for L in lex if L["g"] == "(name)")
    dict_tokens = sum(L["c"] for L in lex if L["g"] != "(name)")
    unres_n = sum(unresolved.values())
    lines = [
        "Latin build report (scripts/build_latin.py)", "",
        "Tokens in the Vulgate (no punctuation): %d" % total,
        "Tokens with a Whitaker headword and gloss (vocabulary): %d (%.1f%%)" % (dict_tokens, 100 * dict_tokens / total),
        "Tokens that are names with no dictionary entry, kept as '(name)' vocabulary: %d (%.1f%%)" % (names, 100 * names / total),
        "Tokens in no vocabulary entry (-1): %d (%.1f%%)" % (nonvocab, 100 * nonvocab / total),
        "  of these, not found in Whitaker and not a name: %d (%.1f%%), %d distinct form+POS pairs" % (
            unres_n, 100 * unres_n / total, len(unresolved)),
        "  of these, found but the entry had no usable English: %d" % sum(old_lex[i]["c"] for i in empty),
        "Dictionary words (lexemes): %d, of which names: %d" % (len(lex), sum(1 for L in lex if L["pn"])), "",
        "100 most frequent words (count, headword, part of speech, gloss):",
    ]
    for L in sorted(lex, key=lambda L: -L["c"])[:100]:
        lines.append("%7d  %-14s %-6s %s" % (L["c"], L["l"], L["p"], L["g"]))
    lines += ["", "50 most frequent unresolved forms (count, form, Stanza part of speech):"]
    for (f, u), n in unresolved.most_common(50):
        lines.append("%7d  %-18s %s" % (n, f, u))
    lines += ["", "Words with no English found in Whitaker, by tokens (top 30):"]
    for L in sorted((old_lex[i] for i in empty), key=lambda L: -L["c"])[:30]:
        lines.append("%7d  %-14s %s" % (L["c"], L["l"], L["p"]))
    with open(os.path.join(SRC, "REPORT-lat.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines[:12]))


if __name__ == "__main__":
    main()
