# Data licenses

The word lists in `web/data/` are built from these sources (checked 2026-12-15). The source files themselves
are downloaded by `scripts/build_data.py --fetch` and are not stored in this repository.

## STEPBible Data (Tyndale House, Cambridge), CC BY 4.0
https://github.com/STEPBible/STEPBible-Data
Files used: TAHOT (Hebrew OT), TAGNT (Greek NT), TBESG (Greek brief lexicon).
"Data created by www.STEPBible.org based on work at Tyndale House Cambridge (CC BY 4.0)". The licence allows
including any part of the data in software or publications and reformatting it, with attribution to Tyndale House
and STEPBible.org and a link to https://STEPBible.github.io/STEPBible-Data. The file headers also ask that copies of
the files not be posted elsewhere, so only the derived word lists are published here.
Changes made: prefixes/suffixes folded into their word; Qere used; words only in other Greek editions left out;
data split into per-book JSON.
TBESH (Hebrew brief lexicon): ONLY its one-line "Gloss" column is used (written by Tyndale scholars, CC BY 4.0). Its header says the
definitions are based on the Online Bible's abridged BDB and need Online Bible's permission, so the "Meaning" column is NOT used.
STATUS: pending written confirmation from STEPBible that the Gloss column is free to use.
Not used: TTESV (CC BY-NC).

## OpenScriptures Hebrew Lexicon, CC BY 4.0
https://github.com/openscriptures/HebrewLexicon (home page: "licensed under a Creative Commons Attribution 4.0
International License"). Built on Brown-Driver-Briggs (public domain) and Strong's Hebrew Dictionary (public domain).
Used for the Hebrew glosses.

## Latin Vulgate (added 2026-12-16)
Built by `scripts/build_latin.py` from files kept in `data/src/latin/` (not stored in this repository; see
`data/src/latin/REPORT.txt` for exact download addresses and versions; copied here because that folder is not committed):
  Vulgate zip https://ebible.org/Scriptures/latVUC_usfm.zip; Whitaker files
  https://raw.githubusercontent.com/mk270/whitakers-words/master/DICTLINE.GEN and `.../INFLECTS.LAT`; Stanza 1.15.1,
  `stanza.download('la')`, model `ittb_nocharlm`.
  **Status: BETA.** The Latin word lists are machine-assisted, reviewed by an AI reviewer (Opus), and may contain errors.
  **Licence summary for the Latin data (`web/data/lat*`):**
  - Clementine Vulgate text: public domain (ebible.org).
  - Whitaker's Words: "Permission is hereby freely given for any and all use".
  - GreLa / lascivaroma latin-lemmatized-texts lemmas: the sources give conflicting labels (Zenodo record CC BY-SA 4.0,
    repository LICENSE.md CC BY 4.0, README CC BY-SA 4.0, text source repo no licence).
  - Stanza Latin model: code Apache 2.0, but trained on UD Latin-ITTB, **CC BY-NC-SA 3.0**.
  - LASLA-trained lemmatizer model data (LASLA corpus and PROIEL Vulgate): reported as **CC BY-NC-SA**; not independently
    verified.
  - Open question for the owner: whether the Latin data files must be offered under a non-commercial share-alike licence,
    which sits awkwardly with the support button.

- **Text: Clementine Vulgate** (1598, with the Glossa Ordinaria edition of Migne 1880), from eBible.org
  (`latVUC`, https://ebible.org/Scriptures/latVUC_usfm.zip). Public domain; the zip's own licence page says
  "Public Domain". Only the verse text is used; the glosses (footnotes) are removed.
- **Tagging and lemmas: Stanza 1.15.1, Latin model** (default package `ittb`, https://stanfordnlp.github.io/stanza/).
  Stanza's code is Apache 2.0. **The `ittb` model is trained on the Index Thomisticus Treebank (Universal
  Dependencies UD_Latin-ITTB), which is licensed CC BY-NC-SA 3.0** (https://github.com/UniversalDependencies/UD_Latin-ITTB,
  `LICENSE.txt`), *not* CC BY-SA 4.0. It is a non-commercial, share-alike licence. What the app takes from Stanza:
  the splitting into words, part of speech and grammar labels. (Its lemmas are only a tie-breaker; the
  dictionary forms come from Whitaker's Words.) Whether a model's output counts as a derivative of its
  training data is unsettled; this is flagged for the owner to decide (see the build notes). The app is free,
  with no ads and no sales.
- **Dictionary forms (headwords): LASLA-model lemmas from GreLa / latin-lemmatized-texts** (added 2026-12-16).
  Each Vulgate word is matched to the lemma in the Vulgate files of https://github.com/lascivaroma/latin-lemmatized-texts
  (also in the GreLa corpus, Zenodo 17866143, v0.6, record licence CC BY-SA 4.0). That lemmatization is
  **automatic** (Pie-Extended with the LASLA model of https://github.com/PonteIneptique/latin-lasla-models; not
  hand-corrected). Stated licences are inconsistent: the repository's LICENSE.md is CC BY 4.0, its README says the
  annotation is CC BY-SA 4.0, the text source (lascivaroma/additional-texts) states no licence. The training data
  of the LASLA model (LASLA corpus, PROIEL Vulgate) was **not checked for licence**; PROIEL is usually
  CC BY-NC-SA. Only lemmas (single dictionary words, not text) are used; owner to decide before publishing.
  The 73 XML files (67 MB) are kept in `data/src/latin/lasla/` and are not stored in this repository.
- **Dictionary forms and English meanings: William Whitaker's WORDS** (`DICTLINE.GEN`, `INFLECTS.LAT`;
  https://github.com/mk270/whitakers-words, copy kept as `LICENCE.txt`). Whitaker's notice: "Permission is hereby
  freely given for any and all use of program and data. You can sell it as your own, but at least tell me."
  Credited in the app's About screen.
- Changes made: Whitaker's stems and endings are matched to each word form to choose the dictionary word; a few
  irregular words (sum, deus, fio and some compound pronouns) are added by hand in the script. Latin lemmas,
  meanings and grammar labels are machine-generated and may contain errors; the app says so on the screen.

- **Gloss check only (not shipped): Douay-Rheims Bible**, Project Gutenberg eBook #1581 (public domain), used to test
  whether a card's English meaning appears in the matching English verse (`data/src/latin/gloss_test.py`). The VulSearch
  program (SourceForge, GPLv2) was looked at but not downloaded: its texts come inside Windows installers, so none of its
  code or files are used here.
- **Reviewed overrides**: `scripts/latin_overrides.json` holds the corrections made by an AI reviewer (Opus) to about 5,900
  headwords, parts of speech and short meanings. Machine-reviewed, not human-reviewed.

## Upstream notes
- Hebrew text: Westminster Leningrad Codex via OpenScriptures (public domain), as corrected by Tyndale House.
- TAGNT grammar is based on James Tauber's MorphGNT (CC BY-SA) and spellings on NA28; STEPBible publishes the tagged
  data under CC BY, and this project relies on that.
