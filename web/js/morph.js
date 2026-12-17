// Turns the grammar codes in the data into plain English for the back of a card.
// Hebrew codes follow OpenScriptures/ETCBC (e.g. "HC/Td/Ncfsa", "HVqp3ms").
// Greek codes follow Robinson (e.g. "N-NSF", "V-AAI-3S", "V-PAP-NSM").
// Latin codes are built by scripts/build_latin.py from Stanza's Universal Dependencies features:
// a part of speech, then labels in any order (e.g. "N-NOM-S-F", "V-PRES-ACT-IND-3S", "V-PERF-PAS-PTC-ACC-S-N").

const GENDER = { m: "masculine", f: "feminine", b: "both genders", c: "common" };
const NUMBER = { s: "singular", p: "plural", d: "dual" };
const STATE = { a: "absolute", c: "construct", d: "determined" };
const PERSON = { 1: "1st person", 2: "2nd person", 3: "3rd person" };

const HEB_STEMS = {
    q: "Qal", Q: "Qal passive", N: "Niphal", p: "Piel", P: "Pual", h: "Hiphil", H: "Hophal", t: "Hithpael",
    o: "Polel", O: "Polal", r: "Hithpolel", m: "Poel", M: "Poal", k: "Palpel", K: "Pulpal", l: "Pilpel",
    L: "Polpal", f: "Hithpalpel", D: "Nithpael", j: "Pealal", i: "Pilel", u: "Hothpaal", c: "Tiphil",
    v: "Hishtaphel", w: "Nithpalel", y: "Nithpoel", z: "Hithpoel",
};
const ARA_STEMS = {
    q: "Peal", Q: "Peil", u: "Hithpeel", p: "Pael", P: "Ithpaal", M: "Hithpaal", a: "Aphel", h: "Haphel",
    s: "Saphel", e: "Shaphel", H: "Hophal", i: "Ithpeel", t: "Hishtaphel", v: "Ishtaphel", w: "Hithaphel",
    o: "Polel", z: "Ithpoel", r: "Hithpolel", f: "Hithpalpel", b: "Hephal", c: "Tiphel", m: "Poel",
    l: "Palpel", L: "Ithpalpal", O: "Ithpolel", G: "Ittaphal",
};
const HEB_ASPECT = {
    p: "perfect", q: "sequential perfect", i: "imperfect", w: "sequential imperfect", h: "cohortative",
    j: "jussive", u: "imperfect (jussive form)", v: "imperative",
};

const join = (...a) => a.filter(Boolean).join(", ");
const pick = (map, ch) => (ch && map[ch]) || "";

function hebSegment(seg, aramaic) {
    if (!seg) return "";
    const t = seg[0];
    const s = seg.slice(1);
    switch (t) {
        case "V": {
            const stem = pick(aramaic ? ARA_STEMS : HEB_STEMS, s[0]);
            const kind = s[1];
            if (HEB_ASPECT[kind]) {
                const pn = s.slice(2);
                return join("verb", stem, HEB_ASPECT[kind], pn[0] && PERSON[pn[0]], pick(GENDER, pn[1]), pick(NUMBER, pn[2]));
            }
            if (kind === "r" || kind === "s") {
                return join("verb", stem, kind === "r" ? "active participle" : "passive participle",
                    pick(GENDER, s[2]), pick(NUMBER, s[3]), pick(STATE, s[4]));
            }
            if (kind === "a") return join("verb", stem, "infinitive absolute");
            if (kind === "c") return join("verb", stem, "infinitive construct");
            return join("verb", stem);
        }
        case "N": {
            const type = { c: "", g: "gentilic", p: "proper name" }[s[0]] || "";
            return join("noun", type, pick(GENDER, s[1]), pick(NUMBER, s[2]), pick(STATE, s[3]));
        }
        case "A": {
            const type = { a: "", c: "cardinal number", g: "gentilic", o: "ordinal number" }[s[0]] || "";
            return join("adjective", type, pick(GENDER, s[1]), pick(NUMBER, s[2]), pick(STATE, s[3]));
        }
        case "P": {
            const type = { d: "demonstrative", f: "indefinite", i: "interrogative", p: "personal", r: "relative" }[s[0]] || "";
            return join(type ? type + " pronoun" : "pronoun", s[1] && PERSON[s[1]], pick(GENDER, s[2]), pick(NUMBER, s[3]));
        }
        case "R": return s[0] === "d" ? "preposition, with article" : "preposition";
        case "C": return "conjunction";
        case "D": return "adverb";
        case "S": {
            const type = { d: "directional he", h: "paragogic he", n: "paragogic nun", p: "pronominal suffix" }[s[0]] || "suffix";
            return join(type, s[1] && PERSON[s[1]], pick(GENDER, s[2]), pick(NUMBER, s[3]));
        }
        case "T": {
            const type = {
                a: "affirmation particle", d: "definite article", e: "exhortation particle",
                i: "interrogative particle", j: "interjection", m: "demonstrative particle",
                n: "negative particle", o: "direct object marker", r: "relative particle",
            }[s[0]];
            return type || "particle";
        }
        default: return "";
    }
}

/** "HC/Td/Ncfsa" -> "conjunction + definite article + noun, feminine, singular, absolute" */
export function decodeHebrew(code) {
    if (!code) return "";
    const aramaic = code[0] === "A";
    const parts = code.split("/");
    parts[0] = parts[0].slice(1); // first letter is the language (H or A)
    return parts.map((p) => hebSegment(p, aramaic)).filter(Boolean).join(" + ");
}

const G_CASE = { N: "nominative", G: "genitive", D: "dative", A: "accusative", V: "vocative" };
const G_NUM = { S: "singular", P: "plural" };
const G_GEN = { M: "masculine", F: "feminine", N: "neuter" };
const G_TENSE = { P: "present", I: "imperfect", F: "future", A: "aorist", R: "perfect", L: "pluperfect", X: "" };
const G_VOICE = {
    A: "active", M: "middle", P: "passive", E: "middle/passive", D: "deponent middle", O: "deponent passive",
    N: "deponent middle/passive", Q: "deponent", X: "",
};
const G_MOOD = {
    I: "indicative", S: "subjunctive", O: "optative", M: "imperative", N: "infinitive", P: "participle",
    R: "imperative", X: "",
};
const G_PERSON = { 1: "1st person", 2: "2nd person", 3: "3rd person" };
const G_POS = {
    N: "noun", A: "adjective", T: "article", V: "verb", P: "personal pronoun", R: "relative pronoun",
    C: "reflexive pronoun", D: "demonstrative pronoun", K: "correlative pronoun", I: "interrogative pronoun",
    X: "indefinite pronoun", Q: "correlative/interrogative pronoun", F: "reflexive pronoun", S: "possessive pronoun",
    ADV: "adverb", CONJ: "conjunction", COND: "conditional particle", PRT: "particle", PREP: "preposition",
    INJ: "interjection", ARAM: "Aramaic word", HEB: "Hebrew word",
};

function cng(s) {
    // case, number, gender in any order of presence: e.g. "NSF", "GP"
    return join(pick(G_CASE, s[0]), pick(G_NUM, s[1]), pick(G_GEN, s[2]));
}

/** "V-AAI-3S" -> "verb, aorist, active, indicative, 3rd person, singular" */
export function decodeGreek(code) {
    if (!code) return "";
    const parts = code.split("-");
    const pos = parts[0];
    const name = G_POS[pos] || "";
    if (pos === "V") {
        let tv = parts[1] || "";
        const second = tv[0] === "2" ? "second " : "";
        if (second) tv = tv.slice(1);
        const tense = pick(G_TENSE, tv[0]);
        const voice = pick(G_VOICE, tv[1]);
        const mood = pick(G_MOOD, tv[2]);
        const rest = parts[2] || "";
        let tail = "";
        if (tv[2] === "P") tail = cng(rest);
        else if (tv[2] === "N") tail = "";
        else tail = join(rest[0] && PERSON_G(rest[0]), pick(G_NUM, rest[1]));
        return join("verb", second + tense, voice, mood, tail);
    }
    if (!name) return "";
    const rest = parts[1] || "";
    if (pos === "S" && /^[123][SP]/.test(rest)) {
        // possessive: owner's person and number, then the case, number and gender it agrees with
        return join(name, G_PERSON[rest[0]] + " " + (G_NUM[rest[1]] || ""), pick(G_CASE, rest[2]), pick(G_NUM, rest[3]), pick(G_GEN, rest[4]));
    }
    if (/^[123]/.test(rest)) {
        return join(name, G_PERSON[rest[0]], pick(G_CASE, rest[1]), pick(G_NUM, rest[2]), pick(G_GEN, rest[3]));
    }
    if (["ADV", "CONJ", "COND", "PRT", "PREP", "INJ", "ARAM", "HEB"].includes(pos)) return name;
    const extra = parts.slice(2).includes("P") ? "proper name" : "";
    return join(name, cng(rest), extra);
}
const PERSON_G = (c) => G_PERSON[c] || "";

const L_POS = {
    N: "noun", V: "verb", ADJ: "adjective", PRON: "pronoun", NUM: "number", ADV: "adverb",
    PREP: "preposition", CONJ: "conjunction", INTERJ: "interjection",
};
const L_CODE_POS = {
    N: "noun", V: "verb", ADJ: "adjective", PRON: "pronoun", DET: "pronoun or determiner", NUM: "number",
    ADV: "adverb", PREP: "preposition", CONJ: "conjunction", INTJ: "interjection", PART: "particle", X: "",
};
const L_LABEL = {
    NOM: "nominative", GEN: "genitive", DAT: "dative", ACC: "accusative", ABL: "ablative", VOC: "vocative",
    LOC: "locative", S: "singular", P: "plural", M: "masculine", F: "feminine",
    PRES: "present", IMPF: "imperfect", FUT: "future", PERF: "perfect", PLUP: "pluperfect",
    ACT: "active", PAS: "passive",
    IND: "indicative", SUB: "subjunctive", IMP: "imperative", INF: "infinitive", PTC: "participle",
    GER: "gerund", GDV: "gerundive", SUP: "supine", COMP: "comparative", SUPER: "superlative", PN: "proper name",
};
/** "V-PRES-ACT-IND-3S" -> "verb, present, active, indicative, 3rd person, singular" */
export function decodeLatin(code) {
    if (!code) return "";
    const parts = code.split("-");
    // The part of speech comes from the dictionary entry (the tagger's guess is not shown, since it can disagree).
    const hasPerson = parts.some((t) => /^[123][SP]$/.test(t));
    const out = [];
    for (const t of parts.slice(1)) {
        if (/^[123][SP]$/.test(t)) out.push(PERSON[t[0]], t[1] === "S" ? "singular" : "plural");
        else if (hasPerson && (t === "S" || t === "P")) continue;
        else if (t === "N") out.push("neuter");   // gender (a part of speech is never in this position)
        else if (L_LABEL[t]) out.push(L_LABEL[t]);
    }
    return join(...out);
}

const HEB_POS = {
    N: "noun", V: "verb", A: "adjective", P: "pronoun", R: "preposition", C: "conjunction", D: "adverb",
    T: "particle", S: "suffix",
};

/** Short part-of-speech label for a dictionary word, from the lexicon entry. */
export function posLabel(lang, lex) {
    if (lang === "heb") {
        if (lex.pn) return "proper name";
        return HEB_POS[lex.p] || "";
    }
    if (lex.pn) return "proper name";
    if (lang === "lat") return L_POS[lex.p] || "";
    return G_POS[lex.p] || "";
}

/** Plain-English description of a word as it stands in the verse. */
export function decode(lang, code) {
    if (lang === "heb") return decodeHebrew(code);
    return lang === "lat" ? decodeLatin(code) : decodeGreek(code);
}
