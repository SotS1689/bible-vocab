#!/usr/bin/env python3
"""Build the app's word lists from the STEPBible data (CC BY 4.0) and the
OpenScriptures Hebrew Strong's dictionary.

    python scripts/build_data.py --fetch     # download sources into data/src/ (not committed)
    python scripts/build_data.py             # build web/data/

Output (web/data/):
    books.json              list of books with language, name, chapter list
    heb.lex.json, grk.lex.json   one entry per dictionary word, with whole-corpus count
    heb/<Book>.json, grk/<Book>.json   every word occurrence, in order

Rules (see README "Counting rules"):
  Hebrew: prefixes/suffixes folded into their word; Qere used (Ketiv skipped);
          restored (R) kept; words added from the LXX apparatus (X) skipped.
  Greek:  only words in the NA28 text are kept.
"""
import json, os, re, sys, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "src")
OUT = os.path.join(ROOT, "web", "data")
RAW = "https://raw.githubusercontent.com/STEPBible/STEPBible-Data/master/"
SOURCES = {
    "tahot1.txt": RAW + "Translators Amalgamated OT+NT/TAHOT Gen-Deu - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot2.txt": RAW + "Translators Amalgamated OT+NT/TAHOT Jos-Est - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot3.txt": RAW + "Translators Amalgamated OT+NT/TAHOT Job-Sng - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tahot4.txt": RAW + "Translators Amalgamated OT+NT/TAHOT Isa-Mal - Translators Amalgamated Hebrew OT - STEPBible.org CC BY.txt",
    "tagnt1.txt": RAW + "Translators Amalgamated OT+NT/TAGNT Mat-Jhn - Translators Amalgamated Greek NT - STEPBible.org CC-BY.txt",
    "tagnt2.txt": RAW + "Translators Amalgamated OT+NT/TAGNT Act-Rev - Translators Amalgamated Greek NT - STEPBible.org CC-BY.txt",
    "tbesg.txt": RAW + "Lexicons/TBESG - Translators Brief lexicon of Extended Strongs for Greek - STEPBible.org CC BY.txt",
    "hebrewstrong.xml": "https://raw.githubusercontent.com/openscriptures/HebrewLexicon/master/HebrewStrong.xml",
    "bdb.xml": "https://raw.githubusercontent.com/openscriptures/HebrewLexicon/master/BrownDriverBriggs.xml",
    "lexindex.xml": "https://raw.githubusercontent.com/openscriptures/HebrewLexicon/master/LexicalIndex.xml",
    "tbesh.txt": RAW + "Lexicons/TBESH - Translators Brief lexicon of Extended Strongs for Hebrew - STEPBible.org CC BY.txt",
    "augindex.xml": "https://raw.githubusercontent.com/openscriptures/HebrewLexicon/master/AugIndex.xml",
}

# Hand-written glosses for the commonest words, where the dictionaries' short glosses are unhelpful.
# Keyed by Strong's number; a second value, if given, is the Hebrew consonants the lemma must have
# (so a different word sharing the number is not changed).
GLOSS_OVERRIDES = {
    853: ("(marks the direct object)", "את"), 854: ("with", "את"), 3068: ("the LORD (Yahweh)", None),
    5921: ("on, upon, over, against", "על"), 413: ("to, toward", "אל"), 3588: ("that, for, because, when", "כי"),
    834: ("who, which, that", "אשר"), 1961: ("to be, become", None), 430: ("God, gods", "אלהים"),
    3478: ("Israel", None), 5971: ("people", None), 1004: ("house", None), 3389: ("Jerusalem", None),
    3651: ("so, thus", "כן"), 5869: ("eye, spring", None), 5750: ("still, yet, again", None),
    4672: ("to find", None), 5975: ("to stand", None), 7227: ("much, many, great", None),
    7969: ("three", None), 8432: ("midst", None), 6944: ("holiness, sanctuary", None), 4994: ("please, now", None),
    5769: ("forever, long time", None), 2896: ("good", None), 996: ("between", None), 5046: ("to tell, declare", None),
    4427: ("to reign, be king", None), 6680: ("to command", None), 5674: ("to pass over, cross", None),
    3205: ("to bear, beget", None), 4325: ("water", None), 3820: ("heart", None), 3605: ("all, every, whole", None),
    559: ("to say", None), 935: ("to come, go in", None), 6213: ("to do, make", None), 310: ("after, behind", None),
    369: ("there is not, none", None), 4100: ("what? how?", None), 5221: ("to strike, smite", None),
    1419: ("great", None), 7586: ("Saul", None), 859: ("you (m. sg.)", "אתה"), 589: ("I", None), 2088: ("this", None),
    1571: ("also, even", None), 6965: ("to arise, stand up", None), 1768: ("who, which, of", None),
    5414: ("to give, put", None), 7200: ("to see", None), 1696: ("to speak", None), 8085: ("to hear", None),
    3045: ("to know", None), 1980: ("to walk, go", None), 3427: ("to sit, dwell", None), 3947: ("to take", None),
    7971: ("to send", None), 7725: ("to turn, return", None), 398: ("to eat", None), 4191: ("to die", None),
    3318: ("to go out", None), 5927: ("to go up", None), 3381: ("to go down", None), 1129: ("to build", None),
    7121: ("to call, read", None), 176: ("or", None), 2617: ("steadfast love, kindness", "חסד"),
    3966: ("very, exceedingly", None), 5930: ("burnt offering", None), 7235: ("to be many, increase", None),
    2005: ("behold", None), 5030: ("prophet", None), 3069: ("the LORD (Yahweh)", None), 1288: ("to bless", None),
    4616: ("for the sake of, in order that", None), 3627: ("vessel, utensil", None), 4390: ("to be full, fill", None),
    3824: ("heart", None), 341: ("enemy", "איב"), 5375: ("to lift, carry", None), 8478: ("under, instead of", None),
    8451: ("law, instruction", None), 639: ("nose, anger", None), 6030: ("to answer", None), 2421: ("to live", None),
    5307: ("to fall", None), 7760: ("to put, place, set", None), 5315: ("soul, life, person", None),
    2320: ("month, new moon", None), 7563: ("wicked", None), 4940: ("clan, family", None), 4421: ("war, battle", None),
    2416: ("living, alive", "חי"), 3220: ("sea", None), 1870: ("way, road", None), 802: ("woman, wife", None),
    8104: ("to keep, guard", "שמר"), 5800: ("to abandon, forsake", "עזב"), 7993: ("to throw down, cast", "שלך"),
    6485: ("to visit, attend to, muster", "פקד"), 2803: ("to think, account, devise", "חשב"),
    6999: ("to burn as sacrifice", "קטר"), 7535: ("only, except", "רק"), 5158: ("wadi, torrent", "נחל"),
    6471: ("time, occurrence, step", "פעם"), 4941: ("justice, judgment", "משפט"), 8193: ("lip, language, shore", "שפה"),
    1254: ("to create", "ברא"), 3739: ("to buy, trade", "כרה"), 5780: ("Uz", None), 7189: ("truth", None),
    8227: ("rock badger; Shaphan", None), 6537: ("to divide", None), 3669: ("Canaanite", None),
    4888: ("anointing", None), 7641: ("ear of grain", None), 2491: ("slain, pierced", None),
    8314: ("seraph, fiery serpent", None), 6887: ("to be hostile, vex", None), 7218: ("head", None), 4057: ("wilderness", None), 520: ("cubit", None),
}
# Hand-checked glosses for single dictionary cards (key = Strong's number + Hebrew letters); these win over everything.
LEX_OVERRIDES = {
    'H3003:יבש': 'Jabesh-gilead', 'H7433:רמת': 'Ramoth-gilead', 'H1294:ברכה': 'Beracah', 'H3818:לאעמי': 'Lo-ammi',
    'H1166:בעל': 'to rule, marry', 'H2859:חתן': 'father-in-law',
    'H6310:פה': 'mouth',
    'H6635:צבא': 'army, host',
    'H0834:כאשר': 'as, when',
    'H7126:קרב': 'to draw near, offer',
    'H7130:קרב': 'midst, inner part',
    'H7704:שדה': 'field',
    'H7451:רעה': 'evil, disaster',
    'H1984:הלל': 'to praise, boast',
    'H3426:יש': 'there is',
    'H3588:כיאם': 'but, except, unless',
    'H0518:כיאם': 'but, except',
    'H5922:על': 'upon, over, against',
    'H3206:ילד': 'child, boy',
    'H1486:גורל': 'lot',
    'H1397:גבר': 'man, mighty man',
    'H7585:שאול': 'Sheol, grave',
    'H1115:בלתי': 'not, except',
    'H6381:פלא': 'to be wonderful',
    'H7043:קלל': 'to be light, to curse',
    'H4210:מזמור': 'psalm',
    'H5488:סוף': 'reeds, Red Sea',
    'H4294:מטה': 'rod, tribe',
    'H7626:שבט': 'rod, tribe',
    'H4150:מועד': 'appointed time, meeting',
    'H1540:גלה': 'to uncover, go into exile',
    'H2342:חול': 'to writhe, tremble',
    'H7368:רחק': 'to be far',
    'H0539:אמן': 'to believe, be faithful',
    'H7999:שלם': 'to be complete, repay',
    'H1431:גדל': 'to be great, grow',
    'H3513:כבד': 'to be heavy, honour',
    'H7225:ראשית': 'beginning, first',
    'H4284:מחשבה': 'thought, plan',
    'H7070:קנה': 'reed, stalk',
    'H2403:חטאת': 'sin, sin offering',
    'H3899:לחם': 'bread, food',
    'H3881:לוי': 'Levite',
    'H5984:עמוני': 'Ammonite',
    'H1425:גדי': 'Gadite',
    'H3778:כשדים': 'Chaldeans',
    'H0341:איב': 'enemy',
}

LEMMA_OVERRIDES = {1419: "גָּדוֹל"}

OT = [("Gen", "Genesis"), ("Exo", "Exodus"), ("Lev", "Leviticus"), ("Num", "Numbers"), ("Deu", "Deuteronomy"),
      ("Jos", "Joshua"), ("Jdg", "Judges"), ("Rut", "Ruth"), ("1Sa", "1 Samuel"), ("2Sa", "2 Samuel"),
      ("1Ki", "1 Kings"), ("2Ki", "2 Kings"), ("1Ch", "1 Chronicles"), ("2Ch", "2 Chronicles"), ("Ezr", "Ezra"),
      ("Neh", "Nehemiah"), ("Est", "Esther"), ("Job", "Job"), ("Psa", "Psalms"), ("Pro", "Proverbs"),
      ("Ecc", "Ecclesiastes"), ("Sng", "Song of Songs"), ("Isa", "Isaiah"), ("Jer", "Jeremiah"),
      ("Lam", "Lamentations"), ("Ezk", "Ezekiel"), ("Dan", "Daniel"), ("Hos", "Hosea"), ("Jol", "Joel"),
      ("Amo", "Amos"), ("Oba", "Obadiah"), ("Jon", "Jonah"), ("Mic", "Micah"), ("Nam", "Nahum"),
      ("Hab", "Habakkuk"), ("Zep", "Zephaniah"), ("Hag", "Haggai"), ("Zec", "Zechariah"), ("Mal", "Malachi")]
NT = [("Mat", "Matthew"), ("Mrk", "Mark"), ("Luk", "Luke"), ("Jhn", "John"), ("Act", "Acts"), ("Rom", "Romans"),
      ("1Co", "1 Corinthians"), ("2Co", "2 Corinthians"), ("Gal", "Galatians"), ("Eph", "Ephesians"),
      ("Php", "Philippians"), ("Col", "Colossians"), ("1Th", "1 Thessalonians"), ("2Th", "2 Thessalonians"),
      ("1Ti", "1 Timothy"), ("2Ti", "2 Timothy"), ("Tit", "Titus"), ("Phm", "Philemon"), ("Heb", "Hebrews"),
      ("Jas", "James"), ("1Pe", "1 Peter"), ("2Pe", "2 Peter"), ("1Jn", "1 John"), ("2Jn", "2 John"),
      ("3Jn", "3 John"), ("Jud", "Jude"), ("Rev", "Revelation")]

REF = re.compile(r"^(\w{3})\.(\d+)\.(\d+)(?:\([^)]*\))?#(\d+)=(\w)")
CANT = re.compile("[\u0591-\u05af\u05bd\u05be\u05c0\u05c3\u05c6]")  # cantillation, meteg, maqaf, punctuation
GREEK_PUNCT = re.compile(r"[^\u0370-\u03ff\u1f00-\u1fff\u0300-\u036f\u2019']+")


def fetch():
    os.makedirs(SRC, exist_ok=True)
    for name, url in SOURCES.items():
        u = urllib.parse.quote(url, safe=":/")
        print("fetching", name)
        urllib.request.urlretrieve(u, os.path.join(SRC, name))


def lines(name):
    with open(os.path.join(SRC, name), encoding="utf-8") as f:
        for l in f:
            yield l.rstrip("\n").split("\t")


NS = "{http://openscriptures.github.com/morphhb/namespace}"
CONS = re.compile("[^\u05d0-\u05ea]")


def tbesh_glosses():
    """Tyndale House's one-line glosses for each extended Strong's sense (STEPBible TBESH, CC BY 4.0).
    Only the Gloss column is used; the Meaning column comes from the Online Bible's abridged BDB."""
    out = {}
    with open(os.path.join(SRC, "tbesh.txt"), encoding="utf-8-sig") as fh:
        for l in fh:
            f = l.rstrip("\n").split("\t")
            if len(f) >= 7 and re.match(r"^H\d+[a-zA-Z]?$", f[0]) and f[1].split():
                d = f[1].split()[0].upper()
                out[d] = f[6].split(":")[0].strip()
    return out


def hebrew_glosses():
    """Returns gloss_for(key, lemma) -> (short gloss, is_aramaic) for TAHOT's extended Strong's keys (e.g. H1254A).

    Source: the OpenScriptures Hebrew Lexicon (CC BY 4.0). Its lexical index gives each word a short gloss and
    links it to its Brown-Driver-Briggs entry (public domain), whose opening definitions add alternatives.
    A word is matched by its Strong's number AND its Hebrew letters, so a wrong number cannot attach a wrong
    meaning. Strong's own dictionary is the fallback."""
    strong, strong_words = {}, {}
    root = ET.parse(os.path.join(SRC, "hebrewstrong.xml")).getroot()
    for e in root.iter(NS + "entry"):
        w = e.find(NS + "w")
        aram = w is not None and w.get("{http://www.w3.org/XML/1998/namespace}lang") == "arc"
        defs = [d.text.strip() for d in e.iter(NS + "def") if d.text]
        strong[e.get("id")] = (re.sub(r"\s+", " ", ", ".join(defs[:3])), aram)
        text = " ".join("".join(x.itertext()) for x in e if x.tag != NS + "w").lower()
        strong_words[e.get("id")] = {t[:5] for t in re.findall(r"[a-z]{3,}", text)}
    bdb = {}
    for e in ET.parse(os.path.join(SRC, "bdb.xml")).getroot().iter(NS + "entry"):
        bdb[e.get("id")] = [re.sub(r"\s+", " ", "".join(c.itertext()).strip()) for c in e if c.tag == NS + "def" and c.text]
    by_strong, by_id = {}, {}
    for e in ET.parse(os.path.join(SRC, "lexindex.xml")).getroot().iter(NS + "entry"):
        x, d, w = e.find(NS + "xref"), e.find(NS + "def"), e.find(NS + "w")
        rec = (e.get("id"), x.get("bdb") if x is not None else None, (d.text or "").strip() if d is not None else "",
               CONS.sub("", w.text) if w is not None and w.text else "")
        by_id[e.get("id")] = rec
        if x is not None and x.get("strong"):
            by_strong.setdefault(x.get("strong"), []).append(rec)
    aug = {w.get("aug"): w.text for w in ET.parse(os.path.join(SRC, "augindex.xml")).getroot().iter(NS + "w")}

    def tokens(rec):
        out, seen = [], set()
        for t in [rec[2]] + bdb.get(rec[1], []):
            t = t.strip()
            if not t or "Compare" in t or "[" in t or "(" in t[:1] or t.lower() in seen:
                continue
            seen.add(t.lower())
            out.append(t)
        return out[:3]

    def overlap(tok_list, words):
        n = 0
        for t in tok_list:
            if any(w[:5] in words for w in re.findall(r"[a-z]{3,}", t.lower())):
                n += 1
        return n

    def gloss_for(key, lemma, rend):
        num = str(int(re.sub(r"\D", "", key)))
        sg = strong.get("H" + num, ("", False))
        ov = GLOSS_OVERRIDES.get(int(num))
        if ov and (ov[1] is None or CONS.sub("", lemma) == ov[1]):
            return ov[0], sg[1]
        letter = re.sub(r"[^A-Za-z]", "", key[1:]).lower()  # the sense letter after the number (H1254A -> "a")
        lc = CONS.sub("", lemma)
        words = strong_words.get("H" + num, set())
        match = [c for c in by_strong.get(num, []) if c[3] == lc]
        a = by_id.get(aug.get(num + letter)) or by_id.get(aug.get(num))
        if a and a[3] == lc and a not in match:
            match.append(a)
        best, best_score = [], 0
        a_sense = by_id.get(aug.get(num + letter)) if letter else None
        if a_sense and a_sense[3] == lc and tokens(a_sense) and overlap(tokens(a_sense), rend):
            a = a_sense
            # STEPBible names the exact sense (e.g. H1254A) and the Aug index links that sense to its own
            # dictionary entry. When that entry's meaning is borne out by how the text translates the word,
            # use it rather than guessing between homonyms by word overlap.
            return ", ".join(tokens(a_sense)), sg[1]
        for c in match:
            t = tokens(c)
            o_str, o_ren = overlap(t, words), overlap(t, rend)
            sc = o_str * 2 + o_ren * 3 + (1 if c == a else 0)
            if (o_str or o_ren) and sc > best_score:
                best, best_score = t, sc
        if best:
            return ", ".join(best), sg[1]
        if sg[0] and (overlap([sg[0]], rend) or not rend):
            return sg
        return "", sg[1]

    return gloss_for


def rg_is_name(seg, ri):
    seg = seg[1:] if ri == 0 else seg
    return seg[:2] == "Np"


TB = {}


KEEP_CAPS = {"God", "Lord", "LORD", "Most", "Almighty", "Passover", "Sabbath", "Sheol", "Satan", "Belial", "Selah", "YHWH/God"}


def build_hebrew(gloss_for):
    lex, lex_ix, books, rend, rendfull, senses, rend_sense = [], {}, {}, {}, {}, {}, {}
    for fn in ("tahot1.txt", "tahot2.txt", "tahot3.txt", "tahot4.txt"):
        for f in lines(fn):
            m = REF.match(f[0])
            if not m or len(f) < 12:
                continue
            book, ch, v, _n, kind = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4), m.group(5)
            if kind not in ("L", "Q", "R"):  # skip Ketiv and LXX-added words
                continue
            heb, eng, dstr, gram, exp = f[1], f[3], f[4], f[5], f[11]
            segs = dstr.split("/")
            gsegs = gram.split("/")
            ri = next((i for i, s in enumerate(segs) if "{" in s), None)
            if ri is None or ri >= len(gsegs):
                continue
            key = re.search(r"\{(H\d+[A-Za-z]?)", segs[ri])
            if not key:
                continue
            key0 = key.group(1)          # STEPBible's extended key, e.g. H1254A (kept for the gloss lookup)
            key = key0
            if int(re.sub(r"\D", "", key)) >= 9000:
                # preposition + pronoun suffix (e.g. "in him"): keep in the verse text, not vocabulary
                form = CANT.sub("", heb.split("\\")[0].replace("/", ""))
                eng = re.sub(r"[<>\[\]]", "", eng.replace("/ ", " ").replace("/", " ")).strip()
                books.setdefault(book, []).append([ch, v, -1, form, eng, gram])
                continue
            mm = re.search(r"\{" + key0 + r"=([^=}]*)=", exp)
            lemma = CANT.sub("", mm.group(1)).split(",")[0].strip() if mm else ""
            lemma = LEMMA_OVERRIDES.get(int(re.sub(r"\D", "", key0)), lemma)
            # One dictionary word = Strong's number + Hebrew letters of the lemma (sense letters are merged)
            key = "H%04d:%s" % (int(re.sub(r"\D", "", key0)), CONS.sub("", lemma))
            if key not in lex_ix:
                num = "H" + str(int(re.sub(r"\D", "", key)))
                gloss, aram = "", False
                rg = gsegs[ri]
                if ri == 0:
                    rg = rg[1:]  # first letter of the first segment is the language
                if gram[:1] == "A":
                    aram = True
                lex_ix[key] = len(lex)
                lex.append({"k": key, "k0": key0, "l": lemma, "g": gloss, "p": rg[:1], "pn": rg[:2] == "Np",
                            "a": 1 if aram else 0, "c": 0, "r": [book, ch, v]})
            entry = lex[lex_ix[key]]
            sense_count = senses.setdefault(key, {})
            sense_count[key0] = sense_count.get(key0, 0) + 1
            if not entry["l"] and lemma:
                entry["l"] = lemma
            entry["c"] += 1
            # how this word is actually translated (root part of the translation), as word stems
            parts = eng.split("/")
            root_eng = parts[ri] if len(parts) == len(segs) else parts[-1]
            full = rendfull.setdefault(key, {})
            ph = re.sub(r"[<>\[\]]", "", root_eng).strip()
            if ph and len(full) < 60:
                full[ph] = full.get(ph, 0) + 1
            ss = rend_sense.setdefault((key, key0), set())
            if len(ss) < 400:
                ss.update(w[:5] for w in re.findall(r"[a-z]{3,}", root_eng.lower()))
            st = rend.setdefault(key, set())
            if len(st) < 400:
                st.update(w[:5] for w in re.findall(r"[a-z]{3,}", root_eng.lower()))
            form = CANT.sub("", heb.split("\\")[0].replace("/", ""))
            eng = re.sub(r"[<>\[\]]", "", eng.replace("/ ", " ").replace("/", " ")).strip()
            books.setdefault(book, []).append([ch, v, lex_ix[key], form, eng, gram.replace("/", "/")])
    for e in lex:
        # Words that share a number and letters but are different words (e.g. H1254A "create" and H1254B "be fat")
        # are one card; give it the meaning of the sense the Bible uses most, not of whichever came first.
        e["k0"] = max(senses[e["k"]].items(), key=lambda kv: (kv[1], kv[0] == e["k0"]))[0]
        top = sorted(senses[e["k"]].values(), reverse=True)
        sr = rend_sense.get((e["k"], e["k0"]), set())
        # a tie between senses, or no usable translations for this sense: look at the whole card instead
        if len(top) > 1 and top[0] == top[1] or not sr:
            sr = rend.get(e["k"], set())
        gloss, aram = gloss_for(e["k0"], e["l"], sr)
        if not gloss and rendfull.get(e["k"]):
            gloss = max(rendfull[e["k"]].items(), key=lambda kv: kv[1])[0]  # as before: how the text renders it
        ov = GLOSS_OVERRIDES.get(int(re.sub(r"\D", "", e["k0"])))
        if not (ov and (ov[1] is None or CONS.sub("", e["l"]) == ov[1])):
            n0 = int(re.sub(r"\D", "", e["k0"]))
            sense = e["k0"][-1].upper() if e["k0"][-1].isalpha() else ""
            tg = next((TB[t] for t in (e["k0"].upper(), "H%d%s" % (n0, sense), "H%04d%s" % (n0, sense)) if t in TB), "")
            if tg and not tg.startswith("["):
                tg = re.sub(r"^to to ", "to ", tg)
                if e["pn"]:
                    # place names come as "(Mount) Hor" or with a quoted meaning: keep just the name, else the old gloss
                    tg = re.sub(r"^\([^)]*\)[\s-]*", "", tg)
                    tg = gloss if ("`" in tg or not tg[:1].isupper()) and gloss else tg
                # people-words (Ammonite, Levite...) are labelled with the ancestor's or place's name; keep the old word
                if re.search(r"(ite|ites|ian|ians|ean|eans)$", gloss.lower()) and not re.search(r"(ite|ites|ian|ians|ean|eans)$", tg.lower()):
                    tg = gloss
                if not e["pn"] and tg[:1].isupper() and not gloss[:1].isupper() and tg.split()[0] not in KEEP_CAPS:
                    tg = tg[0].lower() + tg[1:]
                if gloss[:1].isupper() and tg[:1].islower() and " " not in tg and " " not in gloss and "," not in gloss:
                    tg = tg[0].upper() + tg[1:]  # a one-word name or people-word stays capitalised
                from_tb = tg != gloss
                gloss = tg
                if from_tb and not (gloss.startswith(("to ", "be "))):
                    e["noto"] = True
        if e["k"] in LEX_OVERRIDES:
            gloss = LEX_OVERRIDES[e["k"]]
            e["noto"] = not gloss.startswith("to ")
        del e["k0"]
        if CONS.sub("", e["l"]) in ("יהוה", "אדני"):
            e["pn"] = False  # God's names are vocabulary, not "names of people and places"
        if not gloss and rendfull.get(e["k"]):
            gloss = max(rendfull[e["k"]].items(), key=lambda kv: kv[1])[0]  # how the text itself renders it
        if e["pn"] and "," in gloss:
            gloss = gloss.split(",")[0].strip()
        noto = e.pop("noto", False)
        if e["p"] == "V" and gloss and not gloss.startswith("to ") and not noto:
            gloss = "to " + gloss
        e["g"] = gloss
        if aram:
            e["a"] = 1
    return lex, books


def build_greek():
    tb = {}
    for f in lines("tbesg.txt"):
        if len(f) > 6 and re.match(r"^G\d{4}", f[0]):
            key = f[1].split("=")[0].strip()
            tb[key] = (f[3].strip(), f[6].strip())
    lex, lex_ix, books = [], {}, {}
    for fn in ("tagnt1.txt", "tagnt2.txt"):
        for f in lines(fn):
            m = REF.match(f[0])
            if not m or len(f) < 6:
                continue
            if "NA28" not in f[5]:
                continue
            book, ch, v = m.group(1), int(m.group(2)), int(m.group(3))
            if "=" not in f[3]:
                continue
            key0, gram = f[3].split("=", 1)
            key0 = key0.strip()
            greek = GREEK_PUNCT.sub("", re.sub(r"\s*\(.*?\)\s*$", "", f[1])).strip()
            eng = f[2].replace("[", "").replace("]", "").strip()
            lemma, gloss = tb.get(key0, ("", ""))
            dg = f[4].split("=", 1)
            if not lemma:
                lemma = dg[0].split(",")[0].strip()
            if not gloss and len(dg) > 1:
                gloss = dg[1].strip()
            if ":" in gloss and gloss.split(":")[0].strip():
                gloss = gloss.split(":")[0].strip()  # drop the sense tag after the colon
            lemma = lemma.split(",")[0].strip()  # a name with spelling variants: keep the first
            # One dictionary word = Strong's number + lemma (letters that split senses or persons are merged)
            key = "G%04d:%s" % (int(re.sub(r"\D", "", key0)), lemma)
            if key not in lex_ix:
                lex_ix[key] = len(lex)
                lex.append({"k": key, "l": lemma, "g": gloss, "p": gram.split("-")[0],
                            "pn": gram.endswith("-P") or gram.endswith("-L"), "a": 0, "c": 0, "r": [book, ch, v]})
            lex[lex_ix[key]]["c"] += 1
            books.setdefault(book, []).append([ch, v, lex_ix[key], greek, eng, gram])
    return lex, books


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def main():
    if "--fetch" in sys.argv:
        fetch()
    TB.update(tbesh_glosses())
    glosses = hebrew_glosses()
    out_books = []
    for lang, folder, names, (lex, books) in (
        ("heb", "heb", OT, build_hebrew(glosses)),
        ("grk", "grk", NT, build_greek()),
    ):
        write(os.path.join(OUT, lang + ".lex.json"), lex)
        for code, name in names:
            words = books.get(code)
            if not words:
                print("MISSING BOOK", code)
                continue
            write(os.path.join(OUT, folder, code + ".json"), words)
            chs = {}
            for w in words:
                chs[w[0]] = max(chs.get(w[0], 0), w[1])
            out_books.append({"id": code, "name": name, "lang": lang,
                              "chapters": [chs[c] for c in sorted(chs)], "words": len(words)})
        print(lang, len(lex), "words in dictionary,", sum(l["c"] for l in lex), "occurrences,",
              sum(1 for l in lex if not l["g"]), "without gloss")
    # keep the Latin books (built by scripts/build_latin.py, which also re-stamps the data version)
    try:
        with open(os.path.join(OUT, "books.json"), encoding="utf-8") as fh:
            out_books += [b for b in json.load(fh)["books"] if b["lang"] == "lat"]
    except (OSError, ValueError, KeyError):
        pass
    import hashlib
    h = hashlib.sha1()
    for dp, _dn, fns in sorted(os.walk(OUT)):
        for fn in sorted(fns):
            if fn != "books.json":
                with open(os.path.join(dp, fn), "rb") as fh:
                    h.update(fh.read())
    write(os.path.join(OUT, "books.json"), {"v": h.hexdigest()[:10], "books": out_books})


if __name__ == "__main__":
    main()
